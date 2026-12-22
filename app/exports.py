"""Exportación de audiolibros: M4B con capítulos, MP3 en ZIP, OPUS, SRT/VTT y JSON."""
from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path

from . import config, db
from .textutil import safe_filename


class ExportError(Exception):
    pass


# ─────────────────────────── utilidades ───────────────────────────
def probe_duration_ms(path: Path) -> int:
    try:
        proc = subprocess.run(
            [config.FFPROBE, "-v", "error", "-show_entries", "format=duration",
             "-of", "default=nw=1:nk=1", str(path)],
            capture_output=True, text=True, timeout=60,
        )
        val = proc.stdout.strip().splitlines()[0] if proc.stdout.strip() else "0"
        return int(round(float(val) * 1000))
    except Exception:
        return 0


def _esc_meta(value: str) -> str:
    v = str(value or "")
    v = v.replace("\\", "\\\\").replace("=", "\\=").replace(";", "\\;").replace("#", "\\#")
    v = v.replace("\n", "\\\n").replace("\r", "")
    return v


def _cover_file(book: dict) -> Path | None:
    if not book.get("cover_path"):
        return None
    p = config.BOOKS_DIR / book["id"] / book["cover_path"]
    return p if p.exists() else None


def _year(book: dict) -> str:
    try:
        return str(datetime.fromisoformat(book["created_at"]).year)
    except Exception:
        return str(datetime.now(timezone.utc).year)


def _author_or_anon(book: dict) -> str:
    return (book.get("author") or "").strip() or "Anónimo"


def export_filename(book: dict, ext: str) -> str:
    title = safe_filename(book.get("title") or "Audiolibro")
    author = safe_filename(book.get("author") or "")
    base = f"{title} - {author}" if author else title
    return f"{base}.{ext}"


def _chapters_ready(book_id: str, voice_key: str) -> list[dict]:
    chapters = db.q("SELECT idx, title FROM chapters WHERE book_id=? ORDER BY idx", (book_id,))
    if not chapters:
        raise ExportError("El libro no tiene capítulos")
    audio = db.chapter_rows(book_id, voice_key)
    out = []
    for ch in chapters:
        a = audio.get(ch["idx"])
        if not a or a["status"] != "done":
            raise ExportError(f"Falta generar el audio del capítulo {ch['idx'] + 1} («{ch['title']}») con esta voz.")
        path = config.chapter_audio_path(book_id, voice_key, ch["idx"])
        if not path.exists():
            raise ExportError(f"No se encontró el audio del capítulo {ch['idx'] + 1}. Vuelve a generarlo.")
        dur = probe_duration_ms(path) or int(a.get("duration_ms") or 0)
        out.append({
            "idx": ch["idx"], "title": ch["title"], "path": path, "duration_ms": dur,
            "timings": json.loads(a["timings_json"] or "[]"),
        })
    return out


def _concat_list(work: Path, chapters: list[dict]) -> Path:
    lf = work / "concat.txt"
    lines = []
    for ch in chapters:
        p = str(ch["path"]).replace("'", "'\\''")
        lines.append(f"file '{p}'")
    lf.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return lf


def _write_ffmeta(path: Path, book: dict, chapters: list[dict]) -> int:
    """Escribe un archivo FFMETADATA con metadatos y capítulos. Devuelve duración total (ms)."""
    title = book.get("title") or "Audiolibro"
    author = _author_or_anon(book)
    lines = [";FFMETADATA1"]
    lines.append(f"title={_esc_meta(title)}")
    lines.append(f"artist={_esc_meta(author)}")
    lines.append(f"album={_esc_meta(title)}")
    lines.append(f"album_artist={_esc_meta(author)}")
    lines.append("genre=Audiolibro")
    lines.append(f"date={_year(book)}")
    if book.get("description"):
        lines.append(f"comment={_esc_meta(book['description'][:600])}")
    cursor = 0
    for i, ch in enumerate(chapters):
        dur = max(1, int(ch["duration_ms"]))
        lines.append("[CHAPTER]")
        lines.append("TIMEBASE=1/1000")
        lines.append(f"START={cursor}")
        lines.append(f"END={cursor + dur}")
        lines.append(f"title={_esc_meta(f'{i + 1}. {ch['title']}')}")
        cursor += dur
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return cursor


def _run(cmd: list[str], timeout: int = 3600) -> None:
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    if proc.returncode != 0:
        raise ExportError(f"ffmpeg falló: {proc.stderr[-600:]}")


# ─────────────────────────── M4B ───────────────────────────
def export_m4b(book_id: str, voice_key: str, out_dir: Path) -> tuple[Path, str]:
    book = db.q1("SELECT * FROM books WHERE id=?", (book_id,))
    if not book:
        raise ExportError("Libro no encontrado")
    chapters = _chapters_ready(book_id, voice_key)
    work = Path(tempfile.mkdtemp(prefix="m4b_", dir=out_dir))
    list_file = _concat_list(work, chapters)
    meta_file = work / "meta.txt"
    _write_ffmeta(meta_file, book, chapters)
    cover = _cover_file(book)
    out = work / export_filename(book, "m4b")

    def build(copy_audio: bool) -> None:
        cmd = [config.FFMPEG, "-y", "-loglevel", "error",
               "-f", "concat", "-safe", "0", "-i", str(list_file)]
        next_idx = 1
        cover_idx = None
        if cover:
            cmd += ["-i", str(cover)]
            cover_idx = next_idx
            next_idx += 1
        meta_idx = next_idx
        cmd += ["-i", str(meta_file), "-map", "0:a"]
        if cover_idx is not None:
            cmd += ["-map", f"{cover_idx}:v"]
        if copy_audio:
            cmd += ["-c:a", "copy"]
        else:
            cmd += ["-c:a", "aac", "-b:a", config.CHAPTER_BITRATE, "-ar", "44100", "-ac", "1"]
        if cover_idx is not None:
            cmd += ["-c:v", "mjpeg", "-disposition:v:0", "attached_pic",
                    "-metadata:s:v:0", "title=Portada", "-metadata:s:v:0", "comment=Cover (front)"]
        cmd += [
            "-map_metadata", str(meta_idx), "-map_chapters", str(meta_idx),
            "-metadata", f"title={book['title']}", "-metadata", f"artist={_author_or_anon(book)}",
            "-metadata", f"album={book['title']}", "-metadata", "genre=Audiolibro",
            "-movflags", "+faststart", "-f", "ipod", str(out),
        ]
        _run(cmd)

    try:
        build(copy_audio=True)
    except ExportError:
        build(copy_audio=False)
    return out, out.name


# ─────────────────────────── MP3 (ZIP) ───────────────────────────
def export_mp3_zip(book_id: str, voice_key: str, out_dir: Path) -> tuple[Path, str]:
    book = db.q1("SELECT * FROM books WHERE id=?", (book_id,))
    if not book:
        raise ExportError("Libro no encontrado")
    chapters = _chapters_ready(book_id, voice_key)
    work = Path(tempfile.mkdtemp(prefix="mp3_", dir=out_dir))
    folder_name = safe_filename(f"{book['title']} - {_author_or_anon(book)}")
    book_dir = work / folder_name
    book_dir.mkdir(parents=True, exist_ok=True)
    cover = _cover_file(book)
    title = book["title"]
    author = _author_or_anon(book)
    year = _year(book)

    playlist = ["#EXTM3U"]
    info_chapters = []
    n = len(chapters)
    total_ms = 0
    for i, ch in enumerate(chapters):
        fname = safe_filename(f"{i + 1:02d} - {ch['title']}") + ".mp3"
        out_mp3 = book_dir / fname
        cmd = [config.FFMPEG, "-y", "-loglevel", "error", "-i", str(ch["path"])]
        if cover:
            cmd += ["-i", str(cover)]
            cmd += ["-map", "0:a", "-map", "1:v", "-c:v", "copy",
                    "-metadata:s:v", "title=Portada", "-metadata:s:v", "comment=Cover (front)"]
        else:
            cmd += ["-map", "0:a"]
        cmd += [
            "-c:a", "libmp3lame", "-b:a", config.EXPORT_MP3_BITRATE, "-ac", "1", "-ar", "44100",
            "-id3v2_version", "3",
            "-metadata", f"title={ch['title']}",
            "-metadata", f"artist={author}",
            "-metadata", f"album={title}",
            "-metadata", f"album_artist={author}",
            "-metadata", f"track={i + 1}/{n}",
            "-metadata", "genre=Audiolibro",
            "-metadata", f"date={year}",
            "-metadata", f"comment={i + 1}. {ch['title']} — {title} ({author})",
            "-f", "mp3", str(out_mp3),
        ]
        _run(cmd)
        dur_s = int(round(ch["duration_ms"] / 1000.0))
        playlist.append(f"#EXTINF:{dur_s},{author} - {ch['title']}")
        playlist.append(fname)
        info_chapters.append({
            "idx": ch["idx"], "title": ch["title"], "file": fname,
            "duration_ms": ch["duration_ms"], "start_ms": total_ms,
        })
        total_ms += ch["duration_ms"]

    (book_dir / "playlist.m3u").write_text("\n".join(playlist) + "\n", encoding="utf-8")
    info = {
        "title": title, "author": author, "language": book.get("language", "es"),
        "duration_ms": total_ms, "chapters": info_chapters,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "note": "Etiquetas ID3 incrustadas: título, autor, álbum, carátula y número de pista.",
    }
    (book_dir / "info.json").write_text(json.dumps(info, ensure_ascii=False, indent=2), encoding="utf-8")
    try:
        srt = build_srt(book, chapters)
        (book_dir / "sincronizacion.srt").write_text(srt, encoding="utf-8")
        (book_dir / "sincronizacion.vtt").write_text(build_vtt(book, chapters), encoding="utf-8")
    except Exception:
        pass

    zip_name = export_filename(book, "MP3.zip")
    zip_path = work / zip_name
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_STORED) as zf:
        for f in sorted(book_dir.rglob("*")):
            if f.is_file():
                zf.write(f, arcname=str(Path(folder_name) / f.relative_to(book_dir)))
    return zip_path, zip_name


# ─────────────────────────── OPUS ───────────────────────────
def export_opus(book_id: str, voice_key: str, out_dir: Path) -> tuple[Path, str]:
    book = db.q1("SELECT * FROM books WHERE id=?", (book_id,))
    if not book:
        raise ExportError("Libro no encontrado")
    chapters = _chapters_ready(book_id, voice_key)
    work = Path(tempfile.mkdtemp(prefix="opus_", dir=out_dir))
    list_file = _concat_list(work, chapters)
    meta_file = work / "meta.txt"
    _write_ffmeta(meta_file, book, chapters)
    out = work / export_filename(book, "opus")
    cmd = [
        config.FFMPEG, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(list_file),
        "-i", str(meta_file), "-map", "0:a", "-map_metadata", "1", "-map_chapters", "1",
        "-c:a", "libopus", "-b:a", config.EXPORT_OPUS_BITRATE, "-vbr", "on", "-ac", "1", "-ar", "48000",
        "-f", "ogg", str(out),
    ]
    _run(cmd)
    return out, out.name


# ─────────────────────────── Subtítulos SRT / VTT ───────────────────────────
def _fmt_time(ms: int, sep: str) -> str:
    ms = max(0, int(ms))
    h = ms // 3600000
    m = (ms % 3600000) // 60000
    s = (ms % 60000) // 1000
    frac = ms % 1000
    return f"{h:02d}:{m:02d}:{s:02d}{sep}{frac:03d}"


def _subtitle_cues(book: dict, chapters: list[dict]) -> list[dict]:
    texts = {r["sid"]: r["text"] for r in db.q("SELECT sid, text FROM sentences WHERE book_id=?", (book["id"],))}
    cues: list[dict] = []
    offset = 0
    for i, ch in enumerate(chapters):
        if i > 0:
            cues.append({"start": offset, "end": offset + 1, "text": ch["title"], "chapter": True})
        for t in ch["timings"]:
            text = texts.get(t.get("sid"))
            if not text:
                continue
            s = offset + int(t.get("start_ms") or 0)
            e = offset + int(t.get("end_ms") or 0)
            if e <= s:
                e = s + 300
            cues.append({"start": s, "end": e, "text": text})
        offset += int(ch["duration_ms"])
    cues.sort(key=lambda c: (c["start"], c["end"]))
    # evitar solapes
    for a, b in zip(cues, cues[1:]):
        if a["end"] > b["start"] and not b.get("chapter"):
            a["end"] = max(a["start"] + 100, b["start"] - 1)
    return cues


def build_srt(book: dict, chapters: list[dict]) -> str:
    cues = _subtitle_cues(book, chapters)
    lines = []
    n = 1
    for c in cues:
        lines.append(str(n)); n += 1
        lines.append(f"{_fmt_time(c['start'], ',')} --> {_fmt_time(c['end'], ',')}")
        lines.append(c["text"].replace("-->", "→"))
        lines.append("")
    return "\n".join(lines).strip() + "\n"


def _vtt_escape(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("-->", "→")


def build_vtt(book: dict, chapters: list[dict]) -> str:
    cues = _subtitle_cues(book, chapters)
    lines = ["WEBVTT", ""]
    lines.append(f"NOTE Título: {book.get('title', '')}")
    lines.append(f"NOTE Autor: {_author_or_anon(book)}")
    lines.append("")
    for c in cues:
        lines.append(f"{_fmt_time(c['start'], '.')} --> {_fmt_time(c['end'], '.')}")
        lines.append(_vtt_escape(c["text"]) if not c.get("chapter") else f"<i>{_vtt_escape(c['text'])}</i>")
        lines.append("")
    return "\n".join(lines).strip() + "\n"


def export_subtitles(book_id: str, voice_key: str, fmt: str, out_dir: Path) -> tuple[Path, str]:
    book = db.q1("SELECT * FROM books WHERE id=?", (book_id,))
    if not book:
        raise ExportError("Libro no encontrado")
    chapters = _chapters_ready(book_id, voice_key)
    work = Path(tempfile.mkdtemp(prefix="sub_", dir=out_dir))
    ext = "vtt" if fmt == "vtt" else "srt"
    text = build_vtt(book, chapters) if ext == "vtt" else build_srt(book, chapters)
    out = work / export_filename(book, ext)
    out.write_text(text, encoding="utf-8")
    return out, out.name


# ─────────────────────────── JSON de sincronización ───────────────────────────
def export_sync_json(book_id: str, voice_key: str, out_dir: Path) -> tuple[Path, str]:
    book = db.q1("SELECT * FROM books WHERE id=?", (book_id,))
    if not book:
        raise ExportError("Libro no encontrado")
    chapters = _chapters_ready(book_id, voice_key)
    texts = {r["sid"]: r["text"] for r in db.q("SELECT sid, text FROM sentences WHERE book_id=?", (book_id,))}
    work = Path(tempfile.mkdtemp(prefix="json_", dir=out_dir))
    offset = 0
    ch_out = []
    for ch in chapters:
        segs = []
        for t in ch["timings"]:
            sid = t.get("sid")
            if sid not in texts:
                continue
            segs.append({
                "sid": sid, "text": texts[sid],
                "start_ms": offset + int(t.get("start_ms") or 0),
                "end_ms": offset + int(t.get("end_ms") or 0),
                "words": [[offset + w[0], offset + w[1]] for w in (t.get("words") or [])],
                "aligned": bool(t.get("aligned")),
            })
        ch_out.append({"idx": ch["idx"], "title": ch["title"], "start_ms": offset,
                       "duration_ms": ch["duration_ms"], "sentences": segs})
        offset += ch["duration_ms"]
    payload = {
        "title": book["title"], "author": _author_or_anon(book), "language": book.get("language", "es"),
        "voice": voice_key, "duration_ms": offset, "chapters": ch_out,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    out = work / export_filename(book, "sync.json")
    out.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return out, out.name
