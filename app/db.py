"""Capa de acceso a datos (SQLite)."""
from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterable

from . import config

_local = threading.local()

SCHEMA = """
CREATE TABLE IF NOT EXISTS books (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'es',
    description TEXT NOT NULL DEFAULT '',
    source_type TEXT NOT NULL DEFAULT '',
    source_filename TEXT NOT NULL DEFAULT '',
    cover_path TEXT NOT NULL DEFAULT '',
    voice_key TEXT NOT NULL DEFAULT '',
    replacements_json TEXT NOT NULL DEFAULT '[]',
    current_chapter INTEGER NOT NULL DEFAULT 0,
    position_ms INTEGER NOT NULL DEFAULT 0,
    progress_updated_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chapters (
    book_id TEXT NOT NULL,
    idx INTEGER NOT NULL,
    title TEXT NOT NULL,
    char_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (book_id, idx)
);

CREATE TABLE IF NOT EXISTS sentences (
    book_id TEXT NOT NULL,
    sid INTEGER NOT NULL,
    chapter_idx INTEGER NOT NULL,
    para_idx INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'text',
    text TEXT NOT NULL,
    PRIMARY KEY (book_id, sid)
);
CREATE INDEX IF NOT EXISTS idx_sentences_ch ON sentences(book_id, chapter_idx, para_idx, sid);

CREATE TABLE IF NOT EXISTS chapter_audio (
    book_id TEXT NOT NULL,
    voice_key TEXT NOT NULL,
    chapter_idx INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    progress REAL NOT NULL DEFAULT 0,
    done_sentences INTEGER NOT NULL DEFAULT 0,
    total_sentences INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    timings_json TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (book_id, voice_key, chapter_idx)
);

CREATE TABLE IF NOT EXISTS bookmarks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id TEXT NOT NULL,
    chapter_idx INTEGER NOT NULL,
    sid INTEGER NOT NULL DEFAULT -1,
    chapter_offset_ms INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '',
    excerpt TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _connect() -> sqlite3.Connection:
    con = getattr(_local, "con", None)
    if con is None:
        config.DATA_DIR.mkdir(parents=True, exist_ok=True)
        con = sqlite3.connect(str(config.DB_PATH), timeout=15, check_same_thread=False)
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA journal_mode=WAL")
        con.execute("PRAGMA busy_timeout=15000")
        con.execute("PRAGMA foreign_keys=OFF")
        _local.con = con
    return con


@contextmanager
def db():
    con = _connect()
    try:
        yield con
        con.commit()
    except Exception:
        con.rollback()
        raise


def init_db() -> None:
    with db() as con:
        con.executescript(SCHEMA)


def q(sql: str, params: Iterable[Any] = ()) -> list[dict]:
    con = _connect()
    cur = con.execute(sql, tuple(params))
    return [dict(r) for r in cur.fetchall()]


def q1(sql: str, params: Iterable[Any] = ()) -> dict | None:
    con = _connect()
    cur = con.execute(sql, tuple(params))
    row = cur.fetchone()
    return dict(row) if row else None


def x(sql: str, params: Iterable[Any] = ()) -> int:
    with db() as con:
        cur = con.execute(sql, tuple(params))
        return cur.rowcount


def get_setting(key: str, default: Any = None) -> Any:
    row = q1("SELECT value FROM settings WHERE key=?", (key,))
    if not row:
        return default
    try:
        return json.loads(row["value"])
    except Exception:
        return row["value"]


def set_setting(key: str, value: Any) -> None:
    with db() as con:
        con.execute(
            "INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (key, json.dumps(value, ensure_ascii=False)),
        )


def chapter_rows(book_id: str, voice_key: str | None = None) -> dict[int, dict]:
    """Devuelve {chapter_idx: fila chapter_audio} para un libro y voz."""
    if voice_key:
        rows = q("SELECT * FROM chapter_audio WHERE book_id=? AND voice_key=?", (book_id, voice_key))
    else:
        rows = q("SELECT * FROM chapter_audio WHERE book_id=?", (book_id,))
    return {r["chapter_idx"]: r for r in rows}
