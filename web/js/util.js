/* ═══════════════════════════════════════════════════════════════════════
   Audiolibro · util.js
   Iconos, utilidades, estado global, cliente API, toasts y modales base.
   ═══════════════════════════════════════════════════════════════════════ */

const ICONS = {
  play: '<polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="4" width="4.4" height="16" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.6" y="4" width="4.4" height="16" rx="1.2" fill="currentColor" stroke="none"/>',
  prev: '<path d="M19 20 9 12l10-8v16z" fill="currentColor" stroke="none"/><line x1="5" x2="5" y1="19" y2="5"/>',
  next: '<path d="M5 4l10 8-10 8V4z" fill="currentColor" stroke="none"/><line x1="19" x2="19" y1="5" y2="19"/>',
  back10: '<path d="M4 12a8 8 0 1 0 2.6-5.9L4 8.5"/><path d="M4 3.5v5h5"/><text x="12.4" y="15.6" text-anchor="middle" font-size="7.4" font-weight="800" fill="currentColor" stroke="none" font-family="Arial, sans-serif">10</text>',
  fwd30: '<path d="M20 12a8 8 0 1 1-2.6-5.9L20 8.5"/><path d="M20 3.5v5h-5"/><text x="11.6" y="15.6" text-anchor="middle" font-size="7.4" font-weight="800" fill="currentColor" stroke="none" font-family="Arial, sans-serif">30</text>',
  volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
  mute: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" x2="16" y1="9" y2="15"/><line x1="16" x2="22" y1="9" y2="15"/>',
  expand: '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" x2="14" y1="3" y2="10"/><line x1="3" x2="10" y1="21" y2="14"/>',
  moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
  bookmark: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
  x: '<line x1="18" x2="6" y1="6" y2="18"/><line x1="6" x2="18" y1="6" y2="18"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  alert: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" x2="12" y1="9" y2="13"/><line x1="12" x2="12.01" y1="17" y2="17"/>',
  info: '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="16" y2="12"/><line x1="12" x2="12.01" y1="8" y2="8"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  edit: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  more: '<circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="19" cy="12" r="1.2" fill="currentColor"/><circle cx="5" cy="12" r="1.2" fill="currentColor"/>',
  headphones: '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  list: '<line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  down: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  phone: '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
  keyboard: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="M6 8h.01"/><path d="M10 8h.01"/><path d="M14 8h.01"/><path d="M18 8h.01"/><path d="M8 12h.01"/><path d="M12 12h.01"/><path d="M16 12h.01"/><path d="M7 16h10"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  merge: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/><path d="M8 12h8"/><path d="m11 9 3 3-3 3"/>',
  palette: '<circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  folder: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  sparkles: '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
};

function svg(name, size = 20, cls = '') {
  const body = ICONS[name] || '';
  return `<svg class="${cls}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function setText(sel, text) {
  const el = typeof sel === 'string' ? $(sel) : sel;
  if (el && el.textContent !== text) el.textContent = text;
}

function fmtTime(ms) {
  ms = Math.max(0, Math.round(Number(ms) || 0));
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function fmtDur(ms) {
  ms = Number(ms) || 0;
  if (ms <= 0) return '';
  const min = Math.round(ms / 60000);
  if (min < 1) return 'menos de 1 min';
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h} h ${m} min` : `${m} min`;
}

function fmtBytes(n) {
  n = Number(n) || 0;
  if (n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0, v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

function fmtSpeed(sp) {
  const v = Math.round(Number(sp || 1) * 100) / 100;
  return `${v}×`;
}

function fmtDate(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return d.toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch (_) { return ''; }
}

function debounce(fn, ms = 250) {
  let t = null;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

/* ─────────────────────────── Estado global ─────────────────────────── */
const SPEEDS = [0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const SLEEP_OPTS = [
  ['off', 'Desactivado'], ['5', '5 min'], ['10', '10 min'], ['15', '15 min'],
  ['30', '30 min'], ['45', '45 min'], ['60', '60 min'], ['end', 'Fin de capítulo'],
];
const READER_THEMES = ['paper', 'sepia', 'dark'];
const THEME_LABELS = { paper: 'Papel', sepia: 'Sepia', dark: 'Noche' };

function loadLocal(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) { return fallback; }
}
function saveLocal(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
}

const S = {
  view: 'library',
  books: [],
  voices: [],
  settings: { default_voice: '', global_replacements: [] },
  content: null,
  chapterIdx: 0,
  bookmarks: [],
  jobs: [],
  storage: null,
  flat: [],
  activeSid: null,
  activeSentEl: null,
  activeWordEl: null,
  jobsTimer: null,
  lastJobStatus: new Map(),
  currentJobId: null,
  pendingOpen: null,
  deferredInstall: null,
  offline: false,
  health: null,
  seeking: false,
  previewAudio: null,
  previewKey: null,
  importBusy: false,
  bannerFor: null,
  reader: (() => {
    const p = loadLocal('al_reader', {});
    return {
      theme: READER_THEMES.includes(p.theme) ? p.theme : 'paper',
      size: Math.min(34, Math.max(15, Number(p.size) || 19)),
      font: p.font === 'sans' ? 'sans' : 'serif',
      autoScroll: p.autoScroll !== false,
    };
  })(),
  player: {
    bookId: null,
    chapterIdx: 0,
    loadedUrl: '',
    playing: false,
    hasPlayed: false,
    dirty: false,
    durationMs: 0,
    currentMs: 0,
    pendingSeek: null,
    pendingAutoplay: false,
    tickRaf: 0,
    lastSave: 0,
    lastMedia: 0,
    speed: (() => { const v = Number(loadLocal('al_player', {}).speed) || 1; return v >= 0.5 && v <= 3 ? v : 1; })(),
    volume: (() => { const v = Number(loadLocal('al_player', {}).volume); return Number.isFinite(v) && v >= 0 && v <= 1 ? v : 1; })(),
    muted: !!loadLocal('al_player', {}).muted,
    sleepMode: 'off',
    sleepUntil: 0,
    sheetOpen: false,
    sheetTab: 'chapters',
    coverFor: null,
  },
};

function savePlayerPrefs() {
  saveLocal('al_player', { speed: S.player.speed, volume: S.player.volume, muted: S.player.muted });
}
function saveReaderPrefs() {
  saveLocal('al_reader', S.reader);
}

let audioEl = null;

/* ─────────────────────────── Cliente API ─────────────────────────── */
function setOffline(flag) {
  if (S.offline === flag) return;
  S.offline = flag;
  const banner = $('#offlineBanner');
  if (banner) banner.classList.toggle('hidden', !flag);
  const pill = $('#topbarStatus');
  if (pill) {
    pill.classList.toggle('off', flag);
    pill.classList.toggle('ok', !flag);
    pill.classList.toggle('warn', false);
  }
  setText('#topbarStatusText', flag ? 'Sin conexión' : 'Local');
}

async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: { ...(opts.headers || {}) } };
  if (opts.keepalive) init.keepalive = true;
  if (opts.body !== undefined) {
    if (opts.body instanceof FormData) {
      init.body = opts.body;
    } else {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch (e) {
    setOffline(true);
    const err = new Error('Sin conexión con el servidor');
    err.network = true;
    throw err;
  }
  if (!opts.quiet) setOffline(false);
  if (!res.ok) {
    let msg = `Error ${res.status}`;
    try {
      const j = await res.json();
      if (j && j.detail) msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail);
    } catch (_) {}
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) return res.json();
  return res;
}

/* ─────────────────────────── Toasts ─────────────────────────── */
function toast(msg, type = 'info', ms = 3400) {
  const root = $('#toasts');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  const ic = type === 'success' ? 'check' : type === 'error' ? 'alert' : 'info';
  el.innerHTML = `${svg(ic, 18)}<span>${esc(msg)}</span>`;
  root.appendChild(el);
  while (root.children.length > 4) root.firstElementChild.remove();
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 260);
  }, ms);
}

/* ─────────────────────────── Modales base ─────────────────────────── */
const modalStack = [];

function openModal(html, { onClose = null } = {}) {
  const root = $('#modalRoot');
  const wrap = document.createElement('div');
  wrap.className = 'modal-overlay';
  wrap.innerHTML = html;
  root.appendChild(wrap);
  let closed = false;
  const onKey = (e) => {
    if (e.key === 'Escape' && modalStack[modalStack.length - 1] === handle) {
      e.stopPropagation();
      e.preventDefault();
      handle.close();
    }
  };
  const handle = {
    el: wrap,
    close() {
      if (closed) return;
      closed = true;
      wrap.remove();
      document.removeEventListener('keydown', onKey, true);
      const i = modalStack.indexOf(handle);
      if (i >= 0) modalStack.splice(i, 1);
      if (onClose) onClose();
    },
  };
  modalStack.push(handle);
  document.addEventListener('keydown', onKey, true);
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) handle.close(); });
  wrap.querySelectorAll('[data-x]').forEach((b) => { b.onclick = () => handle.close(); });
  return handle;
}

function confirmDialog({ title, message, confirmText = 'Confirmar', cancelText = 'Cancelar', danger = false }) {
  return new Promise((resolve) => {
    const m = openModal(`<div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head"><div class="modal-title">${esc(title)}</div><button class="icon-btn" data-x type="button" aria-label="Cerrar">${svg('x', 20)}</button></div>
      <div class="modal-body"><div style="font-size:14px;color:var(--text-dim);line-height:1.6">${message}</div></div>
      <div class="modal-foot">
        <button class="btn" data-cancel type="button">${esc(cancelText)}</button>
        <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok type="button">${esc(confirmText)}</button>
      </div>
    </div>`, { onClose: () => resolve(false) });
    m.el.querySelector('[data-cancel]').onclick = () => m.close();
    m.el.querySelector('[data-ok]').onclick = () => { resolve(true); m.close(); };
  });
}

function loadingState(text = 'Cargando…') {
  return `<div class="empty-state"><div class="spinner" style="margin:0 auto 14px;width:26px;height:26px"></div><p>${esc(text)}</p></div>`;
}

function errorState(text) {
  return `<div class="empty-state"><div class="dropzone-icon" style="background:var(--danger-soft);color:#ff9c9c">${svg('alert', 26)}</div><h3>Algo no ha ido bien</h3><p>${esc(text || 'Error inesperado')}</p><button class="btn btn-primary" onclick="location.reload()">Recargar</button></div>`;
}

/* ─────────────────────────── Portadas ─────────────────────────── */
function coverInnerHtml(book) {
  const url = book && book.cover_url ? esc(book.cover_url) : '';
  return `<div class="cover-fallback"><span class="cf-title">${esc((book && book.title) || '')}</span><span class="cf-author">${esc((book && book.author) || '')}</span></div>${url ? `<img src="${url}" alt="" loading="lazy" onerror="this.remove()">` : ''}`;
}

function coverHtml(book, cls = 'cover-sm') {
  return `<div class="${('cover ' + (cls || '')).trim()}">${coverInnerHtml(book)}</div>`;
}

/* ─────────────────────────── Jobs (ayudas) ─────────────────────────── */
function activeJobForBook(id) {
  const j = S.jobs.find((x) => x.book_id === id && (x.status === 'queued' || x.status === 'running'));
  if (j) return j;
  const b = S.books.find((x) => x.id === id);
  return (b && b.active_job) || null;
}

function latestJobForBook(id) {
  return S.jobs.find((x) => x.book_id === id) || null;
}

/* ─────────────────────────── Varios ─────────────────────────── */
function chapterByIndex(idx) {
  if (!S.content || !S.content.chapters) return null;
  return S.content.chapters.find((c) => c.idx === idx) || null;
}

function posOfChapter(idx) {
  if (!S.content || !S.content.chapters) return 0;
  return S.content.chapters.findIndex((c) => c.idx === idx);
}

function chapterHasAudio(ch) {
  return !!(ch && ch.status === 'done' && ch.audio_url);
}

function findPlayableChapter(fromIdx) {
  const chs = ((S.content && S.content.chapters) || []).filter((c) => c.audio_url);
  if (!chs.length) return null;
  const fwd = chs.find((c) => c.idx >= fromIdx);
  return (fwd || chs[0]).idx;
}

function voiceByKey(key) {
  return S.voices.find((v) => v.key === key) || null;
}

function voiceName(key) {
  const v = voiceByKey(key);
  return v ? `${v.name} (${v.engine_label})` : (key || '—');
}

function crispSourceLabel(type) {
  return ({ pdf: 'PDF', epub: 'EPUB', txt: 'TXT', md: 'Markdown', docx: 'DOCX', html: 'HTML' }[type] || String(type || '').toUpperCase()) || 'Libro';
}

function makeIconDataUrl() {
  // pequeño icono SVG inline para notificaciones/medios si no hay portada
  return 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="110" fill="#12161f"/><path d="M150 330V250a106 106 0 0 1 212 0v80" fill="none" stroke="#f2b24c" stroke-width="44" stroke-linecap="round"/><rect x="108" y="290" width="78" height="112" rx="34" fill="#f2b24c"/><rect x="326" y="290" width="78" height="112" rx="34" fill="#f2b24c"/></svg>');
}
