/* ═══════════════════════════════════════════════════════════════════════
   Audiolibro · boot.js
   Navegación entre vistas, drawer móvil, delegación global de eventos,
   atajos de teclado, instalación PWA e inicialización de la aplicación.
   ═══════════════════════════════════════════════════════════════════════ */

const VIEWS = ['library', 'book', 'voices', 'storage', 'settings'];
const VIEW_TITLES = {
  library: 'Biblioteca',
  book: 'Libro',
  voices: 'Voces',
  storage: 'Almacenamiento',
  settings: 'Ajustes',
};

/* ─────────────────────────── Vistas ─────────────────────────── */
function updateTopbarTitle(text) {
  const el = $('#topbarTitle');
  const t = text != null ? String(text) : ((S.view === 'book' && S.content) ? (S.content.title || 'Libro') : (VIEW_TITLES[S.view] || 'Biblioteca'));
  if (el) el.textContent = t;
  if (text == null && S.view === 'book' && S.content) document.title = `${S.content.title || 'Libro'} · Audiolibro`;
  else if (text != null) document.title = `${t} · Audiolibro`;
  else document.title = 'Audiolibro · Tu biblioteca narrada';
}

function showView(view, opts = {}) {
  if (!VIEWS.includes(view)) view = 'library';
  S.view = view;
  closeDrawer();
  closeMenu();
  $$('.view').forEach((el) => el.classList.toggle('hidden', el.id !== `view-${view}`));
  $$('.nav-item').forEach((el) => {
    const v = el.dataset.view;
    el.classList.toggle('active', v === view || (view === 'book' && v === 'library'));
  });
  $$('.mobile-nav-item[data-view]').forEach((el) => {
    const v = el.dataset.view;
    el.classList.toggle('active', v === view);
  });
  $$('.mobile-nav-item[data-mobile-book]').forEach((el) => {
    el.classList.toggle('active', view === 'book');
  });
  updateTopbarTitle();

  if (view === 'library') {
    const root = $('#view-library');
    if (S.booksLoaded) {
      renderLibrary();
      renderSidebarLibrary();
      renderStorageMini();
    } else if (root && !root.querySelector('.empty-state')) {
      root.innerHTML = loadingState('Cargando tu biblioteca…');
    }
    if (S.booksLoaded) {
      setTimeout(() => { if (S.view === 'library') loadLibrary({ silent: true }); }, 350);
    }
  } else if (view === 'voices') {
    renderVoicesView();
    if (!S.voices.length) loadVoices();
  } else if (view === 'storage') {
    renderStorageView();
    loadStorageView();
  } else if (view === 'settings') {
    renderSettingsView();
  }

  if (!opts.keepScroll) {
    try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (_) { window.scrollTo(0, 0); }
  }
}

/* ─────────────────────────── Drawer móvil ─────────────────────────── */
function openDrawer() {
  const sb = $('#sidebar');
  if (!sb) return;
  sb.classList.add('open');
  const bd = $('#drawerBackdrop');
  if (bd) { bd.classList.add('show'); bd.setAttribute('aria-hidden', 'false'); }
}

function closeDrawer() {
  const sb = $('#sidebar');
  if (sb) sb.classList.remove('open');
  const bd = $('#drawerBackdrop');
  if (bd) { bd.classList.remove('show'); bd.setAttribute('aria-hidden', 'true'); }
}

/* ─────────────────────────── Voces / salud del servidor ─────────────────────────── */
async function loadVoices() {
  try {
    const res = await api('/api/voices', { quiet: true });
    if (res) {
      S.voices = res.voices || [];
      if (!S.settings.default_voice && res.default_voice) S.settings.default_voice = res.default_voice;
    }
  } catch (_) {}
  if (S.view === 'voices') renderVoicesView();
  if (S.view === 'settings') renderSettingsView();
}

async function checkHealth() {
  try {
    const h = await api('/api/health', { quiet: true });
    S.health = h;
    setOffline(false);
    if (S.view === 'settings') renderSettingsView();
    return true;
  } catch (_) {
    return false;
  }
}

/* ─────────────────────────── Instalación PWA ─────────────────────────── */
async function triggerInstall() {
  const ev = S.deferredInstall;
  if (!ev) { openInstallHelpModal(); return; }
  S.deferredInstall = null;
  const btn = $('#btnInstall');
  if (btn) btn.classList.add('hidden');
  try {
    ev.prompt();
    const choice = await ev.userChoice;
    if (choice && choice.outcome === 'accepted') toast('Aplicación instalada', 'success');
    else if (S.view === 'settings') renderSettingsView();
  } catch (_) {}
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (!window.isSecureContext) return;
  const doReg = () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  };
  if (document.readyState === 'complete') doReg();
  else window.addEventListener('load', doReg, { once: true });
}

function initInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    S.deferredInstall = e;
    const btn = $('#btnInstall');
    if (btn) btn.classList.remove('hidden');
    if (S.view === 'settings') renderSettingsView();
  });
  window.addEventListener('appinstalled', () => {
    S.deferredInstall = null;
    const btn = $('#btnInstall');
    if (btn) btn.classList.add('hidden');
    toast('Aplicación instalada', 'success');
  });
  window.addEventListener('online', () => { checkHealth(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && S.offline) checkHealth();
  });
}

/* ─────────────────────────── Delegación global de clics ─────────────────────────── */
function onGlobalClick(e) {
  const t = e.target;
  if (!t || !t.closest) return;

  // Menú del libro: cerrar si se pulsa fuera
  if (!t.closest('#bookMenuPop') && !t.closest('#btnBookMenu')) closeMenu();

  // Vista previa de voz (antes que cualquier otro botón)
  const prevBtn = t.closest('[data-preview-voice]');
  if (prevBtn) {
    e.preventDefault();
    playVoicePreview(prevBtn.dataset.previewVoice, prevBtn);
    return;
  }

  // Navegación principal
  const navBtn = t.closest('.nav-item[data-view], .mobile-nav-item[data-view]');
  if (navBtn) {
    showView(navBtn.dataset.view);
    return;
  }
  const mobileBook = t.closest('[data-mobile-book]');
  if (mobileBook) {
    e.preventDefault();
    const b = (S.content && S.content.id && S.content) || (S.books && S.books[0]) || null;
    if (b && b.id) openBook(b.id); else showView('library');
    return;
  }
  const viewLink = t.closest('[data-view-link]');
  if (viewLink) {
    e.preventDefault();
    showView(viewLink.dataset.viewLink || 'library');
    return;
  }

  // Biblioteca: abrir / reproducir
  const playBook = t.closest('[data-book-play]');
  if (playBook) {
    e.preventDefault();
    const id = playBook.dataset.bookPlay;
    if (id) openBook(id, { autoplay: true });
    return;
  }
  const openBookEl = t.closest('[data-book-open]');
  if (openBookEl) {
    e.preventDefault();
    const id = openBookEl.dataset.bookOpen;
    if (id) openBook(id);
    return;
  }

  // Importación
  const importBtn = t.closest('[data-import]');
  const importPathBtn = t.closest('[data-import-path]');
  if (importPathBtn) {
    e.preventDefault();
    openImportModal();
    const det = $('#impPathDetails');
    if (det) det.open = true;
    setTimeout(() => { const inp = $('#impPath'); if (inp) inp.focus(); }, 90);
    return;
  }
  if (importBtn) {
    e.preventDefault();
    openImportModal();
    return;
  }

  // Libro: cabecera y menú
  if (t.closest('#btnBookMenu')) {
    e.preventDefault();
    toggleBookMenu();
    return;
  }
  if (t.closest('[data-play-book]')) {
    e.preventDefault();
    togglePlay();
    return;
  }
  const genForce = t.closest('[data-generate-force]');
  if (genForce) {
    closeMenu();
    startGeneration({ force: true });
    return;
  }
  const genBtn = t.closest('[data-generate]');
  if (genBtn) {
    closeMenu();
    handleGenerateClick();
    return;
  }
  const cancelBtn = t.closest('[data-cancel-job]');
  if (cancelBtn) {
    cancelJob(cancelBtn.dataset.cancelJob);
    return;
  }
  const changeVoice = t.closest('[data-change-voice]');
  if (changeVoice) {
    closeMenu();
    openVoicePicker();
    return;
  }
  const exportBtn = t.closest('[data-export]');
  if (exportBtn) {
    closeMenu();
    openExportModal();
    return;
  }
  const editMeta = t.closest('[data-edit-meta]');
  if (editMeta) {
    closeMenu();
    openMetadataModal();
    return;
  }
  const chaptersModal = t.closest('[data-chapters-modal]');
  if (chaptersModal) {
    closeMenu();
    openChaptersModal();
    return;
  }
  const pronBtn = t.closest('[data-pron]');
  if (pronBtn) {
    closeMenu();
    openBookPronModal();
    return;
  }
  const resetProg = t.closest('[data-reset-progress]');
  if (resetProg) {
    closeMenu();
    resetBookProgress();
    return;
  }
  const delBook = t.closest('[data-delete-book]');
  if (delBook) {
    closeMenu();
    deleteCurrentBook();
    return;
  }

  // Lector
  const readerTitle = t.closest('[data-reader-title]');
  if (readerTitle) {
    e.preventDefault();
    const idx = S.chapterIdx;
    openChaptersModal();
    setTimeout(() => {
      const inp = document.querySelector(`[data-ch-title="${idx}"]`);
      if (inp) { try { inp.focus(); inp.select(); } catch (_) {} }
    }, 90);
    return;
  }
  const readerTool = t.closest('[data-reader]');
  if (readerTool) {
    e.preventDefault();
    handleReaderTool(readerTool.dataset.reader);
    return;
  }
  const gotoCh = t.closest('[data-goto-chapter]');
  if (gotoCh) {
    e.preventDefault();
    selectReaderChapter(Number(gotoCh.dataset.gotoChapter));
    return;
  }
  const sent = t.closest('.sent.timed');
  if (sent) {
    const sMs = Number(sent.dataset.s);
    if (Number.isFinite(sMs)) seekToSentence(S.chapterIdx, sMs);
    return;
  }

  // Voces, almacenamiento y ajustes
  const defVoice = t.closest('[data-set-default-voice]');
  if (defVoice) {
    e.preventDefault();
    setDefaultVoice(defVoice.dataset.setDefaultVoice);
    return;
  }
  const delAudio = t.closest('[data-del-audio-book]');
  if (delAudio) {
    e.preventDefault();
    deleteAudioForBook(delAudio.dataset.delAudioBook, delAudio.dataset.delAudioVoice || null);
    return;
  }
  const cleanup = t.closest('[data-cleanup-temp]');
  if (cleanup) {
    e.preventDefault();
    cleanupTemp();
    return;
  }
  if (t.closest('[data-open-shortcuts]')) {
    e.preventDefault();
    openShortcutsModal();
    return;
  }
  if (t.closest('[data-open-install-help]')) {
    e.preventDefault();
    openInstallHelpModal();
    return;
  }
  const themeBtn = t.closest('[data-set-reader-theme]');
  if (themeBtn) {
    e.preventDefault();
    const th = themeBtn.dataset.setReaderTheme;
    if (READER_THEMES.includes(th)) {
      S.reader.theme = th;
      saveReaderPrefs();
      applyReaderPrefs();
      if (S.view === 'settings') renderSettingsView();
      toast(`Tema de lectura: ${THEME_LABELS[th] || th}`, 'info', 1500);
    }
    return;
  }
  const setTool = t.closest('[data-settings-reader-tool]');
  if (setTool) {
    e.preventDefault();
    const action = setTool.dataset.settingsReaderTool;
    if (action === 'font-serif') S.reader.font = 'serif';
    else if (action === 'font-sans') S.reader.font = 'sans';
    else handleReaderTool(action);
    saveReaderPrefs();
    applyReaderPrefs();
    if (S.view === 'settings') renderSettingsView();
    return;
  }
}

/* ─────────────────────────── Teclado ─────────────────────────── */
function isTypingTarget(el) {
  if (!el) return false;
  const tag = (el.tagName || '').toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable === true;
}

function hasOpenModal() {
  return (typeof modalStack !== 'undefined' && modalStack.length > 0) || !!document.querySelector('#modalRoot .modal-overlay');
}

function shortcutChapter(delta) {
  const b = S.content;
  if (!b) return;
  const chapters = b.chapters || [];
  if (!chapters.length) return;
  const pos = chapters.findIndex((c) => c.idx === S.player.chapterIdx);
  const target = chapters[pos + delta];
  if (!target) {
    toast(delta > 0 ? 'Ya estás en el último capítulo' : 'Ya estás en el primer capítulo', 'info');
    return;
  }
  if (!chapterHasAudio(target)) {
    toast(`El capítulo ${pos + delta + 1} aún no tiene audio`, 'info');
    return;
  }
  if (S.view === 'book') selectReaderChapter(target.idx, { autoplay: S.player.playing });
  else loadChapterAudio(target.idx, { startMs: 0, autoplay: S.player.playing });
}

function onGlobalKeydown(e) {
  const t = e.target;
  if (e.defaultPrevented) return;

  // Activación por teclado de elementos con role="button"
  if ((e.key === 'Enter' || e.key === ' ') && t && t.matches) {
    if (t.matches('#libDropzone')) { e.preventDefault(); openImportModal(); return; }
    if (t.matches('.book-card[data-book-open], .lib-item[data-book-open]')) {
      e.preventDefault();
      const id = t.dataset.bookOpen;
      if (id) openBook(id);
      return;
    }
  }

  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (hasOpenModal()) return;
  if (isTypingTarget(t)) return;

  if (e.key === 'Escape') {
    if (S.player.sheetOpen) { closeSheet(); return; }
    const pop = $('#bookMenuPop');
    if (pop && !pop.classList.contains('hidden')) { closeMenu(); return; }
    closeDrawer();
    return;
  }

  const key = e.key;
  const hasContent = !!S.content;
  if ((key === ' ' || key === 'k' || key === 'K')) {
    if (t && t.closest && t.closest('button, a, [role="button"], input, select, textarea')) return;
    if (!hasContent) return;
    e.preventDefault();
    togglePlay();
    return;
  }
  if (key === 'ArrowLeft' || key === 'j' || key === 'J') {
    if (!hasContent) return;
    e.preventDefault();
    if (e.shiftKey) shortcutChapter(-1);
    else seekBy(-10000);
    return;
  }
  if (key === 'ArrowRight' || key === 'l' || key === 'L') {
    if (!hasContent) return;
    e.preventDefault();
    if (e.shiftKey) shortcutChapter(1);
    else seekBy(30000);
    return;
  }
  if (key === '+' || key === '=') {
    if (!hasContent) return;
    e.preventDefault();
    cycleSpeed(1);
    return;
  }
  if (key === '-' || key === '_') {
    if (!hasContent) return;
    e.preventDefault();
    cycleSpeed(-1);
    return;
  }
  if (key === 'm' || key === 'M') {
    if (!hasContent) return;
    e.preventDefault();
    toggleMute();
    return;
  }
  if (key === 'b' || key === 'B') {
    if (!hasContent) return;
    e.preventDefault();
    addBookmarkAt();
    return;
  }
  if (key === 's' || key === 'S') {
    if (!S.player.bookId) return;
    e.preventDefault();
    if (S.player.sheetOpen) closeSheet();
    else openSheet();
    return;
  }
  if (key === 't' || key === 'T') {
    e.preventDefault();
    handleReaderTool('theme');
    if (S.view === 'settings') renderSettingsView();
    return;
  }
  if (key === '?') {
    e.preventDefault();
    openShortcutsModal();
  }
}

/* ─────────────────────────── Enlazar shell ─────────────────────────── */
function bindShell() {
  const menuBtn = $('#btnMenu');
  if (menuBtn) menuBtn.addEventListener('click', () => {
    const sb = $('#sidebar');
    if (sb && sb.classList.contains('open')) closeDrawer();
    else openDrawer();
  });
  const backdrop = $('#drawerBackdrop');
  if (backdrop) backdrop.addEventListener('click', closeDrawer);
  const installBtn = $('#btnInstall');
  if (installBtn) installBtn.addEventListener('click', triggerInstall);

  document.addEventListener('click', onGlobalClick);
  document.addEventListener('keydown', onGlobalKeydown);
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t && t.id === 'chapterSelect') {
      const idx = Number(t.value);
      if (Number.isFinite(idx)) selectReaderChapter(idx);
    }
  });

  initInstallPrompt();
  registerServiceWorker();
}

/* ─────────────────────────── Inicialización ─────────────────────────── */
let appStarted = false;

async function init() {
  if (appStarted) return;
  appStarted = true;
  initPlayer();
  initLibrary();
  bindShell();

  // Estado inicial de la vista Biblioteca
  S.view = 'library';
  $$('.view').forEach((el) => el.classList.toggle('hidden', el.id !== 'view-library'));
  $$('.nav-item').forEach((el) => el.classList.toggle('active', el.dataset.view === 'library'));
  const libRoot = $('#view-library');
  if (libRoot) libRoot.innerHTML = loadingState('Cargando tu biblioteca…');
  updateTopbarTitle();

  try {
    const [vres, sres, hres] = await Promise.all([
      api('/api/voices', { quiet: true }).catch(() => null),
      api('/api/settings', { quiet: true }).catch(() => null),
      api('/api/health', { quiet: true }).catch(() => null),
    ]);
    if (vres) {
      S.voices = vres.voices || [];
      if (vres.default_voice) S.settings.default_voice = S.settings.default_voice || vres.default_voice;
    }
    if (sres) S.settings = { ...S.settings, ...sres };
    if (hres) {
      S.health = hres;
      setOffline(false);
      if (!S.voices.length && Array.isArray(hres.voices)) S.voices = hres.voices;
    }
  } catch (_) {}

  await loadLibrary();
  try { await bootstrapJobs(); } catch (_) {}
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
