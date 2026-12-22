/* ═══════════════════════════════════════════════════════════════════════
   Audiolibro · demo-adapter.js
   Convierte la interfaz real en una demo 100 % estática para GitHub Pages:
   intercepta las llamadas /api/ y las responde con los archivos de ./data/.
   El progreso, los marcadores y las preferencias se guardan en localStorage.
   ═══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  if (!nativeFetch) return;

  const PAGE_BASE = new URL('./', location.href);
  const dataUrl = (rel) => new URL(rel, PAGE_BASE).href;

  const BLOCK_MSG = 'Esta demo pública no puede narrar con voces neuronales ni editar el libro de muestra. Puedes subir tus propios PDF, EPUB o TXT para leerlos con la voz del navegador; para la voz neuronal usa la versión local.';

  const KEYS = {
    progress: 'al_demo_progress_v1',
    bookmarks: 'al_demo_bookmarks_v1',
  };

  const EXPORT_FILES = {
    m4b: 'exports/export-m4b.m4b',
    mp3: 'exports/export-mp3.zip',
    opus: 'exports/export-opus.opus',
    srt: 'exports/export.srt',
    vtt: 'exports/export.vtt',
    json: 'exports/export.json',
  };

  const EXPORT_TYPES = {
    m4b: 'audio/mp4',
    mp3: 'application/zip',
    opus: 'audio/ogg',
    srt: 'application/x-subrip; charset=utf-8',
    vtt: 'text/vtt; charset=utf-8',
    json: 'application/json; charset=utf-8',
  };

  function contentDisposition(filename) {
    const ascii = String(filename || 'export')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '').trim() || 'export';
    return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename || ascii)}`;
  }

  function readLocal(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function writeLocal(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  function errorResponse(status, detail) {
    return jsonResponse({ detail }, status);
  }

  function parseBody(init) {
    try {
      if (init && typeof init.body === 'string') return JSON.parse(init.body);
    } catch (_) {}
    return {};
  }

  async function fetchJSON(name) {
    const res = await nativeFetch(dataUrl('data/' + name), { cache: 'no-cache' });
    if (!res.ok) throw new Error(`No se pudo cargar data/${name} (${res.status})`);
    return res.json();
  }

  let demoPromise = null;

  function loadDemoData() {
    if (!demoPromise) {
      demoPromise = Promise.all([
        fetchJSON('health.json'),
        fetchJSON('voices.json'),
        fetchJSON('settings.json'),
        fetchJSON('library.json'),
        fetchJSON('content.json'),
        fetchJSON('storage.json'),
        fetchJSON('exports.json').catch(() => ({})),
      ]).then(([health, voices, settings, library, content, storage, exports]) => ({
        health, voices, settings, library, content, storage, exports,
      }));
    }
    return demoPromise;
  }

  /* ─────────────────── Progreso de escucha (localStorage) ─────────────────── */
  function progressSnapshot(content, saved) {
    const chapters = content.chapters || [];
    const durations = {};
    let totalMs = 0;
    for (const ch of chapters) {
      const d = Number(ch.duration_ms) || 0;
      durations[ch.idx] = d;
      totalMs += d;
    }
    const allDone = chapters.length > 0 && chapters.every((c) => c.status === 'done' && c.audio_url);
    let curIdx = Number(saved && saved.chapter_idx);
    if (!chapters.some((c) => c.idx === curIdx)) curIdx = chapters.length ? chapters[0].idx : 0;
    const curDur = durations[curIdx] || 0;
    let pos = Math.max(0, Number(saved && saved.position_ms) || 0);
    if (curDur) pos = Math.min(pos, curDur);
    let curMs = 0;
    for (const ch of chapters) if (ch.idx < curIdx) curMs += durations[ch.idx] || 0;
    curMs += pos;
    let percent = totalMs > 0 ? (curMs / totalMs) * 100 : 0;
    percent = Math.max(0, Math.min(100, percent));
    const lastIdx = chapters.length ? chapters[chapters.length - 1].idx : 0;
    const finished = !!(allDone && totalMs > 0 && curIdx === lastIdx && curDur > 0 && pos >= curDur - 1500);
    if (finished) percent = 100;
    return {
      chapter_idx: curIdx,
      position_ms: Math.round(pos),
      chapter_duration_ms: Math.round(curDur),
      current_ms: Math.round(curMs),
      total_ms: Math.round(totalMs),
      remaining_ms: Math.round(Math.max(0, totalMs - curMs)),
      percent: Math.round(percent * 10) / 10,
      finished,
      updated_at: (saved && saved.updated_at) || '',
    };
  }

  function currentProgress(content) {
    return progressSnapshot(content, readLocal(KEYS.progress, null));
  }

  function saveProgress(chapterIdx, positionMs) {
    const saved = {
      chapter_idx: Math.max(0, Number(chapterIdx) || 0),
      position_ms: Math.max(0, Math.round(Number(positionMs) || 0)),
      updated_at: new Date().toISOString(),
    };
    writeLocal(KEYS.progress, saved);
    return saved;
  }

  /* ─────────────────── Libros y respuestas ─────────────────── */
  function bookWithProgress(d, saved) {
    const book = clone(d.library.books[0]);
    book.progress = progressSnapshot(d.content, saved != null ? saved : readLocal(KEYS.progress, null));
    book.replacements = [];
    book.active_job = null;
    return book;
  }

  function contentWithProgress(d, saved) {
    const content = clone(d.content);
    content.progress = progressSnapshot(d.content, saved != null ? saved : readLocal(KEYS.progress, null));
    content.replacements = [];
    content.active_job = null;
    return content;
  }

  function loadBookmarks() {
    const list = readLocal(KEYS.bookmarks, []);
    return Array.isArray(list) ? list : [];
  }

  function saveBookmarks(list) {
    writeLocal(KEYS.bookmarks, list);
  }

  function bookmarkFromBody(bookId, body) {
    const now = new Date().toISOString();
    return {
      id: Date.now(),
      book_id: bookId,
      chapter_idx: Math.max(0, Number(body.chapter_idx) || 0),
      sid: Number.isFinite(Number(body.sid)) ? Number(body.sid) : -1,
      chapter_offset_ms: Math.max(0, Math.round(Number(body.chapter_offset_ms) || 0)),
      note: String(body.note || '').trim().slice(0, 1000),
      excerpt: String(body.excerpt || '').trim().slice(0, 400),
      created_at: now,
    };
  }

  async function handleApi(pathname, method, init) {
    const d = await loadDemoData();
    const id = d.content.id;

    // Salud, voces, ajustes y trabajos
    if (pathname === '/api/health' && method === 'GET') {
      return jsonResponse({ ...d.health });
    }
    if (pathname === '/api/voices' && method === 'GET') {
      return jsonResponse(clone(d.voices));
    }
    if (/^\/api\/voices\/[^/]+\/preview$/.test(pathname) && method === 'GET') {
      return nativeFetch(dataUrl('data/preview.wav'));
    }
    if (pathname === '/api/settings') {
      if (method === 'GET') return jsonResponse(clone(d.settings));
      return errorResponse(403, BLOCK_MSG);
    }
    if (pathname === '/api/jobs' && method === 'GET') {
      return jsonResponse({ jobs: [], active: [] });
    }
    if (pathname === '/api/storage' && method === 'GET') {
      return jsonResponse(clone(d.storage));
    }
    if (pathname === '/api/storage/cleanup') {
      return errorResponse(403, BLOCK_MSG);
    }

    // Biblioteca
    if (pathname === '/api/books' && method === 'GET') {
      return jsonResponse({ books: [bookWithProgress(d)] });
    }
    if (pathname === `/api/books/${id}` && method === 'GET') {
      return jsonResponse({ book: bookWithProgress(d) });
    }
    if (pathname === `/api/books/${id}/cover` && method === 'GET') {
      return nativeFetch(dataUrl('data/cover.jpg'));
    }
    if (pathname === `/api/books/${id}/content` && method === 'GET') {
      return jsonResponse(contentWithProgress(d));
    }
    const audioMatch = pathname.match(new RegExp(`^/api/books/${id}/chapters/(\\d+)/audio$`));
    if (audioMatch && method === 'GET') {
      const idx = Number(audioMatch[1]);
      const rel = `data/audio/ch_${String(idx).padStart(4, '0')}.m4a`;
      return nativeFetch(dataUrl(rel));
    }

    // Progreso
    if (pathname === `/api/books/${id}/progress`) {
      if (method === 'PUT') {
        const body = parseBody(init);
        const saved = saveProgress(body.chapter_idx, body.offset_ms);
        return jsonResponse({ progress: progressSnapshot(d.content, saved) });
      }
      if (method === 'DELETE') {
        const saved = { chapter_idx: 0, position_ms: 0, updated_at: new Date().toISOString() };
        writeLocal(KEYS.progress, saved);
        return jsonResponse({ progress: progressSnapshot(d.content, saved) });
      }
      return errorResponse(405, 'Método no permitido');
    }

    // Marcadores
    if (pathname === `/api/books/${id}/bookmarks`) {
      if (method === 'GET') return jsonResponse({ bookmarks: loadBookmarks() });
      if (method === 'POST') {
        const bm = bookmarkFromBody(id, parseBody(init));
        const list = loadBookmarks();
        list.unshift(bm);
        saveBookmarks(list);
        return jsonResponse({ bookmark: bm });
      }
      return errorResponse(405, 'Método no permitido');
    }
    const bmMatch = pathname.match(/^\/api\/bookmarks\/([^/]+)$/);
    if (bmMatch) {
      const bmId = bmMatch[1];
      const list = loadBookmarks();
      if (method === 'DELETE') {
        saveBookmarks(list.filter((b) => String(b.id) !== String(bmId)));
        return jsonResponse({ ok: true });
      }
      if (method === 'PATCH') {
        const body = parseBody(init);
        const idx = list.findIndex((b) => String(b.id) === String(bmId));
        if (idx < 0) return errorResponse(404, 'Marcador no encontrado');
        list[idx].note = String(body.note || '').trim().slice(0, 1000);
        saveBookmarks(list);
        return jsonResponse({ bookmark: list[idx] });
      }
      return errorResponse(405, 'Método no permitido');
    }

    // Exportaciones estáticas (mismos archivos que genera la versión local)
    const ex = pathname.match(/^\/api\/books\/([^/]+)\/export\/(m4b|mp3|opus|srt|vtt|json)$/);
    if (ex && method === 'GET') {
      if (ex[1] !== id) return errorResponse(404, 'Libro no encontrado');
      const fmt = ex[2];
      const entry = (d.exports && d.exports[fmt]) || null;
      const rel = (entry && entry.file) || EXPORT_FILES[fmt];
      if (!rel) return errorResponse(400, 'Formato no soportado');
      const fileRes = await nativeFetch(dataUrl('data/' + rel));
      if (!fileRes.ok) return errorResponse(404, 'Exportación no disponible en esta demo');
      const headers = new Headers();
      headers.set('Content-Type', (entry && entry.content_type) || EXPORT_TYPES[fmt] || 'application/octet-stream');
      const name = (entry && entry.filename) || ('La metamorfosis' + (fmt === 'mp3' ? '.zip' : '.' + fmt));
      headers.set('Content-Disposition', contentDisposition(name));
      return new Response(fileRes.body, { status: 200, headers });
    }

    // Cualquier otra operación de escritura (importar, generar, editar, borrar…)
    return errorResponse(403, BLOCK_MSG);
  }

  window.fetch = async function demoFetch(input, init) {
    let rawUrl = '';
    if (typeof input === 'string') rawUrl = input;
    else if (input && typeof input.url === 'string') rawUrl = input.url;
    else if (input && typeof input.href === 'string') rawUrl = input.href;
    let url = null;
    try { url = new URL(rawUrl, location.href); } catch (_) {}
    if (!url || url.origin !== location.origin || !url.pathname.startsWith('/api/')) {
      return nativeFetch(input, init);
    }
    const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    try {
      return await handleApi(url.pathname, method, init || {});
    } catch (e) {
      return errorResponse(500, 'Error en la demo: ' + ((e && e.message) || 'no se pudieron cargar los datos'));
    }
  };
})();
