"""Configuración global de la aplicación Audiolibro."""
from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
APP_DIR = BASE_DIR / "app"
WEB_DIR = BASE_DIR / "web"
MODELS_DIR = BASE_DIR / "models"
DATA_DIR = Path(os.environ.get("AUDIOLIBRO_DATA", str(BASE_DIR / "data")))

BOOKS_DIR = DATA_DIR / "books"
AUDIO_DIR = DATA_DIR / "audio"
CACHE_DIR = DATA_DIR / "cache"
EXPORT_DIR = DATA_DIR / "exports"
PREVIEW_DIR = DATA_DIR / "previews"
DB_PATH = DATA_DIR / "audiobook.db"

KOKORO_DIR = MODELS_DIR / "kokoro"
PIPER_DIR = MODELS_DIR / "piper"

HOST = os.environ.get("AUDIOLIBRO_HOST", "0.0.0.0")
PORT = int(os.environ.get("AUDIOLIBRO_PORT", "8787"))

FFMPEG = os.environ.get("FFMPEG_BIN", "ffmpeg")
FFPROBE = os.environ.get("FFPROBE_BIN", "ffprobe")

# Audio de capítulos (streaming / reproducción en el navegador)
CHAPTER_SR = 24000          # frecuencia de muestreo del AAC final
CHAPTER_BITRATE = "64k"     # AAC mono
EXPORT_MP3_BITRATE = "96k"
EXPORT_OPUS_BITRATE = "48k"

# Pausas (segundos) al ensamblar el audio de un capítulo
GAP_SENTENCE = 0.30
GAP_PARAGRAPH = 0.60
GAP_HEADING_AFTER = 0.65
PAD_START = 0.20
PAD_END = 0.50

# Troceado automático de capítulos cuando el libro no trae encabezados
AUTO_CHAPTER_CHARS = 16000

# Directorios base
for _d in (DATA_DIR, BOOKS_DIR, AUDIO_DIR, CACHE_DIR, EXPORT_DIR, PREVIEW_DIR):
    _d.mkdir(parents=True, exist_ok=True)


def voice_slug(voice_key: str) -> str:
    """Convierte una clave de voz en un nombre seguro para rutas."""
    safe = "".join(c if (c.isalnum() or c in "-._") else "_" for c in voice_key)
    return safe.strip("_") or "voz"


def book_cache_dir(book_id: str, voice_key: str) -> Path:
    return CACHE_DIR / book_id / voice_slug(voice_key)


def chapter_audio_path(book_id: str, voice_key: str, chapter_idx: int) -> Path:
    d = AUDIO_DIR / book_id / voice_slug(voice_key)
    d.mkdir(parents=True, exist_ok=True)
    return d / f"ch_{chapter_idx:04d}.m4a"
