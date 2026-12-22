"""Utilidades de texto: división en frases, limpieza, mayúsculas, tokens."""
from __future__ import annotations

import re
import unicodedata

# ─────────────────────────── Abreviaturas ───────────────────────────
ABBREVS = {
    "sr", "sra", "srta", "dr", "dra", "ud", "uds", "vd", "vds", "pág", "pág",
    "pág", "núm", "núm", "art", "cap", "av", "avda", "lic", "ing", "prof", "gral",
    "cnel", "tte", "sgt", "vol", "ed", "trad", "sig", "fig", "ej", "aprox", "máx",
    "mín", "nro", "esq", "pdte", "atte", "pto", "fra", "cía", "aprox", "dcha",
    "izda", "tel", "tlf", "dpto", "est", "p.ej", "etc", "ee", "uu", "cc", "aa",
    "ff", "jj", "kk", "ll", "mm", "nn", "pp", "qq", "rr", "ss", "tt", "vv", "ww",
    "xx", "yy", "zz", "es", "ee.uu", "a.c", "d.c", "a.m", "p.m",
}

_PUNCT_RUN = re.compile(r"[.!?…]+[»”\"'’)\]]*(?=\s|$)")
_ROMAN = re.compile(r"^[IVXLCDM]+$")
_ROMAN_NUMBERS = {
    "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII",
    "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX", "XXI", "XXII",
    "XXIII", "XXIV", "XXV", "XXX", "XL", "L",
}
_ALNUM = re.compile(r"[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]")


def _split_long(sentence: str, limit: int = 420) -> list[str]:
    """Si una frase es larguísima y sin puntuación final, la parte por ; : o ,."""
    if len(sentence) <= limit:
        return [sentence]
    window = sentence[:limit]
    for seps in (";", ":", "—", ",", " "):
        idx = window.rfind(seps)
        if idx >= limit * 0.35:
            head = sentence[: idx + (1 if seps != " " else 0)].strip()
            tail = sentence[idx + (1 if seps != " " else 0):].strip()
            if head and tail:
                return [head] + _split_long(tail, limit)
    return [sentence]


def split_sentences(text: str) -> list[str]:
    """Divide un párrafo en frases respetando abreviaturas, diálogos y comillas."""
    text = re.sub(r"\s+", " ", text or "").strip()
    if not text:
        return []
    cuts: list[int] = []
    for m in _PUNCT_RUN.finditer(text):
        end = m.end()
        j = end
        while j < len(text) and text[j].isspace():
            j += 1
        if j >= len(text):
            cuts.append(end)
            continue
        nxt = text[j]
        punct_full = m.group(0)
        core_match = re.match(r"[.!?…]+", punct_full)
        core = core_match.group(0) if core_match else "."
        # nunca cortar si lo siguiente empieza en minúscula o dígito
        if nxt.islower():
            continue
        if nxt.isdigit() and core == ".":
            continue
        # inciso de diálogo: "—se dijo" (minúscula tras el guion)
        if nxt in "—–-":
            l = j + 1
            while l < len(text) and text[l].isspace():
                l += 1
            if l < len(text) and (text[l].islower() or text[l] in ",;:"):
                continue
        if core in (".", ".."):
            k = m.start() - 1
            while k >= 0 and text[k].isspace():
                k -= 1
            w_end = k + 1
            while k >= 0 and (text[k].isalnum() or text[k] in "'’"):
                k -= 1
            token = text[k + 1:w_end]
            low = token.lower()
            if token and low not in ("etc", "etcétera", "etcetera"):
                if low in ABBREVS or (len(token) == 1 and token.isalpha()):
                    continue
                if len(token) <= 2 and token.isupper() and token.isalpha():
                    # siglas tipo "EE. UU.", "FF. AA."
                    continue
        # no cortar si el candidato es solo un signo de apertura/cierre repetido
        cuts.append(end)

    sentences: list[str] = []
    start = 0
    for c in cuts:
        s = text[start:c].strip()
        if s:
            sentences.append(s)
        start = c
    tail = text[start:].strip()
    if tail:
        sentences.append(tail)

    merged: list[str] = []
    pending = ""
    for s in sentences:
        if not _ALNUM.search(s):
            # fragmento sin letras ni números (adornos, guiones sueltos)
            if merged:
                merged[-1] = (merged[-1] + " " + s).strip()
            else:
                pending = (pending + " " + s).strip()
            continue
        if pending:
            s = (pending + " " + s).strip()
            pending = ""
        merged.extend(_split_long(s))
    if pending and merged:
        merged[-1] += " " + pending

    # fusionar fragmentos que quedaron demasiado cortos y sin verbo? No: respetar el original.
    out: list[str] = []
    for s in merged:
        s = re.sub(r"\s+", " ", s).strip()
        if s:
            out.append(s)
    return out


# ─────────────────────────── Limpieza para TTS ───────────────────────────
def apply_replacements(text: str, replacements: list[dict] | None) -> str:
    """Aplica el diccionario de pronunciación (reemplazos literales por palabra)."""
    if not replacements:
        return text
    items = []
    for r in replacements:
        src = (r.get("from") or "").strip()
        dst = (r.get("to") or "").strip()
        if src:
            items.append((src, dst))
    items.sort(key=lambda x: -len(x[0]))
    for src, dst in items:
        try:
            pat = re.compile(r"(?<!\w)" + re.escape(src) + r"(?!\w)", re.IGNORECASE)
            text = pat.sub(lambda _m, d=dst: d, text)
        except re.error:
            text = text.replace(src, dst)
    return text


def clean_for_tts(text: str, replacements: list[dict] | None = None) -> str:
    """Prepara una frase para el motor de voz sin cambiar su contenido esencial."""
    t = apply_replacements(text, replacements)
    t = t.replace("\u00ad", "").replace("\ufeff", "")
    t = re.sub(r"\[\d+\]", "", t)          # citas tipo [1]
    t = t.replace("*", "").replace("`", "")
    t = re.sub(r"\s+", " ", t).strip()
    return t


# ─────────────────────────── Tokens / palabras ───────────────────────────
def word_tokens(text: str) -> list[dict]:
    """Devuelve tokens con su texto original y su forma 'limpia' alfanumérica."""
    out = []
    for m in re.finditer(r"\S+", text):
        raw = m.group(0)
        clean = "".join(ch for ch in raw if ch.isalnum())
        out.append({"text": raw, "clean": clean, "start": m.start(), "end": m.end()})
    return out


def roman_is_numeral(core: str) -> bool:
    return bool(core) and core.upper() in _ROMAN_NUMBERS


# ─────────────────────────── Mayúsculas / minúsculas ───────────────────────────
def _cap_first(w: str) -> str:
    for i, ch in enumerate(w):
        if ch.isalpha():
            return w[:i] + ch.upper() + w[i + 1:]
    return w


def sentence_case_es(s: str) -> str:
    """'LA METAMORFOSIS' -> 'La metamorfosis'; 'CAPÍTULO I' -> 'Capítulo I'."""
    s = re.sub(r"\s+", " ", (s or "").strip())
    if not s:
        return s
    if not s.isupper():
        return s
    words = s.lower().split(" ")
    out: list[str] = []
    cap_next = True
    for w in words:
        core = w.strip(".,;:¿?¡!()«»\"'—–")
        uppercase_core = _ROMAN.match(core.upper()) if core else None
        if uppercase_core and roman_is_numeral(core):
            out.append(_cap_first(w.replace(core, core.upper())))
        elif cap_next:
            out.append(_cap_first(w))
        else:
            out.append(w)
        cap_next = w.endswith((":", ".", "?", "!", "…"))
    res = " ".join(out)
    return _cap_first(res)


NAME_PARTICLES = {
    "de", "del", "la", "las", "el", "los", "y", "e", "o", "u", "da", "do", "dos",
    "das", "van", "von", "der", "den", "di", "le", "du", "des", "bin", "ibn",
}


def name_case(s: str) -> str:
    """'FRANZ KAFKA' -> 'Franz Kafka'; 'FEDERICO GARCÍA LORCA' -> 'Federico García Lorca'."""
    s = re.sub(r"\s+", " ", (s or "").strip())
    if not s or not s.isupper():
        return s
    out = []
    for i, p in enumerate(s.lower().split(" ")):
        if i > 0 and p in NAME_PARTICLES:
            out.append(p)
        else:
            out.append("-".join(_cap_first(seg) for seg in p.split("-")))
    return " ".join(out)


def looks_like_person_name(s: str) -> bool:
    s = re.sub(r"\s+", " ", (s or "").strip())
    if not s or len(s) > 60:
        return False
    if any(ch.isdigit() for ch in s):
        return False
    if re.search(r"https?|www\.|@|cap[ií]tulo|libro|novela|obra|edici[oó]n|colecci[oó]n|tomo|volumen|traducci[oó]n|t[ií]tulo|autor|gratis|pdf|epub", s, re.I):
        return False
    if not re.fullmatch(r"[A-Za-zÁÉÍÓÚÜÑáéíóúüñŸÇÀÂÄÈÊËÎÏÔÖÙÛÜŸÆŒ.'’\- ]+", s):
        return False
    words = [w for w in re.split(r"\s+", s) if w]
    if not (2 <= len(words) <= 5):
        return False
    for w in words:
        if len(w) == 1 and w not in ("y", "e", "Y", "E"):
            return False
        if not w[0].isupper():
            return False
    return True


# ─────────────────────────── Basura de PDFs / web ───────────────────────────
def is_junk_line(text: str) -> bool:
    plain = (text or "").strip()
    if not plain:
        return True
    low = plain.lower()
    desp = re.sub(r"\s+", "", low)
    if len(plain) < 220 and re.search(r"https?://|www\.|blogspot\.|\.blogspot|\.com/|\.net/|\.org/", desp):
        return True
    if len(plain) < 90 and (
        any(p in low for p in (
            "más libros gratis", "mas libros gratis", "libros gratis en", "descargar más libros",
            "descargar mas libros", "visita nuestra web", "todos los derechos reservados",
            "ninguna parte de esta", "queda prohibida la reproducción",
        ))
        or any(p in desp for p in ("librosgratis", "maslibrosgratis", "descargarmaslibros", "librosgratisen"))
    ):
        return True
    return False


# ─────────────────────────── Nombres de archivo ───────────────────────────
def safe_filename(name: str, fallback: str = "audiolibro") -> str:
    name = unicodedata.normalize("NFC", name or "")
    name = re.sub(r'[\\/:*?"<>|\r\n\t]+', " ", name)
    name = re.sub(r"\s+", " ", name).strip(" .")
    return name[:120] or fallback


def title_from_filename(filename: str) -> str:
    stem = re.sub(r"\.[A-Za-z0-9]{2,5}$", "", filename or "")
    stem = stem.replace("_", " ").replace("-", " ").strip()
    stem = re.sub(r"\s+", " ", stem)
    if not stem:
        return "Sin título"
    if stem.isupper() or stem.islower():
        return sentence_case_es(stem.upper())
    return stem
