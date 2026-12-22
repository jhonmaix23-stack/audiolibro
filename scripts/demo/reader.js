/* ═══════════════════════════════════════════════════════════════════════
   Audiolibro · demo-reader.js
   Biblioteca real dentro de la demo estática:
   - Sube PDF, EPUB, TXT, MD o HTML y guarda el texto en IndexedDB.
   - Lee con la voz del dispositivo (SpeechSynthesis), sin servidor.
   - Guarda progreso, velocidad, voz y tamaño de letra en el navegador.
   La voz neuronal Piper/Kokoro sigue siendo exclusiva de la versión local.
   ═══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  if (window.DemoWeb) return;

  const DB_NAME = 'audiolibro-web';
  const DB_VERSION = 1;
  const LS_PROGRESS = 'al_web_progress_v1';
  const LS_PREFS = 'al_web_prefs_v1';
  const LS_LAST = 'al_web_last_v1';
  const MAX_BYTES = 220 * 1024 * 1024;
  const PDF_JS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
  const PDF_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  const JSZIP = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
  const SUPPORTED = /\.(pdf|epub|txt|md|markdown|html?|xhtml)$/i;

  const one = (sel, root = document) => root.querySelector(sel);
  const all = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  /* ─────────────────────────── IndexedDB ─────────────────────────── */
  let dbPromise = null;
  let dbBroken = false;
  const memMeta = [];
  const memText = new Map();

  function dbOpen() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('Este navegador no permite guardar libros')); return; }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('text')) db.createObjectStore('text', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('No se pudo abrir la base de datos'));
    }).catch((err) => { dbBroken = true; throw err; });
    return dbPromise;
  }

  function idb(store, mode, fn) {
    return dbOpen().then((db) => new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      let req;
      try { req = fn(s); } catch (e) { reject(e); return; }
      t.oncomplete = () => resolve(req && 'result' in req ? req.result : req);
      t.onerror = () => reject(t.error || new Error('Error de almacenamiento'));
      t.onabort = () => reject(t.error || new Error('Operación cancelada'));
    }));
  }

  async function allMetas() {
    try {
      const list = await idb('meta', 'readonly', (s) => s.getAll());
      return Array.isArray(list) ? list : [];
    } catch (_) {
      dbBroken = true;
      return memMeta.slice();
    }
  }

  async function saveRecord(meta, paragraphs) {
    const i = memMeta.findIndex((m) => m.id === meta.id);
    if (i >= 0) memMeta[i] = meta; else memMeta.push(meta);
    memText.set(meta.id, paragraphs);
    if (dbBroken) return;
    try {
      await idb('meta', 'readwrite', (s) => s.put(meta));
      await idb('text', 'readwrite', (s) => s.put({ id: meta.id, paragraphs }));
    } catch (_) {
      dbBroken = true;
    }
  }

  async function loadParagraphs(id) {
    if (memText.has(id)) return memText.get(id);
    try {
      const rec = await idb('text', 'readonly', (s) => s.get(id));
      return rec && Array.isArray(rec.paragraphs) ? rec.paragraphs : null;
    } catch (_) {
      return null;
    }
  }

  async function removeRecord(id) {
    const i = memMeta.findIndex((m) => m.id === id);
    if (i >= 0) memMeta.splice(i, 1);
    memText.delete(id);
    if (dbBroken) return;
    try {
      await idb('meta', 'readwrite', (s) => s.delete(id));
      await idb('text', 'readwrite', (s) => s.delete(id));
    } catch (_) { /* sesión en memoria */ }
  }

  /* ─────────────────────────── Preferencias y progreso ─────────────────────────── */
  function readLS(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) { return fallback; }
  }

  function writeLS(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
  }

  const prefs = Object.assign({ rate: 1, voiceURI: '', fontSize: 19 }, readLS(LS_PREFS, {}));
  if (!(prefs.rate >= 0.5 && prefs.rate <= 2)) prefs.rate = 1;
  if (!(prefs.fontSize >= 15 && prefs.fontSize <= 30)) prefs.fontSize = 19;
  function savePrefs() { writeLS(LS_PREFS, prefs); }

  function progressMap() {
    const m = readLS(LS_PROGRESS, {});
    return m && typeof m === 'object' ? m : {};
  }
  function progressOf(id) {
    const p = progressMap()[id];
    return p && typeof p === 'object' ? p : null;
  }

  function saveLast(last) { writeLS(LS_LAST, last); }
  function lastOpened() { return readLS(LS_LAST, null); }

  /* ─────────────────────────── Utilidades de texto ─────────────────────────── */
  function uid() {
    return 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function hashHue(text) {
    let h = 0;
    const s = String(text || '');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
    return h;
  }

  function cleanTitle(value) {
    return String(value || '')
      .replace(/\s+/g, ' ')
      .replace(/^["'«»“”]+|["'«»“”]+$/g, '')
      .trim();
  }

  function titleFromFile(name) {
    const t = cleanTitle(String(name || '')
      .replace(/\.[^.]+$/, '')
      .replace(/[_]+/g, ' ')
      .replace(/\s*[-–—]\s*/g, ' ')
      .replace(/\s+/g, ' '));
    if (!t) return 'Libro sin título';
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  function splitSentences(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    const raw = clean.match(/[^.!?…]+[.!?…]+[”"»)]*\s*|[^.!?…]+$/g) || [clean];
    const out = [];
    for (let piece of raw) {
      piece = piece.trim();
      if (!piece) continue;
      if (piece.length <= 280) { out.push(piece); continue; }
      let rest = piece;
      while (rest.length > 280) {
        let cut = -1;
        for (const ch of [';', ':', '—', '–']) {
          const i = rest.lastIndexOf(ch, 230);
          if (i > 90) cut = Math.max(cut, i + 1);
        }
        if (cut < 0) {
          const i = rest.lastIndexOf(',', 230);
          if (i > 90) cut = i + 1;
        }
        if (cut < 0) cut = rest.lastIndexOf(' ', 230);
        if (cut < 90) break;
        out.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
      }
      if (rest) out.push(rest);
    }
    return out;
  }

  function packInto(paragraphs, carry, text) {
    let buf = carry ? String(carry).trim() : '';
    for (const sentence of splitSentences(text)) {
      if (!sentence) continue;
      if (!buf) { buf = sentence; continue; }
      if (buf.length + sentence.length + 1 > 520) {
        paragraphs.push(buf);
        buf = sentence;
      } else {
        buf += ' ' + sentence;
      }
    }
    return buf;
  }

  function flushCarry(paragraphs, carry) {
    if (carry && carry.trim()) paragraphs.push(carry.trim());
  }

  // Cada bloque de origen (párrafo, título de capítulo, etc.) se conserva como
  // párrafo propio; solo se trocea si es demasiado largo para el lector.
  function pushBlock(paragraphs, text, maxLen = 760) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return;
    if (clean.length <= maxLen) { paragraphs.push(clean); return; }
    let buf = '';
    for (const sentence of splitSentences(clean)) {
      if (!sentence) continue;
      if (buf && buf.length + sentence.length + 1 > maxLen) {
        paragraphs.push(buf);
        buf = sentence;
      } else {
        buf = buf ? buf + ' ' + sentence : sentence;
      }
    }
    if (buf) paragraphs.push(buf);
  }

  function countChars(paragraphs) {
    return paragraphs.reduce((n, p) => n + p.length + 1, 0);
  }

  function estMinutes(chars) {
    return Math.max(1, Math.round((Number(chars) || 0) / 850));
  }

  function fmtMinutes(min) {
    min = Math.max(0, Math.round(Number(min) || 0));
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60), m = min % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
  }

  function kindLabel(kind) {
    const k = String(kind || '').toUpperCase();
    return k === 'HTML' ? 'HTML' : k || 'LIBRO';
  }

  function stripMarkdown(raw) {
    return String(raw || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/~~~[\s\S]*?~~~/g, ' ')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/^#{1,6}\s*/gm, '')
      .replace(/^>\s?/gm, '')
      .replace(/^[-*+]\s+/gm, '')
      .replace(/^\d+[.)]\s+/gm, '')
      .replace(/[*_~`]{1,3}/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ');
  }

  /* ─────────────────────────── Carga de librerías externas ─────────────────────────── */
  const scriptLoads = new Map();
  function loadScript(src) {
    if (scriptLoads.has(src)) return scriptLoads.get(src);
    const p = new Promise((resolve, reject) => {
      const found = all('script[src]').find((s) => s.src === src);
      if (found) { resolve(); return; }
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('No se pudo descargar el lector. Comprueba tu conexión.'));
      document.head.appendChild(s);
    });
    scriptLoads.set(src, p);
    return p;
  }

  async function ensurePdfJs() {
    if (window.pdfjsLib) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER;
      return window.pdfjsLib;
    }
    await loadScript(PDF_JS);
    if (!window.pdfjsLib) throw new Error('El lector de PDF no está disponible');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER;
    return window.pdfjsLib;
  }

  async function ensureJSZip() {
    if (window.JSZip) return window.JSZip;
    await loadScript(JSZIP);
    if (!window.JSZip) throw new Error('El lector de EPUB no está disponible');
    return window.JSZip;
  }

  /* ─────────────────────────── Importación de archivos ─────────────────────────── */
  let importing = false;

  function ensureImportUI() {
    if (one('#webImport')) return;
    document.body.insertAdjacentHTML('beforeend', `<div id="webImport" class="wi hidden" role="status" aria-live="polite">
      <div class="wi-card">
        <div class="spinner"></div>
        <div class="wi-body">
          <div class="wi-title">Preparando el libro…</div>
          <div class="wi-status">Esto puede tardar unos segundos.</div>
          <div class="wi-bar"><i></i></div>
        </div>
      </div>
    </div>`);
  }

  function setImport(title, status, pct) {
    ensureImportUI();
    const box = one('#webImport');
    box.classList.remove('hidden');
    const t = one('.wi-title', box), s = one('.wi-status', box), bar = one('.wi-bar i', box);
    if (t) t.textContent = title || 'Preparando el libro…';
    if (s) s.textContent = status || '';
    if (bar) bar.style.width = `${Math.max(4, Math.min(100, Number(pct) || 0))}%`;
  }

  function hideImport() {
    const box = one('#webImport');
    if (box) box.classList.add('hidden');
  }

  function openFilePicker() {
    if (importing) { toast('Espera a que termine la importación actual', 'info'); return; }
    all('input.web-file-input').forEach((el) => el.remove());
    const input = document.createElement('input');
    input.type = 'file';
    input.className = 'web-file-input';
    input.multiple = true;
    input.accept = '.pdf,.epub,.txt,.md,.markdown,.html,.htm,.xhtml,application/pdf,application/epub+zip,text/plain,text/html';
    input.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0';
    document.body.appendChild(input);
    input.onchange = () => {
      const files = Array.from(input.files || []);
      input.remove();
      if (files.length) handleFiles(files);
    };
    input.click();
  }

  async function handleFiles(files) {
    if (importing) { toast('Espera a que termine la importación actual', 'info'); return; }
    const valid = [];
    const rejected = [];
    for (const f of files) {
      if (!SUPPORTED.test(f.name)) rejected.push(f.name);
      else if (f.size > MAX_BYTES) rejected.push(`${f.name} (más de 220 MB)`);
      else valid.push(f);
    }
    if (rejected.length) {
      toast(`No compatible: ${rejected.slice(0, 2).join(', ')}${rejected.length > 2 ? '…' : ''}`, 'error', 5600);
    }
    if (!valid.length) return;

    importing = true;
    const added = [];
    try {
      for (let i = 0; i < valid.length; i++) {
        const file = valid[i];
        const report = (status, pct) => setImport(`«${file.name}»`, status, pct);
        setImport(`«${file.name}»`, valid.length > 1 ? `Archivo ${i + 1} de ${valid.length}` : 'Preparando el libro…', 3);
        try {
          const parsed = await parseFile(file, report);
          if (!parsed.paragraphs.length) throw new Error('no se encontró texto legible');
          const meta = {
            id: uid(),
            title: parsed.title,
            author: parsed.author || '',
            kind: parsed.kind,
            chars: countChars(parsed.paragraphs),
            paras: parsed.paragraphs.length,
            cover: parsed.cover || '',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          await saveRecord(meta, parsed.paragraphs);
          added.push(meta);
        } catch (err) {
          toast(`«${file.name}»: ${err.message || 'no se pudo leer'}`, 'error', 6200);
        }
      }
    } finally {
      importing = false;
      hideImport();
    }

    if (!added.length) return;
    metaCache = (await allMetas()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    saveLast({ type: 'web', id: added[0].id });
    try { renderLibrary(); } catch (_) {}
    try { renderSidebarUploads(); } catch (_) {}
    toast(added.length === 1 ? `«${added[0].title}» añadido a tu biblioteca` : `${added.length} libros añadidos`, 'success', 4200);
    if (added.length === 1) openReader(added[0].id);
  }

  async function parseFile(file, report) {
    const ext = (String(file.name).match(/\.[^.]+$/) || [''])[0].toLowerCase();
    if (ext === '.pdf') return parsePDF(file, report);
    if (ext === '.epub') return parseEPUB(file, report);
    return parseTextFile(file);
  }

  function pdfPageText(tc) {
    const rows = [];
    for (const item of (tc.items || [])) {
      const str = String(item.str || '').replace(/\s+/g, ' ').trim();
      if (!str) continue;
      const y = Math.round(Number(item.transform && item.transform[5]) || 0);
      const x = Number(item.transform && item.transform[4]) || 0;
      const w = Number(item.width) || 0;
      const h = Math.abs(Number(item.transform && item.transform[3]) || 0) || Number(item.height) || 10;
      let row = rows.find((r) => Math.abs(r.y - y) <= 2);
      if (!row) { row = { y, parts: [] }; rows.push(row); }
      row.parts.push({ x, w, h, s: str });
    }
    rows.sort((a, b) => b.y - a.y);
    return rows
      .map((r) => {
        const parts = r.parts.sort((a, b) => a.x - b.x);
        let line = '';
        let prevEnd = null;
        let prevH = 10;
        for (const p of parts) {
          if (line && prevEnd != null) {
            const gap = p.x - prevEnd;
            // Hueco horizontal entre palabras: solo entonces añadimos espacio.
            if (gap > Math.max(0.9, Math.min(prevH, p.h) * 0.14)) line += ' ';
          }
          line += p.s;
          prevEnd = p.x + p.w;
          prevH = p.h;
        }
        return line.replace(/\s+/g, ' ').trim();
      })
      .filter((line) => line && !/^\d{1,4}$/.test(line))
      .join(' ');
  }

  async function pdfCover(page) {
    for (const width of [420, 320, 240]) {
      try {
        const base = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: width / base.width });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.ceil(vp.width));
        canvas.height = Math.max(1, Math.ceil(vp.height));
        await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
        const url = canvas.toDataURL('image/jpeg', 0.72);
        if (url.length < 260000) return url;
      } catch (_) { /* portada opcional */ }
    }
    return '';
  }

  async function parsePDF(file, report) {
    const pdfjs = await ensurePdfJs();
    report('Abriendo el PDF…', 4);
    const data = new Uint8Array(await file.arrayBuffer());
    const doc = await pdfjs.getDocument({ data }).promise;
    const total = doc.numPages || 0;
    if (!total) throw new Error('el PDF no tiene páginas');

    let title = '', author = '';
    try {
      const md = await doc.getMetadata();
      const info = (md && md.info) || {};
      title = cleanTitle(info.Title || '');
      author = cleanTitle(info.Author || '');
      if (/^(untitled|microsoft word|documento?\b)/i.test(title)) title = '';
    } catch (_) {}

    const paragraphs = [];
    let carry = '';
    let cover = '';
    for (let n = 1; n <= total; n++) {
      report(`Leyendo página ${n} de ${total}…`, 4 + Math.round((n / total) * 90));
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      carry = packInto(paragraphs, carry, pdfPageText(tc));
      if (n === 1) cover = await pdfCover(page);
      if (n % 3 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    flushCarry(paragraphs, carry);
    if (countChars(paragraphs) < 200) {
      throw new Error('el PDF no tiene texto seleccionable (parece escaneado); necesitaría OCR');
    }
    if (!title || title.length < 2 || /^untitled/i.test(title)) title = titleFromFile(file.name);
    return { title, author, kind: 'PDF', paragraphs, cover };
  }

  function resolvePath(base, href) {
    const parts = String(base + href).split('/');
    const out = [];
    for (const p of parts) {
      if (!p || p === '.') continue;
      if (p === '..') out.pop();
      else out.push(p);
    }
    return out.join('/');
  }

  function firstTag(doc, name) {
    const el = doc.getElementsByTagNameNS('*', name)[0];
    return el ? cleanTitle(el.textContent) : '';
  }

  async function epubCover(zip, base, od, manifest) {
    let item = Object.values(manifest).find((v) => /cover-image/i.test(v.props || ''));
    if (!item) {
      let metaId = '';
      for (const m of Array.from(od.getElementsByTagNameNS('*', 'meta'))) {
        if (String(m.getAttribute('name') || '').toLowerCase() === 'cover') metaId = m.getAttribute('content') || '';
      }
      if (metaId && manifest[metaId]) item = manifest[metaId];
    }
    if (!item) item = Object.values(manifest).find((v) => /cover.*\.(jpe?g|png|gif|webp)$/i.test(v.href || ''));
    if (!item) return '';
    const path = resolvePath(base, item.href);
    const f = zip.file(path) || zip.file(decodeURIComponent(path));
    if (!f) return '';
    try {
      const b64 = await f.async('base64');
      if (b64.length > 420000) return '';
      const ext = ((path.match(/\.([a-z0-9]+)$/i) || [])[1] || 'jpg').toLowerCase();
      const mime = item.type || ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' })[ext] || 'image/jpeg';
      return `data:${mime};base64,${b64}`;
    } catch (_) { return ''; }
  }

  async function parseEPUB(file, report) {
    const JSZip = await ensureJSZip();
    report('Abriendo el EPUB…', 4);
    const zip = await JSZip.loadAsync(await file.arrayBuffer());

    let opfPath = '';
    const container = zip.file('META-INF/container.xml');
    if (container) {
      try {
        const xml = await container.async('string');
        const d = new DOMParser().parseFromString(xml, 'application/xml');
        const rf = d.getElementsByTagNameNS('*', 'rootfile')[0];
        if (rf) opfPath = rf.getAttribute('full-path') || '';
      } catch (_) {}
    }
    if (!opfPath) opfPath = Object.keys(zip.files).find((n) => /\.opf$/i.test(n)) || '';
    if (!opfPath || !zip.file(opfPath)) throw new Error('el EPUB no tiene un índice válido');

    const opf = await zip.file(opfPath).async('string');
    const od = new DOMParser().parseFromString(opf, 'application/xml');
    const title = firstTag(od, 'title') || titleFromFile(file.name);
    const author = firstTag(od, 'creator');
    const base = opfPath.replace(/[^/]+$/, '');

    const manifest = {};
    for (const item of Array.from(od.getElementsByTagNameNS('*', 'item'))) {
      const id = item.getAttribute('id');
      const href = item.getAttribute('href');
      if (id && href) manifest[id] = { href, type: item.getAttribute('media-type') || '', props: item.getAttribute('properties') || '' };
    }
    const spine = [];
    for (const ref of Array.from(od.getElementsByTagNameNS('*', 'itemref'))) {
      const it = manifest[ref.getAttribute('idref')];
      if (it) spine.push(it);
    }
    const files = spine.length
      ? spine
      : Object.values(manifest).filter((it) => /x?html/i.test(it.type || it.href || ''));

    const paragraphs = [];
    for (let i = 0; i < files.length; i++) {
      report(`Leyendo capítulo ${i + 1} de ${files.length}…`, 8 + Math.round((i / Math.max(1, files.length)) * 82));
      const item = files[i];
      const path = resolvePath(base, item.href);
      const f = zip.file(path) || zip.file(decodeURIComponent(path)) || zip.file(path.replace(/^\.\//, ''));
      if (!f) continue;
      let html = '';
      try { html = await f.async('string'); } catch (_) { continue; }
      const d = new DOMParser().parseFromString(html, 'text/html');
      d.querySelectorAll('script,style,svg,nav,head').forEach((el) => el.remove());
      const blocks = [];
      d.body.querySelectorAll('h1,h2,h3,h4,p,li,blockquote,pre').forEach((el) => {
        const t = el.textContent.replace(/\s+/g, ' ').trim();
        if (t && t.length > 1) blocks.push(t);
      });
      if (!blocks.length) {
        const t = (d.body.textContent || '').replace(/\s+/g, ' ').trim();
        if (t) blocks.push(t);
      }
      for (const block of blocks) pushBlock(paragraphs, block);
    }
    if (!paragraphs.length) throw new Error('no se encontró texto (el EPUB puede tener DRM)');
    const cover = await epubCover(zip, base, od, manifest);
    return { title, author, kind: 'EPUB', paragraphs, cover };
  }

  function detectPlainTitle(raw) {
    const lines = String(raw || '').replace(/^\uFEFF/, '').split(/\r?\n/);
    const nonEmpty = [];
    lines.forEach((line, idx) => { if (line.trim()) nonEmpty.push({ idx, text: line.trim() }); });
    if (nonEmpty.length < 2 || nonEmpty.length > 5000) return { title: '', author: '', rest: raw };
    const first = nonEmpty[0];
    const candidate = cleanTitle(first.text);
    const looksTitle = candidate.length >= 2 && candidate.length <= 90 &&
      !/[.,;]$/.test(candidate) && !/^[—–-]/.test(candidate);
    if (!looksTitle) return { title: '', author: '', rest: raw };

    let author = '';
    let dropUntil = first.idx + 1;
    const second = nonEmpty[1];
    if (second) {
      const m = second.text.match(/^(?:por|autor(?:a)?|author)\s*[:\-–—]?\s+(.{2,80})$/i);
      if (m) { author = cleanTitle(m[1]); dropUntil = second.idx + 1; }
    }
    const rest = lines.slice(dropUntil).join('\n');
    return { title: candidate, author, rest };
  }

  async function parseTextFile(file) {
    const ext = (String(file.name).match(/\.[^.]+$/) || [''])[0].toLowerCase();
    const raw = await file.text();
    let title = '', author = '';
    let text = raw;

    if (ext === '.html' || ext === '.htm' || ext === '.xhtml') {
      const d = new DOMParser().parseFromString(raw, 'text/html');
      title = cleanTitle((d.querySelector('title') || {}).textContent || '');
      d.querySelectorAll('script,style,nav,svg').forEach((el) => el.remove());
      const blocks = [];
      d.body.querySelectorAll('h1,h2,h3,p,li,blockquote,pre').forEach((el) => {
        const t = el.textContent.replace(/\s+/g, ' ').trim();
        if (t) blocks.push(t);
      });
      if (!title) title = cleanTitle((d.querySelector('h1') || {}).textContent || '');
      text = blocks.join('\n\n') || d.body.textContent || '';
    } else if (ext === '.md' || ext === '.markdown') {
      const m = raw.match(/^#\s+(.+)$/m);
      if (m) {
        title = cleanTitle(m[1]);
        raw = raw.replace(/^#\s+.*$/m, '');
      }
      const a = raw.match(/^\s*(?:autor|author|por|by)\s*[:\-]\s*(.+)$/im);
      if (a) author = cleanTitle(a[1]);
      text = stripMarkdown(raw);
    } else {
      const guess = detectPlainTitle(raw);
      if (guess.title) {
        title = guess.title;
        author = guess.author;
        text = guess.rest;
      }
    }

    const paragraphs = [];
    let chunks = String(text).split(/\n\s*\n+/).map((c) => c.trim()).filter(Boolean);
    if (chunks.length < 3) {
      // Sin líneas en blanco claras: unimos líneas sueltas hasta cerrar frase.
      const lines = String(text).split(/\n+/).map((c) => c.trim()).filter(Boolean);
      chunks = [];
      let buf = '';
      for (const line of lines) {
        buf = buf ? `${buf} ${line}` : line;
        if (/[.!?…»”"':]$/.test(line) || buf.length > 500) {
          chunks.push(buf);
          buf = '';
        }
      }
      if (buf) chunks.push(buf);
    }
    for (const chunk of chunks) {
      const clean = chunk.replace(/[ \t]+/g, ' ').replace(/\n/g, ' ').trim();
      if (!clean || /^\d{1,4}$/.test(clean)) continue;
      pushBlock(paragraphs, clean);
    }
    if (!paragraphs.length) throw new Error('el archivo está vacío');
    const kind = (ext === '.md' || ext === '.markdown') ? 'MD' : (ext === '.html' || ext === '.htm' || ext === '.xhtml') ? 'HTML' : 'TXT';
    return { title: title || titleFromFile(file.name), author, kind, paragraphs, cover: '' };
  }

  /* ─────────────────────────── Biblioteca visual ─────────────────────────── */
  let metaCache = [];

  async function loadMetaCache() {
    try {
      metaCache = (await allMetas())
        .filter((m) => m && m.id && m.title)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    } catch (_) {
      metaCache = [];
    }
  }

  function sampleBook() {
    // `const S` de util.js es un binding léxico global: NO es window.S.
    return (typeof S !== 'undefined' && S && S.books && S.books[0]) || null;
  }

  function webPercent(meta) {
    const p = progressOf(meta.id);
    return p ? Math.max(0, Math.min(100, Math.round(Number(p.percent) || 0))) : 0;
  }

  function samplePercent(book) {
    return Math.max(0, Math.min(100, Math.round(Number(book && book.progress && book.progress.percent) || 0)));
  }

  function greeting() {
    const h = new Date().getHours();
    if (h < 6) return 'Buenas noches';
    if (h < 13) return 'Buenos días';
    if (h < 20) return 'Buenas tardes';
    return 'Buenas noches';
  }

  function coverMarkup(meta, size = '') {
    if (meta.cover) {
      return `<div class="wcover ${size}"><img src="${esc(meta.cover)}" alt="" loading="lazy"></div>`;
    }
    const hue = hashHue(meta.title);
    return `<div class="wcover wcover-gen ${size}" style="--h:${hue}"><span>${esc(meta.title)}</span><small>${esc(meta.author || kindLabel(meta.kind))}</small></div>`;
  }

  function sampleCover(book, size = '') {
    return `<div class="wcover ${size}">${coverInnerHtml(book)}</div>`;
  }

  function pickContinue() {
    const sample = sampleBook();
    const last = lastOpened();
    if (last && last.type === 'web') {
      const meta = metaCache.find((m) => m.id === last.id);
      if (meta) return { type: 'web', meta };
    }
    if (last && last.type === 'sample' && sample) return { type: 'sample', book: sample };

    let best = null;
    for (const meta of metaCache) {
      const p = progressOf(meta.id);
      if (p && p.updatedAt && (!best || p.updatedAt > best.at)) best = { meta, p, at: p.updatedAt };
    }
    const sp = sample && sample.progress;
    const sampleAt = sp && sp.updated_at ? Date.parse(sp.updated_at) || 0 : 0;
    if (best && best.at > sampleAt) return { type: 'web', meta: best.meta };
    if (sample) return { type: 'sample', book: sample };
    if (metaCache[0]) return { type: 'web', meta: metaCache[0] };
    return null;
  }

  function continueHtml(pick) {
    if (!pick) return '';
    if (pick.type === 'sample') {
      const b = pick.book;
      const pct = samplePercent(b);
      const label = pct > 0 ? 'Continuar escuchando' : 'Escucha la muestra';
      const sub = [b.author || 'Anónimo', b.chapter_count ? `${b.chapter_count} capítulos` : '', fmtDur(b.duration_ms) || '', 'Voz neuronal']
        .filter(Boolean).join(' · ');
      return `<section class="home-continue" data-book-open="${b.id}" role="button" tabindex="0" aria-label="${esc(b.title)}">
        <div class="home-continue-cover">${sampleCover(b, 'md')}</div>
        <div class="home-continue-info">
          <div class="home-continue-label">${label}</div>
          <div class="home-continue-title">${esc(b.title)}</div>
          <div class="home-continue-sub">${esc(sub)}</div>
          <div class="home-continue-progress"><div class="progress"><div class="progress-bar" style="width:${pct}%"></div></div><span>${pct}%</span></div>
        </div>
        <div class="home-continue-actions">
          <button class="btn btn-primary" type="button" data-book-play="${b.id}">${svg('play', 17)}<span>${pct > 0 ? 'Continuar' : 'Escuchar'}</span></button>
        </div>
      </section>`;
    }
    const m = pick.meta;
    const pct = webPercent(m);
    const label = pct > 0 ? 'Continuar leyendo' : 'Listo para leer';
    const sub = [m.author || 'Voz del navegador', kindLabel(m.kind), fmtMinutes(estMinutes(m.chars))].join(' · ');
    return `<section class="home-continue" data-web-open="${m.id}" role="button" tabindex="0" aria-label="${esc(m.title)}">
      <div class="home-continue-cover">${coverMarkup(m, 'md')}</div>
      <div class="home-continue-info">
        <div class="home-continue-label">${label}</div>
        <div class="home-continue-title">${esc(m.title)}</div>
        <div class="home-continue-sub">${esc(sub)}</div>
        <div class="home-continue-progress"><div class="progress"><div class="progress-bar" style="width:${pct}%"></div></div><span>${pct}%</span></div>
      </div>
      <div class="home-continue-actions">
        <button class="btn btn-primary" type="button" data-web-play="${m.id}">${svg('play', 17)}<span>${pct > 0 ? 'Continuar' : 'Leer'}</span></button>
      </div>
    </section>`;
  }

  function sampleCard(book) {
    const pct = samplePercent(book);
    return `<article class="home-book" data-book-open="${book.id}" role="button" tabindex="0" aria-label="${esc(book.title)}">
      <div class="home-book-cover">
        ${sampleCover(book)}
        <span class="home-tag">Voz neuronal</span>
        <button class="home-play" type="button" data-book-play="${book.id}" aria-label="Reproducir ${esc(book.title)}">${svg('play', 18)}</button>
      </div>
      <div class="home-book-title">${esc(book.title)}</div>
      <div class="home-book-author">${esc(book.author || 'Anónimo')}</div>
      <div class="home-book-foot">
        <div class="progress"><div class="progress-bar" style="width:${pct}%"></div></div>
        <span>${pct ? `${pct}%` : fmtDur(book.duration_ms) || 'Muestra'}</span>
      </div>
    </article>`;
  }

  function webCard(meta) {
    const pct = webPercent(meta);
    return `<article class="home-book" data-web-open="${meta.id}" role="button" tabindex="0" aria-label="${esc(meta.title)}">
      <div class="home-book-cover">
        ${coverMarkup(meta)}
        <span class="home-tag">Voz del navegador</span>
        <button class="home-del" type="button" data-web-delete="${meta.id}" title="Eliminar de este navegador" aria-label="Eliminar ${esc(meta.title)}">${svg('trash', 15)}</button>
      </div>
      <div class="home-book-title">${esc(meta.title)}</div>
      <div class="home-book-author">${esc(meta.author || kindLabel(meta.kind))}</div>
      <div class="home-book-foot">
        <div class="progress"><div class="progress-bar" style="width:${pct}%"></div></div>
        <span>${pct ? `${pct}%` : fmtMinutes(estMinutes(meta.chars))}</span>
      </div>
    </article>`;
  }

  function renderHome(root) {
    if (!root) return;
    const sample = sampleBook();
    const metas = metaCache.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const count = metas.length + (sample ? 1 : 0);
    let minutes = sample ? Math.round((Number(sample.duration_ms) || 0) / 60000) : 0;
    for (const m of metas) minutes += estMinutes(m.chars);
    const cont = pickContinue();

    root.innerHTML = `<div class="home">
      <header class="home-head">
        <div class="home-head-text">
          <div class="eyebrow">Tu biblioteca</div>
          <h1 class="home-title">${greeting()}</h1>
          <p class="home-sub">${count} ${count === 1 ? 'título' : 'títulos'}${minutes ? ` · ${fmtMinutes(minutes)} de audio y lectura` : ''}. Sube un PDF, EPUB o TXT y escúchalo al instante.</p>
        </div>
        <button class="btn btn-primary home-upload" type="button" data-import>${svg('plus', 18)}<span>Subir libro</span></button>
      </header>
      ${continueHtml(cont)}
      <div class="home-sec">
        <h2>Tus libros <span>${count}</span></h2>
        <button class="home-link" type="button" data-import>${svg('upload', 15)} Añadir</button>
      </div>
      <div class="home-grid">
        ${sample ? sampleCard(sample) : ''}
        ${metas.map(webCard).join('')}
        <button class="home-add" type="button" data-import>
          <span class="home-add-ic">${svg('plus', 24)}</span>
          <b>Subir libro</b>
          <span>PDF · EPUB · TXT</span>
        </button>
      </div>
      <p class="home-foot">${svg('info', 14)} <span>Los libros que subes se guardan solo en este navegador y se leen con la voz de tu dispositivo. Nada se envía a Internet.</span></p>
    </div>`;

    const nav = one('#navBookCount');
    if (nav) nav.textContent = String(count);
  }

  function renderSidebarUploads() {
    const el = one('#libList');
    if (!el) return;
    all('[data-web-side]', el).forEach((n) => n.remove());
    if (!metaCache.length) return;
    const wrap = document.createElement('div');
    wrap.dataset.webSide = '1';
    wrap.innerHTML = `<div class="side-section-title" style="margin:12px 10px 4px">En este navegador</div>` +
      metaCache.map((m) => {
        const pct = webPercent(m);
        return `<div class="lib-item" role="button" tabindex="0" data-web-open="${m.id}" title="${esc(m.title)}">
          ${coverMarkup(m, 'side')}
          <div class="lib-item-info">
            <div class="lib-item-title">${esc(m.title)}</div>
            <div class="lib-item-sub">${esc(m.author || kindLabel(m.kind))}${pct ? ` · ${pct}%` : ''}</div>
            ${pct ? `<div class="mini-progress"><i style="width:${pct}%"></i></div>` : ''}
          </div>
        </div>`;
      }).join('');
    el.appendChild(wrap);
  }

  /* ─────────────────────────── Lector con voz del dispositivo ─────────────────────────── */
  const R = {
    id: null,
    meta: null,
    paras: [],
    offsets: [],
    total: 0,
    para: 0,
    sent: 0,
    playing: false,
    finished: false,
    token: 0,
    utter: null,
    sentCache: new Map(),
  };

  let voices = [];

  function refreshVoices() {
    try { voices = window.speechSynthesis ? (speechSynthesis.getVoices() || []) : []; }
    catch (_) { voices = []; }
    return voices;
  }

  function voiceByURI(uri) {
    if (!uri) return null;
    return refreshVoices().find((v) => v.voiceURI === uri) || null;
  }

  function sentencesOf(i) {
    if (R.sentCache.has(i)) return R.sentCache.get(i);
    const list = splitSentences(R.paras[i] || '');
    R.sentCache.set(i, list);
    return list;
  }

  function buildOffsets() {
    let acc = 0;
    R.offsets = R.paras.map((p) => {
      const at = acc;
      acc += String(p).length + 1;
      return at;
    });
    R.total = Math.max(1, acc);
  }

  function percentAt(i, j) {
    if (!R.total) return 0;
    let off = R.offsets[i] || 0;
    const list = sentencesOf(i);
    for (let k = 0; k < j && k < list.length; k++) off += list[k].length + 1;
    return Math.max(0, Math.min(100, Math.round((off / R.total) * 100)));
  }

  function paragraphAtPercent(pct) {
    const target = (R.total * Math.max(0, Math.min(100, Number(pct) || 0))) / 100;
    let lo = 0, hi = R.paras.length - 1, idx = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if ((R.offsets[mid] || 0) <= target) { idx = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    return idx;
  }

  function ensureReader() {
    if (one('#webReader')) return;
    document.body.insertAdjacentHTML('beforeend', `<div id="webReader" class="wr hidden" role="dialog" aria-modal="true" aria-label="Lector">
      <header class="wr-head">
        <button class="wr-icon" type="button" data-wr-close aria-label="Volver a la biblioteca">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>
        </button>
        <div class="wr-head-info">
          <div class="wr-title" id="wrTitle">—</div>
          <div class="wr-author" id="wrAuthor"></div>
        </div>
        <button class="wr-aa" type="button" data-wr-settings aria-label="Ajustes de lectura">Aa</button>
      </header>
      <div class="wr-scroll" id="wrScroll">
        <article class="wr-text" id="wrText"></article>
        <div class="wr-end">Fin del libro</div>
      </div>
      <footer class="wr-bar">
        <div class="wr-track">
          <input id="wrSeek" type="range" min="0" max="1000" value="0" step="1" aria-label="Progreso del libro">
          <div class="wr-meta"><span id="wrPct">0%</span><span id="wrPos"></span></div>
        </div>
        <div class="wr-controls">
          <button class="wr-skip" type="button" data-wr-prev aria-label="Párrafo anterior">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
          </button>
          <button class="wr-play" id="wrPlay" type="button" aria-label="Reproducir">${svg('play', 24)}</button>
          <button class="wr-skip" type="button" data-wr-next aria-label="Párrafo siguiente">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
          </button>
          <button class="wr-rate" id="wrRate" type="button" data-wr-settings aria-label="Velocidad y voz">1×</button>
          <button class="wr-icon" type="button" data-wr-settings aria-label="Voz y ajustes">${svg('headphones', 21)}</button>
        </div>
      </footer>
      <div class="wr-panel hidden" id="wrPanel" role="dialog" aria-label="Ajustes de lectura">
        <div class="wr-panel-head"><b>Lectura</b><button class="wr-icon" type="button" data-wr-settings aria-label="Cerrar ajustes">${svg('x', 18)}</button></div>
        <label class="wr-field"><span>Voz</span><select id="wrVoice"></select></label>
        <label class="wr-field"><span>Velocidad <b id="wrRateVal">1×</b></span><input id="wrRateRange" type="range" min="0.6" max="2" step="0.05" value="1"></label>
        <div class="wr-field wr-field-row"><span>Tamaño de letra</span><div class="wr-size"><button type="button" data-wr-font="-1">A−</button><b id="wrFontVal">19</b><button type="button" data-wr-font="1">A+</button></div></div>
        <p class="wr-hint">La voz la pone tu dispositivo. Si no aparece ninguna voz en español, instala una desde los ajustes de accesibilidad del sistema.</p>
      </div>
    </div>`);

    const seek = one('#wrSeek');
    if (seek) {
      seek.addEventListener('input', () => {
        const pct = one('#wrPct');
        if (pct) pct.textContent = `${Math.round(Number(seek.value) / 10)}%`;
      });
      seek.addEventListener('change', () => {
        seekTo(paragraphAtPercent(Number(seek.value) / 10), 0, { play: R.playing });
      });
    }
    const rate = one('#wrRateRange');
    if (rate) {
      rate.addEventListener('input', () => {
        const label = one('#wrRateVal');
        if (label) label.textContent = fmtSpeed(Number(rate.value));
      });
      rate.addEventListener('change', () => setRate(Number(rate.value), true));
    }
    const voice = one('#wrVoice');
    if (voice) {
      voice.addEventListener('change', () => {
        prefs.voiceURI = voice.value;
        savePrefs();
        if (R.playing) { R.token++; stopSpeech(); speakCurrent(); }
      });
    }
  }

  function applyFont() {
    const root = one('#webReader');
    if (root) root.style.setProperty('--wr-size', `${prefs.fontSize}px`);
  }

  function fillVoiceSelect() {
    const sel = one('#wrVoice');
    if (!sel) return;
    const list = refreshVoices().slice().sort((a, b) => {
      const ae = /^es/i.test(a.lang) ? 0 : 1;
      const be = /^es/i.test(b.lang) ? 0 : 1;
      return ae - be || String(a.name).localeCompare(String(b.name));
    });
    sel.innerHTML = list.length
      ? list.map((v) => `<option value="${esc(v.voiceURI)}">${esc(v.name)} · ${esc(v.lang)}</option>`).join('')
      : '<option value="">Voz del dispositivo</option>';
    if (prefs.voiceURI && list.some((v) => v.voiceURI === prefs.voiceURI)) {
      sel.value = prefs.voiceURI;
    } else if (list.length) {
      const first = list.find((v) => /^es/i.test(v.lang)) || list[0];
      sel.value = first.voiceURI;
      prefs.voiceURI = first.voiceURI;
      savePrefs();
    }
  }

  function togglePanel(force) {
    const panel = one('#wrPanel');
    if (!panel) return;
    const show = force != null ? !!force : panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !show);
    if (show) {
      fillVoiceSelect();
      const range = one('#wrRateRange');
      if (range) range.value = String(prefs.rate);
      const rateVal = one('#wrRateVal');
      if (rateVal) rateVal.textContent = fmtSpeed(prefs.rate);
      const fontVal = one('#wrFontVal');
      if (fontVal) fontVal.textContent = String(prefs.fontSize);
    }
  }

  function renderReaderText() {
    const host = one('#wrText');
    if (!host) return;
    const html = R.paras.map((_, i) => {
      const list = sentencesOf(i);
      return `<p class="wr-p" data-p="${i}">${list.map((s, j) => `<span class="wr-s" data-p="${i}" data-s="${j}">${esc(s)} </span>`).join('')}</p>`;
    }).join('');
    host.innerHTML = html;
  }

  function scrollCurrent(smooth) {
    const host = one('#wrText');
    const sc = one('#wrScroll');
    if (!host || !sc) return;
    const p = host.querySelector(`.wr-p[data-p="${R.para}"]`);
    if (!p) return;
    const top = Math.max(0, p.offsetTop - sc.clientHeight * 0.32);
    try { sc.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' }); }
    catch (_) { sc.scrollTop = top; }
  }

  function highlight(scroll) {
    const host = one('#wrText');
    if (!host) return;
    all('.wr-p.active', host).forEach((el) => el.classList.remove('active'));
    all('.wr-s.active', host).forEach((el) => el.classList.remove('active'));
    const p = host.querySelector(`.wr-p[data-p="${R.para}"]`);
    if (p) {
      p.classList.add('active');
      const s = p.querySelector(`.wr-s[data-s="${R.sent}"]`);
      if (s) s.classList.add('active');
      if (scroll) scrollCurrent(true);
    }
  }

  function updateReaderUI() {
    const pct = percentAt(R.para, R.sent);
    const pctEl = one('#wrPct');
    if (pctEl) pctEl.textContent = `${pct}%`;
    const pos = one('#wrPos');
    if (pos) pos.textContent = `Párrafo ${R.para + 1} de ${R.paras.length}`;
    const seek = one('#wrSeek');
    if (seek) seek.value = String(Math.round(pct * 10));
    const play = one('#wrPlay');
    if (play) {
      play.innerHTML = svg(R.playing ? 'pause' : 'play', 24);
      play.classList.toggle('playing', R.playing);
      play.setAttribute('aria-label', R.playing ? 'Pausar lectura' : 'Reproducir lectura');
    }
    const rate = one('#wrRate');
    if (rate) rate.textContent = fmtSpeed(prefs.rate);
  }

  function saveProgress(forcedPct) {
    if (!R.id) return;
    const map = progressMap();
    map[R.id] = {
      para: R.para,
      sent: R.sent,
      percent: forcedPct != null ? forcedPct : percentAt(R.para, R.sent),
      updatedAt: Date.now(),
    };
    writeLS(LS_PROGRESS, map);
    saveLast({ type: 'web', id: R.id });
  }

  async function openReader(id, opts = {}) {
    const meta = metaCache.find((m) => m.id === id);
    if (!meta) { toast('No se encontró ese libro en este navegador', 'error'); return; }
    const paras = await loadParagraphs(id);
    if (!paras || !paras.length) { toast('No se pudo cargar el texto del libro', 'error'); return; }

    ensureReader();
    R.id = id;
    R.meta = meta;
    R.paras = paras;
    R.sentCache = new Map();
    buildOffsets();
    const saved = progressOf(id) || {};
    R.para = Math.max(0, Math.min(paras.length - 1, Number(saved.para) || 0));
    const list = sentencesOf(R.para);
    R.sent = Math.max(0, Math.min(Math.max(0, list.length - 1), Number(saved.sent) || 0));
    R.playing = false;
    R.token++;
    stopSpeech();

    const root = one('#webReader');
    if (root) root.classList.remove('hidden');
    document.body.classList.add('wr-open');
    const title = one('#wrTitle');
    if (title) title.textContent = meta.title;
    const author = one('#wrAuthor');
    if (author) author.textContent = [meta.author || '', kindLabel(meta.kind), fmtMinutes(estMinutes(meta.chars))].filter(Boolean).join(' · ');

    renderReaderText();
    applyFont();
    updateReaderUI();
    highlight(false);
    saveLast({ type: 'web', id });
    saveProgress();
    requestAnimationFrame(() => scrollCurrent(false));

    try {
      if (!history.state || !history.state.webReader) {
        history.pushState({ webReader: id }, '', location.pathname + location.search + '#leer');
      }
    } catch (_) {}

    if (opts.autoplay) setTimeout(() => { if (R.id === id && !R.playing) startPlayback(); }, 120);
  }

  function closeReader() {
    R.token++;
    R.playing = false;
    stopSpeech();
    togglePanel(false);
    const root = one('#webReader');
    if (root) root.classList.add('hidden');
    document.body.classList.remove('wr-open');
    if (typeof S !== 'undefined' && S && S.view === 'library') {
      try { renderLibrary(); } catch (_) {}
    }
  }

  function requestClose() {
    if (history.state && history.state.webReader) {
      try { history.back(); return; } catch (_) {}
    }
    closeReader();
  }

  /* ─────────────────────────── Reproducción con voz del sistema ─────────────────────────── */
  function stopSpeech() {
    try { if (window.speechSynthesis) speechSynthesis.cancel(); } catch (_) {}
    R.utter = null;
  }

  function startPlayback() {
    if (!R.id) return;
    if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) {
      toast('Este navegador no permite leer en voz alta. Prueba con Chrome, Edge o Safari.', 'error', 5600);
      return;
    }
    if (R.playing) { pausePlayback(); return; }
    if (R.finished) {
      R.finished = false;
      R.para = 0;
      R.sent = 0;
    }
    const list = sentencesOf(R.para);
    if (!list.length) { toast('Este párrafo no tiene texto legible', 'info'); return; }
    R.playing = true;
    R.token++;
    speakCurrent();
  }

  function pausePlayback() {
    R.playing = false;
    R.token++;
    stopSpeech();
    updateReaderUI();
    saveProgress();
  }

  function speakCurrent() {
    if (!R.playing) return;
    let list = sentencesOf(R.para);
    if (R.sent >= list.length) {
      R.sent = 0;
      R.para++;
      if (R.para >= R.paras.length) { finishBook(); return; }
      list = sentencesOf(R.para);
    }
    const text = list[R.sent];
    if (!text) { advance(); return; }

    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'es-ES';
    u.rate = prefs.rate;
    const voice = voiceByURI(prefs.voiceURI);
    if (voice) u.voice = voice;
    const token = ++R.token;
    u.onend = () => {
      if (token !== R.token || !R.playing) return;
      advance();
    };
    u.onerror = (ev) => {
      if (token !== R.token) return;
      const err = (ev && ev.error) || '';
      if (err === 'interrupted' || err === 'canceled') return;
      R.playing = false;
      updateReaderUI();
      toast('La voz del dispositivo se detuvo. Pulsa Reproducir para continuar.', 'error', 5200);
    };
    R.utter = u;
    try {
      speechSynthesis.speak(u);
    } catch (_) {
      R.playing = false;
      updateReaderUI();
      toast('No se pudo iniciar la voz del dispositivo', 'error');
      return;
    }
    highlight(true);
    updateReaderUI();
    saveProgress();
  }

  function advance() {
    const list = sentencesOf(R.para);
    if (R.sent + 1 < list.length) R.sent++;
    else { R.sent = 0; R.para++; }
    if (R.para >= R.paras.length) { finishBook(); return; }
    saveProgress();
    updateReaderUI();
    highlight(true);
    if (R.playing) speakCurrent();
  }

  function finishBook() {
    R.playing = false;
    R.finished = true;
    R.token++;
    stopSpeech();
    R.para = R.paras.length - 1;
    R.sent = Math.max(0, sentencesOf(R.para).length - 1);
    saveProgress(100);
    updateReaderUI();
    highlight(true);
    toast('Has terminado el libro', 'success', 4200);
  }

  function seekTo(para, sent, opts = {}) {
    if (!R.id) return;
    const shouldPlay = opts.play != null ? !!opts.play : R.playing;
    R.playing = false;
    R.token++;
    stopSpeech();
    R.para = Math.max(0, Math.min(R.paras.length - 1, Number(para) || 0));
    const list = sentencesOf(R.para);
    R.sent = Math.max(0, Math.min(Math.max(0, list.length - 1), Number(sent) || 0));
    R.finished = false;
    updateReaderUI();
    highlight(false);
    saveProgress();
    if (shouldPlay) {
      R.playing = true;
      R.token++;
      speakCurrent();
    }
  }

  function stepParagraph(delta) {
    seekTo(R.para + delta, 0, { play: R.playing });
  }

  function setRate(value, restart) {
    prefs.rate = Math.max(0.6, Math.min(2, Number(value) || 1));
    savePrefs();
    const label = one('#wrRateVal');
    if (label) label.textContent = fmtSpeed(prefs.rate);
    const rate = one('#wrRate');
    if (rate) rate.textContent = fmtSpeed(prefs.rate);
    if (restart && R.playing) {
      R.token++;
      stopSpeech();
      speakCurrent();
    }
  }

  function setFont(delta) {
    prefs.fontSize = Math.max(15, Math.min(30, prefs.fontSize + delta));
    savePrefs();
    applyFont();
    const val = one('#wrFontVal');
    if (val) val.textContent = String(prefs.fontSize);
  }

  async function deleteWebBook(id) {
    const meta = metaCache.find((m) => m.id === id);
    if (!meta) return;
    const ok = await confirmDialog({
      title: 'Eliminar libro',
      message: `¿Quitar «${esc(meta.title)}» de este navegador? Se borrará el texto guardado y no se podrá recuperar.`,
      confirmText: 'Eliminar',
      danger: true,
    });
    if (!ok) return;

    if (R.id === id) {
      R.token++;
      R.playing = false;
      stopSpeech();
      try {
        if (history.state && history.state.webReader) history.replaceState(null, '', location.pathname + location.search);
      } catch (_) {}
      closeReader();
    }
    await removeRecord(id);
    const map = progressMap();
    delete map[id];
    writeLS(LS_PROGRESS, map);
    const last = lastOpened();
    if (last && last.type === 'web' && last.id === id) saveLast({ type: 'sample' });
    metaCache = metaCache.filter((m) => m.id !== id);
    try { renderLibrary(); } catch (_) {}
    renderSidebarUploads();
    toast('Libro eliminado de este navegador', 'success');
  }

  /* ─────────────────────────── Eventos ─────────────────────────── */
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!t || !t.closest) return;

    const del = t.closest('[data-web-delete]');
    if (del) {
      e.preventDefault();
      e.stopPropagation();
      deleteWebBook(del.getAttribute('data-web-delete'));
      return;
    }
    const play = t.closest('[data-web-play]');
    if (play) {
      e.preventDefault();
      e.stopPropagation();
      openReader(play.getAttribute('data-web-play'), { autoplay: true });
      return;
    }
    const open = t.closest('[data-web-open]');
    if (open) {
      e.preventDefault();
      e.stopPropagation();
      openReader(open.getAttribute('data-web-open'));
    }
  }, true);

  document.addEventListener('click', (e) => {
    const root = one('#webReader');
    if (!root || root.classList.contains('hidden')) return;
    const t = e.target;
    if (!t || !t.closest) return;

    if (t.closest('[data-wr-close]')) { e.preventDefault(); requestClose(); return; }
    if (t.closest('[data-wr-settings]')) { e.preventDefault(); togglePanel(); return; }
    if (t.closest('[data-wr-prev]')) { e.preventDefault(); stepParagraph(-1); return; }
    if (t.closest('[data-wr-next]')) { e.preventDefault(); stepParagraph(1); return; }
    const font = t.closest('[data-wr-font]');
    if (font) { e.preventDefault(); setFont(Number(font.getAttribute('data-wr-font')) || 0); return; }
    if (t.closest('#wrPlay')) { e.preventDefault(); startPlayback(); return; }
    const sent = t.closest('.wr-s');
    if (sent) {
      e.preventDefault();
      seekTo(Number(sent.getAttribute('data-p')), Number(sent.getAttribute('data-s')), { play: true });
      return;
    }
    if (!t.closest('#wrPanel')) togglePanel(false);
  }, true);

  document.addEventListener('keydown', (e) => {
    const root = one('#webReader');
    if (!root || root.classList.contains('hidden')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      const panel = one('#wrPanel');
      if (panel && !panel.classList.contains('hidden')) togglePanel(false);
      else requestClose();
      return;
    }
    const tag = (e.target && e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
    if ((e.key === ' ' || e.key === 'k' || e.key === 'K') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      startPlayback();
    }
  }, true);

  window.addEventListener('popstate', () => {
    const root = one('#webReader');
    if (root && !root.classList.contains('hidden')) closeReader();
  });

  window.addEventListener('pagehide', () => {
    R.playing = false;
    R.token++;
    stopSpeech();
  });

  /* ─────────────────────────── Arrastrar y soltar ─────────────────────────── */
  function hasFiles(e) {
    try { return Array.from((e.dataTransfer && e.dataTransfer.types) || []).includes('Files'); }
    catch (_) { return false; }
  }

  function ensureDropUI() {
    if (one('#webDrop')) return;
    document.body.insertAdjacentHTML('beforeend', `<div id="webDrop" class="wdrop hidden">
      <div class="wdrop-card">${svg('upload', 30)}<b>Suelta para añadir a tu biblioteca</b><span>PDF · EPUB · TXT · MD · HTML</span></div>
    </div>`);
  }

  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    ensureDropUI();
    const drop = one('#webDrop');
    if (drop) drop.classList.remove('hidden');
  }, true);
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  }, true);
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) {
      const drop = one('#webDrop');
      if (drop) drop.classList.add('hidden');
    }
  }, true);
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    const drop = one('#webDrop');
    if (drop) drop.classList.add('hidden');
    const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
    if (files.length) handleFiles(files);
  }, true);

  /* ─────────────────────────── Inicialización ─────────────────────────── */
  async function init() {
    await loadMetaCache();
    if (typeof S !== 'undefined' && S && S.booksLoaded && S.view === 'library') {
      try { renderLibrary(); } catch (_) {}
    }
    renderSidebarUploads();
    refreshVoices();
    if (window.speechSynthesis) {
      try {
        speechSynthesis.onvoiceschanged = () => {
          refreshVoices();
          const panel = one('#wrPanel');
          if (panel && !panel.classList.contains('hidden')) fillVoiceSelect();
        };
      } catch (_) {}
    }
  }

  // La lista lateral de la app se vuelve a pintar al cargar la biblioteca:
  // añadimos después los libros subidos en este navegador.
  try {
    const origSidebar = window.renderSidebarLibrary;
    if (typeof origSidebar === 'function' && !origSidebar.__demoWeb) {
      const wrapped = function () {
        const out = origSidebar.apply(this, arguments);
        try { renderSidebarUploads(); } catch (_) {}
        return out;
      };
      wrapped.__demoWeb = true;
      window.renderSidebarLibrary = wrapped;
    }
  } catch (_) {}

  // El contador de la barra lateral solo cuenta el libro de muestra;
  // le sumamos los libros subidos en este navegador.
  try {
    const origNavCount = window.updateNavCount;
    if (typeof origNavCount === 'function' && !origNavCount.__demoWebNav) {
      const wrappedNav = function () {
        const out = origNavCount.apply(this, arguments);
        const el = one('#navBookCount');
        if (el) {
          const base = (typeof S !== 'undefined' && S && Array.isArray(S.books)) ? S.books.length : 0;
          const total = base + metaCache.length;
          el.textContent = total ? String(total) : '';
        }
        return out;
      };
      wrappedNav.__demoWebNav = true;
      window.updateNavCount = wrappedNav;
    }
  } catch (_) {}

  window.DemoWeb = {
    openFilePicker,
    openReader,
    renderHome,
    renderSidebarUploads,
    refresh: async () => {
      await loadMetaCache();
      try { renderLibrary(); } catch (_) {}
      renderSidebarUploads();
    },
  };

  if (document.readyState === 'loading' || document.readyState === 'interactive') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
