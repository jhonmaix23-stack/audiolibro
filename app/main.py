"""Servidor FastAPI de Audiolibro: API + PWA estática."""
from __future__ import annotations

import os
import shutil
import tempfile
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.background import BackgroundTask

from . import config, db, exports, library, tts
from .textutil import sentence_case_es

APP_VERSION = "1.0.0"

ALLOWED_IMPORTS = {".pdf", ".epub", ".txt", ".md", ".markdown", ".html", ".htm", ".xhtml", ".docx"}
EXPORT_FORMATS = {"m4b", "mp3", "opus", "srt", "vtt", "json"}


# ─────────────────────────── ciclo de vida ───────────────────────────
def _seed_demo() -> None:
    """Importa 'La metamorfosis' la primera vez si existe en Descargas y la biblioteca está vacía."""
    try:
        demo = Path("/home/locutor/Descargas/La metamorfosis.pdf")
        if db.get_setting("seeded_demo"):
            return
        if demo.exists() and not db.q("SELECT id FROM books LIMIT 1"):
            library.import_book_from_path(demo, demo.name)
            db.set_setting("seeded_demo", True)
    except Exception as exc:  # pragma: no cover
        print(f"[seed] no se pudo importar el libro de ejemplo: {exc}", flush=True)


def _startup() -> None:
    db.init_db()
    tts.manager.startup()
    _seed_demo()


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    _startup()
    yield


app = FastAPI(title="Audiolibro", version=APP_VERSION, docs_url="/api/docs", redoc_url=None, lifespan=_lifespan)


def _with_job(book: dict) -> dict:
    job = tts.manager.active_for_book(book["id"])
    book["active_job"] = job.public() if job else None
    return book


# ─────────────────────────── salud y voces ───────────────────────────
@app.get("/api/health")
def health():
    voices = tts.list_voices()
    return {
        "ok": True, "version": APP_VERSION, "name": "Audiolibro",
        "voices": len(voices), "default_voice": tts.default_voice_key(),
        "ffmpeg": shutil.which(config.FFMPEG) is not None,
    }


@app.get("/api/voices")
def voices():
    return {"voices": tts.list_voices(), "default_voice": tts.default_voice_key()}


@app.get("/api/voices/{voice_key}/preview")
def voice_preview(voice_key: str):
    try:
        path = tts.preview_voice(voice_key)
    except KeyError:
        raise HTTPException(404, "Voz no disponible")
    except Exception as exc:
        raise HTTPException(500, f"No se pudo generar la vista previa: {exc}")
    return FileResponse(path, media_type="audio/wav", headers={"Cache-Control": "public, max-age=86400"})


# ─────────────────────────── biblioteca ───────────────────────────
@app.get("/api/books")
def books_list():
    items = []
    for b in library.list_books():
        job = tts.manager.active_for_book(b["id"])
        b["active_job"] = job.public() if job else None
        items.append(b)
    # los que se están generando primero
    items.sort(key=lambda b: (0 if b.get("active_job") else 1, -(_ts(b.get("created_at"))) ))
    return {"books": items}


def _ts(iso: str) -> float:
    try:
        from datetime import datetime
        return datetime.fromisoformat(iso).timestamp()
    except Exception:
        return 0.0


@app.post("/api/books/import")
async def books_import(file: UploadFile = File(...)):
    filename = os.path.basename(file.filename or "libro")
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_IMPORTS:
        raise HTTPException(400, "Formato no soportado. Usa PDF, EPUB, TXT, MD, DOCX o HTML.")
    tmp_dir = config.DATA_DIR / "tmp_uploads"
    tmp_dir.mkdir(exist_ok=True)
    tmp_path = tmp_dir / f"{uuid.uuid4().hex}{ext}"
    size = 0
    try:
        with open(tmp_path, "wb") as out:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                size += len(chunk)
                if size > 300 * 1024 * 1024:
                    raise HTTPException(413, "El archivo supera los 300 MB permitidos")
                out.write(chunk)
        try:
            book_id = await run_in_threadpool(library.import_book_from_path, tmp_path, filename)
        except library.BookImportError as exc:
            raise HTTPException(400, str(exc))
        except Exception as exc:
            raise HTTPException(500, f"No se pudo importar el libro: {exc}")
        book = await run_in_threadpool(library.get_book, book_id)
        return {"book": _with_job(book)}
    finally:
        try:
            tmp_path.unlink(missing_ok=True)
        except Exception:
            pass


@app.post("/api/books/import-path")
async def books_import_path(payload: dict):
    raw = str(payload.get("path") or "").strip()
    if not raw:
        raise HTTPException(400, "Indica la ruta de un archivo")
    p = Path(raw).expanduser()
    if not p.exists() or not p.is_file():
        raise HTTPException(404, "Archivo no encontrado")
    if p.suffix.lower() not in ALLOWED_IMPORTS:
        raise HTTPException(400, "Formato no soportado. Usa PDF, EPUB, TXT, MD, DOCX o HTML.")
    try:
        book_id = await run_in_threadpool(library.import_book_from_path, p, p.name)
    except library.BookImportError as exc:
        raise HTTPException(400, str(exc))
    except Exception as exc:
        raise HTTPException(500, f"No se pudo importar el libro: {exc}")
    book = await run_in_threadpool(library.get_book, book_id)
    return {"book": _with_job(book)}


@app.get("/api/books/{book_id}")
def book_detail(book_id: str, voice: str | None = None):
    try:
        return {"book": _with_job(library.get_book(book_id, voice))}
    except KeyError:
        raise HTTPException(404, "Libro no encontrado")


@app.patch("/api/books/{book_id}")
def book_update(book_id: str, payload: dict):
    allowed = {"title", "author", "description", "language", "voice_key", "replacements"}
    data = {k: v for k, v in (payload or {}).items() if k in allowed}
    try:
        book = library.update_book(book_id, data)
    except KeyError:
        raise HTTPException(404, "Libro no encontrado")
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    return {"book": _with_job(book)}


@app.delete("/api/books/{book_id}")
def book_delete(book_id: str):
    try:
        library.delete_book(book_id)
    except KeyError:
        raise HTTPException(404, "Libro no encontrado")
    except RuntimeError as exc:
        raise HTTPException(409, str(exc))
    return {"ok": True}


@app.post("/api/books/{book_id}/cover")
async def book_cover_upload(book_id: str, file: UploadFile = File(...)):
    book = db.q1("SELECT * FROM books WHERE id=?", (book_id,))
    if not book:
        raise HTTPException(404, "Libro no encontrado")
    data = await file.read()
    if len(data) > 15 * 1024 * 1024:
        raise HTTPException(413, "La imagen es demasiado grande (máx. 15 MB)")
    jpg = library._normalize_cover(data)
    if not jpg:
        raise HTTPException(400, "Imagen no válida. Usa JPG, PNG o WebP.")
    bdir = config.BOOKS_DIR / book_id
    bdir.mkdir(parents=True, exist_ok=True)
    (bdir / "cover.jpg").write_bytes(jpg)
    db.x("UPDATE books SET cover_path='cover.jpg', updated_at=? WHERE id=?", (db.now_iso(), book_id))
    return {"book": _with_job(library.get_book(book_id))}


@app.get("/api/books/{book_id}/cover")
def book_cover(book_id: str):
    book = db.q1("SELECT * FROM books WHERE id=?", (book_id,))
    if not book:
        raise HTTPException(404, "Libro no encontrado")
    p = library.cover_path(book)
    if not p:
        raise HTTPException(404, "Sin portada")
    media = "image/jpeg"
    if p.suffix.lower() == ".png":
        media = "image/png"
    return FileResponse(p, media_type=media, headers={"Cache-Control": "public, max-age=86400"})


@app.get("/api/books/{book_id}/content")
def book_content(book_id: str, voice: str | None = None):
    try:
        data = library.get_content(book_id, voice)
    except KeyError:
        raise HTTPException(404, "Libro no encontrado")
    return _with_job(data)


@app.get("/api/books/{book_id}/chapters/{chapter_idx}/audio")
def chapter_audio(book_id: str, chapter_idx: int, voice: str, request: Request):
    row = db.q1(
        "SELECT * FROM chapter_audio WHERE book_id=? AND voice_key=? AND chapter_idx=? AND status='done'",
        (book_id, voice, chapter_idx),
    )
    if not row:
        raise HTTPException(404, "Audio no generado para este capítulo")
    path = config.chapter_audio_path(book_id, voice, chapter_idx)
    if not path.exists():
        raise HTTPException(404, "Archivo de audio no encontrado")
    return FileResponse(path, media_type="audio/mp4", headers={"Cache-Control": "private, max-age=3600", "Accept-Ranges": "bytes"})


# ─────────────────────────── progreso y marcadores ───────────────────────────
@app.put("/api/books/{book_id}/progress")
def progress_update(book_id: str, payload: dict):
    try:
        chapter_idx = int(payload.get("chapter_idx", 0))
        offset_ms = int(payload.get("offset_ms", 0))
    except Exception:
        raise HTTPException(400, "Posición inválida")
    try:
        book = library.update_progress(book_id, chapter_idx, offset_ms)
    except KeyError:
        raise HTTPException(404, "Libro no encontrado")
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    return {"progress": book["progress"]}


@app.delete("/api/books/{book_id}/progress")
def progress_reset(book_id: str):
    try:
        book = library.reset_progress(book_id)
    except KeyError:
        raise HTTPException(404, "Libro no encontrado")
    return {"progress": book["progress"]}


@app.get("/api/books/{book_id}/bookmarks")
def bookmarks_list(book_id: str):
    if not db.q1("SELECT id FROM books WHERE id=?", (book_id,)):
        raise HTTPException(404, "Libro no encontrado")
    return {"bookmarks": library.list_bookmarks(book_id)}


@app.post("/api/books/{book_id}/bookmarks")
def bookmark_create(book_id: str, payload: dict):
    try:
        bm = library.add_bookmark(
            book_id, int(payload.get("chapter_idx", 0)), int(payload.get("sid", -1)),
            int(payload.get("chapter_offset_ms", 0)), payload.get("note", ""), payload.get("excerpt", ""),
        )
    except KeyError:
        raise HTTPException(404, "Libro no encontrado")
    except Exception as exc:
        raise HTTPException(400, f"No se pudo crear el marcador: {exc}")
    return {"bookmark": bm}


@app.patch("/api/bookmarks/{bookmark_id}")
def bookmark_update(bookmark_id: int, payload: dict):
    try:
        bm = library.update_bookmark(bookmark_id, payload.get("note", ""))
    except KeyError:
        raise HTTPException(404, "Marcador no encontrado")
    return {"bookmark": bm}


@app.delete("/api/bookmarks/{bookmark_id}")
def bookmark_delete(bookmark_id: int):
    library.delete_bookmark(bookmark_id)
    return {"ok": True}


# ─────────────────────────── edición de capítulos ───────────────────────────
@app.patch("/api/books/{book_id}/chapters/{chapter_idx}")
def chapter_rename(book_id: str, chapter_idx: int, payload: dict):
    try:
        book = library.rename_chapter(book_id, chapter_idx, payload.get("title", ""))
    except KeyError:
        raise HTTPException(404, "Capítulo no encontrado")
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(400 if isinstance(exc, ValueError) else 409, str(exc))
    return {"book": _with_job(book)}


@app.post("/api/books/{book_id}/chapters/{chapter_idx}/merge")
def chapter_merge(book_id: str, chapter_idx: int):
    try:
        book = library.merge_chapters(book_id, chapter_idx)
    except KeyError:
        raise HTTPException(404, "Capítulo no encontrado")
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(400 if isinstance(exc, ValueError) else 409, str(exc))
    return {"book": _with_job(book)}


@app.post("/api/books/{book_id}/chapters/{chapter_idx}/split")
def chapter_split(book_id: str, chapter_idx: int, payload: dict):
    try:
        book = library.split_chapter(book_id, chapter_idx, int(payload.get("sid", -1)))
    except KeyError:
        raise HTTPException(404, "Capítulo no encontrado")
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(400 if isinstance(exc, ValueError) else 409, str(exc))
    return {"book": _with_job(book)}


# ─────────────────────────── generación (TTS) ───────────────────────────
@app.post("/api/books/{book_id}/synthesize")
def synthesize(book_id: str, payload: dict | None = None):
    payload = payload or {}
    book = db.q1("SELECT * FROM books WHERE id=?", (book_id,))
    if not book:
        raise HTTPException(404, "Libro no encontrado")
    voice_key = payload.get("voice_key") or library.effective_voice(book)
    chapters = payload.get("chapters")
    if chapters is not None:
        if not isinstance(chapters, list):
            raise HTTPException(400, "Lista de capítulos inválida")
        try:
            chapters = [int(c) for c in chapters]
        except Exception:
            raise HTTPException(400, "Lista de capítulos inválida")
    force = bool(payload.get("force", False))
    try:
        job = tts.manager.enqueue(book_id, voice_key, chapters=chapters, force=force)
    except KeyError as exc:
        raise HTTPException(404, str(exc))
    except RuntimeError as exc:
        raise HTTPException(409, str(exc))
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    # recordar la voz elegida para el libro
    db.x("UPDATE books SET voice_key=?, updated_at=? WHERE id=?", (voice_key, db.now_iso(), book_id))
    return {"job": job.public()}


@app.get("/api/jobs")
def jobs_list(book_id: str | None = None):
    jobs = tts.manager.list_jobs(book_id)
    return {"jobs": jobs, "active": [j for j in jobs if j["status"] in ("queued", "running")]}


@app.get("/api/jobs/{job_id}")
def job_detail(job_id: str):
    job = tts.manager.get(job_id)
    if not job:
        raise HTTPException(404, "Trabajo no encontrado")
    return {"job": job.public()}


@app.post("/api/jobs/{job_id}/cancel")
def job_cancel(job_id: str):
    job = tts.manager.get(job_id)
    if not job:
        raise HTTPException(404, "Trabajo no encontrado")
    ok = tts.manager.cancel(job_id)
    return {"ok": ok, "job": job.public()}


# ─────────────────────────── exportaciones ───────────────────────────
@app.get("/api/books/{book_id}/export/{fmt}")
def book_export(book_id: str, fmt: str, voice: str | None = None):
    fmt = fmt.lower()
    if fmt not in EXPORT_FORMATS:
        raise HTTPException(400, "Formato no soportado")
    book = db.q1("SELECT * FROM books WHERE id=?", (book_id,))
    if not book:
        raise HTTPException(404, "Libro no encontrado")
    voice_key = library.effective_voice(book, voice)
    config.EXPORT_DIR.mkdir(parents=True, exist_ok=True)
    try:
        if fmt == "m4b":
            path, filename = exports.export_m4b(book_id, voice_key, config.EXPORT_DIR)
            media = "audio/mp4"
        elif fmt == "mp3":
            path, filename = exports.export_mp3_zip(book_id, voice_key, config.EXPORT_DIR)
            media = "application/zip"
        elif fmt == "opus":
            path, filename = exports.export_opus(book_id, voice_key, config.EXPORT_DIR)
            media = "audio/ogg"
        elif fmt in ("srt", "vtt"):
            path, filename = exports.export_subtitles(book_id, voice_key, fmt, config.EXPORT_DIR)
            media = "application/x-subrip; charset=utf-8" if fmt == "srt" else "text/vtt; charset=utf-8"
        else:
            path, filename = exports.export_sync_json(book_id, voice_key, config.EXPORT_DIR)
            media = "application/json"
    except exports.ExportError as exc:
        raise HTTPException(409, str(exc))
    except Exception as exc:
        raise HTTPException(500, f"No se pudo exportar: {exc}")
    workdir = str(path.parent)

    def _cleanup() -> None:
        shutil.rmtree(workdir, ignore_errors=True)

    return FileResponse(path, media_type=media, filename=filename, background=BackgroundTask(_cleanup))


# ─────────────────────────── ajustes y almacenamiento ───────────────────────────
@app.get("/api/settings")
def settings_get():
    return {
        "default_voice": tts.default_voice_key(),
        "global_replacements": db.get_setting("global_replacements", []) or [],
        "auto_split_chars": config.AUTO_CHAPTER_CHARS,
    }


@app.put("/api/settings")
def settings_put(payload: dict):
    if "default_voice" in payload and payload["default_voice"]:
        keys = {v["key"] for v in tts.list_voices()}
        if payload["default_voice"] not in keys:
            raise HTTPException(400, "Voz no disponible")
        db.set_setting("default_voice", payload["default_voice"])
    if "global_replacements" in payload:
        reps = library._sanitize_replacements(payload["global_replacements"])
        db.set_setting("global_replacements", reps)
    return settings_get()


@app.get("/api/storage")
def storage_get():
    return library.storage_info()


@app.post("/api/books/{book_id}/audio/delete")
def audio_delete(book_id: str, payload: dict | None = None):
    payload = payload or {}
    try:
        info = library.delete_audio(book_id, payload.get("voice_key") or None)
    except KeyError:
        raise HTTPException(404, "Libro no encontrado")
    except RuntimeError as exc:
        raise HTTPException(409, str(exc))
    return info


@app.post("/api/storage/cleanup")
def storage_cleanup():
    return library.cleanup_temp()


# ─────────────────────────── PWA / frontend ───────────────────────────
app.mount("/static", StaticFiles(directory=str(config.WEB_DIR)), name="static")


def _web_file(name: str) -> Path:
    return config.WEB_DIR / name


@app.get("/")
def index():
    return FileResponse(_web_file("index.html"), media_type="text/html; charset=utf-8",
                        headers={"Cache-Control": "no-cache"})


@app.get("/sw.js")
def service_worker():
    return FileResponse(_web_file("sw.js"), media_type="application/javascript; charset=utf-8",
                        headers={"Cache-Control": "no-cache", "Service-Worker-Allowed": "/"})


@app.get("/manifest.webmanifest")
def manifest():
    return FileResponse(_web_file("manifest.webmanifest"), media_type="application/manifest+json; charset=utf-8")


@app.get("/favicon.ico")
def favicon():
    p = _web_file("icons/icon-192.png")
    if p.exists():
        return FileResponse(p, media_type="image/png")
    return Response(status_code=204)


@app.get("/apple-touch-icon.png")
def apple_icon():
    p = _web_file("icons/apple-touch-icon.png")
    if p.exists():
        return FileResponse(p, media_type="image/png")
    return Response(status_code=204)
