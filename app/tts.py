"""Motores de voz (Piper / Kokoro), síntesis por frase y cola de trabajos."""
from __future__ import annotations

import hashlib
import json
import os
import queue
import shutil
import subprocess
import threading
import time
import traceback
import uuid
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from . import config
from . import db
from .textutil import clean_for_tts, word_tokens

# ─────────────────────────── Catálogo de voces ───────────────────────────
PIPER_INFO = {
    "es_ES-davefx-medium": {"name": "Dave", "gender": "Masculina", "locale": "España", "quality": "Media"},
    "es_MX-claude-high": {"name": "Claude", "gender": "Masculina", "locale": "México", "quality": "Alta"},
    "es_ES-sharvard-medium": {"name": "Sharvard", "gender": "Masculina", "locale": "España", "quality": "Media"},
    "es_AR-daniela-high": {"name": "Daniela", "gender": "Femenina", "locale": "Argentina", "quality": "Alta"},
}
KOKORO_INFO = {
    "ef_dora": {"name": "Dora", "gender": "Femenina", "desc": "Cálida y natural"},
    "em_alex": {"name": "Alex", "gender": "Masculina", "desc": "Clara y juvenil"},
    "em_santa": {"name": "Santa", "gender": "Masculina", "desc": "Grave y pausada"},
}
KOKORO_LANG = "es"


@dataclass
class Voice:
    key: str
    engine: str
    model: str
    speaker_id: int | None
    name: str
    gender: str
    locale: str
    quality: str
    description: str
    speed_label: str
    model_path: str = ""
    sample_rate: int = 22050

    def public(self) -> dict:
        return {
            "key": self.key, "engine": self.engine, "engine_label": "Piper" if self.engine == "piper" else "Kokoro",
            "name": self.name, "gender": self.gender, "locale": self.locale, "quality": self.quality,
            "description": self.description, "speed_label": self.speed_label,
        }


def _piper_voice_public(key: str, base: str, speaker_id: int | None, cfg: dict, label: str) -> Voice | None:
    info = PIPER_INFO.get(base)
    if info is None:
        base_name = base.replace("_", " ")
        info = {"name": base_name, "gender": "—", "locale": "", "quality": "—"}
    name = info["name"]
    gender = info["gender"]
    locale = info["locale"]
    desc = "Voz neuronal local"
    if base == "es_ES-sharvard-medium" and speaker_id is not None:
        gender = "Masculina" if speaker_id == 0 else "Femenina"
        name = f"Sharvard {'A' if speaker_id == 0 else 'B'}"
    if base == "es_MX-claude-high":
        desc = "Voz neuronal de calidad alta"
    elif base == "es_AR-daniela-high":
        desc = "Voz neuronal de calidad alta (algo más lenta)"
    return Voice(
        key=key, engine="piper", model=base, speaker_id=speaker_id, name=name,
        gender=gender, locale=locale, quality=info["quality"], description=desc,
        speed_label="Rápida", model_path=str(config.PIPER_DIR / f"{base}.onnx"),
        sample_rate=int((cfg.get("audio") or {}).get("sample_rate") or 22050),
    )


def list_voices() -> list[dict]:
    """Devuelve el catálogo de voces disponibles según los modelos descargados."""
    voices: list[Voice] = []
    order = ["es_ES-davefx-medium", "es_MX-claude-high", "es_ES-sharvard-medium", "es_AR-daniela-high"]
    seen: set[str] = set()
    candidates: list[str] = []
    for base in order:
        if (config.PIPER_DIR / f"{base}.onnx").exists() and (config.PIPER_DIR / f"{base}.onnx.json").exists():
            candidates.append(base)
    if config.PIPER_DIR.exists():
        for p in sorted(config.PIPER_DIR.glob("*.onnx")):
            base = p.stem
            if base not in candidates and p.with_suffix(".onnx.json").exists():
                candidates.append(base)

    for base in candidates:
        try:
            cfg = json.loads((config.PIPER_DIR / f"{base}.onnx.json").read_text(encoding="utf-8"))
        except Exception:
            cfg = {}
        num_speakers = int(cfg.get("num_speakers") or 1)
        if num_speakers > 1:
            spk_map = cfg.get("speaker_id_map") or {}
            inv = {int(v): k for k, v in spk_map.items()}
            for spk in sorted(inv.keys()):
                key = f"piper:{base}:{spk}"
                if key in seen:
                    continue
                v = _piper_voice_public(key, base, spk, cfg, inv.get(spk, str(spk)))
                if v:
                    # ajustar género/nombre según speaker_id_map (M/F)
                    tag = str(inv.get(spk, "")).upper()
                    if tag == "M":
                        v.gender, v.name = "Masculina", "Sharvard A"
                    elif tag == "F":
                        v.gender, v.name = "Femenina", "Sharvard B"
                    voices.append(v); seen.add(key)
        else:
            key = f"piper:{base}"
            if key not in seen:
                v = _piper_voice_public(key, base, None, cfg, "")
                if v:
                    voices.append(v); seen.add(key)

    kokoro_model = config.KOKORO_DIR / "kokoro-v1.0.onnx"
    kokoro_voices = config.KOKORO_DIR / "voices-v1.0.bin"
    if kokoro_model.exists() and kokoro_voices.exists():
        for kname, info in KOKORO_INFO.items():
            key = f"kokoro:{kname}"
            voices.append(Voice(
                key=key, engine="kokoro", model=kname, speaker_id=None, name=info["name"],
                gender=info["gender"], locale="Español", quality="Muy alta",
                description=info["desc"] + " · más lenta de generar en CPU",
                speed_label="Lenta en CPU", model_path=str(kokoro_model), sample_rate=24000,
            ))
    return [v.public() for v in voices]


def get_voice(key: str) -> Voice:
    for v in list_voices():
        if v["key"] == key:
            parts = key.split(":")
            engine = parts[0]
            model = parts[1] if len(parts) > 1 else ""
            spk = int(parts[2]) if len(parts) > 2 and parts[2].isdigit() else None
            if engine == "piper":
                cfg = {}
                try:
                    cfg = json.loads((config.PIPER_DIR / f"{model}.onnx.json").read_text(encoding="utf-8"))
                except Exception:
                    pass
                v = _piper_voice_public(key, model, spk, cfg, "")
                if v:
                    tag = (cfg.get("speaker_id_map") or {})
                    for nm, sid in tag.items():
                        if spk is not None and int(sid) == spk:
                            if str(nm).upper() == "M":
                                v.gender, v.name = "Masculina", "Sharvard A"
                            elif str(nm).upper() == "F":
                                v.gender, v.name = "Femenina", "Sharvard B"
                    return v
            elif engine == "kokoro":
                return Voice(
                    key=key, engine="kokoro", model=model, speaker_id=None, name=model,
                    gender="", locale="Español", quality="Muy alta", description="",
                    speed_label="Lenta en CPU", model_path=str(config.KOKORO_DIR / "kokoro-v1.0.onnx"),
                    sample_rate=24000,
                )
            raise KeyError(f"Voz desconocida: {key}")
    raise KeyError(f"Voz no disponible: {key}")


def default_voice_key() -> str:
    voices = list_voices()
    keys = [v["key"] for v in voices]
    saved = db.get_setting("default_voice", "")
    if saved and saved in keys:
        return saved
    for pref in ("piper:es_ES-davefx-medium", "piper:es_MX-claude-high"):
        if pref in keys:
            return pref
    if keys:
        return keys[0]
    return ""


# ─────────────────────────── Tiempos de palabra ───────────────────────────
def _times_to_tokens(tokens: list[dict], times: list[tuple[float, float]]) -> list[list[int]]:
    res: list[list[int] | None] = [None] * len(tokens)
    ci = 0
    for i, t in enumerate(tokens):
        if t["clean"] and ci < len(times):
            s, e = times[ci]
            res[i] = [int(round(s)), int(round(e))]
            ci += 1
    for i in range(len(tokens)):
        if res[i] is None:
            prv = next((res[j] for j in range(i - 1, -1, -1) if res[j] is not None), None)
            nxt = next((res[j] for j in range(i + 1, len(tokens)) if res[j] is not None), None)
            if prv is not None and any(tokens[j]["clean"] for j in range(0, i)):
                res[i] = list(prv)  # puntuación final pegada a la palabra anterior
            elif nxt is not None:
                res[i] = list(nxt)
            elif prv is not None:
                res[i] = list(prv)
            else:
                res[i] = [0, 0]
    return [r if r is not None else [0, 0] for r in res]


def estimate_word_times(display_text: str, total_ms: float) -> list[list[int]]:
    tokens = word_tokens(display_text)
    clean = [t for t in tokens if t["clean"]]
    if not clean:
        return [[0, int(round(total_ms))] for _ in tokens]
    weights = [max(1, len(t["clean"])) + 1.2 for t in clean]
    tot = sum(weights)
    acc = 0.0
    times: list[tuple[float, float]] = []
    for w in weights:
        s = acc / tot * total_ms
        acc += w
        e = acc / tot * total_ms
        times.append((s, e))
    return _times_to_tokens(tokens, times)


# ─────────────────────────── Motores ───────────────────────────
_synth_lock = threading.RLock()
_piper_cache: dict[tuple[str, int | None], object] = {}
_kokoro_cache: dict[str, object] = {}


class TTSCancelled(Exception):
    pass


def _get_piper(voice: Voice):
    key = (voice.model_path, voice.speaker_id)
    obj = _piper_cache.get(key)
    if obj is None:
        from piper_tts import PiperVoice
        obj = PiperVoice.load(voice.model_path, include_alignments=True)
        _piper_cache[key] = obj
    return obj


def _get_kokoro(voice: Voice):
    obj = _kokoro_cache.get("k")
    if obj is None:
        from kokoro_onnx import Kokoro
        obj = Kokoro(str(config.KOKORO_DIR / "kokoro-v1.0.onnx"), str(config.KOKORO_DIR / "voices-v1.0.bin"))
        _kokoro_cache["k"] = obj
    return obj


def _synth_piper(voice: Voice, tts_text: str, display_text: str) -> tuple[np.ndarray, int, list[list[int]], bool]:
    from piper_tts import SynthesisConfig
    vobj = _get_piper(voice)
    cfg = SynthesisConfig(speaker_id=voice.speaker_id, sentence_silence=0.0, normalize_audio=False, volume=1.0)
    chunks = list(vobj.synthesize(tts_text, syn_config=cfg, include_alignments=True))
    if not chunks:
        raise RuntimeError("El motor Piper no devolvió audio")
    sr = int(chunks[0].sample_rate)
    gap = int(sr * 0.10)
    parts: list[np.ndarray] = []
    groups: list[tuple[int, int]] = []
    cursor = 0
    for i, c in enumerate(chunks):
        audi = np.asarray(c.audio_float_array, dtype=np.float32).reshape(-1)
        if i > 0:
            parts.append(np.zeros(gap, dtype=np.float32))
            cursor += gap
        aligns = getattr(c, "phoneme_alignments", None)
        if aligns:
            cur: list[int] | None = None
            cum = 0
            for a in aligns:
                d = int(a.num_samples)
                ph = a.phoneme
                if ph == " ":
                    if cur is not None:
                        cur[1] = cum
                        groups.append((cursor + cur[0], cursor + cur[1]))
                        cur = None
                elif ph in ("^", "$"):
                    pass
                else:
                    if cur is None:
                        cur = [cum, 0]
                cum += d
            if cur is not None:
                cur[1] = cum
                groups.append((cursor + cur[0], cursor + cur[1]))
        cursor += len(audi)
        parts.append(audi)
    audio = np.concatenate(parts).astype(np.float32) if parts else np.zeros(0, dtype=np.float32)
    total_ms = len(audio) / sr * 1000.0
    tok_tts = [t for t in word_tokens(tts_text) if t["clean"]]
    tok_disp = word_tokens(display_text)
    words: list[list[int]] | None = None
    aligned = False
    if groups and len(groups) == len(tok_tts) and len([t for t in tok_disp if t["clean"]]) == len(groups):
        times = [(g[0] / sr * 1000.0, g[1] / sr * 1000.0) for g in groups]
        # asegurar monotonía y límites
        fixed: list[tuple[float, float]] = []
        prev_end = 0.0
        for s, e in times:
            s = max(prev_end, min(s, total_ms))
            e = max(s + 1.0, min(e, total_ms))
            fixed.append((s, e))
            prev_end = e
        words = _times_to_tokens(tok_disp, fixed)
        aligned = True
    if words is None:
        words = estimate_word_times(display_text, total_ms)
    return audio, sr, words, aligned


def _synth_kokoro(voice: Voice, tts_text: str, display_text: str) -> tuple[np.ndarray, int, list[list[int]], bool]:
    k = _get_kokoro(voice)
    token_count = len(tts_text)
    if token_count > 380:
        # dividir por la mitad en un separador natural para no exceder el límite del modelo
        cut = -1
        for sep in ("; ", ": ", ", ", " —"):
            idx = tts_text.rfind(sep, 100, 360)
            if idx > cut:
                cut = idx + len(sep)
        if cut < 40:
            cut = tts_text.rfind(" ", 100, 360)
        if cut > 0:
            a1, sr1, w1, _ = _synth_kokoro(voice, tts_text[:cut].strip(), display_text)
            # estimación proporcional para el texto completo (Kokoro no da alineación)
            total_ms = len(a1) / sr1 * 1000.0
            return a1, sr1, estimate_word_times(display_text, total_ms), False
    samples, sr = k.create(tts_text, voice=voice.model, speed=1.0, lang=KOKORO_LANG)
    audio = np.asarray(samples, dtype=np.float32).reshape(-1)
    total_ms = len(audio) / int(sr) * 1000.0
    words = estimate_word_times(display_text, total_ms)
    return audio, int(sr), words, False


def synthesize_sentence(voice_key: str, display_text: str, replacements: list[dict] | None = None) -> dict:
    """Sintetiza una frase. Devuelve audio float32, sr, palabras (ms relativos) y si están alineadas."""
    voice = get_voice(voice_key)
    tts_text = clean_for_tts(display_text, replacements)
    if not tts_text:
        raise ValueError("Frase vacía para TTS")
    with _synth_lock:
        if voice.engine == "piper":
            audio, sr, words, aligned = _synth_piper(voice, tts_text, display_text)
        elif voice.engine == "kokoro":
            audio, sr, words, aligned = _synth_kokoro(voice, tts_text, display_text)
        else:
            raise RuntimeError(f"Motor desconocido: {voice.engine}")
    peak = float(np.max(np.abs(audio))) if len(audio) else 0.0
    if peak > 1e-4:
        audio = (audio * (0.88 / peak)).astype(np.float32)
    return {"audio": audio, "sr": sr, "words": words, "aligned": aligned, "tts_text": tts_text}


# ─────────────────────────── Caché por frase (reanudación) ───────────────────────────
def _cache_hash(display_text: str, replacements: list[dict] | None) -> str:
    payload = json.dumps({"t": display_text, "r": replacements or []}, ensure_ascii=False, sort_keys=True)
    return hashlib.sha1(payload.encode("utf-8")).hexdigest()[:16]


def _save_sentence_cache(cache_dir: Path, sid: int, display_text: str, replacements: list[dict] | None, res: dict) -> None:
    import soundfile as sf
    try:
        cache_dir.mkdir(parents=True, exist_ok=True)
        sf.write(str(cache_dir / f"s_{sid}.flac"), res["audio"], res["sr"], format="FLAC", subtype="PCM_16")
        meta = {
            "hash": _cache_hash(display_text, replacements), "sr": res["sr"], "words": res["words"],
            "aligned": res["aligned"], "tts_text": res.get("tts_text", ""),
        }
        (cache_dir / f"s_{sid}.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass


def _load_sentence_cache(cache_dir: Path, sid: int, display_text: str, replacements: list[dict] | None) -> dict | None:
    import soundfile as sf
    jf = cache_dir / f"s_{sid}.json"
    af = cache_dir / f"s_{sid}.flac"
    if not (jf.exists() and af.exists()):
        return None
    try:
        meta = json.loads(jf.read_text(encoding="utf-8"))
        if meta.get("hash") != _cache_hash(display_text, replacements):
            return None
        audio, sr = sf.read(str(af), dtype="float32")
        return {"audio": audio.astype(np.float32).reshape(-1), "sr": int(sr), "words": meta.get("words") or [],
                "aligned": bool(meta.get("aligned")), "tts_text": meta.get("tts_text", "")}
    except Exception:
        return None


# ─────────────────────────── Ensamblado de capítulo ───────────────────────────
def chapter_sentences(book_id: str, chapter_idx: int) -> list[dict]:
    return db.q(
        "SELECT sid, para_idx, kind, text FROM sentences WHERE book_id=? AND chapter_idx=? ORDER BY sid",
        (book_id, chapter_idx),
    )


def synthesize_chapter(book_id: str, voice_key: str, chapter_idx: int,
                       on_progress=None, should_cancel=None) -> dict:
    """Sintetiza un capítulo completo y devuelve duración + tiempos por frase/palabra."""
    import soundfile as sf

    book = db.q1("SELECT replacements_json FROM books WHERE id=?", (book_id,))
    if not book:
        raise RuntimeError("Libro no encontrado")
    global_reps = db.get_setting("global_replacements", []) or []
    replacements = list(global_reps) + json.loads(book["replacements_json"] or "[]")
    rows = chapter_sentences(book_id, chapter_idx)
    if not rows:
        raise RuntimeError("El capítulo no tiene texto")

    cache_dir = config.book_cache_dir(book_id, voice_key) / f"ch_{chapter_idx:04d}"
    cache_dir.mkdir(parents=True, exist_ok=True)

    pieces: list[tuple[dict, dict]] = []
    sr: int | None = None
    total = len(rows)
    for i, row in enumerate(rows):
        if should_cancel and should_cancel():
            raise TTSCancelled()
        disp = row["text"]
        res = _load_sentence_cache(cache_dir, row["sid"], disp, replacements)
        if res is None:
            res = synthesize_sentence(voice_key, disp, replacements)
            _save_sentence_cache(cache_dir, row["sid"], disp, replacements, res)
        if sr is None:
            sr = res["sr"]
        elif res["sr"] != sr:
            # remuestreo lineal simple (no debería ocurrir dentro de una misma voz)
            n = int(round(len(res["audio"]) * sr / res["sr"]))
            res["audio"] = np.interp(np.linspace(0, len(res["audio"]) - 1, n), np.arange(len(res["audio"])), res["audio"]).astype(np.float32)
            res["sr"] = sr
        pieces.append((row, res))
        if on_progress:
            on_progress(i + 1, total)

    assert sr is not None
    float_sr = float(sr)

    def silence(seconds: float) -> np.ndarray:
        return np.zeros(int(round(seconds * float_sr)), dtype=np.float32)

    parts: list[np.ndarray] = [silence(config.PAD_START)]
    cursor = len(parts[0])
    timings: list[dict] = []
    prev: dict | None = None
    for row, res in pieces:
        audio = np.asarray(res["audio"], dtype=np.float32).reshape(-1)
        n = len(audio)
        if prev is None:
            gap = 0.0
        elif row["kind"] == "heading":
            gap = 0.25
        elif prev["kind"] == "heading":
            gap = config.GAP_HEADING_AFTER
        elif row["para_idx"] != prev["para_idx"]:
            gap = config.GAP_PARAGRAPH
        else:
            gap = config.GAP_SENTENCE
        if gap > 0:
            gs = silence(gap)
            parts.append(gs)
            cursor += len(gs)
        start_ms = cursor / float_sr * 1000.0
        end_ms = start_ms + n / float_sr * 1000.0
        raw_words = res.get("words") or []
        abs_words = None
        if raw_words:
            abs_words = [[int(round(start_ms + w[0])), int(round(start_ms + w[1]))] for w in raw_words]
        timings.append({
            "sid": row["sid"], "start_ms": int(round(start_ms)), "end_ms": int(round(end_ms)),
            "words": abs_words, "aligned": bool(res.get("aligned")),
        })
        parts.append(audio)
        cursor += n
        prev = row
    tail = silence(config.PAD_END)
    parts.append(tail)
    cursor += len(tail)
    full = np.concatenate(parts).astype(np.float32)
    duration_ms = int(round(cursor / float_sr * 1000.0))

    out = config.chapter_audio_path(book_id, voice_key, chapter_idx)
    tmp_wav = out.with_suffix(".tmp.wav")
    tmp_m4a = out.with_suffix(".tmp.m4a")
    sf.write(str(tmp_wav), full, sr, subtype="PCM_16")
    cmd = [
        config.FFMPEG, "-y", "-loglevel", "error", "-i", str(tmp_wav),
        "-ac", "1", "-ar", str(config.CHAPTER_SR), "-c:a", "aac", "-b:a", config.CHAPTER_BITRATE,
        "-movflags", "+faststart", "-map_metadata", "-1", "-f", "mp4", str(tmp_m4a),
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=900)
        if proc.returncode != 0:
            raise RuntimeError(f"ffmpeg falló: {proc.stderr[-400:]}")
        os.replace(tmp_m4a, out)
    finally:
        tmp_wav.unlink(missing_ok=True)
        tmp_m4a.unlink(missing_ok=True)
    shutil.rmtree(cache_dir, ignore_errors=True)
    return {"duration_ms": duration_ms, "timings": timings}


# ─────────────────────────── Vista previa de voz ───────────────────────────
PREVIEW_TEXT = "Hola. Esta es mi voz para tu audiolibro. Una mañana, tras un sueño intranquilo, Gregorio Samsa se despertó convertido en un monstruoso insecto."


def preview_voice(voice_key: str) -> Path:
    import soundfile as sf
    path = config.PREVIEW_DIR / f"{config.voice_slug(voice_key)}.wav"
    if path.exists() and path.stat().st_size > 1000:
        return path
    res = synthesize_sentence(voice_key, PREVIEW_TEXT, None)
    tmp = path.with_suffix(".tmp.wav")
    sf.write(str(tmp), res["audio"], res["sr"], subtype="PCM_16")
    os.replace(tmp, path)
    return path


# ─────────────────────────── Cola de trabajos ───────────────────────────
@dataclass
class Job:
    id: str
    book_id: str
    voice_key: str
    chapters: list[int]
    force: bool
    total_chapters: int
    total_sentences: int
    status: str = "queued"
    done_chapters: int = 0
    done_sentences: int = 0
    current_chapter: int | None = None
    message: str = "En cola"
    error: str = ""
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)
    cancel: bool = False

    def public(self) -> dict:
        pct = (self.done_sentences / self.total_sentences * 100.0) if self.total_sentences else 0.0
        return {
            "id": self.id, "book_id": self.book_id, "voice_key": self.voice_key,
            "chapters": self.chapters, "force": self.force, "status": self.status,
            "total_chapters": self.total_chapters, "done_chapters": self.done_chapters,
            "total_sentences": self.total_sentences, "done_sentences": self.done_sentences,
            "current_chapter": self.current_chapter, "message": self.message, "error": self.error,
            "percent": round(pct, 1), "created_at": self.created_at, "updated_at": self.updated_at,
        }


class TTSManager:
    def __init__(self) -> None:
        self._jobs: dict[str, Job] = {}
        self._order: list[str] = []
        self._lock = threading.RLock()
        self._queue: "queue.Queue[str]" = queue.Queue()
        self._worker: threading.Thread | None = None

    # -- ciclo de vida
    def startup(self) -> None:
        # capítulos que quedaron "running" por un cierre inesperado vuelven a pendiente
        try:
            db.x("UPDATE chapter_audio SET status='pending' WHERE status='running'")
        except Exception:
            pass
        self._ensure_worker()

    def _ensure_worker(self) -> None:
        if self._worker is None or not self._worker.is_alive():
            self._worker = threading.Thread(target=self._run, name="tts-worker", daemon=True)
            self._worker.start()

    # -- consultas
    def get(self, job_id: str) -> Job | None:
        with self._lock:
            return self._jobs.get(job_id)

    def list_jobs(self, book_id: str | None = None) -> list[dict]:
        with self._lock:
            jobs = [self._jobs[j] for j in reversed(self._order) if j in self._jobs]
        if book_id:
            jobs = [j for j in jobs if j.book_id == book_id]
        return [j.public() for j in jobs[:30]]

    def active_for_book(self, book_id: str) -> Job | None:
        with self._lock:
            for j in reversed([self._jobs[i] for i in self._order if i in self._jobs]):
                if j.book_id == book_id and j.status in ("queued", "running"):
                    return j
        return None

    def _next_chapter_idx(self, job: Job) -> int | None:
        """Siguiente capítulo pendiente según la base de datos (permite reanudar)."""
        rows = db.q(
            "SELECT chapter_idx, status FROM chapter_audio WHERE book_id=? AND voice_key=? ORDER BY chapter_idx",
            (job.book_id, job.voice_key),
        )
        rows = [r for r in rows if r["chapter_idx"] in job.chapters]
        for r in rows:
            if r["status"] != "done":
                return r["chapter_idx"]
        return None

    # -- encolar
    def enqueue(self, book_id: str, voice_key: str, chapters: list[int] | None = None, force: bool = False) -> Job:
        voice = get_voice(voice_key)  # valida
        book = db.q1("SELECT * FROM books WHERE id=?", (book_id,))
        if not book:
            raise KeyError("Libro no encontrado")
        ch_rows = db.q("SELECT idx FROM chapters WHERE book_id=? ORDER BY idx", (book_id,))
        all_idx = [r["idx"] for r in ch_rows]
        if not all_idx:
            raise ValueError("El libro no tiene capítulos")
        target = sorted(set(chapters)) if chapters else all_idx
        target = [c for c in target if c in all_idx]

        with self._lock:
            existing = self.active_for_book(book_id)
            if existing:
                raise RuntimeError("Ya hay una generación en curso para este libro. Espera o cancélala.")
            if force:
                for c in target:
                    db.x("DELETE FROM chapter_audio WHERE book_id=? AND voice_key=? AND chapter_idx=?", (book_id, voice_key, c))
                    d = config.book_cache_dir(book_id, voice_key) / f"ch_{c:04d}"
                    shutil.rmtree(d, ignore_errors=True)
                    config.chapter_audio_path(book_id, voice_key, c).unlink(missing_ok=True)
            else:
                done = {r["chapter_idx"] for r in db.q(
                    "SELECT chapter_idx FROM chapter_audio WHERE book_id=? AND voice_key=? AND status='done'",
                    (book_id, voice_key))}
                target = [c for c in target if c not in done]
            if not target:
                raise ValueError("Los capítulos seleccionados ya están generados con esta voz.")

            # crear filas pendientes y contar frases
            total_sentences = 0
            per_chapter: dict[int, int] = {}
            for c in target:
                row = db.q1("SELECT * FROM chapter_audio WHERE book_id=? AND voice_key=? AND chapter_idx=?", (book_id, voice_key, c))
                if row and row["status"] == "done":
                    continue
                ns = db.q1("SELECT COUNT(*) AS n FROM sentences WHERE book_id=? AND chapter_idx=?", (book_id, c))["n"]
                per_chapter[c] = ns
                total_sentences += ns
                if row:
                    db.x("UPDATE chapter_audio SET status='pending', error='', progress=0, done_sentences=0, total_sentences=?, updated_at=? WHERE book_id=? AND voice_key=? AND chapter_idx=?",
                         (ns, db.now_iso(), book_id, voice_key, c))
                else:
                    db.x("INSERT INTO chapter_audio(book_id, voice_key, chapter_idx, status, progress, done_sentences, total_sentences, updated_at) VALUES(?,?,?,?,?,?,?,?)",
                         (book_id, voice_key, c, "pending", 0, 0, ns, db.now_iso()))
            todo = [c for c in target if c in per_chapter]
            if not todo:
                raise ValueError("Los capítulos seleccionados ya están generados con esta voz.")
            job = Job(
                id=uuid.uuid4().hex[:10], book_id=book_id, voice_key=voice_key, chapters=todo, force=force,
                total_chapters=len(todo), total_sentences=total_sentences,
                message=f"En cola · {voice.name}",
            )
            self._jobs[job.id] = job
            self._order.append(job.id)
            # limitar historial
            while len(self._order) > 40:
                old = self._order.pop(0)
                if self._jobs.get(old) and self._jobs[old].status in ("done", "error", "cancelled"):
                    self._jobs.pop(old, None)
            self._ensure_worker()
            self._queue.put(job.id)
            return job

    def cancel(self, job_id: str) -> bool:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return False
            if job.status == "queued":
                job.cancel = True
                job.status = "cancelled"
                job.message = "Cancelado"
                job.updated_at = time.time()
                return True
            if job.status == "running":
                job.cancel = True
                job.message = "Cancelando…"
                job.updated_at = time.time()
                return True
            return False

    # -- worker
    def _run(self) -> None:
        while True:
            job_id = self._queue.get()
            job = self.get(job_id)
            if job is None:
                continue
            with self._lock:
                if job.cancel or job.status == "cancelled":
                    job.status = "cancelled"
                    job.message = "Cancelado"
                    job.updated_at = time.time()
                    continue
                job.status = "running"
                job.updated_at = time.time()
            try:
                self._process(job)
            except TTSCancelled:
                with self._lock:
                    job.status = "cancelled"
                    job.message = "Cancelado (progreso guardado para reanudar)"
                    job.current_chapter = None
                    job.updated_at = time.time()
            except Exception as exc:
                tb = traceback.format_exc()
                with self._lock:
                    job.status = "error"
                    job.error = str(exc) or exc.__class__.__name__
                    job.message = f"Error: {job.error}"
                    job.updated_at = time.time()
                if job.current_chapter is not None:
                    db.x("UPDATE chapter_audio SET status='error', error=?, updated_at=? WHERE book_id=? AND voice_key=? AND chapter_idx=?",
                         (str(exc)[:500], db.now_iso(), job.book_id, job.voice_key, job.current_chapter))
                print(f"[tts] job {job.id} error: {exc}\n{tb}", flush=True)
            finally:
                if job.status == "running":
                    with self._lock:
                        job.status = "done"
                        job.message = "Generación completada"
                        job.current_chapter = None
                        job.updated_at = time.time()
                self._queue.task_done()

    def _process(self, job: Job) -> None:
        while True:
            if job.cancel:
                raise TTSCancelled()
            ch = self._next_chapter_idx(job)
            if ch is None:
                return
            job.current_chapter = ch
            job.message = f"Sintetizando capítulo {ch + 1} de {len(self._all_chapters(job.book_id))}…"
            job.updated_at = time.time()
            row = db.q1("SELECT total_sentences FROM chapter_audio WHERE book_id=? AND voice_key=? AND chapter_idx=?",
                        (job.book_id, job.voice_key, ch))
            total_ch = int(row["total_sentences"]) if row and row["total_sentences"] else 0
            db.x("UPDATE chapter_audio SET status='running', error='', updated_at=? WHERE book_id=? AND voice_key=? AND chapter_idx=?",
                 (db.now_iso(), job.book_id, job.voice_key, ch))
            # si se reanuda con frases ya hechas, el contador del job debe reflejarlas
            done_before = db.q1("SELECT done_sentences FROM chapter_audio WHERE book_id=? AND voice_key=? AND chapter_idx=?",
                                (job.book_id, job.voice_key, ch))["done_sentences"]
            base_done = job.done_sentences - min(done_before, job.done_sentences) if done_before else job.done_sentences

            def on_progress(done: int, total: int, _ch=ch, _base=base_done) -> None:
                job.done_sentences = max(job.done_sentences, _base + done)
                job.updated_at = time.time()
                db.x("UPDATE chapter_audio SET done_sentences=?, progress=?, updated_at=? WHERE book_id=? AND voice_key=? AND chapter_idx=?",
                     (done, done / max(1, total), db.now_iso(), job.book_id, job.voice_key, _ch))

            try:
                result = synthesize_chapter(job.book_id, job.voice_key, ch, on_progress=on_progress,
                                            should_cancel=lambda: job.cancel)
            except TTSCancelled:
                db.x("UPDATE chapter_audio SET status='pending', updated_at=? WHERE book_id=? AND voice_key=? AND chapter_idx=?",
                     (db.now_iso(), job.book_id, job.voice_key, ch))
                raise
            db.x(
                "UPDATE chapter_audio SET status='done', progress=1, done_sentences=total_sentences, duration_ms=?, timings_json=?, error='', updated_at=? "
                "WHERE book_id=? AND voice_key=? AND chapter_idx=?",
                (result["duration_ms"], json.dumps(result["timings"], ensure_ascii=False), db.now_iso(), job.book_id, job.voice_key, ch),
            )
            # asegurar contador global coherente
            job.done_sentences = max(job.done_sentences, base_done + total_ch)
            job.done_chapters += 1
            job.current_chapter = None
            job.updated_at = time.time()

    @staticmethod
    def _all_chapters(book_id: str) -> list[int]:
        return [r["idx"] for r in db.q("SELECT idx FROM chapters WHERE book_id=? ORDER BY idx", (book_id,))]


manager = TTSManager()
