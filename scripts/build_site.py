#!/usr/bin/env python3
"""Genera el sitio público y estático de ReadFlow en docs/ (listo para GitHub Pages).

Uso:
    .venv/bin/python scripts/build_site.py
    .venv/bin/python scripts/build_site.py --site-url https://usuario.github.io/audiolibro/
    .venv/bin/python scripts/build_site.py --reuse-exports /ruta/con/out.{m4b,mp3,opus,srt,vtt,json} \\
        --reuse-preview /ruta/preview.wav

El resultado en docs/ contiene la interfaz estática de scripts/site/, el audio por
capítulos de «La metamorfosis», la portada, la vista previa de voz, las seis
exportaciones del libro elegido y los JSON ligeros que consume la aplicación.
"""
from __future__ import annotations

import argparse
import html as html_lib
import json
import shutil
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import config, db, exports, library, tts  # noqa: E402

SITE_DIR = ROOT / "scripts" / "site"

DEFAULT_SITE_URL = "https://jhonmaix23-stack.github.io/audiolibro/"
DEFAULT_REPO_URL = "https://github.com/jhonmaix23-stack/audiolibro"

EXPORT_SPECS = [
    # fmt, fixed output name, extension used by app.exports.export_filename, content-type
    ("m4b", "export-m4b.m4b", "m4b", "audio/mp4"),
    ("mp3", "export-mp3.zip", "MP3.zip", "application/zip"),
    ("opus", "export-opus.opus", "opus", "audio/ogg"),
    ("srt", "export-srt.srt", "srt", "application/x-subrip; charset=utf-8"),
    ("vtt", "export-vtt.vtt", "vtt", "text/vtt; charset=utf-8"),
    ("json", "export.json", "sync.json", "application/json; charset=utf-8"),
]


def log(msg: str) -> None:
    print(msg, flush=True)


def dump_json(path: Path, data, *, pretty: bool = False) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    if pretty:
        text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    else:
        text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    path.write_text(text, encoding="utf-8")
    return path.stat().st_size


def zero_progress() -> dict:
    return {
        "chapter_idx": 0,
        "position_ms": 0,
        "chapter_duration_ms": 0,
        "current_ms": 0,
        "total_ms": 0,
        "remaining_ms": 0,
        "percent": 0.0,
        "finished": False,
        "updated_at": "",
    }


def dir_size(path: Path) -> int:
    if not path.exists():
        return 0
    if path.is_file():
        return path.stat().st_size
    return sum(p.stat().st_size for p in path.rglob("*") if p.is_file())


def pick_book(book_id: str | None) -> dict:
    books = library.list_books()
    if not books:
        raise SystemExit("La biblioteca está vacía: importa y narra un libro antes de generar el sitio.")
    if book_id:
        for b in books:
            if b["id"] == book_id:
                return b
        raise SystemExit(f"No existe el libro con id {book_id!r} en la biblioteca.")
    done = [b for b in books if b.get("all_done") and b.get("has_audio")]
    if done:
        return done[0]
    with_audio = [b for b in books if b.get("has_audio")]
    if with_audio:
        raise SystemExit("Hay libros con audio parcial. Termina de narrar uno completo antes de generar el sitio.")
    raise SystemExit("No hay ningún libro narrado en la biblioteca. Genera el audio primero.")


def build_export(book_row: dict, voice_key: str, fmt: str, ext: str, out_file: Path, reuse_dir: Path | None) -> tuple[str, int]:
    """Copia una exportación reutilizada o la genera con app.exports. Devuelve (nombre_final, bytes)."""
    out_file.parent.mkdir(parents=True, exist_ok=True)
    filename = exports.export_filename(book_row, ext)

    cached = (reuse_dir / f"out.{fmt}") if reuse_dir else None
    if cached and cached.exists() and cached.stat().st_size > 0:
        shutil.copyfile(cached, out_file)
        return filename, out_file.stat().st_size

    config.EXPORT_DIR.mkdir(parents=True, exist_ok=True)
    if fmt == "m4b":
        src, filename = exports.export_m4b(book_row["id"], voice_key, config.EXPORT_DIR)
    elif fmt == "mp3":
        src, filename = exports.export_mp3_zip(book_row["id"], voice_key, config.EXPORT_DIR)
    elif fmt == "opus":
        src, filename = exports.export_opus(book_row["id"], voice_key, config.EXPORT_DIR)
    elif fmt in ("srt", "vtt"):
        src, filename = exports.export_subtitles(book_row["id"], voice_key, fmt, config.EXPORT_DIR)
    elif fmt == "json":
        src, filename = exports.export_sync_json(book_row["id"], voice_key, config.EXPORT_DIR)
    else:
        raise SystemExit(f"Formato de exportación desconocido: {fmt}")
    shutil.copyfile(src, out_file)
    shutil.rmtree(src.parent, ignore_errors=True)
    return filename, out_file.stat().st_size


def build_index_html(site_url: str | None, repo_url: str | None) -> str:
    html = (SITE_DIR / "index.html").read_text(encoding="utf-8")
    if "<!-- SITE_META -->" not in html:
        raise SystemExit("No se encontró el marcador <!-- SITE_META --> en scripts/site/index.html")

    extra_meta = []
    if repo_url:
        cleaned = repo_url.strip()
        extra_meta.append(f'  <meta name="readflow-repo" content="{html_lib.escape(cleaned, quote=True)}">')
    if site_url:
        site = site_url.strip().rstrip("/") + "/"
        og_title = "ReadFlow · Audiolibros y lectura"
        og_desc = (
            "Escucha La metamorfosis con voz neuronal, karaoke palabra a palabra y descargas. "
            "Sube tus PDF, EPUB, TXT, MD o HTML y léelos con la voz de tu dispositivo."
        )
        extra_meta += [
            '  <meta property="og:type" content="website">',
            '  <meta property="og:locale" content="es_ES">',
            f'  <meta property="og:title" content="{html_lib.escape(og_title, quote=True)}">',
            f'  <meta property="og:description" content="{html_lib.escape(og_desc, quote=True)}">',
            f'  <meta property="og:url" content="{html_lib.escape(site, quote=True)}">',
            f'  <meta property="og:image" content="{html_lib.escape(site + "data/cover.jpg", quote=True)}">',
            '  <meta name="twitter:card" content="summary_large_image">',
        ]
    html = html.replace("<!-- SITE_META -->", "\n".join(extra_meta), 1)
    return html


def check_public_text(out_dir: Path) -> None:
    """Evita que la palabra prohibida vuelva a colarse en la interfaz o los datos ligeros."""
    exts = {".html", ".css", ".js", ".json", ".webmanifest", ".txt", ".svg"}
    offenders: list[str] = []
    for path in out_dir.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in exts:
            continue
        rel = path.relative_to(out_dir).as_posix()
        if rel == "data/content.json" or rel.startswith("data/exports/"):
            continue
        # PDF.js incluye la subcadena en su código minificado; no es texto de interfaz.
        if rel.startswith("static/vendor/"):
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        if "de" + "mo" in text.lower():
            offenders.append(rel)
    if offenders:
        raise SystemExit("Aviso: la palabra prohibida aparece en: " + ", ".join(sorted(offenders)))


def main() -> None:
    parser = argparse.ArgumentParser(description="Genera el sitio estático de ReadFlow en docs/.")
    parser.add_argument("--book-id", help="Id del libro a incluir (por defecto, el primer libro con audio completo).")
    parser.add_argument("--voice", help="Clave de voz a incluir (por defecto, la voz del libro).")
    parser.add_argument("--out", default=str(ROOT / "docs"), help="Carpeta de salida (por defecto docs/).")
    parser.add_argument("--site-url", default=DEFAULT_SITE_URL, help="URL pública final (añade Open Graph).")
    parser.add_argument("--repo-url", default=DEFAULT_REPO_URL, help="URL del repositorio (enlace en Acerca de).")
    parser.add_argument("--reuse-exports", help="Carpeta con out.m4b, out.mp3, out.opus, out.srt, out.vtt y out.json ya generados.")
    parser.add_argument("--reuse-preview", help="WAV ya generado para la vista previa de voz (evita volver a sintetizarla).")
    args = parser.parse_args()

    t0 = time.time()
    out_dir = Path(args.out).resolve()
    if out_dir == ROOT or out_dir == Path("/") or out_dir == Path.home() or out_dir == SITE_DIR:
        raise SystemExit(f"Salida no permitida: {out_dir}")
    reuse_dir = Path(args.reuse_exports).resolve() if args.reuse_exports else None

    book_payload = pick_book(args.book_id)
    book_id = book_payload["id"]
    row = db.q1("SELECT * FROM books WHERE id=?", (book_id,))
    if not row:
        raise SystemExit(f"Libro {book_id} no encontrado en la base de datos.")
    voice_key = args.voice or book_payload.get("voice_key") or row.get("voice_key") or tts.default_voice_key()
    all_voices = tts.list_voices()
    voice_obj = next((v for v in all_voices if v["key"] == voice_key), None)
    if not voice_obj:
        raise SystemExit(f"La voz {voice_key!r} no está instalada. Voces disponibles: {[v['key'] for v in all_voices]}")

    log(f"▸ Libro: {book_payload['title']} ({book_id}) · voz: {voice_key}")
    full_content = library.get_content(book_id, voice_key)
    chapters = full_content.get("chapters") or []
    if not chapters:
        raise SystemExit("El libro no tiene capítulos.")
    missing_audio = [c["idx"] for c in chapters if not c.get("audio_url") or c.get("status") != "done"]
    if missing_audio:
        raise SystemExit(f"Faltan capítulos por narrar con la voz {voice_key}: {missing_audio}. El sitio necesita el libro completo.")

    # ── Limpiar y preparar docs/ ──────────────────────────────────────────
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True)
    (out_dir / "data" / "audio").mkdir(parents=True)
    (out_dir / "data" / "exports").mkdir(parents=True)

    # ── Interfaz estática (scripts/site → docs/) ──────────────────────────
    shutil.copytree(SITE_DIR, out_dir, dirs_exist_ok=True)
    (out_dir / "index.html").write_text(build_index_html(args.site_url, args.repo_url), encoding="utf-8")
    (out_dir / ".nojekyll").write_text("", encoding="utf-8")
    log(f"  Interfaz: scripts/site → docs/ · {len(list((out_dir / 'static').rglob('*')))} archivos en static/")

    # ── Portada ───────────────────────────────────────────────────────────
    cover_src = None
    if row.get("cover_path"):
        candidate = config.BOOKS_DIR / book_id / row["cover_path"]
        if candidate.exists():
            cover_src = candidate
    cover_dst = out_dir / "data" / "cover.jpg"
    if cover_src:
        shutil.copyfile(cover_src, cover_dst)
    else:
        log("  (aviso: el libro no tiene portada; se usará la portada tipográfica de la interfaz)")

    # ── Audio por capítulos ───────────────────────────────────────────────
    audio_total = 0
    for ch in chapters:
        idx = int(ch["idx"])
        src = config.chapter_audio_path(book_id, voice_key, idx)
        if not src.exists():
            raise SystemExit(f"No se encontró el audio del capítulo {idx}: {src}")
        dst = out_dir / "data" / "audio" / f"ch_{idx:04d}.m4a"
        shutil.copyfile(src, dst)
        audio_total += dst.stat().st_size
        ch["audio_url"] = f"data/audio/ch_{idx:04d}.m4a"
        ch["status"] = "done"
        ch["progress"] = 1.0
    log(f"  Audio: {len(chapters)} capítulos · {audio_total / 1024 / 1024:.1f} MB")

    # ── content.json ──────────────────────────────────────────────────────
    content = dict(full_content)
    content["cover_url"] = "data/cover.jpg" if cover_src else None
    content["progress"] = zero_progress()
    content["replacements"] = []
    content["active_job"] = None
    content["chapters"] = chapters
    content_size = dump_json(out_dir / "data" / "content.json", content)

    # ── library.json ──────────────────────────────────────────────────────
    lib_book = dict(book_payload)
    lib_book["cover_url"] = "data/cover.jpg" if cover_src else None
    lib_book["progress"] = zero_progress()
    lib_book["replacements"] = []
    lib_book["active_job"] = None
    lib_book.pop("chapters", None)
    dump_json(out_dir / "data" / "library.json", {"books": [lib_book]})

    # ── voices / settings ─────────────────────────────────────────────────
    dump_json(out_dir / "data" / "voices.json", {"voices": [voice_obj], "default_voice": voice_key})
    dump_json(out_dir / "data" / "settings.json", {
        "default_voice": voice_key,
        "global_replacements": [],
        "auto_split_chars": config.AUTO_CHAPTER_CHARS,
    })

    # ── Vista previa de voz (WAV estático) ────────────────────────────────
    reuse_preview = Path(args.reuse_preview).resolve() if args.reuse_preview else None
    try:
        if reuse_preview and reuse_preview.exists() and reuse_preview.stat().st_size > 0:
            shutil.copyfile(reuse_preview, out_dir / "data" / "preview.wav")
            log(f"  Vista previa de voz: reutilizada {reuse_preview.name} → data/preview.wav ({reuse_preview.stat().st_size} B)")
        else:
            preview_src = tts.preview_voice(voice_key)
            shutil.copyfile(preview_src, out_dir / "data" / "preview.wav")
            log(f"  Vista previa de voz: {preview_src.name} → data/preview.wav ({preview_src.stat().st_size} B)")
    except Exception as exc:  # pragma: no cover - solo es una salvaguarda
        log(f"  (aviso: no se pudo generar la vista previa de voz: {exc})")

    # ── Exportaciones estáticas ───────────────────────────────────────────
    export_manifest: dict[str, dict] = {}
    for fmt, fixed_name, ext, content_type in EXPORT_SPECS:
        out_file = out_dir / "data" / "exports" / fixed_name
        log(f"  Exportación {fmt.upper()}…")
        filename, size = build_export(row, voice_key, fmt, ext, out_file, reuse_dir)
        export_manifest[fmt] = {
            "file": f"exports/{fixed_name}",
            "filename": filename,
            "content_type": content_type,
            "bytes": size,
        }
        log(f"    → {fixed_name} · {filename} · {size / 1024 / 1024:.1f} MB")
    dump_json(out_dir / "data" / "exports.json", export_manifest, pretty=True)

    # ── storage.json (cifras del sitio publicado) ─────────────────────────
    exports_total = sum(p.stat().st_size for p in (out_dir / "data" / "exports").iterdir() if p.is_file())
    preview_size = (out_dir / "data" / "preview.wav").stat().st_size if (out_dir / "data" / "preview.wav").exists() else 0
    text_total = dir_size(out_dir / "data") - audio_total - exports_total
    app_total = audio_total + exports_total + text_total
    book_text = ((cover_dst.stat().st_size if cover_dst.exists() else 0) + content_size + preview_size)
    dump_json(out_dir / "data" / "storage.json", {
        "mode": "static",
        "disk_total": 0, "disk_free": 0, "disk_used": 0,
        "models_bytes": 0, "text_bytes": text_total, "audio_bytes": audio_total,
        "cache_bytes": 0, "exports_bytes": exports_total, "previews_bytes": preview_size,
        "app_bytes": app_total,
        "books": [{
            "book_id": book_id,
            "title": book_payload["title"],
            "author": book_payload.get("author") or "",
            "text_bytes": book_text,
            "audio_bytes": audio_total,
            "selected_voice": voice_key,
            "voices": [{
                "voice_key": voice_key, "bytes": audio_total,
                "done_chapters": len(chapters), "total_chapters": len(chapters),
            }],
        }],
    })

    check_public_text(out_dir)

    total_bytes = dir_size(out_dir)
    log("")
    log(f"✓ Sitio generado en {out_dir}")
    log(f"  Peso total: {total_bytes / 1024 / 1024:.1f} MB")
    log(f"  audio={audio_total / 1024 / 1024:.1f} MB · exports={exports_total / 1024 / 1024:.1f} MB · resto={text_total / 1024 / 1024:.2f} MB")
    log(f"  Tiempo: {time.time() - t0:.1f} s")


if __name__ == "__main__":
    main()
