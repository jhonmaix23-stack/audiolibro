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
  const DB_VERSION = 2;
  const LS_PROGRESS = 'al_web_progress_v1';
  const LS_PREFS = 'al_web_prefs_v1';
  const LS_LAST = 'al_web_last_v1';
  const LS_THEME = 'al_web_theme_v1';
  const LS_MARKS = 'al_web_marks_v1';
  const MAX_BYTES = 220 * 1024 * 1024;

  /* Temas visuales (estética papel de ReadFlow) */
  const THEMES = [
    { id: 'claro', label: 'Claro', bg: '#FDFBF7', fg: '#2C2219', accent: '#C17144', meta: '#FDFBF7' },
    { id: 'sepia', label: 'Sepia', bg: '#F2E6D0', fg: '#382A18', accent: '#A65E2E', meta: '#F2E6D0' },
    { id: 'oscuro', label: 'Oscuro', bg: '#14110E', fg: '#F1E9DF', accent: '#E39A62', meta: '#14110E' },
    { id: 'medianoche', label: 'Medianoche', bg: '#0E1422', fg: '#E8EDF8', accent: '#8FB4FF', meta: '#0E1422' },
    { id: 'bosque', label: 'Bosque', bg: '#0F1A15', fg: '#E9F1E9', accent: '#D7A55E', meta: '#0F1A15' },
  ];
  const SAMPLE_THEME = { claro: 'paper', sepia: 'sepia', oscuro: 'dark', medianoche: 'dark', bosque: 'dark' };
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
  const memPages = new Map();
  const memFile = new Map();

  function dbOpen() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('Este navegador no permite guardar libros')); return; }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('text')) db.createObjectStore('text', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('file')) db.createObjectStore('file', { keyPath: 'id' });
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
    // El PDF original se guarda aparte para poder dibujar sus páginas reales.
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

  async function loadParagraphs(id) {
    const rec = await loadTextRecord(id);
    return rec.paragraphs;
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

  const prefs = Object.assign(
    { rate: 1, voiceURI: '', fontSize: 19, autoPage: true, brightness: 1, pdfZoom: 0 },
    readLS(LS_PREFS, {})
  );
  if (!(prefs.rate >= 0.5 && prefs.rate <= 2)) prefs.rate = 1;
  if (!(prefs.fontSize >= 15 && prefs.fontSize <= 30)) prefs.fontSize = 19;
  if (typeof prefs.autoPage !== 'boolean') prefs.autoPage = true;
  prefs.brightness = Math.max(0.6, Math.min(1.3, Number(prefs.brightness) || 1));
  prefs.pdfZoom = Math.max(0, Math.min(3, Number(prefs.pdfZoom) || 0));
  function savePrefs() { writeLS(LS_PREFS, prefs); }

  /* ─────────────────────────── Tema global y marcadores ─────────────────────────── */
  function savedTheme() {
    const raw = readLS(LS_THEME, 'claro');
    return THEMES.some((t) => t.id === raw) ? raw : 'claro';
  }

  function applyThemeDom() {
    const id = savedTheme();
    document.body.setAttribute('data-demo-theme', id);
    const info = THEMES.find((t) => t.id === id);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && info) meta.setAttribute('content', info.meta);
    all('button[data-demo-theme]').forEach((btn) => {
      const on = btn.getAttribute('data-demo-theme') === id;
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.classList.toggle('active', on);
    });
    all('button[data-wr-theme]').forEach((btn) => {
      const on = btn.getAttribute('data-wr-theme') === id;
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.classList.toggle('active', on);
    });
  }

  function setTheme(name, opts = {}) {
    if (!THEMES.some((t) => t.id === name)) return;
    writeLS(LS_THEME, name);
    applyThemeDom();
    // Sincroniza el tema de la muestra solo cuando el usuario cambia de tema explícitamente.
    if (opts.syncSample !== false) {
      try {
        if (typeof S !== 'undefined' && S && S.reader) {
          const mapped = SAMPLE_THEME[name] || 'paper';
          if (S.reader.theme !== mapped) {
            S.reader.theme = mapped;
            if (typeof saveReaderPrefs === 'function') saveReaderPrefs();
            if (typeof applyReaderPrefs === 'function') applyReaderPrefs();
          }
        }
      } catch (_) {}
    }
    toast(`Tema: ${(THEMES.find((t) => t.id === name) || {}).label || name}`, 'info', 1400);
  }

  function allMarks() {
    const m = readLS(LS_MARKS, {});
    return m && typeof m === 'object' && !Array.isArray(m) ? m : {};
  }
  function marksOf(id) {
    const list = allMarks()[id];
    return Array.isArray(list) ? list : [];
  }
  function writeMarks(id, list) {
    const map = allMarks();
    if (list && list.length) map[id] = list; else delete map[id];
    writeLS(LS_MARKS, map);
  }
  function removeAllMarks(id) {
    const map = allMarks();
    if (id in map) { delete map[id]; writeLS(LS_MARKS, map); }
  }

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
            pages: Array.isArray(parsed.pages) ? parsed.pages.length : 0,
            cover: parsed.cover || '',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          await saveRecord(meta, parsed.paragraphs, parsed.pages || null, parsed.kind === 'PDF' ? file : null);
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

    let title = '', author = '';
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
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      const pageText = pdfPageText(tc);
      pages.push({ text: pageText });
      carry = packInto(paragraphs, carry, pageText);
      if (n === 1) cover = await pdfCover(page);
      if (n % 3 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    flushCarry(paragraphs, carry);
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
      const label = pct > 0 ? 'Continuar escuchando' : 'Muestra en audio';
      const sub = [b.author || 'Anónimo', fmtDur(b.duration_ms)].filter(Boolean).join(' · ');
      return `<section class="home-continue" data-book-open="${b.id}" role="button" tabindex="0" aria-label="${esc(b.title)}">
        <div class="home-continue-cover">${sampleCover(b, 'md')}</div>
        <div class="home-continue-info">
          <div class="home-continue-label">${label}</div>
          <div class="home-continue-title">${esc(b.title)}</div>
          <div class="home-continue-sub">${esc(sub)}</div>
          <div class="home-continue-progress"><div class="progress"><div class="progress-bar" style="width:${pct}%"></div></div><span>${pct}%</span></div>
        </div>
        <button class="home-continue-play" type="button" data-book-play="${b.id}" aria-label="${pct > 0 ? 'Continuar' : 'Reproducir'} ${esc(b.title)}">${svg('play', 20)}</button>
      </section>`;
    }
    const m = pick.meta;
    const pct = webPercent(m);
    const label = pct > 0 ? 'Continuar leyendo' : 'Listo para leer';
    const sub = [m.author || kindLabel(m.kind), fmtMinutes(estMinutes(m.chars))].filter(Boolean).join(' · ');
    return `<section class="home-continue" data-web-open="${m.id}" role="button" tabindex="0" aria-label="${esc(m.title)}">
      <div class="home-continue-cover">${coverMarkup(m, 'md')}</div>
      <div class="home-continue-info">
        <div class="home-continue-label">${label}</div>
        <div class="home-continue-title">${esc(m.title)}</div>
        <div class="home-continue-sub">${esc(sub)}</div>
        <div class="home-continue-progress"><div class="progress"><div class="progress-bar" style="width:${pct}%"></div></div><span>${pct}%</span></div>
      </div>
      <button class="home-continue-play" type="button" data-web-play="${m.id}" aria-label="${pct > 0 ? 'Continuar' : 'Leer'} ${esc(m.title)}">${svg('play', 20)}</button>
    </section>`;
  }

  function sampleCard(book) {
    const pct = samplePercent(book);
    return `<article class="home-book" data-book-open="${book.id}" role="button" tabindex="0" aria-label="${esc(book.title)}">
      <div class="home-book-cover">${sampleCover(book)}</div>
      <div class="home-book-title">${esc(book.title)}</div>
      <div class="home-book-author">${esc(book.author || 'Anónimo')}</div>
      ${pct > 0 ? `<div class="home-book-progress" aria-hidden="true"><i style="width:${pct}%"></i></div>` : ''}
    </article>`;
  }

  function webCard(meta) {
    const pct = webPercent(meta);
    return `<article class="home-book" data-web-open="${meta.id}" role="button" tabindex="0" aria-label="${esc(meta.title)}">
      <div class="home-book-cover">${coverMarkup(meta)}</div>
      <div class="home-book-title">${esc(meta.title)}</div>
      <div class="home-book-author">${esc(meta.author || kindLabel(meta.kind))}</div>
      ${pct > 0 ? `<div class="home-book-progress" aria-hidden="true"><i style="width:${pct}%"></i></div>` : ''}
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
    const sub = [`${count} ${count === 1 ? 'libro' : 'libros'}`, minutes ? fmtMinutes(minutes) : ''].filter(Boolean).join(' · ');

    root.innerHTML = `<div class="home">
      <header class="home-head">
        <div class="home-head-text">
          <h1 class="home-title">${greeting()}</h1>
          <p class="home-sub">${esc(sub)}</p>
        </div>
        <div class="home-head-actions">
          <button class="home-install" type="button" data-home-install aria-label="Instalar aplicación" title="Instalar aplicación">${svg('download', 19)}</button>
          <button class="btn btn-primary home-upload" type="button" data-import>${svg('plus', 18)}<span>Subir libro</span></button>
        </div>
      </header>
      ${continueHtml(cont)}
      <div class="home-sec">
        <h2>Tus libros <span>${count}</span></h2>
      </div>
      ${count ? `<div class="home-grid">
        ${sample ? sampleCard(sample) : ''}
        ${metas.map(webCard).join('')}
      </div>` : `<div class="home-empty">
        <div class="home-empty-ic">${svg('folder', 26)}</div>
        <b>Tu biblioteca está vacía</b>
        <span>Sube un PDF, EPUB o TXT y escúchalo o léelo al instante.</span>
        <button class="btn btn-primary" type="button" data-import>${svg('plus', 18)} Subir libro</button>
      </div>`}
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
    mode: 'text',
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
    // Lector PDF (páginas reales dibujadas con pdf.js)
    pdfDoc: null,
    pdfTask: null,
    pdfTotal: 0,
    pdfPages: [],
    pdfPage: 0,
    pdfSent: 0,
    pdfSentCache: new Map(),
    fitScale: 1,
    scale: 1,
    renderToken: 0,
    renderTask: null,
    focus: false,
  };

  let voices = [];
  let openSeq = 0;
  let resizeTimer = 0;

  // 0 = ajustar al ancho disponible; el resto son multiplicadores sobre ese ajuste
  const ZOOM_STEPS = [0, 0.8, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];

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

  /* ─────────────────────────── Utilidades del modo PDF ─────────────────────────── */
  function pdfSentences(page) {
    if (R.pdfSentCache.has(page)) return R.pdfSentCache.get(page);
    const rec = R.pdfPages[page];
    const list = splitSentences(rec && rec.text ? rec.text : '');
    R.pdfSentCache.set(page, list);
    return list;
  }

  function pdfPercent(page, sent) {
    if (!R.pdfTotal) return 0;
    const list = pdfSentences(page);
    const frac = list.length ? Math.min(1, (sent + 1) / list.length) : 0;
    return Math.max(0, Math.min(100, Math.round(((page + frac) / R.pdfTotal) * 100)));
  }

  function pdfPageAtPercent(pct) {
    if (!R.pdfTotal) return 0;
    const p = Math.floor((Math.max(0, Math.min(100, Number(pct) || 0)) / 100) * R.pdfTotal);
    return Math.max(0, Math.min(R.pdfTotal - 1, p));
  }

  function nextReadablePage(from, dir = 1) {
    let p = from + dir;
    while (p >= 0 && p < R.pdfTotal) {
      if (pdfSentences(p).length) return p;
      p += dir;
    }
    return -1;
  }

  function zoomLabel() {
    return prefs.pdfZoom > 0 ? `${Math.round(prefs.pdfZoom * 100)}%` : 'Ajustar';
  }

  function applyZoomLabel() {
    const el = one('#wrPdfZoom');
    if (!el) return;
    el.textContent = zoomLabel();
    el.title = prefs.pdfZoom > 0 ? 'Restablecer zoom (ajustar a la pantalla)' : 'Ajustar a la pantalla';
  }

  function applyFont() {
    const root = one('#webReader');
    if (root) root.style.setProperty('--wr-size', `${prefs.fontSize}px`);
    const val = one('#wrFontVal');
    if (val) val.textContent = String(prefs.fontSize);
  }

  function applyBrightness() {
    const root = one('#webReader');
    if (root) root.style.setProperty('--wr-bright', String(prefs.brightness));
    const range = one('#wrBright');
    if (range) range.value = String(prefs.brightness);
    const val = one('#wrBrightVal');
    if (val) val.textContent = `${Math.round(prefs.brightness * 100)}%`;
  }

  function setBrightness(value, persist) {
    prefs.brightness = Math.max(0.6, Math.min(1.3, Number(value) || 1));
    if (persist) savePrefs();
    applyBrightness();
  }

  function setAutoPage(force) {
    prefs.autoPage = force != null ? !!force : !prefs.autoPage;
    savePrefs();
    syncPanelUI();
  }

  function stepZoom(delta) {
    if (!delta) {
      prefs.pdfZoom = 0;
    } else if (prefs.pdfZoom <= 0) {
      prefs.pdfZoom = delta > 0 ? 1.25 : 0.8;
    } else {
      const curIdx = Math.max(1, ZOOM_STEPS.indexOf(prefs.pdfZoom));
      const idx = Math.max(0, Math.min(ZOOM_STEPS.length - 1, curIdx + (delta > 0 ? 1 : -1)));
      prefs.pdfZoom = ZOOM_STEPS[idx];
    }
    prefs.pdfZoom = Math.max(0, Math.min(3, prefs.pdfZoom));
    savePrefs();
    applyZoomLabel();
    if (R.mode === 'pdf' && R.pdfDoc) renderPdfPage(R.pdfPage, { keepScroll: true });
  }

  /* ─────────────────────────── Marcadores ─────────────────────────── */
  function markAt() {
    if (!R.id) return null;
    const marks = marksOf(R.id);
    if (R.mode === 'pdf') {
      return marks.find((m) => m.kind === 'pdf' && m.page === R.pdfPage && (Number(m.sent) || 0) === R.pdfSent) || null;
    }
    return marks.find((m) => m.kind !== 'pdf' && m.para === R.para && (Number(m.sent) || 0) === R.sent) || null;
  }

  function updateMarkButton() {
    const btn = one('#wrMarkBtn');
    if (!btn) return;
    const on = !!markAt();
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', on ? 'Quitar marcador de esta posición' : 'Añadir marcador en esta posición');
    btn.title = on ? 'Quitar marcador' : 'Añadir marcador';
  }

  function currentExcerpt() {
    if (R.mode === 'pdf') {
      const list = pdfSentences(R.pdfPage);
      const rec = R.pdfPages[R.pdfPage];
      return String(list[R.pdfSent] || (rec && rec.text) || '').slice(0, 140);
    }
    const list = sentencesOf(R.para);
    return String(list[R.sent] || R.paras[R.para] || '').slice(0, 140);
  }

  function newMarkId() {
    return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function toggleMark() {
    if (!R.id) return;
    const existing = markAt();
    if (existing) { deleteMark(existing.id, true); return; }
    const list = marksOf(R.id).slice();
    const item = R.mode === 'pdf'
      ? { id: newMarkId(), kind: 'pdf', page: R.pdfPage, sent: R.pdfSent, label: `Página ${R.pdfPage + 1}`, excerpt: currentExcerpt(), createdAt: Date.now() }
      : { id: newMarkId(), kind: 'text', para: R.para, sent: R.sent, label: `Párrafo ${R.para + 1}`, excerpt: currentExcerpt(), createdAt: Date.now() };
    list.push(item);
    writeMarks(R.id, list);
    updateMarkButton();
    const panel = one('#wrPanel');
    if (panel && !panel.classList.contains('hidden')) renderMarksList();
    toast('Marcador añadido', 'success', 1600);
  }

  function deleteMark(id, silent) {
    if (!R.id) return;
    const list = marksOf(R.id).filter((m) => m.id !== id);
    writeMarks(R.id, list);
    updateMarkButton();
    renderMarksList();
    if (!silent) toast('Marcador eliminado', 'info', 1400);
  }

  function renderMarksList() {
    const host = one('#wrMarksList');
    if (!host) return;
    const list = R.id ? marksOf(R.id).slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)) : [];
    if (!list.length) {
      host.innerHTML = '<div class="wr-marks-empty">Sin marcadores. Pulsa el icono de marcador en la cabecera para guardar esta posición.</div>';
      return;
    }
    host.innerHTML = list.map((m) => `<div class="wr-mark-row">
      <button class="wr-mark-main" type="button" data-wr-mark-jump="${esc(m.id)}">
        <span class="wr-mark-label">${esc(m.label || 'Marcador')}</span>
        <span class="wr-mark-excerpt">${esc((m.excerpt || '').slice(0, 120))}</span>
      </button>
      <button class="wr-mark-del" type="button" data-wr-mark-del="${esc(m.id)}" aria-label="Quitar marcador" title="Quitar marcador">${svg('x', 15)}</button>
    </div>`).join('');
  }

  function jumpToMark(id) {
    if (!R.id) return;
    const m = marksOf(R.id).find((x) => x.id === id);
    if (!m) return;
    togglePanel(false);
    if (m.kind === 'pdf' && R.mode === 'pdf') {
      seekPage(Number(m.page) || 0, { sent: Number(m.sent) || 0, play: R.playing });
    } else if (m.kind !== 'pdf' && R.mode === 'text') {
      seekTo(Number(m.para) || 0, Number(m.sent) || 0, { play: R.playing });
    } else {
      toast('Este marcador pertenece a otro formato de lectura', 'info', 2400);
    }
  }

  /* ─────────────────────────── Modo concentración ─────────────────────────── */
  function toggleFocus(force) {
    const root = one('#webReader');
    if (!root) return;
    R.focus = force != null ? !!force : !R.focus;
    root.classList.toggle('wr-focus', R.focus);
    if (R.focus) togglePanel(false);
    syncPanelUI();
  }

  /* ─────────────────────────── Lector: estructura ─────────────────────────── */
  function ensureReader() {
    if (one('#webReader')) return;
    document.body.insertAdjacentHTML('beforeend', `<div id="webReader" class="wr hidden" data-wr-mode="text" role="dialog" aria-modal="true" aria-label="Lector">
      <header class="wr-head">
        <button class="wr-icon" type="button" data-wr-close aria-label="Volver a la biblioteca" title="Volver">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>
        </button>
        <div class="wr-head-info">
          <div class="wr-title" id="wrTitle">—</div>
          <div class="wr-author" id="wrAuthor"></div>
        </div>
        <div class="wr-head-actions">
          <button class="wr-icon wr-mark-btn" id="wrMarkBtn" type="button" data-wr-mark aria-label="Añadir marcador en esta posición" aria-pressed="false" title="Añadir marcador">${svg('bookmark', 20)}</button>
          <button class="wr-icon wr-focus-btn" id="wrFocusBtn" type="button" data-wr-focus aria-label="Modo concentración" aria-pressed="false" title="Modo concentración">${svg('eye', 20)}</button>
          <button class="wr-aa" type="button" data-wr-settings aria-label="Ajustes de lectura" title="Ajustes de lectura">Aa</button>
        </div>
      </header>
      <button class="wr-focus-exit" id="wrFocusExit" type="button" data-wr-focus-exit aria-label="Salir del modo concentración">${svg('x', 16)}<span>Salir</span></button>
      <div class="wr-pdf-tools" id="wrPdfTools">
        <div class="wr-pt-group">
          <button class="wr-ptool" type="button" data-wr-page="-1" id="wrPdfPrev" aria-label="Página anterior" title="Página anterior">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
          </button>
          <span class="wr-pdf-pos" id="wrPdfPos">Página 1 de 1</span>
          <button class="wr-ptool" type="button" data-wr-page="1" id="wrPdfNext" aria-label="Página siguiente" title="Página siguiente">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
          </button>
        </div>
        <div class="wr-pt-group wr-pt-zoom">
          <button class="wr-ptool" type="button" data-wr-zoom="-1" aria-label="Alejar" title="Alejar">−</button>
          <button class="wr-ptool wr-ptool-label" type="button" data-wr-zoom="0" id="wrPdfZoom" aria-label="Ajustar zoom" title="Ajustar a la pantalla">Ajustar</button>
          <button class="wr-ptool" type="button" data-wr-zoom="1" aria-label="Acercar" title="Acercar">+</button>
        </div>
      </div>
      <div class="wr-scroll" id="wrScroll">
        <div class="wr-pdf" id="wrPdf">
          <div class="wr-pdf-loading" id="wrPdfLoad">Cargando páginas del PDF…</div>
          <div class="wr-pdf-page" id="wrPdfPage"><canvas id="wrCanvas"></canvas></div>
          <div class="wr-pdf-now" id="wrPdfNow" aria-live="off"></div>
        </div>
        <article class="wr-text" id="wrText"></article>
        <div class="wr-end">Fin del libro</div>
      </div>
      <footer class="wr-bar">
        <div class="wr-track">
          <input id="wrSeek" type="range" min="0" max="1000" value="0" step="1" aria-label="Progreso del libro">
          <div class="wr-meta"><span id="wrPct">0%</span><span id="wrPos"></span></div>
        </div>
        <div class="wr-controls">
          <button class="wr-skip" type="button" data-wr-prev aria-label="Párrafo anterior" title="Anterior">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
          </button>
          <button class="wr-play" id="wrPlay" type="button" aria-label="Reproducir">${svg('play', 24)}</button>
          <button class="wr-skip" type="button" data-wr-next aria-label="Párrafo siguiente" title="Siguiente">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
          </button>
          <button class="wr-rate" id="wrRate" type="button" data-wr-settings aria-label="Velocidad y voz" title="Velocidad y voz">1×</button>
          <button class="wr-icon" type="button" data-wr-settings aria-label="Voz y ajustes" title="Ajustes de lectura">${svg('headphones', 21)}</button>
        </div>
      </footer>
      <div class="wr-panel hidden" id="wrPanel" role="dialog" aria-label="Ajustes de lectura">
        <div class="wr-panel-head"><b>Lectura</b><button class="wr-icon" type="button" data-wr-settings aria-label="Cerrar ajustes">${svg('x', 18)}</button></div>
        <div class="wr-field">
          <span>Tema</span>
          <div class="wr-themes" role="group" aria-label="Tema de la interfaz">
            ${THEMES.map((t) => `<button class="wr-theme" type="button" data-wr-theme="${t.id}" aria-pressed="false" title="Tema ${esc(t.label)}"><i class="wr-theme-dot" style="--sw-bg:${t.bg};--sw-fg:${t.fg};--sw-accent:${t.accent}" aria-hidden="true">Aa</i><span>${esc(t.label)}</span></button>`).join('')}
          </div>
        </div>
        <label class="wr-field"><span>Brillo <b id="wrBrightVal">100%</b></span><input id="wrBright" type="range" min="0.6" max="1.3" step="0.05" value="1"></label>
        <div class="wr-field wr-field-row wr-pdf-only"><span>Auto-página al leer</span><button class="wr-switch" id="wrAutoPage" type="button" role="switch" aria-checked="true" aria-label="Avanzar de página automáticamente"><i></i></button></div>
        <div class="wr-field wr-field-row"><span>Modo concentración</span><button class="wr-switch" id="wrFocusSwitch" type="button" data-wr-focus role="switch" aria-checked="false" aria-label="Modo concentración"><i></i></button></div>
        <label class="wr-field"><span>Voz</span><select id="wrVoice"></select></label>
        <label class="wr-field"><span>Velocidad <b id="wrRateVal">1×</b></span><input id="wrRateRange" type="range" min="0.6" max="2" step="0.05" value="1"></label>
        <div class="wr-field wr-field-row wr-text-only"><span>Tamaño de letra</span><div class="wr-size"><button type="button" data-wr-font="-1">A−</button><b id="wrFontVal">19</b><button type="button" data-wr-font="1">A+</button></div></div>
        <div class="wr-field wr-marks-field">
          <span>Marcadores</span>
          <div class="wr-marks" id="wrMarksList"></div>
        </div>
        <p class="wr-hint">La voz la pone tu dispositivo. Si no aparece ninguna voz en español, instala una desde los ajustes de accesibilidad del sistema.</p>
        <button class="wr-delete" type="button" data-wr-delete>${svg('trash', 16)}<span>Eliminar de este navegador</span></button>
      </div>
    </div>`);

    const seek = one('#wrSeek');
    if (seek) {
      seek.addEventListener('input', () => {
        const pct = one('#wrPct');
        if (pct) pct.textContent = `${Math.round(Number(seek.value) / 10)}%`;
      });
      seek.addEventListener('change', () => {
        const pct = Number(seek.value) / 10;
        if (R.mode === 'pdf') seekPage(pdfPageAtPercent(pct), { play: R.playing });
        else seekTo(paragraphAtPercent(pct), 0, { play: R.playing });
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
    const bright = one('#wrBright');
    if (bright) {
      bright.addEventListener('input', () => setBrightness(Number(bright.value), false));
      bright.addEventListener('change', () => setBrightness(Number(bright.value), true));
    }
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

  function syncPanelUI() {
    const theme = savedTheme();
    all('button[data-wr-theme]').forEach((btn) => {
      const on = btn.getAttribute('data-wr-theme') === theme;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const bg = one('#wrBright');
    if (bg) bg.value = String(prefs.brightness);
    const bgv = one('#wrBrightVal');
    if (bgv) bgv.textContent = `${Math.round(prefs.brightness * 100)}%`;
    const ap = one('#wrAutoPage');
    if (ap) {
      ap.classList.toggle('on', !!prefs.autoPage);
      ap.setAttribute('aria-checked', prefs.autoPage ? 'true' : 'false');
    }
    const fs = one('#wrFocusSwitch');
    if (fs) {
      fs.classList.toggle('on', !!R.focus);
      fs.setAttribute('aria-checked', R.focus ? 'true' : 'false');
    }
    const fb = one('#wrFocusBtn');
    if (fb) {
      fb.classList.toggle('active', !!R.focus);
      fb.setAttribute('aria-pressed', R.focus ? 'true' : 'false');
    }
    const range = one('#wrRateRange');
    if (range) range.value = String(prefs.rate);
    const rateVal = one('#wrRateVal');
    if (rateVal) rateVal.textContent = fmtSpeed(prefs.rate);
    const fontVal = one('#wrFontVal');
    if (fontVal) fontVal.textContent = String(prefs.fontSize);
    applyZoomLabel();
    updateMarkButton();
  }

  function togglePanel(force) {
    const panel = one('#wrPanel');
    if (!panel) return;
    const show = force != null ? !!force : panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !show);
    if (show) {
      fillVoiceSelect();
      syncPanelUI();
      renderMarksList();
    }
  }

  /* ─────────────────────────── Lector de texto (EPUB/TXT/MD/HTML y PDF sin blob) ─────────────────────────── */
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

  /* ─────────────────────────── Render de páginas PDF ─────────────────────────── */
  function cancelPdfRender() {
    R.renderToken++;
    if (R.renderTask) {
      try { R.renderTask.cancel(); } catch (_) {}
      R.renderTask = null;
    }
  }

  function destroyPdf() {
    cancelPdfRender();
    try {
      if (R.pdfTask && typeof R.pdfTask.destroy === 'function') R.pdfTask.destroy();
      else if (R.pdfDoc && typeof R.pdfDoc.destroy === 'function') R.pdfDoc.destroy();
    } catch (_) {}
    R.pdfTask = null;
    R.pdfDoc = null;
    R.pdfTotal = 0;
    R.pdfPages = [];
    R.pdfSentCache = new Map();
    R.pdfPage = 0;
    R.pdfSent = 0;
    const canvas = one('#wrCanvas');
    if (canvas) { try { canvas.width = 0; canvas.height = 0; } catch (_) {} }
    const wrap = one('#wrPdfPage');
    if (wrap) {
      wrap.style.width = '';
      wrap.classList.remove('loading');
    }
    const now = one('#wrPdfNow');
    if (now) now.innerHTML = '';
    const loading = one('#wrPdfLoad');
    if (loading) {
      loading.textContent = 'Cargando páginas del PDF…';
      loading.classList.add('hidden');
    }
  }

  async function renderPdfPage(n, opts = {}) {
    if (R.mode !== 'pdf' || !R.pdfDoc) return;
    const host = one('#wrScroll');
    const wrap = one('#wrPdfPage');
    const canvas = one('#wrCanvas');
    const loading = one('#wrPdfLoad');
    if (!wrap || !canvas) return;
    const num = Math.max(0, Math.min(R.pdfTotal - 1, Number(n) || 0));
    cancelPdfRender();
    const token = R.renderToken;
    if (loading) loading.classList.remove('hidden');
    wrap.classList.add('loading');
    try {
      const page = await R.pdfDoc.getPage(num + 1);
      if (token !== R.renderToken || R.mode !== 'pdf' || !R.pdfDoc) return;
      const base = page.getViewport({ scale: 1 });
      const avail = Math.max(220, (host ? host.clientWidth : 800) - 40);
      R.fitScale = avail / base.width;
      R.scale = prefs.pdfZoom > 0 ? R.fitScale * prefs.pdfZoom : R.fitScale;
      const vp = page.getViewport({ scale: R.scale });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(vp.width * dpr));
      canvas.height = Math.max(1, Math.floor(vp.height * dpr));
      canvas.style.width = `${Math.floor(vp.width)}px`;
      canvas.style.height = `${Math.floor(vp.height)}px`;
      wrap.style.width = `${Math.floor(vp.width)}px`;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (ctx) {
        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();
      }
      const task = page.render({
        canvasContext: ctx,
        viewport: vp,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null,
      });
      R.renderTask = task;
      await task.promise;
      if (token !== R.renderToken || R.mode !== 'pdf') return;
      R.renderTask = null;
      wrap.classList.remove('loading');
      if (loading) loading.classList.add('hidden');
      if (opts.scrollTop && host) {
        try { host.scrollTo({ top: 0, left: 0, behavior: 'auto' }); }
        catch (_) { host.scrollTop = 0; host.scrollLeft = 0; }
      }
    } catch (err) {
      if (token !== R.renderToken) return;
      if (err && err.name === 'RenderingCancelledException') return;
      wrap.classList.remove('loading');
      if (loading) {
        loading.textContent = 'No se pudo dibujar esta página';
        loading.classList.remove('hidden');
      }
    }
  }

  function renderPdfNow() {
    const el = one('#wrPdfNow');
    if (!el) return;
    if (R.mode !== 'pdf') { el.innerHTML = ''; return; }
    const list = pdfSentences(R.pdfPage);
    const text = list[R.pdfSent] || '';
    el.innerHTML = text
      ? `<span class="wr-pdf-now-label">Leyendo</span><span class="wr-pdf-now-text">${esc(text)}</span>`
      : '';
  }

  function updateReaderUI() {
    let pct = 0;
    let posText = '';
    if (R.mode === 'pdf') {
      pct = pdfPercent(R.pdfPage, R.pdfSent);
      posText = `Página ${R.pdfPage + 1} de ${R.pdfTotal}`;
    } else {
      pct = percentAt(R.para, R.sent);
      posText = `Párrafo ${R.para + 1} de ${R.paras.length}`;
    }
    const pctEl = one('#wrPct');
    if (pctEl) pctEl.textContent = `${pct}%`;
    const pos = one('#wrPos');
    if (pos) pos.textContent = posText;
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
    const pdfPos = one('#wrPdfPos');
    if (pdfPos) pdfPos.textContent = posText;
    const prev = one('[data-wr-prev]');
    const next = one('[data-wr-next]');
    if (R.mode === 'pdf') {
      if (prev) { prev.disabled = R.pdfPage <= 0; prev.setAttribute('aria-label', 'Página anterior'); prev.title = 'Página anterior'; }
      if (next) { next.disabled = R.pdfPage >= R.pdfTotal - 1; next.setAttribute('aria-label', 'Página siguiente'); next.title = 'Página siguiente'; }
    } else {
      if (prev) { prev.disabled = R.para <= 0 && R.sent <= 0; prev.setAttribute('aria-label', 'Párrafo anterior'); prev.title = 'Párrafo anterior'; }
      if (next) { next.disabled = false; next.setAttribute('aria-label', 'Párrafo siguiente'); next.title = 'Párrafo siguiente'; }
    }
    const pdfPrev = one('#wrPdfPrev');
    if (pdfPrev) pdfPrev.disabled = R.mode !== 'pdf' || R.pdfPage <= 0;
    const pdfNext = one('#wrPdfNext');
    if (pdfNext) pdfNext.disabled = R.mode !== 'pdf' || R.pdfPage >= Math.max(0, R.pdfTotal - 1);
    applyZoomLabel();
    updateMarkButton();
  }

  function saveProgress(forcedPct) {
    if (!R.id) return;
    const map = progressMap();
    const entry = {
      percent: forcedPct != null ? forcedPct : (R.mode === 'pdf' ? pdfPercent(R.pdfPage, R.pdfSent) : percentAt(R.para, R.sent)),
      updatedAt: Date.now(),
    };
    if (R.mode === 'pdf') {
      entry.page = R.pdfPage;
      entry.sent = R.pdfSent;
      entry.mode = 'pdf';
    } else {
      entry.para = R.para;
      entry.sent = R.sent;
    }
    map[R.id] = entry;
    writeLS(LS_PROGRESS, map);
    saveLast({ type: 'web', id: R.id });
  }

  /* ─────────────────────────── Abrir y cerrar ─────────────────────────── */
  async function openReader(id, opts = {}) {
    const meta = metaCache.find((m) => m.id === id);
    if (!meta) { toast('No se encontró ese libro en este navegador', 'error'); return; }
    const existing = one('#webReader');
    if (existing && !existing.classList.contains('hidden')) closeReader();
    const seq = ++openSeq;

    const rec = await loadTextRecord(id);
    const paras = rec.paragraphs;
    if (!paras || !paras.length) { toast('No se pudo cargar el texto del libro', 'error'); return; }

    let pdfDoc = null;
    let pdfTask = null;
    if (meta.kind === 'PDF') {
      const blob = await loadFileBlob(id);
      if (blob) {
        try {
          const pdfjs = await ensurePdfJs();
          const buf = new Uint8Array(await blob.arrayBuffer());
          pdfTask = pdfjs.getDocument({ data: buf });
          pdfDoc = await pdfTask.promise;
        } catch (_) {
          try { if (pdfTask) pdfTask.destroy(); } catch (__) {}
          try { if (pdfDoc) pdfDoc.destroy(); } catch (__) {}
          pdfTask = null;
          pdfDoc = null;
        }
      }
    }
    if (seq !== openSeq) {
      try {
        if (pdfTask && typeof pdfTask.destroy === 'function') pdfTask.destroy();
        else if (pdfDoc && typeof pdfDoc.destroy === 'function') pdfDoc.destroy();
      } catch (_) {}
      return;
    }

    ensureReader();
    const root = one('#webReader');
    if (!root) {
      try {
        if (pdfTask && typeof pdfTask.destroy === 'function') pdfTask.destroy();
        else if (pdfDoc && typeof pdfDoc.destroy === 'function') pdfDoc.destroy();
      } catch (_) {}
      return;
    }

    const hasPdf = !!(pdfDoc && meta.kind === 'PDF' && pdfDoc.numPages > 0);
    destroyPdf();
    R.id = id;
    R.meta = meta;
    R.paras = paras;
    R.sentCache = new Map();
    R.playing = false;
    R.finished = false;
    R.token++;
    stopSpeech();
    R.focus = false;
    root.classList.remove('wr-focus');
    togglePanel(false);

    const saved = progressOf(id) || {};
    const title = one('#wrTitle');
    if (title) title.textContent = meta.title;
    const author = one('#wrAuthor');
    if (author) author.textContent = [meta.author || '', kindLabel(meta.kind), fmtMinutes(estMinutes(meta.chars))].filter(Boolean).join(' · ');

    root.classList.remove('hidden');
    document.body.classList.add('wr-open');

    if (hasPdf) {
      R.mode = 'pdf';
      R.pdfDoc = pdfDoc;
      R.pdfTask = pdfTask;
      R.pdfTotal = pdfDoc.numPages;
      R.pdfSentCache = new Map();
      let pages = Array.isArray(rec.pages) ? rec.pages.slice() : [];
      if (pages.length !== R.pdfTotal) {
        if (!pages.length) {
          // Compatibilidad con PDF guardados antes del lector de páginas
          pages = Array.from({ length: R.pdfTotal }, (_, i) => ({ text: paras[Math.min(i, paras.length - 1)] || '' }));
        } else if (pages.length < R.pdfTotal) {
          pages = pages.concat(Array.from({ length: R.pdfTotal - pages.length }, () => ({ text: '' })));
        } else {
          pages = pages.slice(0, R.pdfTotal);
        }
      }
      R.pdfPages = pages;
      const textHost = one('#wrText');
      if (textHost) textHost.innerHTML = '';
      root.setAttribute('data-wr-mode', 'pdf');
      R.pdfPage = saved.page != null
        ? Math.max(0, Math.min(R.pdfTotal - 1, Number(saved.page) || 0))
        : pdfPageAtPercent(saved.percent || 0);
      const list = pdfSentences(R.pdfPage);
      const wantedSent = saved.page != null ? (Number(saved.sent) || 0) : 0;
      R.pdfSent = Math.max(0, Math.min(Math.max(0, list.length - 1), wantedSent));
      applyFont();
      applyBrightness();
      applyZoomLabel();
      updateReaderUI();
      renderPdfNow();
      saveLast({ type: 'web', id });
      saveProgress();
      renderPdfPage(R.pdfPage, { scrollTop: true });
    } else {
      R.mode = 'text';
      root.setAttribute('data-wr-mode', 'text');
      buildOffsets();
      R.para = Math.max(0, Math.min(paras.length - 1, Number(saved.para) || 0));
      const list = sentencesOf(R.para);
      R.sent = Math.max(0, Math.min(Math.max(0, list.length - 1), Number(saved.sent) || 0));
      renderReaderText();
      applyFont();
      applyBrightness();
      updateReaderUI();
      highlight(false);
      saveLast({ type: 'web', id });
      saveProgress();
      requestAnimationFrame(() => scrollCurrent(false));
    }

    syncPanelUI();
    try {
      if (history.state && history.state.webReader) {
        history.replaceState({ webReader: id }, '', location.pathname + location.search + '#leer');
      } else if (!history.state || !history.state.webReader) {
        history.pushState({ webReader: id }, '', location.pathname + location.search + '#leer');
      }
    } catch (_) {}

    if (opts.autoplay) setTimeout(() => { if (R.id === id && !R.playing) startPlayback(); }, 120);
  }

  function closeReader() {
    openSeq++;
    if (R.id) saveProgress();
    R.token++;
    R.playing = false;
    stopSpeech();
    togglePanel(false);
    destroyPdf();
    R.mode = 'text';
    R.focus = false;
    const root = one('#webReader');
    if (root) {
      root.classList.remove('wr-focus');
      root.classList.add('hidden');
    }
    document.body.classList.remove('wr-open');
    R.id = null;
    R.meta = null;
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

  function speakText(text, onEnd) {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'es-ES';
    u.rate = prefs.rate;
    const voice = voiceByURI(prefs.voiceURI);
    if (voice) u.voice = voice;
    const token = ++R.token;
    u.onend = () => {
      if (token !== R.token || !R.playing) return;
      onEnd();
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
    }
  }

  function startPlayback() {
    if (!R.id) return;
    if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) {
      toast('Este navegador no permite leer en voz alta. Prueba con Chrome, Edge o Safari.', 'error', 5600);
      return;
    }
    if (R.playing) { pausePlayback(); return; }
    if (R.mode === 'pdf') {
      if (!R.pdfDoc || !R.pdfTotal) return;
      if (R.finished) {
        R.finished = false;
        R.pdfPage = 0;
        R.pdfSent = 0;
      }
      let list = pdfSentences(R.pdfPage);
      if (!list.length) {
        const next = nextReadablePage(R.pdfPage, 1);
        if (next >= 0) {
          R.pdfPage = next;
          R.pdfSent = 0;
          renderPdfPage(next, { scrollTop: true });
          list = pdfSentences(next);
          updateReaderUI();
          renderPdfNow();
          saveProgress();
        }
      }
      if (!list.length) { toast('Este PDF no tiene texto legible para leer en voz alta', 'info'); return; }
      R.playing = true;
      R.token++;
      speakPdfCurrent();
      return;
    }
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
    if (R.mode === 'pdf') { speakPdfCurrent(); return; }
    let list = sentencesOf(R.para);
    if (R.sent >= list.length) {
      R.sent = 0;
      R.para++;
      if (R.para >= R.paras.length) { finishBook(); return; }
      list = sentencesOf(R.para);
    }
    const text = list[R.sent];
    if (!text) { advance(); return; }
    speakText(text, () => { advance(); });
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

  function speakPdfCurrent() {
    if (!R.playing || R.mode !== 'pdf') return;
    let list = pdfSentences(R.pdfPage);
    if (R.pdfSent >= list.length || !list.length) {
      const next = nextReadablePage(R.pdfPage, 1);
      if (next < 0) { finishPdfBook(); return; }
      R.pdfPage = next;
      R.pdfSent = 0;
      renderPdfPage(next, { scrollTop: true });
      list = pdfSentences(next);
      updateReaderUI();
      renderPdfNow();
      saveProgress();
    }
    const text = list[R.pdfSent];
    if (!text) { advancePdf(); return; }
    speakText(text, () => { if (R.playing) advancePdf(); });
  }

  function advancePdf() {
    if (!R.playing) return;
    const list = pdfSentences(R.pdfPage);
    if (R.pdfSent + 1 < list.length) {
      R.pdfSent++;
      saveProgress();
      updateReaderUI();
      renderPdfNow();
      speakCurrent();
      return;
    }
    if (!prefs.autoPage) {
      R.playing = false;
      R.token++;
      stopSpeech();
      R.finished = false;
      saveProgress();
      updateReaderUI();
      renderPdfNow();
      toast('Fin de la página. Activa «Auto-página» o pasa a la siguiente para continuar.', 'info', 2800);
      return;
    }
    const next = nextReadablePage(R.pdfPage, 1);
    if (next < 0) { finishPdfBook(); return; }
    R.pdfPage = next;
    R.pdfSent = 0;
    R.finished = false;
    renderPdfPage(next, { scrollTop: true });
    saveProgress();
    updateReaderUI();
    renderPdfNow();
    speakCurrent();
  }

  function finishPdfBook() {
    R.playing = false;
    R.finished = true;
    R.token++;
    stopSpeech();
    R.pdfPage = Math.max(0, R.pdfTotal - 1);
    const list = pdfSentences(R.pdfPage);
    R.pdfSent = Math.max(0, list.length - 1);
    saveProgress(100);
    updateReaderUI();
    renderPdfNow();
    renderPdfPage(R.pdfPage, { scrollTop: true });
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

  function seekPage(n, opts = {}) {
    if (!R.id || R.mode !== 'pdf' || !R.pdfDoc) return;
    const shouldPlay = opts.play != null ? !!opts.play : R.playing;
    R.playing = false;
    R.token++;
    stopSpeech();
    let p = Math.max(0, Math.min(R.pdfTotal - 1, Number(n) || 0));
    if (shouldPlay && !pdfSentences(p).length) {
      const dir = opts.dir || 1;
      const alt = nextReadablePage(p - dir, dir);
      if (alt >= 0) p = alt;
    }
    R.pdfPage = p;
    const list = pdfSentences(p);
    const wanted = opts.sent != null ? Number(opts.sent) || 0 : 0;
    R.pdfSent = Math.max(0, Math.min(Math.max(0, list.length - 1), wanted));
    R.finished = false;
    renderPdfPage(p, { scrollTop: opts.keepScroll !== true });
    updateReaderUI();
    renderPdfNow();
    saveProgress();
    if (shouldPlay) {
      if (!list.length) {
        const alt = nextReadablePage(p, 1);
        if (alt >= 0) { seekPage(alt, { play: true }); return; }
        R.playing = false;
        updateReaderUI();
        return;
      }
      R.playing = true;
      R.token++;
      speakCurrent();
    }
  }

  function stepPage(delta) {
    if (R.mode === 'pdf') seekPage(R.pdfPage + delta, { play: R.playing, dir: delta > 0 ? 1 : -1 });
    else stepParagraph(delta);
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
    removeAllMarks(id);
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

    if (t.closest('[data-wr-delete]')) {
      e.preventDefault();
      if (R.meta) deleteWebBook(R.meta.id);
      return;
    }
    if (t.closest('[data-wr-close]')) { e.preventDefault(); requestClose(); return; }
    if (t.closest('#wrAutoPage')) { e.preventDefault(); setAutoPage(); return; }
    if (t.closest('[data-wr-focus-exit]')) { e.preventDefault(); toggleFocus(false); return; }
    if (t.closest('[data-wr-focus]')) { e.preventDefault(); toggleFocus(); return; }
    const zoom = t.closest('[data-wr-zoom]');
    if (zoom) {
      e.preventDefault();
      stepZoom(Number(zoom.getAttribute('data-wr-zoom')) || 0);
      return;
    }
    const pg = t.closest('[data-wr-page]');
    if (pg) {
      e.preventDefault();
      const dir = Number(pg.getAttribute('data-wr-page')) || 0;
      if (dir) stepPage(dir);
      return;
    }
    const markDel = t.closest('[data-wr-mark-del]');
    if (markDel) {
      e.preventDefault();
      e.stopPropagation();
      deleteMark(markDel.getAttribute('data-wr-mark-del'));
      return;
    }
    const markJump = t.closest('[data-wr-mark-jump]');
    if (markJump) {
      e.preventDefault();
      jumpToMark(markJump.getAttribute('data-wr-mark-jump'));
      return;
    }
    if (t.closest('[data-wr-mark]')) { e.preventDefault(); toggleMark(); return; }
    const wtheme = t.closest('[data-wr-theme]');
    if (wtheme) {
      e.preventDefault();
      setTheme(wtheme.getAttribute('data-wr-theme'), { syncSample: true });
      syncPanelUI();
      return;
    }
    if (t.closest('[data-wr-settings]')) { e.preventDefault(); togglePanel(); return; }
    if (t.closest('[data-wr-prev]')) { e.preventDefault(); stepPage(-1); return; }
    if (t.closest('[data-wr-next]')) { e.preventDefault(); stepPage(1); return; }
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
      else if (R.focus) toggleFocus(false);
      else requestClose();
      return;
    }
    const tag = (e.target && e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
    if ((e.key === ' ' || e.key === 'k' || e.key === 'K') && tag !== 'button' && tag !== 'a' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      startPlayback();
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && tag !== 'button' && tag !== 'a') {
      if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); stepPage(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); stepPage(1); }
    }
  }, true);

  window.addEventListener('resize', () => {
    const root = one('#webReader');
    if (!root || root.classList.contains('hidden') || R.mode !== 'pdf' || !R.pdfDoc) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (R.mode === 'pdf' && R.pdfDoc) renderPdfPage(R.pdfPage, { keepScroll: true });
    }, 160);
  });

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
    applyThemeDom();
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
    setTheme,
    getTheme: savedTheme,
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
