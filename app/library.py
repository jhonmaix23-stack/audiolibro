"""Gestión de la biblioteca: importación, metadatos, contenido, progreso y almacenamiento."""
from __future__ import annotations

import io
import json
import re
import shutil
import uuid
from pathlib import Path
from urllib.parse import quote

from . import config, db
from .parsers import BookImportError, parse_book_file
from .textutil import sentence_case_es, split_sentences, title_from_filename
from . import tts

PLACEHOLDER_TITLE_RE = re.compile(r"^(parte|cap[ií]tulo|secci[oó]n)\s+\d+$", re.I)


def is_placeholder_title(title: str) -> bool:
    t = (title or "").strip()
    return bool(PLACEHOLDER_TITLE_RE.match(t)) or t.lower() in (
        "texto completo", "contenido", "inicio", "sin título", "sin titulo", "",
    )


# ─────────────────────────── Portadas ───────────────────────────
def _normalize_cover(data: bytes | None) -> bytes | None:
    if not data:
        return None
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(data))
        im.load()
        if im.mode in ("RGBA", "LA", "P"):
            rgba = im.convert("RGBA")
            bg = Image.new("RGB", rgba.size, (246, 242, 233))
            bg.paste(rgba, mask=rgba.split()[-1])
            im = bg
        elif im.mode != "RGB":
            im = im.convert("RGB")
        im.thumbnail((900, 1200), Image.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=86, optimize=True)
        return buf.getvalue()
    except Exception:
        if data[:3] == b"\xff\xd8\xff":
            return data
        if data[:8] == b"\x89PNG\r\n\x1a\n":
            return data
        return None


def cover_path(book: dict) -> Path | None:
    if not book.get("cover_path"):
        return None
    p = config.BOOKS_DIR / book["id"] / book["cover_path"]
    return p if p.exists() else None


# ─────────────────────────── Importación ───────────────────────────
def import_book_from_path(src_path: Path, filename: str | None = None,
                          title_override: str | None = None, author_override: str | None = None) -> str:
    src_path = Path(src_path)
    if not src_path.exists() or not src_path.is_file():
        raise BookImportError("Archivo no encontrado")
    filename = filename or src_path.name
    if src_path.stat().st_size > 300 * 1024 * 1024:
        raise BookImportError("El archivo supera los 300 MB permitidos")
    parsed = parse_book_file(src_path, filename)

    book_id = uuid.uuid4().hex[:10]
    bdir = config.BOOKS_DIR / book_id
    bdir.mkdir(parents=True, exist_ok=True)
    try:
        ext = Path(filename).suffix.lower().lstrip(".") or parsed["source_type"]
        ext = re.sub(r"[^a-z0-9]", "", ext) or "bin"
        shutil.copyfile(src_path, bdir / f"source.{ext}")

        cover_rel = ""
        cv = _normalize_cover(parsed.get("cover"))
        if cv:
            name = "cover.jpg"
            (bdir / name).write_bytes(cv)
            cover_rel = name

        title = (title_override or parsed.get("title") or title_from_filename(filename)).strip()
        author = (author_override if author_override is not None else parsed.get("author") or "").strip()
        language = (parsed.get("language") or "es").strip() or "es"
        description = (parsed.get("description") or "").strip()
        now = db.now_iso()
        voice = tts.default_voice_key()

        with db.db() as con:
            con.execute(
                "INSERT INTO books(id, title, author, language, description, source_type, source_filename, cover_path, voice_key, created_at, updated_at) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (book_id, title, author, language, description, parsed.get("source_type") or ext,
                 filename, cover_rel, voice, now, now),
            )
            sid = 0
            for idx, ch in enumerate(parsed["chapters"]):
                ch_title = (ch.get("title") or "").strip() or (f"Parte {idx + 1}" if len(parsed["chapters"]) > 1 else "Texto completo")
                char_count = sum(len(p) for p in ch["paragraphs"])
                con.execute("INSERT INTO chapters(book_id, idx, title, char_count) VALUES(?,?,?,?)",
                            (book_id, idx, ch_title, char_count))
                if not is_placeholder_title(ch_title):
                    con.execute(
                        "INSERT INTO sentences(book_id, sid, chapter_idx, para_idx, kind, text) VALUES(?,?,?,?,?,?)",
                        (book_id, sid, idx, -1, "heading", ch_title),
                    )
                    sid += 1
                pidx_out = 0
                wrote_any = False
                for par in ch["paragraphs"]:
                    sents = [s for s in split_sentences(par) if s.strip()]
                    if not sents:
                        continue
                    for s in sents:
                        con.execute(
                            "INSERT INTO sentences(book_id, sid, chapter_idx, para_idx, kind, text) VALUES(?,?,?,?,?,?)",
                            (book_id, sid, idx, pidx_out, "text", s),
                        )
                        sid += 1
                    pidx_out += 1
                    wrote_any = True
                if not wrote_any and not is_placeholder_title(ch_title):
                    # capítulo con solo título: dejar algo de texto para poder narrar
                    con.execute(
                        "INSERT INTO sentences(book_id, sid, chapter_idx, para_idx, kind, text) VALUES(?,?,?,?,?,?)",
                        (book_id, sid, idx, 0, "text", ch_title),
                    )
                    sid += 1
    except Exception:
        shutil.rmtree(bdir, ignore_errors=True)
        raise
    return book_id


# ─────────────────────────── Consultas ───────────────────────────
def effective_voice(book: dict, voice_key: str | None = None) -> str:
    keys = {v["key"] for v in tts.list_voices()}
    if voice_key and voice_key in keys:
        return voice_key
    if book.get("voice_key") in keys:
        return book["voice_key"]
    d = tts.default_voice_key()
    return d if d in keys else next(iter(keys), "")


def _progress_snapshot(book: dict, chapters: list[dict], audio: dict[int, dict], voice: str) -> dict:
    total_ms = 0
    cur_ms = 0
    all_done = bool(chapters)
    cur_idx = int(book.get("current_chapter") or 0)
    last_idx = chapters[-1]["idx"] if chapters else 0
    if cur_idx not in {c["idx"] for c in chapters}:
        cur_idx = chapters[0]["idx"] if chapters else 0
    for ch in chapters:
        a = audio.get(ch["idx"]) or {}
        done = a.get("status") == "done" and config.chapter_audio_path(book["id"], voice, ch["idx"]).exists()
        d = int(a.get("duration_ms") or 0) if done else 0
        if not done:
            all_done = False
        total_ms += d
        if ch["idx"] < cur_idx:
            cur_ms += d
    cur_audio = audio.get(cur_idx) or {}
    cur_done = cur_audio.get("status") == "done" and config.chapter_audio_path(book["id"], voice, cur_idx).exists()
    cur_dur = int(cur_audio.get("duration_ms") or 0) if cur_done else 0
    pos = max(0, int(book.get("position_ms") or 0))
    pos = min(pos, cur_dur) if cur_dur else 0
    cur_ms += pos
    percent = (cur_ms / total_ms * 100.0) if total_ms > 0 else 0.0
    percent = max(0.0, min(100.0, percent))
    finished = bool(all_done and total_ms > 0 and cur_idx == last_idx and cur_dur > 0 and pos >= cur_dur - 1500)
    if finished:
        percent = 100.0
    return {
        "chapter_idx": cur_idx, "position_ms": pos, "chapter_duration_ms": cur_dur,
        "current_ms": int(cur_ms), "total_ms": int(total_ms), "remaining_ms": int(max(0, total_ms - cur_ms)),
        "percent": round(percent, 1), "finished": finished, "updated_at": book.get("progress_updated_at") or "",
    }


def _book_payload(book: dict, voice_key: str | None = None) -> dict:
    book_id = book["id"]
    chapters = db.q("SELECT idx, title, char_count FROM chapters WHERE book_id=? ORDER BY idx", (book_id,))
    voice = effective_voice(book, voice_key)
    audio = db.chapter_rows(book_id, voice)
    progress = _progress_snapshot(book, chapters, audio, voice)
    done_count = sum(
        1 for ch in chapters
        if (audio.get(ch["idx"]) or {}).get("status") == "done"
        and config.chapter_audio_path(book_id, voice, ch["idx"]).exists()
    )
    total_chars = sum(int(c.get("char_count") or 0) for c in chapters)
    has_cover = bool(book.get("cover_path")) and (config.BOOKS_DIR / book_id / book["cover_path"]).exists()
    return {
        "id": book_id, "title": book["title"], "author": book.get("author") or "",
        "language": book.get("language") or "es", "description": book.get("description") or "",
        "source_type": book.get("source_type") or "", "source_filename": book.get("source_filename") or "",
        "cover_url": f"/api/books/{book_id}/cover?v={quote(str(book.get('updated_at') or ''))}" if has_cover else None,
        "created_at": book["created_at"], "updated_at": book["updated_at"],
        "voice_key": voice, "chapter_count": len(chapters), "done_chapters": done_count,
        "has_audio": done_count > 0, "all_done": bool(chapters) and done_count == len(chapters),
        "duration_ms": int(progress["total_ms"]), "total_chars": total_chars,
        "progress": progress, "replacements": json.loads(book.get("replacements_json") or "[]"),
    }


def list_books() -> list[dict]:
    books = db.q("SELECT * FROM books ORDER BY updated_at DESC, created_at DESC")
    return [_book_payload(b) for b in books]


def get_book(book_id: str, voice_key: str | None = None) -> dict:
    book = db.q1("SELECT * FROM books WHERE id=?", (book_id,))
    if not book:
        raise KeyError("Libro no encontrado")
    payload = _book_payload(book, voice_key)
    payload["chapters"] = db.q("SELECT idx, title, char_count FROM chapters WHERE book_id=? ORDER BY idx", (book_id,))
    return payload


def update_book(book_id: str, data: dict) -> dict:
    book = db.q1("SELECT * FROM books WHERE id=?", (book_id,))
    if not book:
        raise KeyError("Libro no encontrado")
    fields, params = [], []
    if "title" in data and data["title"] is not None:
        title = str(data["title"]).strip()
        if not title:
            raise ValueError("El título no puede estar vacío")
        fields.append("title=?"); params.append(title[:300])
    if "author" in data and data["author"] is not None:
        fields.append("author=?"); params.append(str(data["author"]).strip()[:200])
    if "description" in data and data["description"] is not None:
        fields.append("description=?"); params.append(str(data["description"]).strip()[:2000])
    if "language" in data and data["language"] is not None:
        fields.append("language=?"); params.append(str(data["language"]).strip()[:10] or "es")
    if "voice_key" in data and data["voice_key"]:
        keys = {v["key"] for v in tts.list_voices()}
        if data["voice_key"] not in keys:
            raise ValueError("Voz no disponible")
        fields.append("voice_key=?"); params.append(data["voice_key"])
    if "replacements" in data and data["replacements"] is not None:
        reps = _sanitize_replacements(data["replacements"])
        fields.append("replacements_json=?"); params.append(json.dumps(reps, ensure_ascii=False))
    if fields:
        fields.append("updated_at=?"); params.append(db.now_iso())
        params.append(book_id)
        db.x(f"UPDATE books SET {', '.join(fields)} WHERE id=?", params)
    return get_book(book_id)


def _sanitize_replacements(reps) -> list[dict]:
    out = []
    if not isinstance(reps, list):
        return out
    for r in reps:
        if not isinstance(r, dict):
            continue
        src = str(r.get("from") or "").strip()
        dst = str(r.get("to") or "").strip()
        if src:
            out.append({"from": src[:80], "to": dst[:120]})
    return out[:500]


def delete_book(book_id: str) -> None:
    book = db.q1("SELECT id FROM books WHERE id=?", (book_id,))
    if not book:
        raise KeyError("Libro no encontrado")
    if tts.manager.active_for_book(book_id):
        raise RuntimeError("No se puede borrar mientras se está generando el audio")
    with db.db() as con:
        for table in ("sentences", "chapters", "chapter_audio", "bookmarks"):
            con.execute(f"DELETE FROM {table} WHERE book_id=?", (book_id,))
        con.execute("DELETE FROM books WHERE id=?", (book_id,))
    for d in (config.BOOKS_DIR / book_id, config.AUDIO_DIR / book_id, config.CACHE_DIR / book_id):
        shutil.rmtree(d, ignore_errors=True)


def update_progress(book_id: str, chapter_idx: int, offset_ms: int) -> dict:
    book = db.q1("SELECT * FROM books WHERE id=?", (book_id,))
    if not book:
        raise KeyError("Libro no encontrado")
    ch = db.q1("SELECT idx FROM chapters WHERE book_id=? AND idx=?", (book_id, chapter_idx))
    if not ch:
        raise ValueError("Capítulo inexistente")
    offset_ms = max(0, int(offset_ms))
    db.x("UPDATE books SET current_chapter=?, position_ms=?, progress_updated_at=? WHERE id=?",
         (chapter_idx, offset_ms, db.now_iso(), book_id))
    return _book_payload(db.q1("SELECT * FROM books WHERE id=?", (book_id,)))


def reset_progress(book_id: str) -> dict:
    db.x("UPDATE books SET current_chapter=0, position_ms=0, progress_updated_at=? WHERE id=?", (db.now_iso(), book_id))
    return get_book(book_id)


# ─────────────────────────── Contenido con sincronización ───────────────────────────
def get_content(book_id: str, voice_key: str | None = None) -> dict:
    book = db.q1("SELECT * FROM books WHERE id=?", (book_id,))
    if not book:
        raise KeyError("Libro no encontrado")
    voice = effective_voice(book, voice_key)
    chapters = db.q("SELECT idx, title FROM chapters WHERE book_id=? ORDER BY idx", (book_id,))
    audio = db.chapter_rows(book_id, voice)
    sents = db.q("SELECT sid, chapter_idx, para_idx, kind, text FROM sentences WHERE book_id=? ORDER BY sid", (book_id,))
    by_chapter: dict[int, list[dict]] = {}
    for s in sents:
        by_chapter.setdefault(s["chapter_idx"], []).append(s)

    out_chapters = []
    cum = 0
    all_prev_done = True
    total_done_ms = 0
    for ch in chapters:
        idx = ch["idx"]
        a = audio.get(idx) or {}
        path = config.chapter_audio_path(book_id, voice, idx)
        done = a.get("status") == "done" and path.exists()
        timings: dict[int, dict] = {}
        if done:
            try:
                timings = {int(t["sid"]): t for t in json.loads(a.get("timings_json") or "[]")}
            except Exception:
                timings = {}
        heading = None
        paragraphs: list[dict] = []
        cur_para = None
        for s in by_chapter.get(idx, []):
            t = timings.get(s["sid"])
            if s["kind"] == "heading":
                heading = {
                    "sid": s["sid"], "text": s["text"],
                    "start_ms": t["start_ms"] if t else None, "end_ms": t["end_ms"] if t else None,
                }
                continue
            if s["para_idx"] != cur_para:
                cur_para = s["para_idx"]
                paragraphs.append({"sentences": []})
            item = {"sid": s["sid"], "text": s["text"], "start_ms": None, "end_ms": None, "words": None, "aligned": False}
            if t:
                item["start_ms"] = int(t.get("start_ms") or 0)
                item["end_ms"] = int(t.get("end_ms") or 0)
                item["words"] = t.get("words")
                item["aligned"] = bool(t.get("aligned"))
            paragraphs[-1]["sentences"].append(item)
        dur = int(a.get("duration_ms") or 0) if done else 0
        out_chapters.append({
            "idx": idx, "title": ch["title"],
            "status": "done" if done else "pending",
            "progress": 1.0 if done else float(a.get("progress") or 0.0),
            "duration_ms": dur,
            "audio_url": f"/api/books/{book_id}/chapters/{idx}/audio?voice={quote(voice)}&v={quote(str(a.get('updated_at') or ''))}" if done else None,
            "book_start_ms": cum if (done and all_prev_done) else None,
            "heading": heading, "paragraphs": paragraphs,
        })
        if done:
            cum += dur
            total_done_ms += dur
        else:
            all_prev_done = False

    payload = _book_payload(book, voice)
    payload["chapters"] = out_chapters
    payload["total_duration_ms"] = total_done_ms
    return payload


# ─────────────────────────── Edición de capítulos ───────────────────────────
def _invalidate_book_audio(book_id: str) -> None:
    shutil.rmtree(config.AUDIO_DIR / book_id, ignore_errors=True)
    shutil.rmtree(config.CACHE_DIR / book_id, ignore_errors=True)
    db.x("DELETE FROM chapter_audio WHERE book_id=?", (book_id,))


def _invalidate_chapter_audio(book_id: str, chapter_idx: int) -> None:
    rows = db.q("SELECT DISTINCT voice_key FROM chapter_audio WHERE book_id=? AND chapter_idx=?", (book_id, chapter_idx))
    for r in rows:
        shutil.rmtree(config.book_cache_dir(book_id, r["voice_key"]) / f"ch_{chapter_idx:04d}", ignore_errors=True)
        config.chapter_audio_path(book_id, r["voice_key"], chapter_idx).unlink(missing_ok=True)
    db.x("DELETE FROM chapter_audio WHERE book_id=? AND chapter_idx=?", (book_id, chapter_idx))


def rename_chapter(book_id: str, chapter_idx: int, new_title: str) -> dict:
    title = (new_title or "").strip()
    if not title:
        raise ValueError("El título no puede estar vacío")
    ch = db.q1("SELECT * FROM chapters WHERE book_id=? AND idx=?", (book_id, chapter_idx))
    if not ch:
        raise KeyError("Capítulo no encontrado")
    if tts.manager.active_for_book(book_id):
        raise RuntimeError("No se puede editar mientras se genera el audio")
    with db.db() as con:
        con.execute("UPDATE chapters SET title=? WHERE book_id=? AND idx=?", (title[:200], book_id, chapter_idx))
        heading = con.execute("SELECT sid, text FROM sentences WHERE book_id=? AND chapter_idx=? AND kind='heading'", (book_id, chapter_idx)).fetchone()
        changed_audio = False
        if heading is not None:
            if heading["text"] != title[:200]:
                con.execute("UPDATE sentences SET text=? WHERE book_id=? AND sid=?", (title[:200], book_id, heading["sid"]))
                changed_audio = True
        con.execute("UPDATE books SET updated_at=? WHERE id=?", (db.now_iso(), book_id))
        con.execute("UPDATE bookmarks SET excerpt=? WHERE book_id=? AND sid=?", (title[:200], book_id, heading["sid"])) if heading is not None else None
    if changed_audio:
        _invalidate_chapter_audio(book_id, chapter_idx)
    return get_book(book_id)


def merge_chapters(book_id: str, chapter_idx: int) -> dict:
    """Fusiona el capítulo chapter_idx con el siguiente."""
    if tts.manager.active_for_book(book_id):
        raise RuntimeError("No se puede editar mientras se genera el audio")
    chapters = db.q("SELECT idx, title FROM chapters WHERE book_id=? ORDER BY idx", (book_id,))
    idxs = [c["idx"] for c in chapters]
    if chapter_idx not in idxs:
        raise KeyError("Capítulo no encontrado")
    pos = idxs.index(chapter_idx)
    if pos + 1 >= len(chapters):
        raise ValueError("No hay capítulo siguiente para fusionar")
    nxt = chapters[pos + 1]["idx"]
    with db.db() as con:
        max_para = con.execute("SELECT COALESCE(MAX(para_idx), -1) AS m FROM sentences WHERE book_id=? AND chapter_idx=? AND kind='text'", (book_id, chapter_idx)).fetchone()["m"]
        min_para = con.execute("SELECT COALESCE(MIN(para_idx), 0) AS m FROM sentences WHERE book_id=? AND chapter_idx=? AND kind='text'", (book_id, nxt)).fetchone()["m"]
        # fusionar párrafos: renumerar los del siguiente capítulo
        rows = con.execute("SELECT sid, para_idx FROM sentences WHERE book_id=? AND chapter_idx=? AND kind='text' ORDER BY sid", (book_id, nxt)).fetchall()
        mapping: dict[int, int] = {}
        for r in rows:
            if r["para_idx"] not in mapping:
                mapping[r["para_idx"]] = max_para + 1 + len(mapping)
            con.execute("UPDATE sentences SET chapter_idx=?, para_idx=? WHERE book_id=? AND sid=?", (chapter_idx, mapping[r["para_idx"]], book_id, r["sid"]))
        # eliminar encabezado narrado del capítulo fusionado
        con.execute("DELETE FROM sentences WHERE book_id=? AND chapter_idx=? AND kind='heading'", (book_id, nxt))
        con.execute("DELETE FROM chapters WHERE book_id=? AND idx=?", (book_id, nxt))
        # renumerar capítulos y frases posteriores
        con.execute("UPDATE chapters SET idx=idx-1 WHERE book_id=? AND idx>?", (book_id, nxt))
        con.execute("UPDATE sentences SET chapter_idx=chapter_idx-1 WHERE book_id=? AND chapter_idx>?", (book_id, nxt))
        # marcas de agua
        con.execute("UPDATE books SET updated_at=?, current_chapter=0, position_ms=0 WHERE id=?", (db.now_iso(), book_id))
    _invalidate_book_audio(book_id)
    return get_book(book_id)


def split_chapter(book_id: str, chapter_idx: int, split_sid: int) -> dict:
    """Divide el capítulo en dos: las frases desde split_sid pasan a un capítulo nuevo."""
    if tts.manager.active_for_book(book_id):
        raise RuntimeError("No se puede editar mientras se genera el audio")
    ch = db.q1("SELECT * FROM chapters WHERE book_id=? AND idx=?", (book_id, chapter_idx))
    if not ch:
        raise KeyError("Capítulo no encontrado")
    target = db.q1("SELECT * FROM sentences WHERE book_id=? AND sid=?", (book_id, split_sid))
    if not target or target["chapter_idx"] != chapter_idx or target["kind"] != "text":
        raise ValueError("Frases inválidas para dividir")
    first_text = db.q1("SELECT MIN(sid) AS s FROM sentences WHERE book_id=? AND chapter_idx=? AND kind='text'", (book_id, chapter_idx))["s"]
    if split_sid <= first_text:
        raise ValueError("El capítulo nuevo debe tener al menos una frase")
    with db.db() as con:
        later = con.execute("SELECT idx FROM chapters WHERE book_id=? AND idx>? ORDER BY idx DESC", (book_id, chapter_idx)).fetchall()
        for r in later:
            con.execute("UPDATE chapters SET idx=? WHERE book_id=? AND idx=?", (r["idx"] + 1, book_id, r["idx"]))
        con.execute("UPDATE sentences SET chapter_idx=chapter_idx+1 WHERE book_id=? AND chapter_idx>?", (book_id, chapter_idx))
        con.execute("UPDATE chapters SET idx=? WHERE book_id=? AND idx=?", (chapter_idx + 1, book_id, chapter_idx))
        # mover frases
        rows = con.execute("SELECT sid, para_idx FROM sentences WHERE book_id=? AND chapter_idx=? AND kind='text' AND sid>=? ORDER BY sid", (book_id, chapter_idx, split_sid)).fetchall()
        mapping: dict[int, int] = {}
        for r in rows:
            if r["para_idx"] not in mapping:
                mapping[r["para_idx"]] = len(mapping)
            con.execute("UPDATE sentences SET chapter_idx=?, para_idx=? WHERE book_id=? AND sid=?", (chapter_idx + 1, mapping[r["para_idx"]], book_id, r["sid"]))
        # renumerar párrafos restantes del primer capítulo para que sean consecutivos
        left = con.execute("SELECT sid, para_idx FROM sentences WHERE book_id=? AND chapter_idx=? AND kind='text' ORDER BY sid", (book_id, chapter_idx)).fetchall()
        lm: dict[int, int] = {}
        for r in left:
            if r["para_idx"] not in lm:
                lm[r["para_idx"]] = len(lm)
            con.execute("UPDATE sentences SET para_idx=? WHERE book_id=? AND sid=?", (lm[r["para_idx"]], book_id, r["sid"]))
        # encabezado narrado del nuevo capítulo: no (se usa el título visible)
        con.execute("INSERT INTO chapters(book_id, idx, title, char_count) VALUES(?,?,?,?)",
                    (book_id, chapter_idx + 1, f"{ch['title']} (cont.)", 0))
        con.execute("UPDATE chapters SET title=? WHERE book_id=? AND idx=?", (ch["title"], book_id, chapter_idx))
        con.execute("UPDATE books SET updated_at=?, current_chapter=0, position_ms=0 WHERE id=?", (db.now_iso(), book_id))
    _invalidate_book_audio(book_id)
    return get_book(book_id)


# ─────────────────────────── Marcadores ───────────────────────────
def list_bookmarks(book_id: str) -> list[dict]:
    return db.q("SELECT * FROM bookmarks WHERE book_id=? ORDER BY created_at DESC, id DESC", (book_id,))


def add_bookmark(book_id: str, chapter_idx: int, sid: int, chapter_offset_ms: int, note: str, excerpt: str) -> dict:
    if not db.q1("SELECT id FROM books WHERE id=?", (book_id,)):
        raise KeyError("Libro no encontrado")
    now = db.now_iso()
    with db.db() as con:
        cur = con.execute(
            "INSERT INTO bookmarks(book_id, chapter_idx, sid, chapter_offset_ms, note, excerpt, created_at) VALUES(?,?,?,?,?,?,?)",
            (book_id, int(chapter_idx), int(sid), max(0, int(chapter_offset_ms)), (note or "").strip()[:1000], (excerpt or "").strip()[:400], now),
        )
        bid = cur.lastrowid
    return db.q1("SELECT * FROM bookmarks WHERE id=?", (bid,))


def update_bookmark(bookmark_id: int, note: str) -> dict:
    row = db.q1("SELECT * FROM bookmarks WHERE id=?", (bookmark_id,))
    if not row:
        raise KeyError("Marcador no encontrado")
    db.x("UPDATE bookmarks SET note=? WHERE id=?", ((note or "").strip()[:1000], bookmark_id))
    return db.q1("SELECT * FROM bookmarks WHERE id=?", (bookmark_id,))


def delete_bookmark(bookmark_id: int) -> None:
    db.x("DELETE FROM bookmarks WHERE id=?", (bookmark_id,))


# ─────────────────────────── Almacenamiento ───────────────────────────
def dir_size(path: Path) -> int:
    if not path.exists():
        return 0
    total = 0
    for f in path.rglob("*"):
        try:
            if f.is_file():
                total += f.stat().st_size
        except OSError:
            pass
    return total


def storage_info() -> dict:
    usage = shutil.disk_usage(str(config.DATA_DIR))
    books_raw = db.q("SELECT * FROM books ORDER BY title")
    per_book = []
    total_audio = 0
    for b in books_raw:
        audio_root = config.AUDIO_DIR / b["id"]
        voice_rows = db.q("SELECT DISTINCT voice_key FROM chapter_audio WHERE book_id=?", (b["id"],))
        by_voice = []
        for vr in voice_rows:
            vk = vr["voice_key"]
            slug = config.voice_slug(vk)
            vdir = audio_root / slug
            size = dir_size(vdir)
            done = db.q1("SELECT COUNT(*) AS n FROM chapter_audio WHERE book_id=? AND voice_key=? AND status='done'", (b["id"], vk))["n"]
            total_ch = db.q1("SELECT COUNT(*) AS n FROM chapters WHERE book_id=?", (b["id"],))["n"]
            by_voice.append({"voice_key": vk, "bytes": size, "done_chapters": done, "total_chapters": total_ch})
            total_audio += size
        per_book.append({
            "book_id": b["id"], "title": b["title"], "author": b["author"],
            "text_bytes": dir_size(config.BOOKS_DIR / b["id"]),
            "audio_bytes": dir_size(audio_root),
            "voices": by_voice, "selected_voice": b["voice_key"],
        })
    cache_bytes = dir_size(config.CACHE_DIR)
    exports_bytes = dir_size(config.EXPORT_DIR)
    models_bytes = dir_size(config.MODELS_DIR)
    previews_bytes = dir_size(config.PREVIEW_DIR)
    text_bytes = dir_size(config.BOOKS_DIR)
    total_app = total_audio + cache_bytes + exports_bytes + text_bytes + previews_bytes
    return {
        "disk_total": usage.total, "disk_free": usage.free, "disk_used": usage.used,
        "models_bytes": models_bytes, "text_bytes": text_bytes, "audio_bytes": total_audio,
        "cache_bytes": cache_bytes, "exports_bytes": exports_bytes, "previews_bytes": previews_bytes,
        "app_bytes": total_app, "books": per_book,
    }


def delete_audio(book_id: str, voice_key: str | None = None) -> dict:
    book = db.q1("SELECT * FROM books WHERE id=?", (book_id,))
    if not book:
        raise KeyError("Libro no encontrado")
    if tts.manager.active_for_book(book_id):
        raise RuntimeError("No se puede borrar el audio mientras se está generando")
    if voice_key:
        db.x("DELETE FROM chapter_audio WHERE book_id=? AND voice_key=?", (book_id, voice_key))
        slug = config.voice_slug(voice_key)
        shutil.rmtree(config.AUDIO_DIR / book_id / slug, ignore_errors=True)
        shutil.rmtree(config.CACHE_DIR / book_id / slug, ignore_errors=True)
    else:
        db.x("DELETE FROM chapter_audio WHERE book_id=?", (book_id,))
        shutil.rmtree(config.AUDIO_DIR / book_id, ignore_errors=True)
        shutil.rmtree(config.CACHE_DIR / book_id, ignore_errors=True)
    return storage_info()


def cleanup_temp() -> dict:
    """Limpia exportaciones temporales y cachés huérfanas."""
    for d in (config.EXPORT_DIR, config.CACHE_DIR):
        if d.exists():
            for child in d.iterdir():
                try:
                    if child.is_dir():
                        shutil.rmtree(child, ignore_errors=True)
                    else:
                        child.unlink(missing_ok=True)
                except Exception:
                    pass
    return storage_info()
