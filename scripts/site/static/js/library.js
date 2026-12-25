/* ═══════════════════════════════════════════════════════════════════════
   ReadFlow · library.js
   Biblioteca local del navegador:
   - Guarda los libros subidos (PDF, EPUB, TXT, MD, HTML) en IndexedDB.
   - Extrae texto, portada y páginas con PDF.js y JSZip autoalojados.
   - Prepara portadas tipográficas para los libros sin imagen.
   La lectura en voz alta la pone el lector (reader.js) con la voz del
   dispositivo; los archivos no salen nunca de este navegador.
   ═══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const RF = window.RF;
  const { icon, esc, toast } = RF;
  const one = (sel, root = document) => root.querySelector(sel);
  const all = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const DB_NAME = 'audiolibro-web';
  const DB_VERSION = 2;
  const MAX_BYTES = 220 * 1024 * 1024;
  const SUPPORTED = /\.(pdf|epub|txt|md|markdown|html?|xhtml)$/i;
  const ACCEPT = '.pdf,.epub,.txt,.md,.markdown,.html,.htm,.xhtml';

  const PDF_JS = new URL('./static/vendor/pdf.min.js', document.baseURI).href;
  const PDF_WORKER = new URL('./static/vendor/pdf.worker.min.js', document.baseURI).href;
  const JSZIP = new URL('./static/vendor/jszip.min.js', document.baseURI).href;

  /* ─────────────────────────── IndexedDB ─────────────────────────── */
  let dbPromise = null;
  let dbBroken = false;
  const memMeta = [];
  const memText = new Map();
  const memPages = new Map();
  const memFile = new Map();

  function dbOpen() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('Este navegador no permite guardar libros')); return; }
      let req;
      try { req = indexedDB.open(DB_NAME, DB_VERSION); }
      catch (err) { reject(err); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('text')) db.createObjectStore('text', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('file')) db.createObjectStore('file', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('No se pudo abrir la base de datos'));
      req.onblocked = () => reject(new Error('La base de datos está bloqueada por otra pestaña'));
    }).catch((err) => { dbBroken = true; throw err; });
    return dbPromise;
  }

  function idb(store, mode, fn) {
    return dbOpen().then((db) => new Promise((resolve, reject) => {
      let t;
      try { t = db.transaction(store, mode); }
      catch (err) { reject(err); return; }
      const s = t.objectStore(store);
      let req;
      try { req = fn(s); } catch (err) { reject(err); return; }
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

  async function saveRecord(meta, paragraphs, pages, fileBlob) {
    const i = memMeta.findIndex((m) => m.id === meta.id);
    if (i >= 0) memMeta[i] = meta; else memMeta.push(meta);
    memText.set(meta.id, paragraphs);
    memPages.set(meta.id, Array.isArray(pages) ? pages : null);
    if (fileBlob) memFile.set(meta.id, fileBlob);
    if (dbBroken) return;
    try {
      await idb('meta', 'readwrite', (s) => s.put(meta));
      await idb('text', 'readwrite', (s) => s.put({ id: meta.id, paragraphs, pages: Array.isArray(pages) ? pages : null }));
    } catch (_) {
      dbBroken = true;
      return;
    }
    // El PDF original se guarda aparte para dibujar sus páginas reales.
    // Si supera la cuota del navegador, el libro sigue disponible en modo texto.
    if (fileBlob) {
      try { await idb('file', 'readwrite', (s) => s.put({ id: meta.id, blob: fileBlob })); }
      catch (_) { /* modo texto sin páginas */ }
    }
  }

  async function loadTextRecord(id) {
    if (memText.has(id)) {
      return { paragraphs: memText.get(id), pages: memPages.get(id) || null };
    }
    try {
      const rec = await idb('text', 'readonly', (s) => s.get(id));
      if (!rec) return { paragraphs: null, pages: null };
      return {
        paragraphs: Array.isArray(rec.paragraphs) ? rec.paragraphs : null,
        pages: Array.isArray(rec.pages) ? rec.pages : null,
      };
    } catch (_) {
      return { paragraphs: null, pages: null };
    }
  }

  async function loadFileBlob(id) {
    if (memFile.has(id)) return memFile.get(id);
    try {
      const rec = await idb('file', 'readonly', (s) => s.get(id));
      return rec && rec.blob ? rec.blob : null;
    } catch (_) {
      return null;
    }
  }

  async function removeRecord(id) {
    const i = memMeta.findIndex((m) => m.id === id);
    if (i >= 0) memMeta.splice(i, 1);
    memText.delete(id);
    memPages.delete(id);
    memFile.delete(id);
    if (dbBroken) return;
    try {
      await idb('meta', 'readwrite', (s) => s.delete(id));
      await idb('text', 'readwrite', (s) => s.delete(id));
      await idb('file', 'readwrite', (s) => s.delete(id));
    } catch (_) { /* sesión en memoria */ }
  }

  /* ─────────────────────────── Caché de metadatos ─────────────────────────── */
  let metaCache = [];

  async function loadMetaCache() {
    try {
      metaCache = (await allMetas())
        .filter((m) => m && m.id && m.title)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    } catch (_) {
      metaCache = [];
    }
    return metaCache;
  }

  /* ─────────────────────────── Utilidades de texto ─────────────────────────── */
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
  RF.splitSentences = splitSentences;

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

  // Cada bloque de origen (párrafo, título, etc.) se conserva como párrafo propio;
  // solo se trocea si es demasiado largo para el lector.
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

  /* ─────────────────────────── Carga de librerías autoalojadas ─────────────────────────── */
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
      s.onerror = () => { scriptLoads.delete(src); reject(new Error('No se pudo cargar el lector. Comprueba tu conexión.')); };
      document.head.appendChild(s);
    });
    scriptLoads.set(src, p);
    return p;
  }

  async function ensurePdfJs() {
    if (!window.pdfjsLib) await loadScript(PDF_JS);
    if (!window.pdfjsLib) throw new Error('El lector de PDF no está disponible');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER;
    return window.pdfjsLib;
  }
  RF.ensurePdfJs = ensurePdfJs;

  async function ensureJSZip() {
    if (window.JSZip) return window.JSZip;
    await loadScript(JSZIP);
    if (!window.JSZip) throw new Error('El lector de EPUB no está disponible');
    return window.JSZip;
  }

  /* ─────────────────────────── Aviso de importación ─────────────────────────── */
  let importing = false;

  function setImportUI(title, status, pct) {
    const box = one('#importOverlay');
    if (!box) return;
    box.classList.remove('hidden');
    const t = one('#importTitle', box);
    const s = one('#importStatus', box);
    const bar = one('#importBar', box);
    if (t) t.textContent = title || 'Preparando el libro…';
    if (s) s.textContent = status || '';
    if (bar) bar.style.width = `${Math.max(4, Math.min(100, Number(pct) || 0))}%`;
  }
  function hideImportUI() {
    const box = one('#importOverlay');
    if (box) box.classList.add('hidden');
  }

  /* ─────────────────────────── Selector de archivos ─────────────────────────── */
  function pickFiles() {
    if (importing) { toast('Espera a que termine la importación actual', 'info'); return; }
    const input = one('#fileInput');
    if (!input) return;
    input.value = '';
    input.click();
  }

  function initFileInput() {
    const input = one('#fileInput');
    if (!input) return;
    input.setAttribute('accept', ACCEPT);
    input.addEventListener('change', () => {
      const files = Array.from(input.files || []);
      input.value = '';
      if (files.length) handleFiles(files);
    });
  }

  async function handleFiles(fileList) {
    if (importing) { toast('Espera a que termine la importación actual', 'info'); return; }
    const files = Array.from(fileList || []);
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
        const report = (status, pct) => setImportUI(`«${file.name}»`, status, pct);
        setImportUI(`«${file.name}»`, valid.length > 1 ? `Archivo ${i + 1} de ${valid.length}` : 'Preparando el libro…', 3);
        try {
          const parsed = await parseFile(file, report);
          if (!parsed.paragraphs.length) throw new Error('no se encontró texto legible');
          const meta = {
            id: RF.uid('w'),
            title: parsed.title,
            author: parsed.author || '',
            kind: parsed.kind,
            chars: countChars(parsed.paragraphs),
            paras: parsed.paragraphs.length,
            pages: Array.isArray(parsed.pages) ? parsed.pages.length : 0,
            cover: parsed.cover || '',
            size: file.size || 0,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          await saveRecord(meta, parsed.paragraphs, parsed.pages || null, parsed.kind === 'PDF' ? file : null);
          added.push(meta);
        } catch (err) {
          toast(`«${file.name}»: ${(err && err.message) || 'no se pudo leer'}`, 'error', 6200);
        }
      }
    } finally {
      importing = false;
      hideImportUI();
    }

    if (!added.length) return;
    if (dbBroken) toast('Tu navegador bloquea el almacenamiento: el libro solo durará esta sesión', 'info', 5200);
    await loadMetaCache();
    if (RF.App && typeof RF.App.onLibraryChanged === 'function') RF.App.onLibraryChanged(added);
  }

  /* ─────────────────────────── Lectura de archivos ─────────────────────────── */
  async function parseFile(file, report) {
    const ext = (String(file.name).match(/\.[^.]+$/) || [''])[0].toLowerCase();
    if (ext === '.pdf') return parsePDF(file, report);
    if (ext === '.epub') return parseEPUB(file, report);
    return parseTextFile(file);
  }

  function dedupeRepeats(s) {
    return String(s || '').replace(/(.)\1+/g, '$1');
  }

  function isJunkPdfLine(line) {
    const t = String(line || '').replace(/\s+/g, ' ').trim();
    if (!t) return true;
    if (/^\d{1,4}$/.test(t)) return true;
    if (/^m[áa]s\s+libros\s+gratis\s+en\b/i.test(t)) return true;
    const compact = t.replace(/\s+/g, '').toLowerCase();
    const norm = dedupeRepeats(compact);
    // URLs normales o espaciadas, y marcas de agua con letras duplicadas
    // tipo «hhttttpp::////lliibbrriiccuullttuurraa..bbllooggssppoott..ccoomm//».
    const urlShape = (s) => /^(?:https?:\/\/|www\.)/.test(s) || /https?:\/\//.test(s) || /\.(?:com|net|org|info|blogspot)\b/.test(s);
    if (urlShape(compact)) return true;
    if (norm.length < 160 && urlShape(norm)) return true;
    if (/(?:blogspot|libricultura|librosgratis|epubgratis|blogger|wordpress)/.test(compact)) return true;
    if (norm.length < 160 && /(?:blogspot|libricultura|librosgratis|epubgratis|blogger|wordpress)/.test(norm)) return true;
    // Líneas formadas casi solo por letras sueltas (marcas de agua espaciadas)
    const tokens = t.split(' ');
    if (tokens.length >= 8) {
      const singles = tokens.filter((x) => x.length === 1).length;
      if (singles / tokens.length > 0.55) return true;
    }
    return false;
  }

  function cleanPdfText(text) {
    return String(text || '')
      .replace(/\bm[áa]s\s+libros\s+gratis\s+en\b/gi, ' ')
      .replace(/\bh+\s*t+\s*t+\s*p+\s*s?\s*:\s*\/\s*\/\s*[^\s]*/gi, ' ')
      .replace(/\b(?:https?:\/\/|www\.)\S+/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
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
    return cleanPdfText(rows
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
      .filter((line) => !isJunkPdfLine(line))
      .join(' '));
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

    let title = '';
    let author = '';
    try {
      const md = await doc.getMetadata();
      const info = (md && md.info) || {};
      title = cleanTitle(info.Title || '');
      author = cleanTitle(info.Author || '');
      if (/^(untitled|microsoft word|documento?\b)/i.test(title)) title = '';
      // Descarta autores basura de herramientas de conversión (p. ej. «WinuE»).
      if (!author || author.length > 80 ||
        /^(admin|administrador|user|usuario|winue|unknown|desconocido|microsoft|word|pc|windows|owner|propietario|author|autor|usuario de windows|usuario windows)$/i.test(author) ||
        /https?:\/\/|www\./i.test(author)) author = '';
    } catch (_) {}

    const paragraphs = [];
    const pages = [];
    let carry = '';
    let cover = '';
    for (let n = 1; n <= total; n++) {
      report(`Leyendo página ${n} de ${total}…`, 4 + Math.round((n / total) * 90));
      let page;
      try { page = await doc.getPage(n); } catch (_) { pages.push({ text: '' }); continue; }
      let pageText = '';
      try {
        const tc = await page.getTextContent();
        pageText = pdfPageText(tc);
      } catch (_) { pageText = ''; }
      pages.push({ text: pageText });
      carry = packInto(paragraphs, carry, pageText);
      if (n === 1) cover = await pdfCover(page);
      if (n % 3 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    flushCarry(paragraphs, carry);
    try { if (typeof doc.destroy === 'function') doc.destroy(); } catch (_) {}
    if (countChars(paragraphs) < 200) {
      throw new Error('el PDF no tiene texto seleccionable (parece escaneado); necesitaría OCR');
    }
    if (!title || title.length < 2 || /^untitled/i.test(title)) title = titleFromFile(file.name);
    return { title, author, kind: 'PDF', paragraphs, pages, cover };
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
      (d.body || d.documentElement).querySelectorAll('h1,h2,h3,h4,p,li,blockquote,pre').forEach((el) => {
        const t = el.textContent.replace(/\s+/g, ' ').trim();
        if (t && t.length > 1) blocks.push(t);
      });
      if (!blocks.length) {
        const t = ((d.body || d.documentElement).textContent || '').replace(/\s+/g, ' ').trim();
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
    let title = '';
    let author = '';
    let text = raw;

    if (ext === '.html' || ext === '.htm' || ext === '.xhtml') {
      const d = new DOMParser().parseFromString(raw, 'text/html');
      title = cleanTitle((d.querySelector('title') || {}).textContent || '');
      d.querySelectorAll('script,style,nav,svg').forEach((el) => el.remove());
      const blocks = [];
      (d.body || d.documentElement).querySelectorAll('h1,h2,h3,p,li,blockquote,pre').forEach((el) => {
        const t = el.textContent.replace(/\s+/g, ' ').trim();
        if (t) blocks.push(t);
      });
      if (!title) title = cleanTitle((d.querySelector('h1') || {}).textContent || '');
      text = blocks.join('\n\n') || (d.body || d.documentElement).textContent || '';
    } else if (ext === '.md' || ext === '.markdown') {
      let raw2 = raw;
      const m = raw2.match(/^#\s+(.+)$/m);
      if (m) {
        title = cleanTitle(m[1]);
        raw2 = raw2.replace(/^#\s+.*$/m, '');
      }
      const a = raw2.match(/^\s*(?:autor|author|por|by)\s*[:\-]\s*(.+)$/im);
      if (a) author = cleanTitle(a[1]);
      text = stripMarkdown(raw2);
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

  /* ─────────────────────────── Portadas ─────────────────────────── */
  function coverHtml({ title, author, cover, kind } = {}, cls = '') {
    const t = String(title || 'Libro');
    const sub = author || RF.kindLabel(kind || '') || 'ReadFlow';
    const hue = RF.hashHue(t + sub);
    const img = cover ? `<img class="cover-img" src="${esc(cover)}" alt="" loading="lazy" onerror="this.remove()">` : '';
    return `<div class="cover ${cls}">
      <div class="cover-gen" style="--h:${hue};--h2:${(hue + 36) % 360}" aria-hidden="true">
        <span class="cover-gen-title">${esc(t)}</span>
        <span class="cover-gen-rule"></span>
        <span class="cover-gen-author">${esc(sub)}</span>
      </div>
      ${img}
    </div>`;
  }

  function metaCoverHtml(meta, cls = '') {
    return coverHtml({ title: meta.title, author: meta.author, cover: meta.cover, kind: meta.kind }, cls);
  }

  /* ─────────────────────────── Libros predeterminados ─────────────────────────── */
  const BUILTIN_BOOKS = [
    { id: 'builtin-metamorfosis-pdf', title: 'La metamorfosis', author: 'Franz Kafka', kind: 'PDF', url: './static/books/la-metamorfosis.pdf', fileName: 'La metamorfosis.pdf' },
    { id: 'builtin-lotr-1', title: 'El Señor de los Anillos I: La Comunidad del Anillo', author: 'J. R. R. Tolkien', kind: 'PDF', url: './static/books/lotr-1-la-comunidad-del-anillo.pdf', fileName: 'El señor de los anillos 1 La Comunidad del Anillo.pdf' },
    { id: 'builtin-lotr-2', title: 'El Señor de los Anillos II: Las Dos Torres', author: 'J. R. R. Tolkien', kind: 'PDF', url: './static/books/lotr-2-las-dos-torres.pdf', fileName: 'El señor de los anillos 2 Las Dos Torres.pdf' },
  ];

  async function ensureBuiltins() {
    const missing = BUILTIN_BOOKS.filter((b) => !metaCache.some((m) => m.id === b.id));
    if (!missing.length) return [];
    const added = [];
    for (const book of missing) {
      let lastErr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetch(book.url, { cache: 'default' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();
          const file = new File([blob], book.fileName, { type: 'application/pdf' });
          const report = () => {};
          const parsed = await parsePDF(file, report);
          const meta = {
            id: book.id,
            title: book.title || parsed.title || titleFromFile(book.fileName),
            author: book.author || parsed.author || '',
            kind: 'PDF',
            pages: parsed.pages.length,
            chars: parsed.paragraphs.reduce((n, p) => n + p.length, 0),
            size: file.size,
            addedAt: Date.now(),
            updatedAt: Date.now(),
            cover: parsed.cover || '',
            builtin: true,
          };
          await saveRecord(meta, parsed.paragraphs, parsed.pages, file);
          if (!metaCache.some((m) => m.id === meta.id)) metaCache.push(meta);
          added.push(meta);
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (lastErr) console.warn('No se pudo cargar el libro predeterminado:', book.title, lastErr);
    }
    if (added.length) {
      metaCache.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      try { window.dispatchEvent(new CustomEvent('rf:library')); } catch (_) {}
    }
    return added;
  }

  /* ─────────────────────────── API pública ─────────────────────────── */
  RF.Library = {
    MAX_BYTES,
    SUPPORTED,
    init() {
      initFileInput();
      return loadMetaCache().then((res) => {
        ensureBuiltins().then(() => {
          try { window.dispatchEvent(new CustomEvent('rf:library')); } catch (_) {}
        }).catch(() => {});
        return res;
      });
    },
    ensureBuiltins,
    metas() { return metaCache.slice(); },
    getMeta(id) { return metaCache.find((m) => m.id === id) || null; },
    loadRecord(id) { return loadTextRecord(id); },
    loadBlob(id) { return loadFileBlob(id); },
    refresh() { return loadMetaCache(); },
    pickFiles,
    handleFiles,
    coverHtml,
    metaCoverHtml,
    splitSentences,
    async removeBook(id) {
      const meta = metaCache.find((m) => m.id === id);
      if (meta && meta.builtin) return false;
      await removeRecord(id);
      const marks = RF.store.webMarks();
      if (id in marks) { delete marks[id]; RF.store.saveWebMarks(marks); }
      const prog = RF.store.webProgress();
      if (id in prog) { delete prog[id]; RF.store.saveWebProgress(prog); }
      const last = RF.store.last();
      if (last && last.type === 'web' && last.id === id) RF.store.setLast({ type: 'sample' });
      metaCache = metaCache.filter((m) => m.id !== id);
      return true;
    },
  };
})();
