#!/usr/bin/env python3
"""Genera la demo pública y estática de Audiolibro en docs/ (lista para GitHub Pages).

Uso:
    .venv/bin/python scripts/build_demo.py
    .venv/bin/python scripts/build_demo.py --site-url https://usuario.github.io/audiolibro/
    .venv/bin/python scripts/build_demo.py --reuse-exports /ruta/con/out.{m4b,mp3,opus,srt,vtt,json}

El resultado en docs/ contiene la interfaz real (web/) adaptada con rutas relativas,
un adaptador que responde /api/* desde archivos JSON, el audio por capítulos, la
portada, la vista previa de voz y las seis exportaciones del libro elegido.
"""
from __future__ import annotations

import argparse
import html as html_lib
import json
import re
import shutil
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import config, db, exports, library, tts  # noqa: E402

DEMO_DIR = ROOT / "scripts" / "demo"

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


def must_replace(text: str, old: str, new: str) -> str:
    if old not in text:
        raise SystemExit(f"No se encontró el fragmento esperado al parchear index.html:\n{old}")
    return text.replace(old, new)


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
        raise SystemExit("La biblioteca está vacía: importa y narra un libro antes de generar la demo.")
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
        raise SystemExit("Hay libros con audio parcial. Termina de narrar uno completo antes de generar la demo.")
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


def build_index_html(book_payload: dict, site_url: str | None, repo_url: str | None) -> str:
    html = (config.WEB_DIR / "index.html").read_text(encoding="utf-8")

    # Descripción y metadatos sociales
    title = book_payload.get("title") or "Audiolibro"
    author = book_payload.get("author") or ""
    desc = (
        f"Demo pública de Audiolibro: escucha «{title}»{(' de ' + author) if author else ''} "
        "con voz neuronal, texto sincronizado palabra por palabra, marcadores y exportaciones. Sin instalar nada."
    )
    html = re.sub(
        r'<meta name="description" content="[^"]*">',
        f'<meta name="description" content="{html_lib.escape(desc, quote=True)}">',
        html,
        count=1,
    )
    extra_meta = ['  <meta name="audiolibro-demo" content="1">']
    if repo_url:
        extra_meta.append(f'  <meta name="audiolibro-repo" content="{html_lib.escape(repo_url.strip(), quote=True)}">')
    if site_url:
        site = site_url.rstrip("/") + "/"
        og_title = f"{title} · Demo de Audiolibro"
        og_desc = f"Escucha «{title}» con voz neuronal, karaoke palabra por palabra y exportaciones. Sin instalar nada."
        extra_meta += [
            '  <meta property="og:type" content="website">',
            f'  <meta property="og:title" content="{html_lib.escape(og_title, quote=True)}">',
            f'  <meta property="og:description" content="{html_lib.escape(og_desc, quote=True)}">',
            f'  <meta property="og:url" content="{html_lib.escape(site, quote=True)}">',
            f'  <meta property="og:image" content="{html_lib.escape(site + "data/cover.jpg", quote=True)}">',
            '  <meta name="twitter:card" content="summary_large_image">',
        ]
    html = must_replace(html, '  <link rel="manifest" href="/manifest.webmanifest">',
                        "\n".join(extra_meta) + '\n  <link rel="manifest" href="/manifest.webmanifest">')

    # La demo usa un tema claro cálido por defecto; el tema guardado se aplica antes de pintar
    html = must_replace(
        html,
        '<meta name="theme-color" content="#0b0d12">',
        '<meta name="theme-color" content="#FDFBF7">',
    )
    html = must_replace(
        html,
        '<body>',
        """<body class="demo-mode" data-demo-theme="claro">
  <script>
    (function () {
      try {
        var t = JSON.parse(localStorage.getItem('al_web_theme_v1') || '"claro"');
        if (['claro', 'sepia', 'oscuro', 'medianoche', 'bosque'].indexOf(t) < 0) t = 'claro';
        document.body.setAttribute('data-demo-theme', t);
      } catch (_) {}
    })();
  </script>""",
    )
    # CSS extra de la demo
    html = must_replace(
        html,
        '  <link rel="stylesheet" href="/static/styles.css">',
        '  <link rel="stylesheet" href="/static/styles.css">\n  <link rel="stylesheet" href="/static/demo.css">',
    )

    # Adaptador antes de la app y capa de demo después de boot.js
    html = must_replace(
        html,
        '  <script src="/static/js/util.js" defer></script>',
        '  <script src="/static/js/demo-adapter.js" defer></script>\n  <script src="/static/js/util.js" defer></script>',
    )
    html = must_replace(
        html,
        '  <script src="/static/js/boot.js" defer></script>',
        '  <script src="/static/js/boot.js" defer></script>\n  <script src="/static/js/demo-ui.js" defer></script>\n  <script src="/static/js/demo-reader.js" defer></script>',
    )

    # Aviso al abrir el HTML con doble clic (file://): en la demo no hay que hablar del servidor local
    repo_link = ""
    if repo_url:
        repo_href = html_lib.escape(repo_url.strip(), quote=True)
        repo_link = (
            f'<p style="margin:14px 0 0;font-size:13px">Código y versión local completa: '
            f'<a href="{repo_href}" style="color:#f2b24c;font-weight:700">{repo_href}</a></p>'
        )
    file_notice = (
        "<script>\n"
        "    /* La demo es estática y carga sus datos por HTTP; con file:// el navegador lo bloquea. */\n"
        "    if (location.protocol === 'file:') {\n"
        "      document.addEventListener('DOMContentLoaded', function () {\n"
        "        document.body.innerHTML =\n"
        "          '<div style=\"min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#0b0d12;color:#eef1f7;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif\">' +\n"
        "            '<div style=\"max-width:620px;background:#151a26;border:1px solid #2a3244;border-radius:18px;padding:28px 26px;line-height:1.65;box-shadow:0 20px 60px rgba(0,0,0,.45)\">' +\n"
        "              '<div style=\"font-size:12px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:#f2b24c;margin-bottom:8px\">Audiolibro · demo pública</div>' +\n"
        "              '<h1 style=\"font-size:24px;margin:0 0 10px\">Abre la demo desde su dirección web</h1>' +\n"
        "              '<p style=\"margin:0 0 12px;color:#aab3c5\">Has abierto <code style=\"background:#0b0d12;padding:2px 6px;border-radius:6px\">index.html</code> directamente desde el disco. La demo es una página estática, pero el navegador bloquea la carga de sus datos cuando se abre con <code style=\"background:#0b0d12;padding:2px 6px;border-radius:6px\">file://</code>.</p>' +\n"
        "              '<p style=\"margin:0 0 8px;color:#eef1f7;font-weight:700\">Cómo verla:</p>' +\n"
        "              '<ol style=\"margin:0 0 14px;padding-left:22px;color:#aab3c5\">' +\n"
        "                '<li>Abre la dirección publicada en GitHub Pages (o pide el enlace).</li>' +\n"
        "                '<li>Si tienes el proyecto en tu equipo, sirve esta carpeta con <code style=\"background:#0b0d12;padding:2px 6px;border-radius:6px;color:#ffd48a\">python3 -m http.server</code> y entra en <code style=\"background:#0b0d12;padding:2px 6px;border-radius:6px\">http://localhost:8000/</code>.</li>' +\n"
        "              '</ol>' +\n"
        "              '<p style=\"margin:0;color:#8f99ad;font-size:13px\">La demo permite leer la muestra y subir tus propios PDF, EPUB o TXT; la narración con voz neuronal y la edición pertenecen a la versión local completa.</p>' +\n"
        f"              '{repo_link}' +\n"
        "            '</div>' +\n"
        "          '</div>';\n"
        "      });\n"
        "    }\n"
        "  </script>"
    )
    html, n_sub = re.subn(r"<script>\s*/\* Si alguien abre este archivo.*?</script>", lambda _m: file_notice, html, count=1, flags=re.S)
    if n_sub != 1:
        raise SystemExit("No se encontró el aviso inline de file:// al parchear index.html")

    # Rutas absolutas -> relativas para que funcione en https://usuario.github.io/repo/
    html = html.replace('href="/static/', 'href="./static/')
    html = html.replace('src="/static/', 'src="./static/')
    html = html.replace('href="/manifest.webmanifest"', 'href="./manifest.webmanifest"')
    return html


def build_manifest() -> dict:
    src = json.loads((config.WEB_DIR / "manifest.webmanifest").read_text(encoding="utf-8"))
    manifest = dict(src)
    manifest["name"] = "Audiolibro · Demo"
    manifest["short_name"] = "Audiolibro"
    manifest["description"] = "Demo pública de Audiolibro: audiolibros con voz neuronal, texto sincronizado y karaoke. Versión estática para GitHub Pages."
    manifest["start_url"] = "./"
    manifest["scope"] = "./"
    icons = []
    for icon in src.get("icons", []):
        icon = dict(icon)
        # "/static/icons/icon-192.png" -> "static/icons/icon-192.png" (relativo al manifiesto)
        icon["src"] = str(icon.get("src", "")).lstrip("/")
        icons.append(icon)
    manifest["icons"] = icons
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description="Genera la demo estática de Audiolibro en docs/.")
    parser.add_argument("--book-id", help="Id del libro a incluir (por defecto, el primer libro con audio completo).")
    parser.add_argument("--voice", help="Clave de voz a incluir (por defecto, la voz del libro).")
    parser.add_argument("--out", default=str(ROOT / "docs"), help="Carpeta de salida (por defecto docs/).")
    parser.add_argument("--site-url", help="URL pública final, p. ej. https://usuario.github.io/audiolibro/ (añade Open Graph).")
    parser.add_argument("--repo-url", help="URL del repositorio, p. ej. https://github.com/usuario/audiolibro (enlace en el modal).")
    parser.add_argument("--reuse-exports", help="Carpeta con out.m4b, out.mp3, out.opus, out.srt, out.vtt y out.json ya generados.")
    parser.add_argument("--reuse-preview", help="WAV ya generado para la vista previa de voz (evita volver a sintetizarla).")
    args = parser.parse_args()

    t0 = time.time()
    out_dir = Path(args.out).resolve()
    if out_dir == ROOT or out_dir == Path("/") or out_dir == Path.home():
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
        raise SystemExit(f"Faltan capítulos por narrar con la voz {voice_key}: {missing_audio}. La demo necesita el libro completo.")

    # ── Limpiar y preparar docs/ ──────────────────────────────────────────
    if out_dir.exists():
        shutil.rmtree(out_dir)
    (out_dir / "static" / "js").mkdir(parents=True)
    (out_dir / "static" / "icons").mkdir(parents=True)
    (out_dir / "data" / "audio").mkdir(parents=True)
    (out_dir / "data" / "exports").mkdir(parents=True)

    # ── Interfaz real + capa demo ─────────────────────────────────────────
    shutil.copyfile(config.WEB_DIR / "styles.css", out_dir / "static" / "styles.css")
    for js in sorted((config.WEB_DIR / "js").glob("*.js")):
        shutil.copyfile(js, out_dir / "static" / "js" / js.name)
    for icon in sorted((config.WEB_DIR / "icons").iterdir()):
        if icon.is_file():
            shutil.copyfile(icon, out_dir / "static" / "icons" / icon.name)
    # El Service Worker de la demo vive junto a index.html (./sw.js) y no en la raíz del dominio
    boot_js = out_dir / "static" / "js" / "boot.js"
    boot_src = boot_js.read_text(encoding="utf-8")
    boot_src = must_replace(
        boot_src,
        "navigator.serviceWorker.register('/sw.js')",
        "navigator.serviceWorker.register('./sw.js')",
    )
    boot_js.write_text(boot_src, encoding="utf-8")
    shutil.copyfile(DEMO_DIR / "adapter.js", out_dir / "static" / "js" / "demo-adapter.js")
    shutil.copyfile(DEMO_DIR / "ui.js", out_dir / "static" / "js" / "demo-ui.js")
    shutil.copyfile(DEMO_DIR / "reader.js", out_dir / "static" / "js" / "demo-reader.js")
    shutil.copyfile(DEMO_DIR / "demo.css", out_dir / "static" / "demo.css")
    fonts_src = DEMO_DIR / "fonts"
    if fonts_src.is_dir():
        shutil.copytree(fonts_src, out_dir / "static" / "fonts")
    shutil.copyfile(DEMO_DIR / "sw.js", out_dir / "sw.js")
    dump_json(out_dir / "manifest.webmanifest", build_manifest(), pretty=True)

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

    # ── voices / health / settings ────────────────────────────────────────
    dump_json(out_dir / "data" / "voices.json", {"voices": [voice_obj], "default_voice": voice_key})
    dump_json(out_dir / "data" / "health.json", {
        "ok": True, "version": "1.0.0", "name": "Audiolibro", "voices": 1,
        "default_voice": voice_key, "ffmpeg": True, "demo": True,
    })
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

    # ── storage.json (cifras de la propia demo) ───────────────────────────
    exports_total = sum(p.stat().st_size for p in (out_dir / "data" / "exports").iterdir() if p.is_file())
    preview_size = (out_dir / "data" / "preview.wav").stat().st_size if (out_dir / "data" / "preview.wav").exists() else 0
    text_total = dir_size(out_dir / "data") - audio_total - exports_total
    app_total = audio_total + exports_total + text_total
    book_text = ((cover_dst.stat().st_size if cover_dst.exists() else 0) + content_size + preview_size)
    dump_json(out_dir / "data" / "storage.json", {
        "mode": "demo",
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

    # ── index.html, .nojekyll y metadatos ─────────────────────────────────
    (out_dir / "index.html").write_text(build_index_html(book_payload, args.site_url, args.repo_url), encoding="utf-8")
    (out_dir / ".nojekyll").write_text("", encoding="utf-8")

    total_bytes = dir_size(out_dir)
    log("")
    log(f"✓ Demo generada en {out_dir}")
    log(f"  Peso total: {total_bytes / 1024 / 1024:.1f} MB")
    log(f"  audio={audio_total / 1024 / 1024:.1f} MB · exports={exports_total / 1024 / 1024:.1f} MB · resto={text_total / 1024 / 1024:.2f} MB")
    log(f"  Tiempo: {time.time() - t0:.1f} s")


if __name__ == "__main__":
    main()
