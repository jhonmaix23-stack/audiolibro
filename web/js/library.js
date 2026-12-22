/* ═══════════════════════════════════════════════════════════════════════
   Audiolibro · library.js
   Biblioteca: carga de datos, estadísticas, estantería, sidebar, almacenamiento
   y cola de generación (polling de trabajos).
   ═══════════════════════════════════════════════════════════════════════ */

let jobsPolling = false;

/* ─────────────────────────── Carga de biblioteca ─────────────────────────── */
async function loadLibrary({ silent = false } = {}) {
  if (!silent && !S.books.length) {
    const el = $('#view-library');
    if (el) el.innerHTML = loadingState('Cargando tu biblioteca…');
  }
  try {
    const [bres, sres] = await Promise.all([
      api('/api/books'),
      api('/api/storage').catch(() => null),
    ]);
    S.books = (bres && bres.books) || [];
    S.booksLoaded = true;
    if (sres) S.storage = sres;
    renderLibrary();
    renderSidebarLibrary();
    renderStorageMini();
    updateNavCount();
    ensureJobPolling();
  } catch (e) {
    if (!S.books.length) {
      const el = $('#view-library');
      if (el) el.innerHTML = errorState(e.message);
    } else if (!silent) {
      toast(e.message || 'No se pudo cargar la biblioteca', 'error');
    }
  }
}

function updateNavCount() {
  setText('#navBookCount', S.books.length ? String(S.books.length) : '');
}

function syncBookInList(book) {
  if (!book || !book.id) return;
  let found = false;
  S.books = S.books.map((b) => {
    if (b.id === book.id) { found = true; return { ...b, ...book }; }
    return b;
  });
  if (!found) S.books.unshift({ ...book });
}

/* ─────────────────────────── Biblioteca (vista principal) ─────────────────────────── */
function pickContinueBook() {
  const withProg = S.books.filter((b) => b.has_audio && b.progress && (b.progress.percent > 0 || b.progress.updated_at));
  withProg.sort((a, b) => String((b.progress && b.progress.updated_at) || '').localeCompare(String((a.progress && a.progress.updated_at) || '')));
  if (withProg.length) return { book: withProg[0], mode: 'continue' };
  const anyAudio = S.books.find((b) => b.has_audio);
  if (anyAudio) return { book: anyAudio, mode: 'listen' };
  if (S.books.length) return { book: S.books[0], mode: 'open' };
  return { book: null, mode: 'none' };
}

function continueCardHtml() {
  const pick = pickContinueBook();
  const b = pick.book;
  if (!b) return '';
  const p = b.progress || {};
  const pct = Math.max(0, Math.min(100, Math.round(Number(p.percent) || 0)));
  let label = 'Continuar escuchando';
  let playLabel = 'Continuar';
  let sub = '';
  if (!b.has_audio) {
    label = 'Empieza por aquí';
    playLabel = 'Abrir libro';
    sub = `${esc(b.author || 'Anónimo')} · ${b.chapter_count || 0} capítulos · Aún sin audio`;
  } else if (p.finished) {
    label = 'Lo has terminado';
    playLabel = 'Volver a escuchar';
    sub = `${esc(b.author || 'Anónimo')} · ${(b.done_chapters || 0)} capítulos · ${fmtDur(b.duration_ms)}`;
  } else if (pct > 0) {
    label = 'Continuar escuchando';
    playLabel = 'Continuar';
    sub = `${esc(b.author || 'Anónimo')} · ${pct}% · ${p.remaining_ms ? 'quedan ' + fmtDur(p.remaining_ms) : fmtDur(b.duration_ms)}`;
  } else {
    label = 'Listo para escuchar';
    playLabel = 'Escuchar';
    sub = `${esc(b.author || 'Anónimo')} · ${fmtDur(b.duration_ms) || ((b.done_chapters || 0) + ' capítulos')}`;
  }
  const playAttr = b.has_audio ? `data-book-play="${b.id}"` : `data-book-open="${b.id}"`;
  return `<div class="continue-card">
    <div class="cover">${coverInnerHtml(b)}</div>
    <div class="continue-info">
      <div class="continue-label">${esc(label)}</div>
      <div class="continue-title">${esc(b.title)}</div>
      <div class="continue-sub">${sub}</div>
      <div class="continue-progress-row">
        <div class="progress" style="max-width:340px"><div class="progress-bar" style="width:${pct}%"></div></div>
        <span>${pct}%</span>
      </div>
    </div>
    <div class="continue-actions">
      <button class="btn btn-primary" type="button" ${playAttr}>${svg(b.has_audio ? 'play' : 'eye', 18)} ${esc(playLabel)}</button>
      ${b.has_audio ? `<button class="btn" type="button" data-book-open="${b.id}">Abrir libro</button>` : ''}
    </div>
  </div>`;
}

function bookCardHtml(b) {
  const job = activeJobForBook(b.id);
  const pct = Math.round(Number((b.progress && b.progress.percent) || 0));
  const chTotal = b.chapter_count || 0;
  const done = b.done_chapters || 0;
  let statusChip;
  if (job) {
    statusChip = `<span class="chip chip-teal">${svg('sparkles', 12)} Generando <span data-job-pct="${b.id}">${Math.round(Number(job.percent) || 0)}%</span></span>`;
  } else if (b.all_done) {
    statusChip = `<span class="chip chip-ok">${svg('check', 12)} Audio completo</span>`;
  } else if (b.has_audio) {
    statusChip = `<span class="chip chip-warn">Audio parcial ${done}/${chTotal}</span>`;
  } else {
    statusChip = `<span class="chip chip-muted">Sin audio</span>`;
  }
  const dur = b.duration_ms ? fmtDur(b.duration_ms) : '';
  const finished = b.progress && b.progress.finished;
  return `<div class="book-card" role="button" tabindex="0" data-book-open="${b.id}" aria-label="${esc(b.title)}">
    <div class="book-card-cover">
      ${coverHtml(b, '')}
      <button class="card-play" type="button" data-book-play="${b.id}" title="Reproducir" aria-label="Reproducir ${esc(b.title)}">${svg('play', 18)}</button>
    </div>
    <div>
      <div class="book-card-title">${esc(b.title)}</div>
      <div class="book-card-author">${esc(b.author || 'Anónimo')}</div>
    </div>
    <div class="book-card-foot">
      ${statusChip}
      ${dur ? `<span>${dur}</span>` : ''}
      ${pct > 0 && !finished ? `<span>${pct}% escuchado</span>` : ''}
      ${finished ? `<span>Terminado</span>` : ''}
    </div>
  </div>`;
}

function libraryDropzoneHtml(compact = false) {
  if (compact) {
    return `<div class="dropzone" id="libDropzone" data-import role="button" tabindex="0" style="margin-top:22px;padding:22px 18px">
      <div class="dropzone-title">${svg('upload', 18)} Arrastra más libros aquí o pulsa para importar</div>
      <div class="dropzone-sub">PDF · EPUB · TXT · MD · DOCX · HTML — el título, el autor y los capítulos se detectan automáticamente</div>
    </div>`;
  }
  return `<div class="dropzone" id="libDropzone" data-import role="button" tabindex="0">
    <div class="dropzone-icon">${svg('upload', 26)}</div>
    <div class="dropzone-title">Arrastra tus libros aquí o pulsa para elegir archivos</div>
    <div class="dropzone-sub">PDF · EPUB · TXT · MD · DOCX · HTML · hasta 300 MB por archivo</div>
    <div style="margin-top:14px;display:flex;justify-content:center;gap:9px;flex-wrap:wrap">
      <button class="btn btn-primary" type="button" data-import>${svg('upload', 17)} Importar libro</button>
      <button class="btn" type="button" data-import-path>${svg('folder', 17)} Importar desde una ruta</button>
    </div>
  </div>`;
}

function renderLibrary() {
  const root = $('#view-library');
  if (!root) return;
  const books = S.books || [];
  const st = S.storage || {};
  const totalMs = books.reduce((a, b) => a + (b.duration_ms || 0), 0);
  const doneCh = books.reduce((a, b) => a + (b.done_chapters || 0), 0);
  const totalCh = books.reduce((a, b) => a + (b.chapter_count || 0), 0);
  const activeJobs = S.jobs.filter((j) => j.status === 'queued' || j.status === 'running').length + books.filter((b) => b.active_job).length;

  let html = `
    <div class="lib-hero">
      <div class="eyebrow">Biblioteca local · ${books.length ? `${books.length} ${books.length === 1 ? 'libro' : 'libros'}` : 'empieza ahora'}</div>
      <h1 class="page-title">${books.length ? 'Tus libros, narrados con voz propia' : 'Tu biblioteca te está esperando'}</h1>
      <p class="page-sub">Importa un PDF, EPUB, TXT, DOCX o HTML y escúchalo con voces neuronales que funcionan en tu propio equipo. Sin nube, sin suscripciones y sin límites.</p>
    </div>`;

  if (!books.length) {
    html += `
      <div class="stats-row">
        <div class="stat-card"><div class="stat-value">0</div><div class="stat-label">Libros</div></div>
        <div class="stat-card"><div class="stat-value">—</div><div class="stat-label">Horas de audio</div></div>
        <div class="stat-card"><div class="stat-value">0/0</div><div class="stat-label">Capítulos narrados</div></div>
        <div class="stat-card"><div class="stat-value">${fmtBytes(st.audio_bytes || 0)}</div><div class="stat-label">Audio en disco</div></div>
      </div>
      ${libraryDropzoneHtml(false)}
      <div class="section-head" style="margin-top:26px"><div class="section-title">Así de fácil</div></div>
      <div class="install-steps">
        <div class="install-step"><b>1 · Importa</b>Arrastra un libro o elige un archivo. Se detectan el título, el autor, la portada y los capítulos.</div>
        <div class="install-step"><b>2 · Elige la voz</b>Escucha una vista previa y genera el audiolibro. Puedes seguir leyendo mientras se narra.</div>
        <div class="install-step"><b>3 · Escucha y exporta</b>Sigue el texto palabra por palabra, usa marcadores o descarga M4B, MP3, OPUS, SRT o VTT.</div>
      </div>`;
    root.innerHTML = html;
    return;
  }

  const contHtml = continueCardHtml();
  const sorted = books.slice();

  html += `
    <div class="stats-row">
      <div class="stat-card"><div class="stat-value">${books.length}</div><div class="stat-label">${books.length === 1 ? 'Libro' : 'Libros'}</div></div>
      <div class="stat-card"><div class="stat-value">${totalMs > 0 ? fmtDur(totalMs) : '—'}</div><div class="stat-label">Audio generado</div></div>
      <div class="stat-card"><div class="stat-value">${doneCh}/${totalCh}</div><div class="stat-label">Capítulos narrados</div></div>
      <div class="stat-card"><div class="stat-value">${fmtBytes((st.audio_bytes || 0) + (st.text_bytes || 0))}</div><div class="stat-label">Ocupa tu biblioteca</div></div>
    </div>
    ${contHtml}
    <div class="section-head">
      <div class="section-title">Estantería <span class="faint" style="font-weight:600;font-size:13px">· ${books.length} ${books.length === 1 ? 'título' : 'títulos'}</span></div>
      <div style="display:flex;gap:8px;align-items:center">
        ${activeJobs ? `<span class="chip chip-teal">${svg('sparkles', 12)} ${activeJobs} en cola</span>` : ''}
        <button class="btn btn-sm" type="button" data-import>${svg('plus', 15)} Añadir libro</button>
      </div>
    </div>
    <div class="book-grid">${sorted.map(bookCardHtml).join('')}</div>
    ${libraryDropzoneHtml(true)}`;
  root.innerHTML = html;
}

/* ─────────────────────────── Sidebar y almacenamiento ─────────────────────────── */
function renderSidebarLibrary() {
  const el = $('#libList');
  if (!el) return;
  if (!S.books.length) {
    el.innerHTML = '<div class="lib-list-empty">Aún no hay libros. Importa uno para empezar.</div>';
    return;
  }
  el.innerHTML = S.books.map((b) => {
    const job = activeJobForBook(b.id);
    const pct = b.progress ? Math.round(Number(b.progress.percent) || 0) : 0;
    const active = S.view === 'book' && S.content && S.content.id === b.id;
    let sub = esc(b.author || 'Anónimo');
    if (job) sub += ` · Generando ${Math.round(Number(job.percent) || 0)}%`;
    else if (pct > 0) sub += ` · ${pct}%`;
    return `<div class="lib-item ${active ? 'active' : ''}" role="button" tabindex="0" data-book-open="${b.id}" title="${esc(b.title)}">
      ${coverHtml(b, 'cover-sm')}
      <div class="lib-item-info">
        <div class="lib-item-title">${esc(b.title)}</div>
        <div class="lib-item-sub">${sub}</div>
        ${pct > 0 ? `<div class="mini-progress"><i style="width:${pct}%"></i></div>` : ''}
      </div>
      ${job ? '<span class="gen-dot" title="Generando audio"></span>' : ''}
    </div>`;
  }).join('');
}

function renderStorageMini() {
  const el = $('#storageMini');
  if (!el) return;
  const st = S.storage;
  if (!st) { el.innerHTML = ''; return; }
  const total = Number(st.disk_total) || 0;
  const used = Number(st.disk_used) || 0;
  const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
  el.innerHTML = `<div>Biblioteca: <b style="color:var(--text)">${fmtBytes((st.audio_bytes || 0) + (st.text_bytes || 0))}</b></div>
    <div class="progress"><div class="progress-bar" style="width:${pct}%"></div></div>
    <div style="margin-top:5px">Disco: ${fmtBytes(st.disk_free || 0)} libres de ${fmtBytes(total)}</div>`;
}

/* ─────────────────────────── Trabajos de generación ─────────────────────────── */
async function refreshJobs() {
  try {
    const res = await api('/api/jobs', { quiet: true });
    S.jobs = (res && res.jobs) || [];
  } catch (_) { /* sin conexión: se conserva la lista previa */ }
  for (const b of S.books) {
    b.active_job = S.jobs.find((j) => j.book_id === b.id && (j.status === 'queued' || j.status === 'running')) || null;
  }
  return S.jobs;
}

function activeJobsList() {
  return (S.jobs || []).filter((j) => j.status === 'queued' || j.status === 'running');
}

function ensureJobPolling() {
  const active = activeJobsList().length > 0 || S.books.some((b) => b.active_job);
  if (active && !S.jobsTimer) {
    S.jobsTimer = setInterval(pollJobs, 1500);
  } else if (!active && S.jobsTimer) {
    clearInterval(S.jobsTimer);
    S.jobsTimer = null;
  }
}

function handleJobTransitions(prevJobs, jobs) {
  const prev = new Map((prevJobs || []).map((j) => [j.id, j.status]));
  let needLibraryReload = false;
  let startedNew = false;
  for (const j of jobs) {
    const before = prev.get(j.id);
    const activeNow = j.status === 'queued' || j.status === 'running';
    if (before === undefined && activeNow) startedNew = true;
    if (before && (before === 'queued' || before === 'running') && !activeNow) {
      needLibraryReload = true;
      const b = S.books.find((x) => x.id === j.book_id);
      const title = b ? b.title : 'Libro';
      if (j.status === 'done') {
        toast(`El audio de «${title}» está listo`, 'success', 4500);
      } else if (j.status === 'error') {
        toast(`Error al generar «${title}»: ${j.error || 'error desconocido'}`, 'error', 6500);
      } else if (j.status === 'cancelled') {
        toast(`Generación de «${title}» cancelada`, 'info', 3200);
      }
    }
  }
  return { needLibraryReload, startedNew };
}

async function pollJobs() {
  if (jobsPolling) return;
  jobsPolling = true;
  try {
    const prev = S.jobs.slice();
    const res = await api('/api/jobs', { quiet: true });
    const jobs = (res && res.jobs) || [];
    S.jobs = jobs;
    for (const b of S.books) {
      b.active_job = jobs.find((j) => j.book_id === b.id && (j.status === 'queued' || j.status === 'running')) || null;
    }
    const tr = handleJobTransitions(prev, jobs);
    updateJobsUI();
    if (tr.needLibraryReload) {
      await loadLibrary({ silent: true });
      if (S.view === 'book' && S.content) {
        await refreshContent({ silent: true });
      }
      updateJobsUI();
    } else if (tr.startedNew) {
      await loadLibrary({ silent: true });
      updateJobsUI();
    }
    ensureJobPolling();
  } catch (_) {
    // sin conexión: se reintenta en el siguiente ciclo
  } finally {
    jobsPolling = false;
  }
}

function updateJobsUI() {
  const jobs = activeJobsList();
  const byBook = new Map();
  for (const j of jobs) {
    if (!byBook.has(j.book_id)) byBook.set(j.book_id, j);
  }
  for (const [bookId, j] of byBook) {
    const pctNum = Math.max(0, Math.min(100, Number(j.percent) || 0));
    const pct = `${Math.round(pctNum)}%`;
    $$(`[data-job-pct="${bookId}"]`).forEach((el) => { if (el.textContent !== pct) el.textContent = pct; });
    $$(`[data-job-fill="${bookId}"]`).forEach((el) => { el.style.width = pctNum + '%'; });
    $$(`[data-job-msg="${bookId}"]`).forEach((el) => { const m = j.message || ''; if (el.textContent !== m) el.textContent = m; });
    $$(`[data-job-chapters="${bookId}"]`).forEach((el) => { const c = `${j.done_chapters}/${j.total_chapters}`; if (el.textContent !== c) el.textContent = c; });
    $$(`[data-job-sentences="${bookId}"]`).forEach((el) => { const s = `${j.done_sentences}/${j.total_sentences}`; if (el.textContent !== s) el.textContent = s; });
  }
  if (typeof updateBookJobBanner === 'function') updateBookJobBanner();
}

async function bootstrapJobs() {
  await refreshJobs();
  ensureJobPolling();
}

/* ─────────────────────────── utilidades de importación ─────────────────────────── */
const IMPORT_ACCEPT = '.pdf,.epub,.txt,.md,.markdown,.html,.htm,.xhtml,.docx';
const SUPPORTED_IMPORT_RE = /\.(pdf|epub|txt|md|markdown|html?|xhtml|docx)$/i;

function isSupportedFile(file) {
  return !!file && SUPPORTED_IMPORT_RE.test(file.name || '');
}

/* ─────────────────────────── Importación (modal + XHR) ─────────────────────────── */
let impState = null;
const impQueue = [];

function openImportModal() {
  if (impState && impState.handle && document.body.contains(impState.handle.el)) return;
  const m = openModal(`<div class="modal wide" role="dialog" aria-modal="true" aria-label="Importar libro">
    <div class="modal-head">
      <div class="modal-title">Importar libro</div>
      <button class="icon-btn" data-x type="button" aria-label="Cerrar">${svg('x', 20)}</button>
    </div>
    <div class="modal-body">
      <div class="import-drop" id="impDrop" role="button" tabindex="0">
        <input id="impFile" type="file" accept="${IMPORT_ACCEPT}" multiple hidden>
        <b>Arrastra archivos aquí o pulsa para elegirlos</b>
        <span>PDF · EPUB · TXT · MD · DOCX · HTML — puedes seleccionar varios a la vez</span>
      </div>
      <div id="impProgressWrap" class="hidden">
        <div class="import-progress">
          <div class="progress"><div id="impProgressBar" class="progress-bar" style="width:0%"></div></div>
          <span id="impProgressPct" style="min-width:44px;text-align:right">0%</span>
        </div>
        <div id="impProgressText" class="hint" style="margin-top:7px"></div>
      </div>
      <div id="impError" class="alert danger hidden"></div>
      <div class="alert teal">El título, el autor, la portada y los capítulos se detectan automáticamente. El texto y el audio se guardan solo en este equipo.</div>
      <details id="impPathDetails">
        <summary class="label" style="cursor:pointer;padding:2px 0">Importar desde una ruta de este equipo</summary>
        <div style="display:flex;gap:8px;margin-top:9px;flex-wrap:wrap">
          <input id="impPath" class="input" type="text" placeholder="/home/usuario/Libros/mi-libro.epub" style="flex:1 1 240px" autocomplete="off" spellcheck="false">
          <button id="impPathBtn" class="btn" type="button">${svg('folder', 16)} Importar ruta</button>
        </div>
        <div class="hint" style="margin-top:6px">Útil si el archivo ya está en este equipo y prefieres no subirlo por la red local.</div>
      </details>
      <div class="hint">Si un PDF no tiene capítulos claros se dividirá en partes; después podrás renombrar, fusionar o dividir capítulos. Usa solo libros propios, de dominio público o sin DRM.</div>
    </div>
    <div class="modal-foot">
      <button class="btn" data-x type="button">Cerrar</button>
      <button class="btn btn-primary" id="impChooseBtn" type="button">${svg('upload', 17)} Elegir archivo</button>
    </div>
  </div>`, { onClose: onImportModalClosed });
  impState = { handle: m, xhr: null };
  const drop = $('#impDrop', m.el);
  const fi = $('#impFile', m.el);
  const choose = () => fi.click();
  drop.addEventListener('click', (e) => { if (e.target !== fi) choose(); });
  drop.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); }
  });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.add('drag'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault(); e.stopPropagation();
    drop.classList.remove('drag');
    enqueueImportFiles(Array.from((e.dataTransfer && e.dataTransfer.files) || []));
  });
  fi.addEventListener('change', () => {
    const files = Array.from(fi.files || []);
    fi.value = '';
    enqueueImportFiles(files);
  });
  const chooseBtn = $('#impChooseBtn', m.el);
  if (chooseBtn) chooseBtn.addEventListener('click', choose);
  const pathBtn = $('#impPathBtn', m.el);
  if (pathBtn) pathBtn.addEventListener('click', () => importFromPath($('#impPath', m.el).value));
  const pathInput = $('#impPath', m.el);
  if (pathInput) pathInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); importFromPath(pathInput.value); } });
  setTimeout(() => { try { drop.focus(); } catch (_) {} }, 60);
}

function onImportModalClosed() {
  const st = impState;
  impState = null;
  impQueue.length = 0;
  if (st && st.xhr) {
    try { st.xhr.__cancelled = true; st.xhr.abort(); } catch (_) {}
    toast('Importación cancelada', 'info', 2000);
  }
}

function setImportError(msg) {
  const el = $('#impError');
  if (!el) return;
  if (msg) { el.textContent = msg; el.classList.remove('hidden'); }
  else { el.textContent = ''; el.classList.add('hidden'); }
}

function setImportProgress(pct, text, pctLabel) {
  const wrap = $('#impProgressWrap');
  if (!wrap) return;
  wrap.classList.remove('hidden');
  const bar = $('#impProgressBar'), lbl = $('#impProgressPct'), txt = $('#impProgressText');
  const p = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  if (bar) bar.style.width = p + '%';
  if (lbl) lbl.textContent = pctLabel != null ? pctLabel : (p + '%');
  if (txt && text != null) txt.textContent = text;
}

function hideImportProgress() {
  const wrap = $('#impProgressWrap');
  if (wrap) wrap.classList.add('hidden');
}

function uploadBookFile(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    if (impState) impState.xhr = xhr;
    const clear = () => { if (impState && impState.xhr === xhr) impState.xhr = null; };
    xhr.open('POST', '/api/books/import');
    xhr.responseType = 'text';
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded / Math.max(1, e.total), 'upload');
    };
    xhr.upload.onload = () => { if (onProgress) onProgress(1, 'process'); };
    xhr.onload = () => {
      clear();
      let data = null;
      try { data = JSON.parse(xhr.responseText || '{}'); } catch (_) {}
      if (xhr.status >= 200 && xhr.status < 300 && data && data.book) { resolve(data.book); return; }
      let msg = data && data.detail ? data.detail : `Error ${xhr.status}`;
      if (typeof msg !== 'string') msg = JSON.stringify(msg);
      reject(new Error(msg));
    };
    xhr.onerror = () => { clear(); reject(new Error('Sin conexión con el servidor')); };
    xhr.ontimeout = () => { clear(); reject(new Error('El servidor tardó demasiado en responder')); };
    xhr.onabort = () => { clear(); const err = new Error('Importación cancelada'); err.cancelled = true; reject(err); };
    const fd = new FormData();
    fd.append('file', file, file.name);
    xhr.send(fd);
  });
}

function enqueueImportFiles(files) {
  if (!files || !files.length) return;
  setImportError('');
  const ok = [];
  for (const f of files) {
    if (isSupportedFile(f)) ok.push(f);
    else toast(`«${f.name}»: formato no soportado`, 'error');
  }
  if (!ok.length) {
    setImportError('Formato no soportado. Usa PDF, EPUB, TXT, MD, DOCX o HTML.');
    return;
  }
  impQueue.push(...ok);
  processImportQueue();
}

async function processImportQueue() {
  if (S.importBusy || !impQueue.length) return;
  S.importBusy = true;
  const total = impQueue.length;
  const imported = [];
  let cancelled = false;
  try {
    while (impQueue.length) {
      const file = impQueue[0];
      const indexLabel = total > 1 ? ` (${imported.length + 1} de ${total})` : '';
      const baseLabel = `«${file.name}»${indexLabel}`;
      setImportProgress(0, `${baseLabel} — subiendo archivo…`);
      try {
        const book = await uploadBookFile(file, (frac, phase) => {
          if (phase === 'process') {
            setImportProgress(100, `${baseLabel} — procesando el texto y detectando capítulos…`);
          } else {
            const p = Math.round(frac * 95);
            setImportProgress(p, `${baseLabel} — subiendo archivo…`);
          }
        });
        imported.push(book);
      } catch (e) {
        if (e && e.cancelled) { cancelled = true; break; }
        setImportError(`${baseLabel}: ${e.message || 'no se pudo importar'}`);
        toast(`No se pudo importar ${baseLabel}`, 'error', 4500);
      }
      impQueue.shift();
    }
  } finally {
    S.importBusy = false;
  }
  if (cancelled) return;
  if (imported.length) {
    if (impState && impState.handle && document.body.contains(impState.handle.el)) {
      impState.handle.close();
    }
    await loadLibrary({ silent: true });
    const last = imported[imported.length - 1];
    if (imported.length === 1) toast(`«${last.title}» importado · autor: ${last.author || 'Anónimo'}`, 'success', 3600);
    else toast(`${imported.length} libros importados`, 'success', 3600);
    openBook(last.id);
  } else {
    hideImportProgress();
  }
}

async function importFromPath(rawPath) {
  const path = String(rawPath || '').trim();
  if (!path) { setImportError('Escribe la ruta completa de un archivo.'); return; }
  if (S.importBusy) return;
  S.importBusy = true;
  setImportError('');
  const name = path.split(/[\\/]/).pop() || path;
  setImportProgress(45, `«${name}» — importando desde la ruta…`, '…');
  try {
    const res = await api('/api/books/import-path', { method: 'POST', body: { path } });
    const book = res.book;
    if (impState && impState.handle && document.body.contains(impState.handle.el)) impState.handle.close();
    await loadLibrary({ silent: true });
    toast(`«${book.title}» importado · autor: ${book.author || 'Anónimo'}`, 'success', 3600);
    openBook(book.id);
  } catch (e) {
    setImportError(e.message || 'No se pudo importar el archivo');
    hideImportProgress();
  } finally {
    S.importBusy = false;
  }
}

/* ─────────────────────────── Arrastrar y soltar global ─────────────────────────── */
let dragDepth = 0;

function hasDraggedFiles(e) {
  const dt = e.dataTransfer;
  if (!dt) return false;
  if (dt.types) {
    for (let i = 0; i < dt.types.length; i++) if (dt.types[i] === 'Files') return true;
    return false;
  }
  return true;
}

function markDropzones(on) {
  $$('#libDropzone, #impDrop').forEach((el) => el.classList.toggle('drag', !!on));
}

function handleDroppedFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  if (!(impState && impState.handle && document.body.contains(impState.handle.el))) openImportModal();
  enqueueImportFiles(files);
}

function initLibraryDrop() {
  window.addEventListener('dragenter', (e) => {
    if (!hasDraggedFiles(e)) return;
    dragDepth++;
    markDropzones(true);
  });
  window.addEventListener('dragover', (e) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) { try { e.dataTransfer.dropEffect = 'copy'; } catch (_) {} }
    markDropzones(true);
  });
  window.addEventListener('dragleave', (e) => {
    if (!hasDraggedFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) markDropzones(false);
  });
  window.addEventListener('drop', (e) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    markDropzones(false);
    handleDroppedFiles(e.dataTransfer && e.dataTransfer.files);
  });
}

function initLibrary() {
  const btn = $('#btnImport');
  if (btn) btn.addEventListener('click', () => openImportModal());
  initLibraryDrop();
}
