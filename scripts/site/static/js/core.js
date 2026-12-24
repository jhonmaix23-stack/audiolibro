/* ═══════════════════════════════════════════════════════════════════════
   ReadFlow · core.js
   Base de la aplicación: utilidades, iconos SVG, almacenamiento local,
   temas, avisos (toasts), modales y hojas inferiores, e instalación PWA.
   ═══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const RF = (window.RF = window.RF || {});

  /* ─────────────────────────── Iconos SVG ─────────────────────────── */
  const ICONS = {
    play: '<polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"/>',
    pause: '<rect x="6" y="4" width="4.4" height="16" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.6" y="4" width="4.4" height="16" rx="1.2" fill="currentColor" stroke="none"/>',
    prev: '<path d="M19 20 9 12l10-8z" fill="currentColor" stroke="none"/><line x1="5" x2="5" y1="19" y2="5"/>',
    next: '<path d="M5 4l10 8-10 8z" fill="currentColor" stroke="none"/><line x1="19" x2="19" y1="5" y2="19"/>',
    back10: '<path d="M4 12a8 8 0 1 0 2.6-5.9L4 8.5"/><path d="M4 3.5v5h5"/><text x="12.4" y="15.6" text-anchor="middle" font-size="7.4" font-weight="800" fill="currentColor" stroke="none" font-family="Arial, sans-serif">10</text>',
    fwd30: '<path d="M20 12a8 8 0 1 1-2.6-5.9L20 8.5"/><path d="M20 3.5v5h-5"/><text x="11.6" y="15.6" text-anchor="middle" font-size="7.4" font-weight="800" fill="currentColor" stroke="none" font-family="Arial, sans-serif">30</text>',
    volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
    mute: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" x2="16" y1="9" y2="15"/><line x1="16" x2="22" y1="9" y2="15"/>',
    moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
    bookmark: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
    x: '<line x1="18" x2="6" y1="6" y2="18"/><line x1="6" x2="18" y1="6" y2="18"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
    alert: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" x2="12" y1="9" y2="13"/><line x1="12" x2="12.01" y1="17" y2="17"/>',
    info: '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="16" y2="12"/><line x1="12" x2="12.01" y1="8" y2="8"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    more: '<circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="19" cy="12" r="1.2" fill="currentColor"/><circle cx="5" cy="12" r="1.2" fill="currentColor"/>',
    headphones: '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    list: '<line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    minus: '<path d="M5 12h14"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
    folder: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/>',
    sparkles: '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>',
    file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    arrowLeft: '<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
    chevronLeft: '<path d="m15 18-6-6 6-6"/>',
    chevronRight: '<path d="m9 18 6-6-6-6"/>',
    chevronUp: '<path d="m18 15-6-6-6 6"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9.5 21v-6h5v6"/>',
    library: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
    chart: '<path d="M3 3v18h18"/><path d="M7 16v-5"/><path d="M12 16V8"/><path d="M17 16v-8"/>',
    sliders: '<path d="M4 6h10"/><path d="M18 6h2"/><circle cx="16" cy="6" r="2"/><path d="M4 12h4"/><path d="M12 12h8"/><circle cx="10" cy="12" r="2"/><path d="M4 18h12"/><circle cx="18" cy="18" r="2"/>',
    timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2"/><path d="M9 2h6"/><path d="M12 2v3"/>',
    mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/>',
    storage: '<line x1="22" x2="2" y1="12" y2="12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/><line x1="6" x2="6.01" y1="16" y2="16"/><line x1="10" x2="10.01" y1="16" y2="16"/>',
    external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" x2="21" y1="14" y2="3"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    phone: '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
    wifiOff: '<path d="M2 2l20 20"/><path d="M8.5 16.5a5 5 0 0 1 7 0"/><path d="M5 12.9a10 10 0 0 1 5.2-2.7"/><path d="M12 5a14 14 0 0 1 9.4 3.6"/><path d="M2.6 8.6A14 14 0 0 1 7 6.3"/><circle cx="12" cy="20" r=".6" fill="currentColor"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  };
  RF.ICONS = ICONS;

  function icon(name, size = 20, cls = '') {
    const body = ICONS[name] || '';
    return `<svg class="${cls}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
  }
  RF.icon = icon;

  /* ─────────────────────────── Utilidades DOM y texto ─────────────────────────── */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  RF.$ = $;
  RF.$$ = $$;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  RF.esc = esc;

  function fmtTime(ms) {
    ms = Math.max(0, Math.round(Number(ms) || 0));
    const total = Math.floor(ms / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
  }
  RF.fmtTime = fmtTime;

  function fmtMinutes(min) {
    min = Math.max(0, Math.round(Number(min) || 0));
    if (min < 1) return 'menos de 1 min';
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60);
    const m = min % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  RF.fmtMinutes = fmtMinutes;

  function fmtDur(ms) {
    ms = Number(ms) || 0;
    if (ms <= 0) return '';
    return fmtMinutes(Math.max(1, Math.round(ms / 60000)));
  }
  RF.fmtDur = fmtDur;

  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    let v = n;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    const txt = (v >= 100 || i === 0) ? String(Math.round(v)) : v.toFixed(1).replace('.', ',');
    return `${txt} ${units[i]}`;
  }
  RF.fmtBytes = fmtBytes;

  function fmtSpeed(v) {
    const n = Math.round((Number(v) || 1) * 100) / 100;
    return `${String(n).replace('.', ',')}×`;
  }
  RF.fmtSpeed = fmtSpeed;

  function fmtDate(ts) {
    if (!ts) return '';
    try {
      const d = new Date(ts);
      if (isNaN(d.getTime())) return '';
      const sameYear = d.getFullYear() === new Date().getFullYear();
      return d.toLocaleDateString('es', sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
    } catch (_) { return ''; }
  }
  RF.fmtDate = fmtDate;

  function estMinutes(chars) {
    return Math.max(1, Math.round((Number(chars) || 0) / 850));
  }
  RF.estMinutes = estMinutes;

  function greeting() {
    const h = new Date().getHours();
    if (h < 6) return 'Buenas noches';
    if (h < 13) return 'Buenos días';
    if (h < 20) return 'Buenas tardes';
    return 'Buenas noches';
  }
  RF.greeting = greeting;

  function hashHue(text) {
    let h = 0;
    const s = String(text || '');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
    return h;
  }
  function uid(prefix = 'b') {
    return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }
  RF.hashHue = hashHue;
  RF.uid = uid;

  function kindLabel(kind) {
    const k = String(kind || '').toUpperCase();
    return ({ PDF: 'PDF', EPUB: 'EPUB', TXT: 'TXT', MD: 'Markdown', HTML: 'HTML' })[k] || k || 'Libro';
  }
  RF.kindLabel = kindLabel;

  /* ─────────────────────────── Almacenamiento local ─────────────────────────── */
  const KEYS = {
    theme: 'al_web_theme_v1',
    readerPrefs: 'al_web_prefs_v1',
    webProgress: 'al_web_progress_v1',
    webMarks: 'al_web_marks_v1',
    webLast: 'al_web_last_v1',
    sampleProgress: 'al_sample_progress_v1',
    sampleMarks: 'al_sample_marks_v1',
    samplePrefs: 'al_sample_prefs_v1',
  };
  RF.KEYS = KEYS;

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw == null) return fallback;
      const val = JSON.parse(raw);
      return val == null ? fallback : val;
    } catch (_) { return fallback; }
  }
  function saveJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (_) { return false; }
  }

  function normalizeReaderPrefs(raw) {
    const p = Object.assign({
      rate: 1, voiceURI: '', fontSize: 19, autoPage: true, brightness: 1,
      pdfZoom: 0, readerFont: 'serif', autoScroll: true,
    }, raw && typeof raw === 'object' ? raw : {});
    if (!(p.rate >= 0.6 && p.rate <= 2)) p.rate = 1;
    if (!(p.fontSize >= 15 && p.fontSize <= 30)) p.fontSize = 19;
    if (typeof p.autoPage !== 'boolean') p.autoPage = true;
    p.brightness = Math.max(0.6, Math.min(1.3, Number(p.brightness) || 1));
    p.pdfZoom = Math.max(0, Math.min(3, Number(p.pdfZoom) || 0));
    p.readerFont = p.readerFont === 'sans' ? 'sans' : 'serif';
    p.autoScroll = p.autoScroll !== false;
    p.voiceURI = typeof p.voiceURI === 'string' ? p.voiceURI : '';
    return p;
  }
  function normalizeSamplePrefs(raw) {
    const p = Object.assign({ speed: 1, volume: 1, muted: false, autoScroll: true }, raw && typeof raw === 'object' ? raw : {});
    if (!(p.speed >= 0.5 && p.speed <= 2)) p.speed = 1;
    p.volume = Math.max(0, Math.min(1, Number(p.volume)));
    if (!isFinite(p.volume)) p.volume = 1;
    p.muted = !!p.muted;
    p.autoScroll = p.autoScroll !== false;
    return p;
  }
  function normalizeSampleProgress(raw) {
    const p = Object.assign({ chapter_idx: 0, position_ms: 0, percent: 0, finished: false, updated_at: 0 }, raw && typeof raw === 'object' ? raw : {});
    p.chapter_idx = Math.max(0, Math.floor(Number(p.chapter_idx) || 0));
    p.position_ms = Math.max(0, Number(p.position_ms) || 0);
    p.percent = Math.max(0, Math.min(100, Number(p.percent) || 0));
    p.finished = !!p.finished;
    p.updated_at = Number(p.updated_at) || 0;
    return p;
  }

  RF.store = {
    readerPrefs() { return normalizeReaderPrefs(loadJSON(KEYS.readerPrefs, {})); },
    saveReaderPrefs(prefs) { saveJSON(KEYS.readerPrefs, normalizeReaderPrefs(prefs)); },
    samplePrefs() { return normalizeSamplePrefs(loadJSON(KEYS.samplePrefs, {})); },
    saveSamplePrefs(prefs) { saveJSON(KEYS.samplePrefs, normalizeSamplePrefs(prefs)); },
    sampleProgress() { return normalizeSampleProgress(loadJSON(KEYS.sampleProgress, {})); },
    saveSampleProgress(prog) { saveJSON(KEYS.sampleProgress, normalizeSampleProgress(prog)); },
    sampleMarks() {
      const list = loadJSON(KEYS.sampleMarks, []);
      return Array.isArray(list) ? list.filter((m) => m && m.id) : [];
    },
    saveSampleMarks(list) { saveJSON(KEYS.sampleMarks, Array.isArray(list) ? list : []); },
    webProgress() {
      const map = loadJSON(KEYS.webProgress, {});
      return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
    },
    saveWebProgress(map) { saveJSON(KEYS.webProgress, map && typeof map === 'object' ? map : {}); },
    webMarks() {
      const map = loadJSON(KEYS.webMarks, {});
      return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
    },
    saveWebMarks(map) { saveJSON(KEYS.webMarks, map && typeof map === 'object' ? map : {}); },
    last() {
      const v = loadJSON(KEYS.webLast, null);
      return v && typeof v === 'object' ? v : null;
    },
    setLast(v) { saveJSON(KEYS.webLast, v); },
  };

  /* ─────────────────────────── Avisos (toasts) ─────────────────────────── */
  function toast(msg, type = 'info', ms = 3200) {
    const root = $('#toasts');
    if (!root) return;
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    const ic = type === 'success' ? 'check' : (type === 'error' || type === 'warn') ? 'alert' : 'info';
    el.innerHTML = `${icon(ic, 17)}<span>${esc(msg)}</span>`;
    root.appendChild(el);
    while (root.children.length > 4) root.firstElementChild.remove();
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 260);
    }, ms);
  }
  RF.toast = toast;

  /* ─────────────────────────── Modales ─────────────────────────── */
  const modalStack = [];

  function openModal(html, opts = {}) {
    const root = $('#modalRoot');
    const previous = document.activeElement;
    const overlay = document.createElement('div');
    overlay.className = `modal-overlay${opts.className ? ' ' + opts.className : ''}`;
    overlay.innerHTML = html;
    root.appendChild(overlay);
    document.body.classList.add('modal-open');
    let closed = false;

    function close() {
      if (closed) return;
      closed = true;
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      const i = modalStack.indexOf(handle);
      if (i >= 0) modalStack.splice(i, 1);
      if (!modalStack.length) document.body.classList.remove('modal-open');
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
        try { previous.focus({ preventScroll: true }); } catch (_) {}
      }
      if (opts.onClose) opts.onClose();
    }
    function onKey(e) {
      if (e.key === 'Escape' && modalStack[modalStack.length - 1] === handle) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    }
    const handle = { el: overlay, close };
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
    overlay.querySelectorAll('[data-x]').forEach((b) => b.addEventListener('click', () => close()));
    modalStack.push(handle);
    document.addEventListener('keydown', onKey, true);
    const focusEl = overlay.querySelector('[autofocus]') || overlay.querySelector('.modal');
    if (focusEl) { try { focusEl.focus({ preventScroll: true }); } catch (_) {} }
    return handle;
  }
  RF.openModal = openModal;

  function confirmDialog({ title, message, confirmText = 'Confirmar', cancelText = 'Cancelar', danger = false }) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (val) => { if (done) return; done = true; resolve(val); };
      const m = openModal(`<div class="modal modal-sm" role="alertdialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1">
        <div class="modal-head">
          <div class="modal-title">${esc(title)}</div>
          <button class="icon-btn" data-x type="button" aria-label="Cerrar">${icon('x', 20)}</button>
        </div>
        <div class="modal-body"><p class="confirm-text">${message}</p></div>
        <div class="modal-foot">
          <button class="btn" data-cancel type="button">${esc(cancelText)}</button>
          <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok type="button">${esc(confirmText)}</button>
        </div>
      </div>`, { onClose: () => finish(false) });
      m.el.querySelector('[data-cancel]').onclick = () => { finish(false); m.close(); };
      m.el.querySelector('[data-ok]').onclick = () => { finish(true); m.close(); };
      const okBtn = m.el.querySelector('[data-ok]');
      if (okBtn) { try { okBtn.focus({ preventScroll: true }); } catch (_) {} }
    });
  }
  RF.confirmDialog = confirmDialog;

  function actionSheet({ title, sub = '', items = [], className = '' }) {
    const html = `<div class="modal sheet ${className}" role="dialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1">
      <div class="sheet-head">
        <div class="sheet-head-text">
          <div class="sheet-title">${esc(title)}</div>
          ${sub ? `<div class="sheet-sub">${esc(sub)}</div>` : ''}
        </div>
        <button class="icon-btn" data-x type="button" aria-label="Cerrar">${icon('x', 20)}</button>
      </div>
      <div class="sheet-list">
        ${items.map((it, i) => `<button class="sheet-item${it.danger ? ' danger' : ''}" type="button" data-sheet-i="${i}">
          ${it.icon ? `<span class="sheet-ic">${icon(it.icon, 19)}</span>` : ''}
          <span class="sheet-label">${esc(it.label)}</span>
          ${it.hint ? `<span class="sheet-hint">${esc(it.hint)}</span>` : ''}
        </button>`).join('')}
      </div>
    </div>`;
    const m = openModal(html, { className: 'sheet-overlay' });
    m.el.querySelectorAll('[data-sheet-i]').forEach((b) => {
      b.addEventListener('click', () => {
        const it = items[Number(b.getAttribute('data-sheet-i'))];
        m.close();
        if (it && typeof it.onClick === 'function') it.onClick();
      });
    });
    return m;
  }
  RF.actionSheet = actionSheet;

  /* ─────────────────────────── Temas ─────────────────────────── */
  const THEMES = [
    { id: 'claro', label: 'Claro', meta: '#FDFBF7', sw: ['#FDFBF7', '#17231E', '#C9A56F'] },
    { id: 'sepia', label: 'Sepia', meta: '#F6EDDD', sw: ['#F6EDDD', '#3A2C1E', '#B8874A'] },
    { id: 'oscuro', label: 'Oscuro', meta: '#12161F', sw: ['#12161F', '#F1E9DB', '#D9B67C'] },
    { id: 'medianoche', label: 'Medianoche', meta: '#0B1120', sw: ['#0B1120', '#E6EDFA', '#8FB4FF'] },
    { id: 'bosque', label: 'Bosque', meta: '#0E1A14', sw: ['#0E1A14', '#E9F1E9', '#D7A55E'] },
  ];
  RF.THEMES = THEMES;

  function themeInfo(id) {
    return THEMES.find((t) => t.id === id) || THEMES[0];
  }
  RF.themeInfo = themeInfo;

  function getTheme() {
    const raw = loadJSON(KEYS.theme, 'claro');
    return THEMES.some((t) => t.id === raw) ? raw : 'claro';
  }
  RF.getTheme = getTheme;

  function applyThemeDom(id) {
    const t = themeInfo(id);
    document.documentElement.setAttribute('data-theme', t.id);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t.meta);
    $$('[data-theme-btn]').forEach((btn) => {
      const on = btn.getAttribute('data-theme-btn') === t.id;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  RF.applyThemeDom = applyThemeDom;

  function setTheme(id, opts = {}) {
    if (!THEMES.some((t) => t.id === id)) return;
    saveJSON(KEYS.theme, id);
    applyThemeDom(id);
    $$('[data-theme-btn]').forEach((b) => {
      const on = b.getAttribute('data-theme-btn') === id;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (!opts.silent) toast(`Tema: ${themeInfo(id).label}`, 'info', 1500);
  }
  RF.setTheme = setTheme;

  /* ─────────────────────────── Red ─────────────────────────── */
  function updateNet() {
    const off = navigator.onLine === false;
    const pill = $('#offlinePill');
    if (pill) pill.classList.toggle('hidden', !off);
    document.documentElement.classList.toggle('is-offline', off);
  }
  RF.updateNet = updateNet;

  /* ─────────────────────────── Instalación PWA ─────────────────────────── */
  const pwa = {
    deferred: null,
    isStandalone() {
      try {
        return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
      } catch (_) { return false; }
    },
    init() {
      window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        this.deferred = e;
      });
      window.addEventListener('appinstalled', () => {
        this.deferred = null;
        document.body.classList.add('is-standalone');
        toast('Aplicación instalada', 'success');
      });
      document.body.classList.toggle('is-standalone', this.isStandalone());
    },
    async promptInstall() {
      if (this.isStandalone()) { toast('Ya estás usando la app instalada', 'info'); return; }
      const ev = this.deferred;
      if (ev) {
        this.deferred = null;
        try {
          ev.prompt();
          const choice = await ev.userChoice;
          if (choice && choice.outcome === 'accepted') toast('Instalando aplicación…', 'success');
        } catch (_) { /* el navegador decide */ }
        return;
      }
      this.openHelp();
    },
    openHelp() {
      openModal(`<div class="modal" role="dialog" aria-modal="true" aria-label="Instalar ReadFlow" tabindex="-1">
        <div class="modal-head">
          <div class="modal-title">Instalar ReadFlow</div>
          <button class="icon-btn" data-x type="button" aria-label="Cerrar">${icon('x', 20)}</button>
        </div>
        <div class="modal-body install-help">
          <p>Puedes añadir ReadFlow a tu pantalla de inicio y abrirlo como una app, sin barra del navegador.</p>
          <div class="install-step"><span class="install-ic">${icon('phone', 18)}</span><div><b>Android (Chrome)</b><span>Abre el menú ⋮ y elige <em>Instalar aplicación</em> o <em>Añadir a pantalla de inicio</em>.</span></div></div>
          <div class="install-step"><span class="install-ic">${icon('phone', 18)}</span><div><b>iPhone o iPad (Safari)</b><span>Toca <em>Compartir</em> y elige <em>Añadir a pantalla de inicio</em>.</span></div></div>
          <div class="install-step"><span class="install-ic">${icon('home', 18)}</span><div><b>Ordenador (Chrome o Edge)</b><span>Pulsa el icono de instalar en la barra de direcciones o entra en el menú y elige <em>Instalar ReadFlow</em>.</span></div></div>
          <p class="install-note">Si ya la has abierto antes, la interfaz y La metamorfosis se cargan al instante; el audio y las exportaciones necesitan conexión la primera vez.</p>
        </div>
        <div class="modal-foot"><button class="btn btn-primary" data-x type="button">Entendido</button></div>
      </div>`);
    },
  };
  RF.pwa = pwa;
})();
