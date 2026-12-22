"""Lectura e importación de libros: PDF, EPUB, TXT, MD, DOCX y HTML.

Todos los parsers devuelven un diccionario normalizado:
{
    "title": str, "author": str, "language": str, "description": str,
    "cover": bytes | None, "source_type": "pdf" | "epub" | ...,
    "chapters": [ {"title": str, "paragraphs": [str, ...]} ],
}
"""
from __future__ import annotations

import io
import re
from collections import Counter
from pathlib import Path

from . import config
from .textutil import (
    _ALNUM, is_junk_line, looks_like_person_name, name_case, safe_filename,
    sentence_case_es, title_from_filename,
)

CHAP_RE = re.compile(
    r"^(cap[ií]tulo|parte|libro|pr[oó]logo|ep[ií]logo|introducci[oó]n|prefacio|"
    r"ap[eé]ndice|conclusi[oó]n|dedicatoria|nota preliminar|acto|escena|jornada)\b",
    re.I,
)
ROMAN_LINE_RE = re.compile(r"^[IVXLCDM]{1,6}\.?$")


class BookImportError(Exception):
    pass


# ─────────────────────────── utilidades comunes ───────────────────────────
def _clean_par(text: str) -> str:
    text = (text or "").replace("\u00a0", " ").replace("\u00ad", "").replace("\ufeff", "")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\s*\n\s*", " ", text)
    return text.strip()


def _is_valid_paragraph(text: str) -> bool:
    if len(text) < 2 or not _ALNUM.search(text):
        return False
    if is_junk_line(text):
        return False
    return True


def _split_paragraphs_balanced(paragraphs: list[str], target: int) -> list[list[str]]:
    total = sum(len(p) for p in paragraphs)
    if total <= target * 1.5 or len(paragraphs) < 4:
        return [paragraphs]
    n = max(2, round(total / target))
    per = total / n
    parts: list[list[str]] = []
    cur: list[str] = []
    cum = 0
    k = 0
    for i, p in enumerate(paragraphs):
        cur.append(p)
        cum += len(p)
        # ¿cerrar parte? cuando pasamos el umbral de la parte k y aún quedan partes
        if k < n - 1 and cum >= per * (k + 1) - per * 0.18 and i < len(paragraphs) - 1:
            parts.append(cur)
            cur = []
            k += 1
    if cur:
        if parts and len(cur) == 1 and len(cur[0]) < per * 0.35:
            parts[-1].extend(cur)
        else:
            parts.append(cur)
    return parts


def _finalize_chapters(raw_chapters: list[dict], auto_split: bool = True, target: int | None = None) -> list[dict]:
    target = target or config.AUTO_CHAPTER_CHARS
    chapters: list[dict] = []
    for ch in raw_chapters:
        paras: list[str] = []
        seen_recent: list[str] = []
        for p in ch.get("paragraphs", []):
            cp = _clean_par(p)
            if not _is_valid_paragraph(cp):
                continue
            if cp.lower() in ("fin", "the end", "fin.", "the end."):
                # marcar para posible eliminación al final
                paras.append(cp)
                continue
            paras.append(cp)
        # eliminar "FIN" si está al final del capítulo
        while paras and paras[-1].lower().strip(" .") in ("fin", "the end"):
            paras.pop()
        if paras:
            chapters.append({"title": (ch.get("title") or "").strip(), "paragraphs": paras})

    if not chapters:
        raise BookImportError("No se pudo extraer texto legible del libro.")

    total_chars = sum(len(p) for c in chapters for p in c["paragraphs"])
    if len(chapters) == 1 and auto_split and total_chars > target * 1.6:
        parts = _split_paragraphs_balanced(chapters[0]["paragraphs"], target)
        if len(parts) > 1:
            base_title = chapters[0]["title"]
            chapters = []
            for i, part in enumerate(parts):
                title = base_title if (i == 0 and base_title and base_title not in ("Texto completo", "Inicio", "Contenido")) else f"Parte {i + 1}"
                chapters.append({"title": title, "paragraphs": part})

    for i, ch in enumerate(chapters):
        if not ch["title"]:
            ch["title"] = f"Parte {i + 1}" if len(chapters) > 1 else "Texto completo"
    return chapters


def _relative_path(filename: str, source_type: str) -> str:
    name = safe_filename(filename)
    if not name.lower().endswith("." + source_type):
        name = f"{name}.{source_type}"
    return name


def _build_from_blocks(blocks: list[tuple[str, str]], default_title: str) -> list[dict]:
    """Construye capítulos a partir de bloques ('h', texto) / ('p', texto)."""
    chapters: list[dict] = []
    cur: dict | None = None
    for kind, text in blocks:
        text = _clean_par(text)
        if not text:
            continue
        if kind == "h":
            text = sentence_case_es(text) if text.isupper() else text
            if cur is None or cur["paragraphs"]:
                cur = {"title": text, "paragraphs": []}
                chapters.append(cur)
            else:
                cur["title"] = text
        else:
            if not _is_valid_paragraph(text):
                continue
            if cur is None:
                cur = {"title": default_title, "paragraphs": []}
                chapters.append(cur)
            cur["paragraphs"].append(text)
    return chapters


# ─────────────────────────── PDF ───────────────────────────
_META_BAD_AUTHORS = {
    "admin", "administrador", "user", "usuario", "winue", "unknown", "desconocido",
    "microsoft", "word", "pc", "windows", "owner", "propietario", "author", "autor",
    "usuario de windows", "usuario windows",
}


def _valid_meta_title(t: str) -> bool:
    t = (t or "").strip()
    if len(t) < 2 or len(t) > 200:
        return False
    low = t.lower()
    if low in ("untitled", "sin título", "sin titulo", "documento sin título", "documento sin titulo", "title", "título"):
        return False
    if re.search(r"\.(docx?|pdf|indd|txt|rtf)$", low) or low.startswith("microsoft word"):
        return False
    if re.search(r"https?://|www\.", low):
        return False
    if not _ALNUM.search(t):
        return False
    return True


def _valid_meta_author(a: str) -> bool:
    a = (a or "").strip()
    if len(a) < 3 or len(a) > 80:
        return False
    low = a.lower()
    if low in _META_BAD_AUTHORS:
        return False
    if any(ch.isdigit() for ch in a) or re.search(r"https?|www\.|@", low):
        return False
    if not re.search(r"[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]", a):
        return False
    words = [w for w in re.split(r"\s+", a) if w]
    if len(words) < 2:
        return False
    return True


def _looks_like_chapter_heading(text: str) -> bool:
    t = text.strip()
    if not (2 <= len(t) <= 80):
        return False
    if t.endswith((".", ",", ";", ":")):
        return False
    return bool(CHAP_RE.match(t) or ROMAN_LINE_RE.match(t))


def parse_pdf(path: Path, filename: str) -> dict:
    """Intenta primero pdftotext (capítulos numerados limpios) y cae a PyMuPDF si no aplica."""
    pdftotext_result = _parse_pdf_pdftotext(path, filename)
    if pdftotext_result is not None:
        return pdftotext_result
    return _parse_pdf_pymupdf(path, filename)


def _parse_pdf_pymupdf(path: Path, filename: str) -> dict:
    try:
        import pymupdf
    except Exception as exc:  # pragma: no cover
        raise BookImportError(f"PyMuPDF no está disponible: {exc}")

    try:
        doc = pymupdf.open(str(path))
    except Exception as exc:
        raise BookImportError(f"No se pudo abrir el PDF: {exc}")

    meta = doc.metadata or {}
    pages: list[list[dict]] = []
    for pno, page in enumerate(doc):
        try:
            d = page.get_text("dict")
        except Exception:
            pages.append([])
            continue
        lines = []
        for block in d.get("blocks", []):
            if block.get("type") != 0:
                continue
            for ln in block.get("lines", []):
                spans = ln.get("spans", [])
                text = "".join(s.get("text", "") for s in spans)
                if not text.strip():
                    continue
                sized = [(float(s.get("size", 0)), len(s.get("text", "").strip())) for s in spans if s.get("text", "").strip()]
                tot = sum(n for _, n in sized)
                size = sum(sz * n for sz, n in sized) / tot if tot else 12.0
                bold = any(("bold" in str(s.get("font", "")).lower()) or (int(s.get("flags", 0)) & 16) for s in spans)
                x0, y0, x1, y1 = ln.get("bbox", (0, 0, 0, 0))
                lines.append({
                    "page": pno, "x0": float(x0), "y0": float(y0), "x1": float(x1), "y1": float(y1),
                    "size": size, "bold": bold, "font": str(spans[0].get("font", "")) if spans else "",
                    "text": re.sub(r"\s+", " ", text).strip(),
                })
        pages.append(lines)

    all_lines = [l for pg in pages for l in pg]
    if not all_lines:
        doc.close()
        raise BookImportError("El PDF no contiene texto seleccionable. Si es un escaneo, necesitaría OCR.")

    # Tamaño de fuente del cuerpo (ponderado por caracteres)
    size_counter: Counter = Counter()
    for l in all_lines:
        if len(l["text"]) >= 8 and not is_junk_line(l["text"]):
            size_counter[round(l["size"], 1)] += len(l["text"])
    if not size_counter:
        size_counter[round(max(l["size"] for l in all_lines), 1)] = 1
    body_size = size_counter.most_common(1)[0][0]

    def page_body_chars(lines: list[dict]) -> int:
        return sum(len(l["text"]) for l in lines
                   if 0.78 * body_size <= l["size"] <= 1.28 * body_size and not is_junk_line(l["text"]))

    body_start = 0
    for i, pg in enumerate(pages):
        if page_body_chars(pg) >= 200:
            body_start = i
            break

    # ── Metadatos: etiquetas explícitas, portada interior, metadatos PDF, nombre de archivo
    explicit_title = explicit_author = ""
    label_pages = range(0, min(len(pages), max(body_start, 3) + 1))
    for pno in label_pages:
        for l in pages[pno]:
            txt = l["text"]
            if is_junk_line(txt):
                continue
            m = re.match(r"^\s*(?:t[ií]tulo|title)\s*[:\-–]\s*(.+)$", txt, re.I)
            if m and not explicit_title:
                explicit_title = m.group(1).strip()
            m = re.match(r"^\s*(?:autor(?:a|es)?|author)\s*[:\-–]\s*(.+)$", txt, re.I)
            if m and not explicit_author:
                explicit_author = m.group(1).strip()

    title_candidates: list[dict] = []
    for pno in range(0, min(body_start, len(pages))):
        big = [l for l in pages[pno]
               if l["size"] >= body_size * 1.35 and len(l["text"]) >= 2
               and _ALNUM.search(l["text"]) and not is_junk_line(l["text"])]
        big.sort(key=lambda l: (round(l["y0"]), l["x0"]))
        title_candidates.extend(big)

    title = author = ""
    title_page: int | None = None
    if title_candidates:
        first = title_candidates[0]
        title = first["text"].strip()
        title_page = first["page"]
        for cand in title_candidates[1:]:
            if looks_like_person_name(cand["text"]):
                author = cand["text"].strip()
                break

    meta_title = (meta.get("title") or "").strip()
    meta_author = (meta.get("author") or "").strip()

    if explicit_title:
        title = explicit_title
    if explicit_author:
        author = explicit_author

    if not title:
        if _valid_meta_title(meta_title):
            title = meta_title
        else:
            title = title_from_filename(filename)
    if not author:
        # un "por X" o "by X" en las primeras líneas
        for l in all_lines[:40]:
            m = re.match(r"^\s*(?:por|by)\s+([A-ZÁÉÍÓÚÜÑ][\wÁÉÍÓÚÜÑáéíóúüñ.'’-]+(?:\s+[A-ZÁÉÍÓÚÜÑ][\wÁÉÍÓÚÜÑáéíóúüñ.'’-]+){0,4})\s*$", l["text"])
            if m and looks_like_person_name(m.group(1)):
                author = m.group(1)
                break
    if not author and _valid_meta_author(meta_author):
        author = meta_author

    title = sentence_case_es(title) if title.isupper() else re.sub(r"\s+", " ", title).strip()
    author = name_case(author) if author.isupper() else re.sub(r"\s+", " ", author).strip()

    # ── Cuerpo: estadísticas de líneas
    body_lines = [l for pg in pages[body_start:] for l in pg
                  if not is_junk_line(l["text"])
                  and 0.76 * body_size <= l["size"] <= 1.30 * body_size]
    if body_lines:
        x0_mode = Counter(round(l["x0"] / 2) * 2 for l in body_lines).most_common(1)[0][0]
        left_margin = float(x0_mode)
        x1s = sorted(l["x1"] for l in body_lines)
        right_margin = x1s[int(len(x1s) * 0.9)] if x1s else 400.0
        gaps = []
        for pg in pages[body_start:]:
            bl = sorted([l for l in pg if 0.76 * body_size <= l["size"] <= 1.30 * body_size], key=lambda l: l["y0"])
            for a, b in zip(bl, bl[1:]):
                dy = b["y0"] - a["y0"]
                if 0.7 * body_size < dy < 2.2 * body_size:
                    gaps.append(dy)
        line_dy = sorted(gaps)[len(gaps) // 2] if gaps else body_size * 1.2
    else:
        left_margin, right_margin, line_dy = 0.0, 400.0, body_size * 1.2

    raw_chapters: list[dict] = []
    cur_chapter: dict | None = None
    cur_text = ""
    prev_y0: float | None = None
    prev_x1 = 0.0
    prev_x0 = 0.0
    prev_page = -1
    prev_text_end = ""

    def flush_par() -> None:
        nonlocal cur_text
        if cur_chapter is not None and cur_text.strip():
            cur_chapter["paragraphs"].append(cur_text.strip())
        cur_text = ""

    def start_heading(text: str) -> None:
        nonlocal cur_chapter
        flush_par()
        text = re.sub(r"\s+", " ", text).strip()
        if text.isupper():
            text = sentence_case_es(text)
        if cur_chapter is None or cur_chapter["paragraphs"]:
            cur_chapter = {"title": text, "paragraphs": []}
            raw_chapters.append(cur_chapter)
        else:
            cur_chapter["title"] = text

    for pno in range(body_start, len(pages)):
        lines = [l for l in pages[pno] if not is_junk_line(l["text"]) and l["size"] >= body_size * 0.76]
        lines.sort(key=lambda l: (round(l["y0"]), l["x0"]))
        for l in lines:
            text = l["text"].strip()
            size = l["size"]
            is_big = size > body_size * 1.32
            if is_big and len(text) <= 120 and _ALNUM.search(text):
                start_heading(text)
                prev_y0 = None
                prev_page = pno
                continue
            if _looks_like_chapter_heading(text) and size >= body_size * 0.95 and not is_big:
                # solo si la línea es corta y comienza con palabra de capítulo
                if CHAP_RE.match(text) or (ROMAN_LINE_RE.match(text) and l["bold"]):
                    start_heading(text)
                    prev_y0 = None
                    prev_page = pno
                    continue
            if size < body_size * 0.76:
                continue
            if is_big:
                # texto grande largo: tratar como cuerpo
                pass

            if cur_chapter is None:
                cur_chapter = {"title": "", "paragraphs": []}
                raw_chapters.append(cur_chapter)

            new_par = False
            if cur_text.strip():
                if pno != prev_page:
                    indented = l["x0"] > left_margin + 6
                    ends_term = bool(re.search(r"[.!?…»”\"']$", cur_text.rstrip()))
                    if indented or ends_term:
                        new_par = True
                else:
                    indented = l["x0"] > left_margin + 5
                    gap = (l["y0"] - prev_y0) if prev_y0 is not None else 0.0
                    prev_short = prev_x1 < right_margin - 0.10 * max(1.0, right_margin - left_margin)
                    ends_term = bool(re.search(r"[.!?…»”\"']$", cur_text.rstrip()))
                    if indented:
                        new_par = True
                    elif gap > line_dy * 1.55:
                        new_par = True
                    elif prev_short and ends_term and l["x0"] <= left_margin + 5:
                        new_par = True
            if new_par:
                flush_par()

            if cur_text:
                if cur_text.endswith("-") and len(cur_text) > 1 and cur_text[-2].isalnum() and text[:1].islower():
                    cur_text = cur_text[:-1] + text
                else:
                    cur_text = cur_text + " " + text
            else:
                cur_text = text
            prev_y0 = l["y0"]
            prev_x1 = l["x1"]
            prev_x0 = l["x0"]
            prev_page = pno
    flush_par()

    # Portada: renderizar la página del título (o la primera)
    cover: bytes | None = None
    try:
        page_idx = title_page if title_page is not None else 0
        page = doc[page_idx]
        zoom = 640.0 / max(1.0, float(page.rect.width))
        pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
        cover = pix.tobytes("jpeg", jpg_quality=82)
    except Exception:
        cover = None
    finally:
        doc.close()

    chapters = _finalize_chapters(raw_chapters, auto_split=True)
    return {
        "title": title or title_from_filename(filename),
        "author": author,
        "language": "es",
        "description": "",
        "cover": cover,
        "source_type": "pdf",
        "chapters": chapters,
    }


# ─────────────────────────── PDF con pdftotext (fallback para capítulos numerados limpios) ───────────────────────────

_PDF_ALL_CAPS = re.compile(r"^[A-ZÁÉÍÓÚÜÑ0-9\s,.'’\-–—:;¡!?]{2,82}$")
_PDF_PART = re.compile(r"^(LIBRO|PARTE)\s+\S.+$", re.I)
_PDF_SPECIAL = re.compile(r"^(PROLOGO|PRÓLOGO|EPILOGO|EPÍLOGO|PREFACIO|INTRODUCCIÓN|INTRODUCCION|NOTA|APÉNDICE|APENDICE)\b")
_PDF_PAGE_NUM = re.compile(r"^\d{1,4}$")
_PDF_CHAPTER_NUM = re.compile(r"^\d{1,3}$")

_PDF_ACCENTS = [
    ("prologo", "prólogo"), ("reunion", "reunión"), ("compañia", "compañía"),
    ("conspiracion", "conspiración"), ("tumulos", "túmulos"), ("a traves", "a través"),
    ("cienagas", "ciénagas"), ("está cerrada", "está cerrada"), ("aromaticas", "aromáticas"),
    ("smeagol", "sméagol"),
]
_PDF_PARTICLES = {"de", "del", "la", "las", "el", "los", "y", "e", "o", "u", "a", "en", "con", "por", "para", "al", "un", "una", "unos", "unas"}


def _pdf_cap_word(w: str) -> str:
    for i, ch in enumerate(w):
        if ch.isalpha():
            return w[:i] + ch.upper() + w[i + 1:]
    return w


def _pdf_pretty_heading(text: str) -> str:
    s = re.sub(r"\s+", " ", (text or "").strip())
    if s.isupper():
        s = s.lower()
    for a, b in _PDF_ACCENTS:
        s = re.sub(rf"(?<!\w){re.escape(a)}(?!\w)", b, s)
    parts = []
    for w in s.split(" "):
        if not w:
            parts.append(w)
            continue
        sub = re.split(r"([-–—])", w)
        out = []
        for p in sub:
            if p in "-–—" or not p:
                out.append(p)
            elif p not in _PDF_PARTICLES:
                out.append(_pdf_cap_word(p))
            else:
                out.append(p)
        parts.append("".join(out))
    res = " ".join(parts)
    return _pdf_cap_word(res)


def _pdf_detect_allcaps(s: str) -> bool:
    s = s.strip()
    if not (3 <= len(s) <= 82):
        return False
    if not _PDF_ALL_CAPS.match(s):
        return False
    if sum(ch.isalpha() for ch in s) < 3:
        return False
    if s.endswith((",", ";", ":")):
        return False
    return True


def _pdf_is_all_upper(s: str) -> bool:
    letters = [ch for ch in s if ch.isalpha()]
    return bool(letters) and sum(1 for ch in letters if ch.isupper()) / len(letters) > 0.85


def _pdf_clean_pages(text: str) -> list[list[str]]:
    raw_pages = text.split("\f")
    pages: list[list[str]] = []
    for pg in raw_pages:
        pages.append([l.rstrip() for l in pg.splitlines()])
    # cabeceras repetidas al inicio
    first_counts: Counter = Counter()
    for lines in pages:
        nonempty = [l.strip() for l in lines if l.strip()]
        if nonempty:
            first_counts[nonempty[0]] += 1
    n_nonempty = sum(1 for lines in pages if any(l.strip() for l in lines))
    headers = {h for h, c in first_counts.items()
               if c >= max(3, int(n_nonempty * 0.3)) and len(h) <= 90}
    cleaned: list[list[str]] = []
    for lines in pages:
        if headers:
            for i, l in enumerate(lines[:4]):
                if l.strip() in headers:
                    lines[i] = ""
                    break
        nonempty_idx = [i for i, l in enumerate(lines) if l.strip()]
        if nonempty_idx:
            last_i = nonempty_idx[-1]
            if _PDF_PAGE_NUM.fullmatch(lines[last_i].strip()) and len(nonempty_idx) > 2:
                lines[last_i] = ""
        cleaned.append(lines)
    return cleaned


def _parse_pdf_pdftotext(path: Path, filename: str) -> dict | None:
    """Extrae capítulos con pdftotext -layout cuando hay ≥2 capítulos numerados
    (número + título en mayúsculas). Devuelve None si no aplica."""
    try:
        import shutil
        import subprocess
        exe = shutil.which("pdftotext")
        if not exe:
            return None
        res = subprocess.run(
            [exe, "-layout", "-enc", "UTF-8", str(path), "-"],
            capture_output=True, timeout=120,
        )
        if res.returncode != 0 or not res.stdout.strip():
            return None
        text = res.stdout.decode("utf-8", "replace")
    except Exception:
        return None

    pages = _pdf_clean_pages(text)

    # tokens con página/línea/indentación
    tokens: list[dict] = []
    for pno, lines in enumerate(pages):
        for li, l in enumerate(lines):
            if not l.strip():
                continue
            stripped = re.sub(r"\s+", " ", l.strip())
            indent = len(l) - len(l.lstrip(" "))
            tokens.append({"p": pno, "l": li, "indent": indent, "text": stripped, "raw": l})

    n = len(tokens)
    if n == 0:
        return None

    # detectar capítulos numerados: número seguido de título todo mayúsculas
    num_heading_idxs: list[int] = []
    i = 0
    while i < n - 1:
        t = tokens[i]["text"]
        if _PDF_CHAPTER_NUM.fullmatch(t) and _pdf_detect_allcaps(tokens[i + 1]["text"]):
            num_heading_idxs.append(i)
            i += 2
            continue
        i += 1

    if len(num_heading_idxs) < 2:
        return None

    # ── metadatos: título y autor de las primeras páginas
    title = author = ""
    # Buscar etiquetas explícitas "Título:" / "Author:" en las 3 primeras páginas
    for pno in range(min(3, len(pages))):
        nonempty = [l.strip() for l in pages[pno] if l.strip()]
        for ln in nonempty:
            if not title:
                m = re.match(r"^\s*(?:t[ií]tulo|title)\s*[:\-–]\s*(.+)$", ln, re.I)
                if m:
                    title = m.group(1).strip()
            if not author:
                m = re.match(r"^\s*(?:autor(?:a|es)?|author)\s*[:\-–]\s*(.+)$", ln, re.I)
                if m:
                    author = m.group(1).strip()
    # Si no hay etiquetas explícitas, usar la primera línea grande no-allcaps de la página 1
    # El PDF a veces divide el título en varias líneas (ej: "El Señor de los anillos:\nLa Comunidad del anillo")
    if not title:
        for pno in range(min(2, len(pages))):
            nonempty = [l.strip() for l in pages[pno] if l.strip()]
            # Reunir el título posible: si la línea actual corta y la siguiente parece completarla
            for i, ln in enumerate(nonempty):
                if (len(ln) >= 5 and len(ln) <= 120
                        and not _PDF_ALL_CAPS.match(ln)
                        and not ln.startswith(("Tolkien", "J.R.R."))
                        and not ln.startswith(("1", "2", "3", "4", "5", "6", "7", "8", "9"))):
                    # Verificar si hay una línea siguiente que complete el título
                    if i + 1 < len(nonempty):
                        next_ln = nonempty[i + 1]
                        # Combinar si la siguiente línea no es número de página, no es all-caps y tiene sentido
                        if (len(next_ln) >= 3 and not _PDF_ALL_CAPS.match(next_ln)
                                and not next_ln.startswith(("Tolkien", "J.R.R."))
                                and not next_ln.lstrip().isdigit()
                                and len(ln) + len(next_ln) <= 150):
                            combined = (ln + " " + next_ln).strip()
                            # Validar que el combinado tenga sentido (al menos 2 palabras con minúsculas)
                            words = combined.split()
                            if len(words) >= 2 and any(w.islower() for w in words):
                                title = combined
                                break
                    # Si no hay línea siguiente o no combina, usar la línea actual sola
                    if not title:
                        title = ln
                        break
            if title:
                break
    # Fallback: título desde nombre de archivo
    if not title:
        title = title_from_filename(filename)
    # Limpiar etiquetas sobrantes
    title = re.sub(r"^\s*(?:t[ií]tulo|title)\s*[:\-–]\s*", "", title, flags=re.I).strip()
    author = re.sub(r"^\s*(?:autor(?:a|es)?|author)\s*[:\-–]\s*", "", author, flags=re.I).strip()
    if not author:
        author = ""
    # Ajustar mayúsculas
    if title.isupper():
        title = sentence_case_es(title)
    if author and author.isupper():
        author = name_case(author)

    # ── construir capítulos
    chapters: list[dict] = []
    part: str | None = None
    cur: dict | None = None
    started = False
    first_num_idx = num_heading_idxs[0]

    i = 0
    while i < n:
        tok = tokens[i]
        t = tok["text"]

        # inicio de capítulo numerado
        if i in num_heading_idxs and i + 1 < n:
            num = int(t)
            j = i + 1
            title_lines = []
            while j < n and tokens[j]["p"] - tok["p"] <= 2:
                tt = tokens[j]["text"]
                if _pdf_detect_allcaps(tt) and not _PDF_CHAPTER_NUM.fullmatch(tt) and "  " not in tt:
                    if _PDF_PART.match(tt):
                        break
                    title_lines.append(tt)
                    j += 1
                    if len(title_lines) >= 3 or tokens[j - 1]["p"] != tok["p"]:
                        break
                else:
                    break
            if title_lines:
                title_text = _pdf_pretty_heading(" ".join(title_lines))
                full_title = f"{part} · {num}. {title_text}" if part else f"{num}. {title_text}"
                cur = {"title": full_title, "lines": [], "num": num, "part": part}
                chapters.append(cur)
                started = True
                i = j
                continue

        # parte
        if _PDF_PART.match(t) and _pdf_is_all_upper(t):
            part = _pdf_pretty_heading(t)
            i += 1
            continue

        # prólogo / epílogo / especiales
        if _PDF_SPECIAL.fullmatch(t) and tok["indent"] >= 8:
            special_title = _pdf_pretty_heading(t)
            j = i + 1
            k = j
            if k < n and _PDF_CHAPTER_NUM.fullmatch(tokens[k]["text"]):
                k += 1
            if (k < n and tokens[k]["indent"] >= 20 and len(tokens[k]["text"]) <= 60
                    and not tokens[k]["text"].endswith((".", "!", "?", ":", ";"))
                    and not _pdf_detect_allcaps(tokens[k]["text"])
                    and tokens[k]["text"][:1].isupper()):
                special_title += ": " + tokens[k]["text"].lower()
                special_title = _pdf_cap_word(special_title)
                j = k + 1
            cur = {"title": special_title, "lines": [], "num": None, "part": None}
            chapters.append(cur)
            started = True
            i = j
            continue

        # nota de página sin número antes del primer capítulo numerado
        if started and i < first_num_idx and tok["indent"] >= 12 and _pdf_detect_allcaps(t):
            j = i
            hl: list[str] = []
            while (j < n and _pdf_detect_allcaps(tokens[j]["text"])
                   and tokens[j]["p"] == tok["p"] and not _PDF_PART.match(tokens[j]["text"])):
                hl.append(tokens[j]["text"])
                j += 1
            if j < n and len(tokens[j]["text"]) > 50 and len(hl) <= 2:
                cur = {"title": _pdf_pretty_heading(" ".join(hl)), "lines": [], "num": None, "part": None}
                chapters.append(cur)
                i = j
                continue

        if cur is not None:
            cur["lines"].append(tok)
        i += 1

    # ── construir párrafos por capítulo
    for ch in chapters:
        lines = ch.pop("lines")
        paras: list[str] = []
        cur_par = ""
        prev: dict | None = None
        right_edge_cache: dict[int, int] = {}
        for tok in lines:
            raw = tok["raw"].rstrip()
            text = tok["text"]
            # descartar números de página sueltos
            if _PDF_PAGE_NUM.fullmatch(text) and tok["indent"] >= 20:
                continue
            new_par = False
            if cur_par and prev is not None:
                if tok["indent"] >= 2:
                    new_par = True
                if not new_par and prev["short"] and re.search(r"[.!?…»”\"']$", cur_par.rstrip()):
                    if text[:1].isupper() or text[:1] in "«\"“—–-¡¿":
                        new_par = True
                if not new_par and prev["p"] == tok["p"] and tok["l"] - prev["l"] > 1:
                    new_par = True
            if new_par:
                paras.append(cur_par)
                cur_par = ""
            if cur_par:
                if cur_par.endswith("-") and len(cur_par) > 1 and cur_par[-2].isalnum() and text[:1].islower():
                    cur_par = cur_par[:-1] + text
                elif cur_par.endswith("—") or cur_par.endswith("–"):
                    cur_par = cur_par + text
                else:
                    cur_par = cur_par + " " + text
            else:
                cur_par = text
            pno = tok["p"]
            if pno not in right_edge_cache:
                right_edge_cache[pno] = max((len(x["text"]) for x in tokens if x["p"] == pno), default=0)
            prev = {"p": tok["p"], "l": tok["l"],
                    "short": len(text) < right_edge_cache[pno] - 12}
        if cur_par:
            paras.append(cur_par)
        ch["paragraphs"] = [p.strip() for p in paras if p.strip()]

    if not chapters:
        return None

    total_chars = sum(len(p) for c in chapters for p in c["paragraphs"])
    if total_chars < 2000:
        return None

    # título/autor por defecto si no se detectaron
    if not title:
        title = title_from_filename(filename)
    if title.isupper():
        title = sentence_case_es(title)
    if author and author.isupper():
        author = name_case(author)

    chapters_out = _finalize_chapters(chapters, auto_split=False)
    return {
        "title": title or title_from_filename(filename),
        "author": author or "",
        "language": "es",
        "description": "",
        "cover": None,
        "source_type": "pdf",
        "chapters": chapters_out,
    }


# ─────────────────────────── EPUB / HTML ───────────────────────────
_BLOCK_TAGS = ["h1", "h2", "h3", "h4", "h5", "h6", "p", "li", "blockquote", "pre", "dt", "dd"]


def _blocks_from_html(content: bytes | str, heading_levels=("h1", "h2", "h3")) -> list[tuple[str, str]]:
    from bs4 import BeautifulSoup

    try:
        soup = BeautifulSoup(content, "html.parser")
    except Exception:
        return []
    for tag in soup(["script", "style", "svg", "noscript"]):
        tag.decompose()
    for br in soup.find_all("br"):
        br.replace_with("\n")
    blocks: list[tuple[str, str]] = []
    for el in soup.find_all(_BLOCK_TAGS):
        if el.find(_BLOCK_TAGS):
            continue  # solo hojas: evita duplicar contenedores
        txt = el.get_text(" ", strip=True)
        if not txt:
            continue
        txt = txt.replace("\u00a0", " ")
        if el.name in heading_levels:
            blocks.append(("h", re.sub(r"\s+", " ", txt)))
        elif el.name == "pre":
            for part in re.split(r"\n\s*\n", txt):
                blocks.append(("p", part))
        else:
            blocks.append(("p", txt))
    return blocks


def parse_epub(path: Path, filename: str) -> dict:
    import ebooklib
    from ebooklib import epub

    try:
        book = epub.read_epub(str(path), options={"ignore_ncx": True})
    except Exception as exc:
        raise BookImportError(f"No se pudo abrir el EPUB: {exc}")

    def dc(name: str) -> str:
        try:
            vals = book.get_metadata("DC", name)
        except Exception:
            return ""
        for v, _attrs in vals or []:
            if v and str(v).strip():
                return re.sub(r"\s+", " ", str(v)).strip()
        return ""

    title = dc("title") or title_from_filename(filename)
    author = dc("creator")
    language = (dc("language") or "es").split("-")[0].lower()[:5] or "es"
    description = re.sub(r"<[^>]+>", " ", dc("description") or "").strip()
    description = re.sub(r"\s+", " ", description)[:800]

    # Portada
    cover: bytes | None = None
    try:
        images = [it for it in book.get_items() if isinstance(it, epub.EpubImage)]
        picked = None
        for it in images:
            key = f"{it.id} {it.get_name()}".lower()
            if "cover" in key:
                picked = it
                break
        if picked is None and images:
            picked = images[0]
        if picked is not None:
            data = picked.get_content()
            if data:
                cover = data
    except Exception:
        cover = None

    # Spine → bloques
    blocks: list[tuple[str, str]] = []
    for entry in book.spine:
        idref = entry[0] if isinstance(entry, (tuple, list)) else entry
        item = None
        try:
            item = book.get_item_with_id(idref)
        except Exception:
            item = None
        if item is None:
            continue
        if isinstance(item, (epub.EpubNav, epub.EpubNcx, epub.EpubCover, epub.EpubCoverHtml)):
            continue
        if item.get_type() not in (ebooklib.ITEM_DOCUMENT,):
            continue
        name = (item.get_name() or "").lower()
        if "nav" in name or "toc" in name:
            continue
        try:
            blocks.extend(_blocks_from_html(item.get_content()))
        except Exception:
            continue

    chapters = _build_from_blocks(blocks, default_title=title)
    if not chapters:
        raise BookImportError("El EPUB no contiene texto legible.")

    chapters = _finalize_chapters(chapters, auto_split=True)
    return {
        "title": title, "author": author, "language": language, "description": description,
        "cover": cover, "source_type": "epub", "chapters": chapters,
    }


def parse_html(path: Path, filename: str) -> dict:
    raw = _read_text_file(path)
    from bs4 import BeautifulSoup
    soup = BeautifulSoup(raw, "html.parser")
    title = ""
    if soup.title and soup.title.string:
        title = re.sub(r"\s+", " ", soup.title.string).strip()
    h1 = soup.find("h1")
    if not title and h1:
        title = h1.get_text(" ", strip=True)
    author = ""
    meta = soup.find("meta", attrs={"name": re.compile(r"^author$", re.I)})
    if meta and meta.get("content"):
        author = meta["content"].strip()
    blocks = _blocks_from_html(raw)
    chapters = _build_from_blocks(blocks, default_title=title or filename)
    if not chapters:
        raise BookImportError("El HTML no contiene texto legible.")
    return {
        "title": title or title_from_filename(filename), "author": author, "language": "es",
        "description": "", "cover": None, "source_type": "html",
        "chapters": _finalize_chapters(chapters, auto_split=True),
    }


# ─────────────────────────── TXT / Markdown ───────────────────────────
def _read_text_file(path: Path) -> str:
    data = path.read_bytes()
    for enc in ("utf-8-sig", "utf-8", "cp1252", "iso-8859-1"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def _strip_md(text: str) -> str:
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"(\*\*|__|~~|`)", "", text)
    text = re.sub(r"(?<![\w*])\*(?!\s)([^*]+)\*(?!\w)", r"\1", text)
    return text


def _looks_like_heading_line(line: str, markdown: bool = False) -> tuple[bool, str]:
    s = line.strip()
    if markdown and re.match(r"^#{1,4}\s+\S", s):
        return True, re.sub(r"^#{1,4}\s+", "", s).strip()
    if not s or len(s) > 70 or s.endswith((".", ",", ";", ":", "?", "!")):
        return False, s
    if CHAP_RE.match(s):
        return True, s
    if ROMAN_LINE_RE.match(s):
        return True, s
    # línea TODO EN MAYÚSCULAS corta y aislada, con al menos una palabra de 3+ letras
    letters = [c for c in s if c.isalpha()]
    if letters and s.isupper() and 2 <= len(s.split()) <= 8 and len(s) <= 60:
        if any(len(w.strip(".,;:¡!¿?\"'«»()-")) >= 3 for w in s.split()):
            if s.strip(" .").lower() not in ("fin", "the end", "índice", "indice"):
                return True, s
    return False, s


def _chapters_from_text(text: str, default_title: str, markdown: bool = False) -> list[dict]:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    raw_blocks = re.split(r"\n\s*\n+", text)
    blocks: list[tuple[str, str]] = []
    for raw in raw_blocks:
        raw_lines = [ln.rstrip() for ln in raw.split("\n") if ln.strip()]
        if not raw_lines:
            continue
        if markdown:
            raw_lines = [_strip_md(ln) for ln in raw_lines]
        raw_lines = [ln for ln in raw_lines if ln.strip()]
        if not raw_lines:
            continue
        if all(re.fullmatch(r"\s*([-*_]\s*){3,}\s*", ln) for ln in raw_lines):
            continue  # separador
        # ¿encabezado? (bloque de una sola línea, o primera línea de encabezado markdown)
        if len(raw_lines) == 1:
            is_h, htext = _looks_like_heading_line(raw_lines[0], markdown=markdown)
            if is_h:
                blocks.append(("h", htext))
                continue
        first_is_h, first_txt = _looks_like_heading_line(raw_lines[0], markdown=markdown)
        if first_is_h and (markdown and raw_lines[0].lstrip().startswith("#") or CHAP_RE.match(raw_lines[0].strip())):
            blocks.append(("h", first_txt))
            raw_lines = raw_lines[1:]
            if not raw_lines:
                continue
        # párrafo: unir líneas respetando guiones de partición
        para = ""
        for ln in raw_lines:
            s = ln.strip()
            if markdown:
                s = re.sub(r"^>\s*", "", s)
            if not s:
                continue
            if not para:
                para = s
            elif para.endswith("-") and len(para) > 1 and para[-2].isalnum() and s[:1].islower():
                para = para[:-1] + s
            else:
                para = para + " " + s
        if para:
            blocks.append(("p", para))
    return _build_from_blocks(blocks, default_title)


def _extract_txt_metadata(text: str, filename: str) -> tuple[str, str, str]:
    """Devuelve (title, author, texto_sin_cabecera)."""
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    title = author = ""
    consumed: set[int] = set()
    nonempty = [(i, ln.strip()) for i, ln in enumerate(lines[:25]) if ln.strip()]
    for i, ln in nonempty[:12]:
        m = re.match(r"^(?:t[ií]tulo|title)\s*[:\-–]\s*(.+)$", ln, re.I)
        if m and not title:
            title = m.group(1).strip(); consumed.add(i)
        m = re.match(r"^(?:autor(?:a|es)?|author)\s*[:\-–]\s*(.+)$", ln, re.I)
        if m and not author:
            author = m.group(1).strip(); consumed.add(i)
    if not author:
        for i, ln in nonempty[:8]:
            if i in consumed:
                continue
            m = re.match(r"^(?:por|by)\s+(.+)$", ln, re.I)
            if m and looks_like_person_name(m.group(1).strip()):
                author = m.group(1).strip(); consumed.add(i)
                break
    if not title and nonempty:
        i0, l0 = nonempty[0]
        if i0 not in consumed and 2 <= len(l0) <= 80 and not l0.endswith((".", ",", ";")) and _ALNUM.search(l0):
            # primera línea como título si va seguida de "por X" o si el archivo no tiene etiquetas
            if len(nonempty) > 1:
                i1, l1 = nonempty[1]
                if re.match(r"^(?:por|by)\s+", l1, re.I) or i1 in consumed:
                    title = l0; consumed.add(i0)
    if not title:
        title = title_from_filename(filename)
    if not author and len(nonempty) >= 2:
        _i0, l0 = nonempty[0]
        _i1, l1 = nonempty[1]
        if _i0 not in consumed and _i1 not in consumed and looks_like_person_name(l1) and len(l0) <= 80 and not l0.endswith("."):
            # título / autor en dos primeras líneas
            pass
    body = "\n".join(ln for i, ln in enumerate(lines) if i not in consumed)
    return title, author, body


def parse_txt(path: Path, filename: str) -> dict:
    raw = _read_text_file(path)
    title, author, body = _extract_txt_metadata(raw, filename)
    is_md = path.suffix.lower() in (".md", ".markdown")
    default_title = "Texto completo"
    chapters = _chapters_from_text(body, default_title, markdown=is_md)
    if not chapters:
        raise BookImportError("El archivo de texto está vacío.")
    if title and len(chapters) == 1 and chapters[0]["title"] == default_title:
        chapters[0]["title"] = title
    return {
        "title": sentence_case_es(title) if title.isupper() else title,
        "author": name_case(author) if author.isupper() else author,
        "language": "es", "description": "", "cover": None,
        "source_type": "md" if is_md else "txt",
        "chapters": _finalize_chapters(chapters, auto_split=True),
    }


def parse_markdown(path: Path, filename: str) -> dict:
    return parse_txt(path, filename)


# ─────────────────────────── DOCX ───────────────────────────
def parse_docx(path: Path, filename: str) -> dict:
    try:
        import docx
    except Exception as exc:  # pragma: no cover
        raise BookImportError(f"python-docx no está disponible: {exc}")
    try:
        document = docx.Document(str(path))
    except Exception as exc:
        raise BookImportError(f"No se pudo abrir el DOCX: {exc}")
    props = document.core_properties
    title = (props.title or "").strip() or title_from_filename(filename)
    author = (props.author or "").strip()
    if author.lower() in _META_BAD_AUTHORS or author.lower() == "python-docx":
        author = ""
    blocks: list[tuple[str, str]] = []
    for p in document.paragraphs:
        txt = re.sub(r"\s+", " ", p.text or "").strip()
        if not txt:
            continue
        style = ""
        try:
            style = (p.style.name or "").lower() if p.style is not None else ""
        except Exception:
            style = ""
        if style.startswith("heading") or style.startswith("título") or style.startswith("titulo") or style == "title":
            blocks.append(("h", txt))
        else:
            is_h, htxt = _looks_like_heading_line(txt)
            if is_h and (CHAP_RE.match(txt) or ROMAN_LINE_RE.match(txt)):
                blocks.append(("h", htxt))
            else:
                blocks.append(("p", txt))
    for table in document.tables:
        for row in table.rows:
            cells = [re.sub(r"\s+", " ", c.text or "").strip() for c in row.cells]
            joined = " — ".join(c for c in cells if c)
            if joined:
                blocks.append(("p", joined))
    chapters = _build_from_blocks(blocks, default_title=title)
    if not chapters:
        raise BookImportError("El DOCX no contiene texto legible.")
    chapters = _finalize_chapters(chapters, auto_split=True)
    if len(chapters) == 1 and chapters[0]["title"] == title:
        pass
    return {
        "title": title, "author": author, "language": "es", "description": "",
        "cover": None, "source_type": "docx", "chapters": chapters,
    }


# ─────────────────────────── dispatcher ───────────────────────────
def parse_book_file(path: Path, filename: str) -> dict:
    ext = Path(filename).suffix.lower() or path.suffix.lower()
    if ext == ".pdf":
        parsed = parse_pdf(path, filename)
    elif ext == ".epub":
        parsed = parse_epub(path, filename)
    elif ext in (".txt",):
        parsed = parse_txt(path, filename)
    elif ext in (".md", ".markdown"):
        parsed = parse_markdown(path, filename)
    elif ext in (".html", ".htm", ".xhtml"):
        parsed = parse_html(path, filename)
    elif ext == ".docx":
        parsed = parse_docx(path, filename)
    else:
        raise BookImportError(f"Formato no soportado: {ext}. Usa PDF, EPUB, TXT, MD, DOCX o HTML.")
    parsed["title"] = (parsed.get("title") or title_from_filename(filename)).strip()
    parsed["author"] = (parsed.get("author") or "").strip()
    parsed["language"] = parsed.get("language") or "es"
    return parsed
