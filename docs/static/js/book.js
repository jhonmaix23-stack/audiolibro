/* ═══════════════════════════════════════════════════════════════════════
   Audiolibro · book.js
   Vista del libro: apertura, sincronización con el reproductor, cabecera,
   banners de generación, lector con resaltado y herramientas.
   ═══════════════════════════════════════════════════════════════════════ */

let bookLoadToken = 0;
let bookBannerSig = '';

function chapterByIndexIn(chapters, idx) {
  return (chapters || []).find((c) => c.idx === idx) || null;
}

function bookSummaryFromContent(data) {
  const out = {};
  for (const k of Object.keys(data || {})) {
    if (k !== 'chapters') out[k] = data[k];
  }
  return out;
}

function primePlayerForBook(book, chapterIdx, startMs) {
  stopAudio();
  const ch = ((book && book.chapters) || []).find((c) => c.idx === chapterIdx) || null;
  S.player.bookId = book ? book.id : null;
  S.player.chapterIdx = chapterIdx;
  S.player.loadedUrl = '';
  S.player.durationMs = (ch && ch.duration_ms) || 0;
  S.player.currentMs = Math.max(0, startMs || 0);
  S.player.coverFor = null;
  updatePlayerUI();
  updateProgressUI(S.player.currentMs);
  updateHighlightForPosition();
  syncSheetDynamic();
}

/* ─────────────────────────── Abrir libro ─────────────────────────── */
async function openBook(id, opts = {}) {
  const { autoplay = false, chapterIdx = null, startMs = null } = opts || {};
  if (!id) return;
  closeDrawer();
  closeMenu();
  const sameBook = !!(S.content && S.content.id === id);
  if (!sameBook) {
    if (S.content) { try { flushProgress(); } catch (_) {} }
    stopAudio();
    closeSheet();
  }
  showView('book');
  const token = ++bookLoadToken;
  const root = $('#view-book');
  if (!sameBook) {
    S.content = null;
    S.chapterIdx = 0;
    S.bookmarks = [];
    clearHighlightRefs();
    S.player.bookId = null;
    if (root) root.innerHTML = loadingState('Abriendo libro…');
    updateTopbarTitle('Cargando…');
  } else if (root && !root.querySelector('.book-head')) {
    root.innerHTML = loadingState('Abriendo libro…');
  }

  let data, bms;
  try {
    const results = await Promise.all([
      api(`/api/books/${id}/content`),
      api(`/api/books/${id}/bookmarks`).catch(() => ({ bookmarks: [] })),
    ]);
    data = results[0];
    bms = results[1];
  } catch (e) {
    if (token !== bookLoadToken) return;
    if (root) root.innerHTML = errorState(e.message || 'No se pudo abrir el libro');
    S.content = null;
    return;
  }
  if (token !== bookLoadToken) return;

  S.content = data;
  S.bookmarks = (bms && bms.bookmarks) || [];
  clearHighlightRefs();
  const chapters = data.chapters || [];
  const pr = data.progress || {};

  let targetIdx;
  if (chapterIdx != null && chapters.some((c) => c.idx === chapterIdx)) targetIdx = chapterIdx;
  else if (chapters.some((c) => c.idx === pr.chapter_idx)) targetIdx = pr.chapter_idx;
  else targetIdx = chapters.length ? chapters[0].idx : 0;

  S.chapterIdx = targetIdx;
  S.player.coverFor = null;
  syncBookInList(bookSummaryFromContent(data));
  updateNavCount();

  if (autoplay) {
    let startIdx = targetIdx;
    let ms = startMs != null ? startMs : ((pr.chapter_idx === targetIdx && !pr.finished) ? (pr.position_ms || 0) : 0);
    if (pr.finished && startMs == null) {
      const firstAudio = chapters.find((c) => chapterHasAudio(c));
      startIdx = firstAudio ? firstAudio.idx : targetIdx;
      ms = 0;
    }
    let ch = chapterByIndexIn(chapters, startIdx);
    if (!ch || !chapterHasAudio(ch)) {
      const playable = chapters.find((c) => chapterHasAudio(c));
      if (playable) { startIdx = playable.idx; ms = (pr.chapter_idx === playable.idx && !pr.finished) ? (pr.position_ms || 0) : 0; }
    }
    S.chapterIdx = startIdx;
    ch = chapterByIndexIn(chapters, startIdx);
    S.player.bookId = data.id;
    renderBook();
    updateTopbarTitle();
    renderSidebarLibrary();
    if (ch && chapterHasAudio(ch)) {
      loadChapterAudio(startIdx, { startMs: ms, autoplay: true });
    } else {
      if (data.has_audio) primePlayerForBook(data, startIdx, 0);
      else { stopAudio(); S.player.bookId = null; updatePlayerUI(); }
      toast('Este libro aún no tiene audio. Genera el audiolibro para escucharlo.', 'info', 3600);
    }
    return;
  }

  renderBook();
  updateTopbarTitle();
  renderSidebarLibrary();
  if (data.has_audio) {
    const ch = chapterByIndexIn(chapters, targetIdx);
    const savedMs = (pr.chapter_idx === targetIdx) ? (pr.position_ms || 0) : 0;
    S.player.bookId = data.id;
    if (chapterHasAudio(ch)) {
      loadChapterAudio(targetIdx, { startMs: startMs != null ? startMs : savedMs, autoplay: false });
    } else {
      primePlayerForBook(data, targetIdx, 0);
    }
  } else {
    stopAudio();
    S.player.bookId = null;
    updatePlayerUI();
  }
}

/* ─────────────────────────── Refrescar contenido ─────────────────────────── */
async function refreshContent(opts = {}) {
  const { silent = true, chapterIdx = null } = opts || {};
  if (!S.content) return;
  const id = S.content.id;
  const wasPlaying = !!S.player.playing;
  let data, bms;
  try {
    const results = await Promise.all([
      api(`/api/books/${id}/content`, { quiet: silent }),
      api(`/api/books/${id}/bookmarks`, { quiet: true }).catch(() => ({ bookmarks: [] })),
    ]);
    data = results[0];
    bms = results[1];
  } catch (e) {
    if (!silent) toast(e.message || 'No se pudo actualizar el libro', 'error');
    return;
  }
  if (!S.content || S.content.id !== id) return;

  const prevLoadedUrl = S.player.loadedUrl || '';
  const prevChapter = S.player.chapterIdx;
  const prevMs = S.player.currentMs || 0;
  const prevBookId = S.player.bookId;

  S.content = data;
  S.bookmarks = (bms && bms.bookmarks) || [];
  const chapters = data.chapters || [];
  const pr = data.progress || {};
  let target;
  if (chapterIdx != null && chapters.some((c) => c.idx === chapterIdx)) target = chapterIdx;
  else if (chapters.some((c) => c.idx === S.chapterIdx)) target = S.chapterIdx;
  else if (chapters.some((c) => c.idx === pr.chapter_idx)) target = pr.chapter_idx;
  else target = chapters.length ? chapters[0].idx : 0;
  S.chapterIdx = target;
  syncBookInList(bookSummaryFromContent(data));
  renderBook();
  updateTopbarTitle();
  renderSidebarLibrary();
  if (S.view === 'library') renderLibrary();

  if (!data.has_audio) {
    stopAudio();
    S.player.bookId = null;
    S.player.durationMs = 0;
    S.player.currentMs = 0;
    updatePlayerUI();
    updateProgressUI(0);
    return;
  }

  S.player.bookId = id;
  const src = audioEl && audioEl.getAttribute('src') ? audioEl.getAttribute('src') : '';
  if (prevBookId === id && chapters.some((c) => c.idx === prevChapter)) {
    S.player.chapterIdx = prevChapter;
    const pch = chapters.find((c) => c.idx === prevChapter);
    if (chapterHasAudio(pch)) {
      if (src && prevLoadedUrl === pch.audio_url) {
        S.player.durationMs = pch.duration_ms || S.player.durationMs;
        updatePlayerUI();
        updateProgressUI(currentChapterMs());
        updateHighlightForPosition();
      } else if (src) {
        const sameChapter = S.chapterIdx === prevChapter;
        loadChapterAudio(prevChapter, { startMs: sameChapter ? prevMs : 0, autoplay: wasPlaying && sameChapter });
      } else {
        loadChapterAudio(prevChapter, { startMs: (S.chapterIdx === prevChapter ? prevMs : 0), autoplay: false });
      }
    } else if (src) {
      stopAudio();
      primePlayerForBook(data, prevChapter, 0);
    } else {
      primePlayerForBook(data, prevChapter, 0);
    }
  } else {
    const ch = chapters.find((c) => c.idx === S.chapterIdx);
    const ms = (pr.chapter_idx === S.chapterIdx) ? (pr.position_ms || 0) : 0;
    if (chapterHasAudio(ch)) loadChapterAudio(S.chapterIdx, { startMs: ms, autoplay: false });
    else primePlayerForBook(data, S.chapterIdx, 0);
  }
  updatePlayerUI();
}

/* ─────────────────────────── Banners de generación ─────────────────────────── */
function renderBookBanners() {
  const host = $('#bookBanners');
  if (!host || !S.content) return;
  const book = S.content;
  const chapters = book.chapters || [];
  const total = chapters.length;
  const done = chapters.filter(chapterHasAudio).length;
  const job = activeJobForBook(book.id);
  const last = S.jobs.find((j) => j.book_id === book.id) || null;
  let html = '';

  if (job) {
    const pct = Math.max(0, Math.min(100, Number(job.percent) || 0));
    html += `<div class="gen-banner">
      <div class="gen-banner-top">
        <span class="spinner"></span>
        <span class="grow"><span data-job-msg="${book.id}">${esc(job.message || 'Generando audio…')}</span></span>
        <span class="chip chip-teal" data-job-pct="${book.id}">${Math.round(pct)}%</span>
        <button class="btn btn-sm btn-danger" type="button" data-cancel-job="${job.id}">${svg('stop', 14)} Cancelar</button>
      </div>
      <div class="progress teal"><div class="progress-bar" data-job-fill="${book.id}" style="width:${pct}%"></div></div>
      <div class="gen-banner-meta">Voz: <b>${esc(voiceName(job.voice_key || book.voice_key))}</b> · Capítulos listos: <span data-job-chapters="${book.id}">${job.done_chapters}/${job.total_chapters}</span> · Frases: <span data-job-sentences="${book.id}">${job.done_sentences}/${job.total_sentences}</span>. Puedes seguir leyendo mientras se genera.</div>
    </div>`;
  } else {
    if (last && last.status === 'error') {
      html += `<div class="gen-banner error">
        <div class="gen-banner-top">
          <span style="color:#ff9c9c">${svg('alert', 18)}</span>
          <span class="grow"><b>La generación se detuvo con un error.</b> ${esc(last.error || 'Error desconocido')}</span>
          <button class="btn btn-sm" type="button" data-generate>Reintentar</button>
        </div>
        <div class="gen-banner-meta">Se conserva el audio de los capítulos que ya estaban listos; al reintentar se continúa donde se quedó.</div>
      </div>`;
    }
    if (total && done < total) {
      const remaining = total - done;
      html += `<div class="cta-card">
        <div class="cta-icon">${svg('headphones', 22)}</div>
        <div class="cta-text">
          <b>${done === 0 ? 'Genera el audiolibro completo' : `Faltan ${remaining} ${remaining === 1 ? 'capítulo' : 'capítulos'} por narrar`}</b>
          <span>Voz: <b style="color:var(--text)">${esc(voiceName(book.voice_key))}</b> · ${total} ${total === 1 ? 'capítulo' : 'capítulos'}${book.total_chars ? ` · ${Math.round(book.total_chars / 1000)} mil caracteres` : ''}. La narración se crea en tu equipo y puedes seguir leyendo mientras tanto.</span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <button class="btn" type="button" data-change-voice>${svg('palette', 16)} Cambiar voz</button>
          <button class="btn btn-primary" type="button" data-generate>${svg('sparkles', 16)} ${done === 0 ? 'Generar audiolibro' : 'Generar restantes'}</button>
        </div>
      </div>`;
    }
  }
  host.innerHTML = html;
  bookBannerSig = book.id + '|' + (job ? job.id + ':' + job.status + ':' + job.total_chapters : 'nojob') + '|' + (last ? last.status : '');
}

function updateBookJobBanner() {
  if (S.view !== 'book' || !S.content) return;
  const job = activeJobForBook(S.content.id);
  const last = S.jobs.find((j) => j.book_id === S.content.id) || null;
  const sig = S.content.id + '|' + (job ? job.id + ':' + job.status + ':' + job.total_chapters : 'nojob') + '|' + (last ? last.status : '');
  if (sig !== bookBannerSig) renderBookBanners();
}

/* ─────────────────────────── Cabecera del libro ─────────────────────────── */
function renderBook() {
  const root = $('#view-book');
  const b = S.content;
  if (!root || !b) return;
  const chapters = b.chapters || [];
  const total = chapters.length;
  const done = chapters.filter(chapterHasAudio).length;
  const pct = Math.round(Number((b.progress && b.progress.percent) || 0));
  const job = activeJobForBook(b.id);
  let statusChip;
  if (job) {
    statusChip = `<span class="chip chip-teal">${svg('sparkles', 12)} Generando <span data-job-pct="${b.id}">${Math.round(Number(job.percent) || 0)}%</span></span>`;
  } else if (b.all_done) {
    statusChip = `<span class="chip chip-ok">${svg('check', 12)} Audio completo</span>`;
  } else if (b.has_audio) {
    statusChip = `<span class="chip chip-warn">Audio parcial ${done}/${total}</span>`;
  } else {
    statusChip = `<span class="chip chip-muted">Sin audio</span>`;
  }
  const genLabel = b.all_done ? 'Regenerar audio' : (b.has_audio ? 'Generar restantes' : 'Generar audio');

  root.innerHTML = `
    <button class="back-link" type="button" data-view-link="library">${svg('prev', 14)} Volver a la biblioteca</button>
    <div class="book-head">
      <div class="cover">${coverInnerHtml(b)}</div>
      <div class="book-head-info">
        <div class="book-title">${esc(b.title)}</div>
        <div class="book-author">${esc(b.author || 'Anónimo')}${b.language ? ` · <span style="opacity:.72">${esc(String(b.language).toUpperCase())}</span>` : ''}</div>
        <div class="book-meta-row">
          <span class="chip chip-muted">${svg('file', 12)} ${esc(crispSourceLabel(b.source_type))}</span>
          <span class="chip chip-muted">${total} ${total === 1 ? 'capítulo' : 'capítulos'}</span>
          ${b.duration_ms ? `<span class="chip chip-muted">${svg('clock', 12)} ${fmtDur(b.duration_ms)}</span>` : ''}
          ${statusChip}
          <span class="chip chip-muted" title="Voz del audiolibro">${svg('headphones', 12)} ${esc(voiceName(b.voice_key))}</span>
          ${pct > 0 ? `<span class="chip chip-accent">${pct}% escuchado</span>` : ''}
        </div>
        <div class="book-actions">
          <button class="btn btn-primary btn-lg" id="btnPlayBook" type="button" data-play-book>${svg('play', 18)} <span>Reproducir</span></button>
          <button class="btn btn-soft" type="button" data-generate>${svg('sparkles', 16)} ${esc(genLabel)}</button>
          <button class="btn" type="button" data-export>${svg('download', 16)} Exportar</button>
          <div class="menu-wrap">
            <button class="btn" type="button" id="btnBookMenu" aria-haspopup="menu" aria-expanded="false" title="Más acciones" aria-label="Más acciones">${svg('more', 18)}</button>
            <div id="bookMenuPop" class="menu-pop hidden" role="menu">
              <button class="menu-item" type="button" role="menuitem" data-change-voice>${svg('palette', 16)} Cambiar voz</button>
              <button class="menu-item" type="button" role="menuitem" data-edit-meta>${svg('edit', 16)} Editar metadatos y portada</button>
              <button class="menu-item" type="button" role="menuitem" data-chapters-modal>${svg('list', 16)} Editar capítulos</button>
              <button class="menu-item" type="button" role="menuitem" data-pron>${svg('keyboard', 16)} Diccionario de pronunciación</button>
              <div class="menu-sep"></div>
              <button class="menu-item" type="button" role="menuitem" data-generate-force>${svg('refresh', 16)} Regenerar todo el audio</button>
              <button class="menu-item" type="button" role="menuitem" data-reset-progress>${svg('clock', 16)} Reiniciar progreso de escucha</button>
              <div class="menu-sep"></div>
              <button class="menu-item danger" type="button" role="menuitem" data-delete-book>${svg('trash', 16)} Eliminar libro</button>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div id="bookBanners"></div>
    <div class="reader-toolbar" role="toolbar" aria-label="Herramientas de lectura">
      <div class="chapter-picker">
        <select id="chapterSelect" aria-label="Capítulo"></select>
      </div>
      <div class="tool-group">
        <button class="icon-btn tool-btn font-btn" type="button" data-reader="size-" title="Reducir tamaño del texto" aria-label="Reducir tamaño del texto">A−</button>
        <button class="icon-btn tool-btn font-btn" type="button" data-reader="size+" title="Aumentar tamaño del texto" aria-label="Aumentar tamaño del texto">A+</button>
      </div>
      <span class="tool-sep"></span>
      <div class="tool-group">
        <button class="icon-btn tool-btn" type="button" id="toolFont" data-reader="font" title="Tipografía con remates / sin remates" aria-label="Cambiar tipografía">Aa</button>
        <button class="icon-btn tool-btn" type="button" id="toolTheme" data-reader="theme" title="Tema de lectura: papel, sepia o noche" aria-label="Cambiar tema de lectura">${svg('sun', 17)}</button>
        <button class="icon-btn tool-btn" type="button" id="toolScroll" data-reader="scroll" title="Desplazamiento automático" aria-label="Desplazamiento automático">${svg('down', 17)}</button>
        <button class="icon-btn tool-btn" type="button" data-reader="bookmark" title="Añadir marcador en esta posición" aria-label="Añadir marcador">${svg('bookmark', 17)}</button>
      </div>
    </div>
    <div id="readerCard" class="reader-card" data-reader-theme="${esc(S.reader.theme)}">
      <div id="readerInner" class="reader-inner"></div>
    </div>`;
  updateChapterSelect();
  applyReaderPrefs();
  renderBookBanners();
  renderReader();
  updatePlayerUI();
}

/* ─────────────────────────── Lector ─────────────────────────── */
function normForCompare(t) {
  return String(t || '').toLowerCase().replace(/[^0-9a-záéíóúüñçàèìòùâêîôûäëïöü]+/gi, ' ').trim();
}

function sentenceHtml(s) {
  const text = s.text || '';
  const hasTiming = s.start_ms != null && s.end_ms != null;
  if (!hasTiming) return `<span class="sent untimed">${esc(text)}</span>`;
  let inner;
  if (Array.isArray(s.words) && s.words.length) {
    const parts = text.split(/(\s+)/);
    let wi = 0;
    let out = '';
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) { out += part; continue; }
      if (wi < s.words.length) out += `<span class="w" data-w="${wi}">${esc(part)}</span>`;
      else out += esc(part);
      wi++;
    }
    inner = out;
  } else {
    inner = esc(text);
  }
  return `<span class="sent timed" data-sid="${s.sid}" data-s="${s.start_ms}" data-e="${s.end_ms}">${inner}</span>`;
}

function renderReader() {
  const inner = $('#readerInner');
  const b = S.content;
  if (!inner || !b) return;
  const chapters = b.chapters || [];
  let ch = chapters.find((c) => c.idx === S.chapterIdx) || null;
  if (!ch && chapters.length) { ch = chapters[0]; S.chapterIdx = ch.idx; }
  clearHighlightRefs();
  applyReaderPrefs();
  if (!ch) {
    inner.innerHTML = '<div class="reader-empty">Este libro no tiene capítulos.</div>';
    return;
  }
  const hasAudio = chapterHasAudio(ch);
  const voice = voiceByKey(b.voice_key);
  const pos = chapters.findIndex((c) => c.idx === ch.idx);
  const flat = [];

  let html = `<button class="reader-chapter-title clickable" type="button" data-reader-title title="Editar el título de este capítulo">${esc(ch.title)}</button>`;
  const metaBits = [`Capítulo ${pos + 1} de ${chapters.length}`];
  if (hasAudio) metaBits.push(fmtDur(ch.duration_ms) || fmtTime(ch.duration_ms));
  else metaBits.push('Sin audio');
  if (voice) metaBits.push(`${voice.name} · ${voice.engine_label}`);
  html += `<div class="reader-chapter-sub">${metaBits.map((t) => `<span>${esc(t)}</span>`).join('<span style="opacity:.5">·</span>')}</div>`;

  if (ch.heading && ch.heading.text && normForCompare(ch.heading.text) !== normForCompare(ch.title)) {
    const h = ch.heading;
    if (h.start_ms != null && h.end_ms != null) {
      flat.push({ sid: h.sid, start: h.start_ms, end: h.end_ms, words: null });
      html += `<p class="reader-para" style="font-weight:700;text-indent:0;margin-bottom:.7em"><span class="sent timed" data-sid="${h.sid}" data-s="${h.start_ms}" data-e="${h.end_ms}">${esc(h.text)}</span></p>`;
    } else {
      html += `<p class="reader-para" style="font-weight:700;text-indent:0;margin-bottom:.7em">${esc(h.text)}</p>`;
    }
  }

  let anyText = false;
  for (const para of ch.paragraphs || []) {
    const sents = para.sentences || [];
    if (!sents.length) continue;
    anyText = true;
    const firstText = String(sents[0].text || '').trim();
    const dialogue = /^[—–\-«"“]/.test(firstText);
    html += `<p class="reader-para ${dialogue ? 'dialogue' : ''}">${sents.map(sentenceHtml).join(' ')}</p>`;
    for (const s of sents) {
      if (s.start_ms != null && s.end_ms != null) {
        flat.push({ sid: s.sid, start: s.start_ms, end: s.end_ms, words: (Array.isArray(s.words) && s.words.length) ? s.words : null });
      }
    }
  }
  if (!anyText) html += '<div class="reader-empty">Este capítulo no tiene texto para mostrar.</div>';
  flat.sort((x, y) => x.start - y.start);
  S.flat = flat;

  const prev = chapters[pos - 1] || null;
  const next = chapters[pos + 1] || null;
  const shortTitle = (t) => {
    const s = String(t || '');
    return s.length > 26 ? s.slice(0, 26).trim() + '…' : s;
  };
  if (prev || next) {
    html += `<div class="reader-footnote">
      <span>${anyText ? `${flat.length} ${flat.length === 1 ? 'frase' : 'frases'} · ` : ''}Fin del capítulo</span>
      <span style="display:flex;gap:8px;flex-wrap:wrap">
        ${prev ? `<button class="btn btn-sm" type="button" data-goto-chapter="${prev.idx}" title="${esc(prev.title)}">${svg('prev', 14)} ${esc(shortTitle(prev.title))}</button>` : ''}
        ${next ? `<button class="btn btn-sm" type="button" data-goto-chapter="${next.idx}" title="${esc(next.title)}">${esc(shortTitle(next.title))} ${svg('next', 14)}</button>` : ''}
      </span>
    </div>`;
  }
  inner.innerHTML = html;
  updateHighlightForPosition();
}

function applyReaderPrefs() {
  const card = $('#readerCard');
  const inner = $('#readerInner');
  const r = S.reader;
  if (card) {
    card.setAttribute('data-reader-theme', r.theme);
    card.style.setProperty('--reader-size', r.size + 'px');
    const lh = Math.round(r.size * (r.font === 'sans' ? 1.64 : 1.8) * 10) / 10;
    card.style.setProperty('--reader-lh', lh + 'px');
  }
  if (inner) inner.classList.toggle('font-sans', r.font === 'sans');
  const btnFont = $('#toolFont');
  if (btnFont) {
    btnFont.classList.toggle('active', r.font === 'sans');
    btnFont.title = r.font === 'sans' ? 'Tipografía sin remates · pulsa para volver a la clásica' : 'Tipografía clásica con remates · pulsa para cambiar a sans serif';
  }
  const btnTheme = $('#toolTheme');
  if (btnTheme) {
    btnTheme.classList.toggle('active', r.theme !== 'paper');
    btnTheme.title = `Tema de lectura: ${THEME_LABELS[r.theme] || r.theme} · pulsa para cambiar`;
    btnTheme.innerHTML = svg(r.theme === 'dark' ? 'moon' : 'sun', 17);
  }
  const btnScroll = $('#toolScroll');
  if (btnScroll) {
    btnScroll.classList.toggle('active', !!r.autoScroll);
    btnScroll.title = r.autoScroll ? 'Desplazamiento automático activado' : 'Desplazamiento automático desactivado';
  }
}

function updateChapterSelect() {
  const sel = $('#chapterSelect');
  if (!sel || !S.content) return;
  const chapters = S.content.chapters || [];
  sel.innerHTML = chapters.map((c, i) => {
    const done = chapterHasAudio(c);
    const label = `${i + 1}. ${c.title}${done ? ' · ' + fmtTime(c.duration_ms) : ' · sin audio'}`;
    return `<option value="${c.idx}">${esc(label)}</option>`;
  }).join('');
  if (chapters.some((c) => c.idx === S.chapterIdx)) sel.value = String(S.chapterIdx);
}

function selectReaderChapter(idx, opts = {}) {
  const b = S.content;
  if (!b) return;
  const ch = chapterByIndex(idx);
  if (!ch) return;
  const wasPlaying = !!S.player.playing;
  const keepPlaying = (opts.autoplay != null ? !!opts.autoplay : false) || (wasPlaying && S.player.bookId === b.id);
  S.chapterIdx = idx;
  clearHighlightRefs();
  updateChapterSelect();
  renderReader();
  const card = $('#readerCard');
  if (card) {
    const y = window.scrollY + card.getBoundingClientRect().top - 126;
    try { window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' }); } catch (_) { window.scrollTo(0, Math.max(0, y)); }
  }
  if (S.player.bookId === b.id) {
    if (chapterHasAudio(ch)) {
      const sameLoaded = S.player.chapterIdx === idx && S.player.loadedUrl === ch.audio_url && audioEl && audioEl.getAttribute('src');
      if (sameLoaded) {
        if (opts.startMs != null) seekTo((opts.startMs || 0) / 1000, keepPlaying);
        else if (keepPlaying && !wasPlaying) safePlay();
        updatePlayerUI();
      } else {
        loadChapterAudio(idx, { startMs: opts.startMs != null ? opts.startMs : 0, autoplay: keepPlaying });
      }
    } else {
      if (wasPlaying && audioEl) { try { audioEl.pause(); } catch (_) {} }
      primePlayerForBook(b, idx, 0);
      if (keepPlaying) toast('Este capítulo aún no tiene audio', 'info');
    }
  }
  updateHighlightForPosition();
}

function seekToSentence(chapterIdx, ms) {
  const b = S.content;
  if (!b) return;
  const ch = chapterByIndex(chapterIdx);
  if (!ch || !chapterHasAudio(ch)) { toast('Este capítulo aún no tiene audio', 'info'); return; }
  if (S.player.bookId !== b.id) S.player.bookId = b.id;
  const sameLoaded = S.player.chapterIdx === chapterIdx && S.player.loadedUrl === ch.audio_url && audioEl && audioEl.getAttribute('src');
  if (sameLoaded) seekTo(Math.max(0, ms / 1000), true);
  else loadChapterAudio(chapterIdx, { startMs: Math.max(0, ms), autoplay: true });
}

function handleReaderTool(action) {
  const r = S.reader;
  if (action === 'size-') {
    r.size = Math.max(15, r.size - 1); saveReaderPrefs(); applyReaderPrefs();
  } else if (action === 'size+') {
    r.size = Math.min(34, r.size + 1); saveReaderPrefs(); applyReaderPrefs();
  } else if (action === 'font') {
    r.font = r.font === 'sans' ? 'serif' : 'sans'; saveReaderPrefs(); applyReaderPrefs();
  } else if (action === 'theme') {
    const i = READER_THEMES.indexOf(r.theme);
    r.theme = READER_THEMES[(i + 1) % READER_THEMES.length];
    saveReaderPrefs(); applyReaderPrefs();
    toast(`Tema de lectura: ${THEME_LABELS[r.theme] || r.theme}`, 'info', 1500);
  } else if (action === 'scroll') {
    r.autoScroll = !r.autoScroll; saveReaderPrefs(); applyReaderPrefs();
    toast(r.autoScroll ? 'Desplazamiento automático activado' : 'Desplazamiento automático desactivado', 'info', 1700);
  } else if (action === 'bookmark') {
    addBookmarkAt();
  }
}

/* ─────────────────────────── Menú del libro ─────────────────────────── */
function closeMenu() {
  const pop = $('#bookMenuPop');
  if (pop) pop.classList.add('hidden');
  const btn = $('#btnBookMenu');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

function toggleBookMenu() {
  const pop = $('#bookMenuPop');
  if (!pop) return;
  const willShow = pop.classList.contains('hidden');
  pop.classList.toggle('hidden', !willShow);
  const btn = $('#btnBookMenu');
  if (btn) btn.setAttribute('aria-expanded', willShow ? 'true' : 'false');
}

/* ─────────────────────────── Generación de audio ─────────────────────────── */
async function startGeneration(opts = {}) {
  const b = S.content;
  if (!b) return;
  const force = !!opts.force;
  if (activeJobForBook(b.id)) {
    toast('Ya hay una generación en curso para este libro', 'info');
    return;
  }
  if (force) {
    const ok = await confirmDialog({
      title: 'Regenerar todo el audio',
      message: `Se borrará el audio actual de <b>${esc(b.title)}</b> con la voz <b>${esc(voiceName(b.voice_key))}</b> y se generará de nuevo desde el primer capítulo. El texto, la portada, los metadatos y los marcadores no cambian.<br><br>Según la longitud y tu equipo puede tardar varios minutos. ¿Continuar?`,
      confirmText: 'Regenerar todo',
      danger: true,
    });
    if (!ok) return;
  }
  try {
    const res = await api(`/api/books/${b.id}/synthesize`, { method: 'POST', body: { voice_key: b.voice_key, force } });
    const job = res.job;
    S.jobs = [job, ...S.jobs.filter((j) => j.id !== job.id)];
    syncBookInList({ id: b.id, active_job: job });
    ensureJobPolling();
    toast(job.status === 'queued' ? 'Generación en cola' : `Generando audio con ${voiceName(b.voice_key)}`, 'success', 2800);
    await refreshContent({ silent: true });
    await loadLibrary({ silent: true });
    updateJobsUI();
  } catch (e) {
    toast(e.message || 'No se pudo iniciar la generación', 'error', 4800);
    await refreshJobs();
    ensureJobPolling();
  }
}

function handleGenerateClick() {
  const b = S.content;
  if (!b) return;
  if (b.has_audio && b.all_done) startGeneration({ force: true });
  else startGeneration();
}

async function cancelJob(jobId) {
  const ok = await confirmDialog({
    title: 'Cancelar la generación',
    message: 'La narración se detendrá en la próxima frase. El audio de los capítulos ya terminados se conserva y podrás reanudar más tarde con la misma voz.',
    confirmText: 'Cancelar generación',
    cancelText: 'Seguir generando',
    danger: true,
  });
  if (!ok) return;
  try {
    const res = await api(`/api/jobs/${jobId}/cancel`, { method: 'POST' });
    if (res && res.job) S.jobs = S.jobs.map((j) => (j.id === jobId ? res.job : j));
    toast('Cancelando la generación…', 'info', 2000);
    setTimeout(pollJobs, 450);
    setTimeout(pollJobs, 1500);
  } catch (e) {
    toast(e.message || 'No se pudo cancelar la generación', 'error');
  }
}

/* ─────────────────────────── Vistas previas de voz ─────────────────────────── */
function stopVoicePreview() {
  if (S.previewAudio) { try { S.previewAudio.pause(); } catch (_) {} }
  S.previewAudio = null;
  S.previewKey = null;
  $$('[data-preview-voice]').forEach((el) => {
    el.classList.remove('playing');
    el.innerHTML = svg('play', 18);
  });
}

async function playVoicePreview(key, btn) {
  if (S.previewKey === key && S.previewAudio) { stopVoicePreview(); return; }
  stopVoicePreview();
  S.previewKey = key;
  const url = `/api/voices/${encodeURIComponent(key)}/preview?t=${Date.now()}`;
  const a = new Audio(url);
  S.previewAudio = a;
  const reset = () => {
    if (S.previewKey === key) {
      S.previewKey = null;
      S.previewAudio = null;
      if (btn && btn.isConnected) { btn.classList.remove('playing'); btn.innerHTML = svg('play', 18); }
    }
  };
  if (btn) {
    btn.classList.add('playing');
    btn.innerHTML = '<span class="spinner" style="width:14px;height:14px;border-width:2px"></span>';
    a.addEventListener('playing', () => {
      if (S.previewKey === key && btn.isConnected) btn.innerHTML = svg('pause', 16);
    });
  }
  a.addEventListener('ended', reset);
  a.addEventListener('error', () => {
    reset();
    if (S.previewKey === key || S.previewKey === null) toast('No se pudo reproducir la vista previa', 'error');
  });
  try {
    await a.play();
  } catch (e) {
    reset();
    toast('No se pudo reproducir la vista previa', 'error');
  }
}

/* ─────────────────────────── Selector de voz ─────────────────────────── */
function openVoicePickerModal({ selected = '', title = 'Elegir voz', subtitle = '', onSelect = null } = {}) {
  const list = S.voices || [];
  const options = list.map((v) => {
    const isSel = v.key === selected;
    const initial = String(v.name || '?').trim().charAt(0).toUpperCase();
    return `<div class="voice-option ${isSel ? 'selected' : ''}" role="radio" aria-checked="${isSel}" tabindex="0" data-pick-voice="${esc(v.key)}">
      <span class="voice-avatar ${v.gender === 'Femenina' ? 'f' : ''}">${esc(initial)}</span>
      <span class="voice-option-info">
        <span class="voice-name" style="display:block">${esc(v.name)} <span class="faint" style="font-weight:600;font-size:12px">· ${esc(v.engine_label)}</span></span>
        <span class="voice-sub" style="display:block">${esc(v.gender)} · ${esc(v.locale)} · ${esc(v.quality)}</span>
        <span class="voice-desc" style="display:block;margin-top:3px">${esc(v.description || '')}</span>
      </span>
      <button class="icon-btn" type="button" data-preview-voice="${esc(v.key)}" title="Escuchar vista previa" aria-label="Escuchar vista previa de ${esc(v.name)}">${svg('play', 18)}</button>
      <span class="radio-dot"></span>
    </div>`;
  }).join('');
  const m = openModal(`<div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="modal-head"><div class="modal-title">${esc(title)}</div><button class="icon-btn" data-x type="button" aria-label="Cerrar">${svg('x', 20)}</button></div>
    <div class="modal-body">
      ${subtitle ? `<div class="hint" style="font-size:13px">${subtitle}</div>` : ''}
      <div style="display:flex;flex-direction:column;gap:8px" id="voicePickerList">${options || '<div class="hint">No hay voces disponibles.</div>'}</div>
      <div class="hint">Pulsa el botón de reproducir para escuchar una frase de ejemplo. La vista previa se genera una sola vez y se guarda en caché.</div>
    </div>
    <div class="modal-foot"><button class="btn" data-x type="button">Cancelar</button></div>
  </div>`, { onClose: () => { stopVoicePreview(); } });
  const choose = (key, el) => {
    stopVoicePreview();
    m.close();
    if (typeof onSelect === 'function') onSelect(key);
  };
  const listEl = $('#voicePickerList', m.el);
  listEl.addEventListener('click', (e) => {
    const prev = e.target.closest('[data-preview-voice]');
    if (prev) { e.stopPropagation(); playVoicePreview(prev.dataset.previewVoice, prev); return; }
    const opt = e.target.closest('[data-pick-voice]');
    if (opt) choose(opt.dataset.pickVoice, opt);
  });
  listEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const opt = e.target.closest('[data-pick-voice]');
    if (!opt || e.target.closest('[data-preview-voice]')) return;
    e.preventDefault();
    choose(opt.dataset.pickVoice, opt);
  });
}

function openVoicePicker() {
  const b = S.content;
  if (!b) return;
  if (activeJobForBook(b.id)) { toast('Espera a que termine la generación o cancélala antes de cambiar de voz', 'info'); return; }
  openVoicePickerModal({
    selected: b.voice_key,
    title: 'Cambiar voz',
    subtitle: `Voz para <b>${esc(b.title)}</b>. Cada voz guarda su propio audio: puedes volver a la anterior sin perderlo.`,
    onSelect: (key) => applyBookVoice(key),
  });
}

async function applyBookVoice(key) {
  const b = S.content;
  if (!b || !key || key === b.voice_key) return;
  if (b.has_audio) {
    const ok = await confirmDialog({
      title: 'Cambiar la voz del libro',
      message: `El libro pasará a usar <b>${esc(voiceName(key))}</b>. El audio ya generado con <b>${esc(voiceName(b.voice_key))}</b> se conserva en disco y puedes recuperarlo volviendo a esa voz.<br><br>Tendrás que generar el audio con la nueva voz para escucharlo. ¿Continuar?`,
      confirmText: 'Cambiar voz',
    });
    if (!ok) return;
  }
  try {
    try { flushProgress(); } catch (_) {}
    await api(`/api/books/${b.id}`, { method: 'PATCH', body: { voice_key: key } });
    stopAudio();
    S.player.bookId = null;
    S.player.loadedUrl = '';
    S.player.durationMs = 0;
    S.player.currentMs = 0;
    toast(`Voz cambiada a ${voiceName(key)}`, 'success', 3000);
    await refreshContent({ silent: true });
    await loadLibrary({ silent: true });
    updatePlayerUI();
  } catch (e) {
    toast(e.message || 'No se pudo cambiar la voz', 'error', 4500);
  }
}

/* ─────────────────────────── Exportación ─────────────────────────── */
function filenameFromDisposition(cd, fallback) {
  if (!cd) return fallback;
  let m = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(cd);
  if (m) {
    try { return decodeURIComponent(m[1].trim().replace(/^"|"$/g, '')); } catch (_) {}
  }
  m = /filename\s*=\s*"([^"]+)"/i.exec(cd) || /filename\s*=\s*([^;]+)/i.exec(cd);
  if (m) return m[1].trim();
  return fallback;
}

function openExportModal() {
  const b = S.content;
  if (!b) return;
  const ready = !!b.all_done;
  const total = (b.chapters || []).length;
  const done = (b.chapters || []).filter(chapterHasAudio).length;
  const formats = [
    ['m4b', 'M4B', 'Un solo archivo AAC con capítulos, portada y etiquetas de título y autor. Ideal para iPhone, iPad, Apple Books y reproductores compatibles.'],
    ['mp3', 'MP3 ZIP', 'Un MP3 por capítulo dentro de un ZIP, con etiquetas ID3 (título, autor, álbum y número de pista). Compatible con cualquier reproductor.'],
    ['opus', 'OPUS', 'Un solo archivo OGG/Opus con capítulos y etiquetas. Máxima compresión con muy buena calidad.'],
    ['srt', 'SRT', 'Subtítulos con marcas de tiempo por frase, sincronizados con el audio.'],
    ['vtt', 'VTT', 'Subtítulos WebVTT para navegadores y reproductores web.'],
    ['json', 'JSON', 'Texto completo con tiempos por frase y por palabra, ideal para karaoke o aplicaciones propias.'],
  ];
  const rows = formats.map(([fmt, label, desc]) => `<div class="export-option">
    <div class="export-icon">${esc(label)}</div>
    <div class="export-text"><b>${esc(label === 'MP3 ZIP' ? 'MP3 por capítulos (ZIP)' : label === 'OPUS' ? 'OGG / Opus' : label === 'JSON' ? 'Sincronización JSON' : label)}</b><span>${esc(desc)}</span></div>
    <button class="btn btn-sm btn-soft" type="button" data-export-fmt="${fmt}" ${ready ? '' : 'disabled'}>${svg('download', 15)} Descargar</button>
  </div>`).join('');
  const m = openModal(`<div class="modal wide" role="dialog" aria-modal="true" aria-label="Exportar audiolibro">
    <div class="modal-head"><div class="modal-title">Exportar «${esc(b.title)}»</div><button class="icon-btn" data-x type="button" aria-label="Cerrar">${svg('x', 20)}</button></div>
    <div class="modal-body">
      <div class="alert teal">${b.author ? `Autor: <b>${esc(b.author)}</b> · ` : ''}Voz: <b>${esc(voiceName(b.voice_key))}</b> · ${done}/${total} capítulos. Las exportaciones llevan el título y el autor en el nombre del archivo y en sus metadatos.</div>
      ${ready ? '' : `<div class="alert">Para exportar hace falta el audio de todos los capítulos (${done}/${total} listos). Genera los capítulos restantes y vuelve a intentarlo.</div>`}
      <div style="display:flex;flex-direction:column;gap:9px">${rows}</div>
      <div class="hint">La exportación se prepara en tu equipo y puede tardar unos segundos según la duración del libro. Los archivos se descargan directamente a tu dispositivo.</div>
    </div>
    <div class="modal-foot">
      ${ready ? '' : `<button class="btn btn-soft" type="button" data-export-generate>${svg('sparkles', 16)} Generar restantes</button>`}
      <button class="btn" data-x type="button">Cerrar</button>
    </div>
  </div>`);
  m.el.addEventListener('click', (e) => {
    const gen = e.target.closest('[data-export-generate]');
    if (gen) { m.close(); startGeneration(); return; }
    const btn = e.target.closest('[data-export-fmt]');
    if (btn && !btn.disabled) downloadExport(btn.dataset.exportFmt, btn);
  });
}

async function downloadExport(fmt, btn) {
  const b = S.content;
  if (!b) return;
  const prev = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner" style="width:14px;height:14px;border-width:2px"></span> Preparando…'; }
  try {
    const url = `/api/books/${b.id}/export/${fmt}?voice=${encodeURIComponent(b.voice_key)}`;
    let res;
    try {
      res = await fetch(url);
    } catch (_) {
      throw new Error('Sin conexión con el servidor');
    }
    if (!res.ok) {
      let msg = `Error ${res.status}`;
      try {
        const j = await res.json();
        if (j && j.detail) msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail);
      } catch (_) {}
      throw new Error(msg);
    }
    const blob = await res.blob();
    const ext = fmt === 'mp3' ? 'zip' : fmt;
    const fallback = `${b.title}${b.author ? ' - ' + b.author : ''}.${ext}`;
    const filename = filenameFromDisposition(res.headers.get('content-disposition'), fallback);
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 60000);
    toast(`Descarga iniciada: ${filename}`, 'success', 3800);
  } catch (e) {
    toast(e.message || 'No se pudo exportar el libro', 'error', 5600);
  } finally {
    if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = prev; }
  }
}

async function structureChanged(message) {
  await refreshJobs();
  await loadLibrary({ silent: true });
  await refreshContent({ silent: true });
  ensureJobPolling();
  if (message) toast(message, 'info', 4600);
}

/* ─────────────────────────── Metadatos y portada ─────────────────────────── */
function openMetadataModal() {
  const b = S.content;
  if (!b) return;
  const langs = [['es', 'Español'], ['en', 'Inglés'], ['fr', 'Francés'], ['pt', 'Portugués'], ['de', 'Alemán'], ['it', 'Italiano'], ['ca', 'Catalán'], ['gl', 'Gallego']];
  const curLang = String(b.language || 'es');
  const langOptions = langs.map(([v, l]) => `<option value="${v}" ${v === curLang ? 'selected' : ''}>${l}</option>`).join('');
  const m = openModal(`<div class="modal" role="dialog" aria-modal="true" aria-label="Editar metadatos">
    <div class="modal-head"><div class="modal-title">Editar metadatos y portada</div><button class="icon-btn" data-x type="button" aria-label="Cerrar">${svg('x', 20)}</button></div>
    <div class="modal-body">
      <div class="cover-edit-row">
        <div class="cover" id="metaCover">${coverInnerHtml(b)}</div>
        <div style="flex:1 1 180px;min-width:0">
          <div class="label" style="margin-bottom:6px">Portada</div>
          <input id="metaCoverFile" type="file" accept="image/*" class="input" style="padding:8px;min-height:42px;font-size:13px">
          <div class="hint" style="margin-top:6px">JPG, PNG o WebP (máx. 15 MB). Se adapta a proporción de libro. Si no eliges archivo se conserva la portada actual.</div>
        </div>
      </div>
      <div class="form-row">
        <label class="label" for="metaTitle">Título</label>
        <input id="metaTitle" class="input" type="text" maxlength="300" value="${esc(b.title)}" autocomplete="off">
      </div>
      <div class="form-row">
        <label class="label" for="metaAuthor">Autor</label>
        <input id="metaAuthor" class="input" type="text" maxlength="200" value="${esc(b.author || '')}" placeholder="Anónimo" autocomplete="off">
        <div class="hint">El título y el autor se usan en el nombre de las exportaciones y en sus etiquetas.</div>
      </div>
      <div class="form-row">
        <label class="label" for="metaLang">Idioma</label>
        <select id="metaLang" class="select">${langOptions}</select>
      </div>
      <div class="form-row">
        <label class="label" for="metaDesc">Descripción o sinopsis (opcional)</label>
        <textarea id="metaDesc" class="textarea" maxlength="2000" style="font-family:inherit;font-size:14px;min-height:86px" placeholder="Una breve sinopsis…">${esc(b.description || '')}</textarea>
      </div>
    </div>
    <div class="modal-foot">
      <button class="btn" data-x type="button">Cancelar</button>
      <button class="btn btn-primary" id="metaSave" type="button">${svg('check', 16)} Guardar cambios</button>
    </div>
  </div>`);
  const fileInput = $('#metaCoverFile', m.el);
  const coverBox = $('#metaCover', m.el);
  fileInput.addEventListener('change', () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    if (!/^image\//.test(f.type || '')) { toast('Elige un archivo de imagen', 'error'); fileInput.value = ''; return; }
    const reader = new FileReader();
    reader.onload = () => {
      let img = coverBox.querySelector('img');
      if (!img) { img = document.createElement('img'); img.alt = ''; coverBox.appendChild(img); }
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(f);
  });
  const saveBtn = $('#metaSave', m.el);
  saveBtn.addEventListener('click', async () => {
    const title = ($('#metaTitle', m.el).value || '').trim();
    if (!title) { toast('El título no puede estar vacío', 'error'); $('#metaTitle', m.el).focus(); return; }
    const payload = {
      title,
      author: ($('#metaAuthor', m.el).value || '').trim(),
      language: $('#metaLang', m.el).value || 'es',
      description: ($('#metaDesc', m.el).value || '').trim(),
    };
    saveBtn.disabled = true;
    saveBtn.innerHTML = '<span class="spinner" style="width:15px;height:15px;border-width:2px"></span> Guardando…';
    try {
      await api(`/api/books/${b.id}`, { method: 'PATCH', body: payload });
      const f = fileInput.files && fileInput.files[0];
      if (f) {
        const fd = new FormData();
        fd.append('file', f, f.name);
        await api(`/api/books/${b.id}/cover`, { method: 'POST', body: fd });
      }
      m.close();
      toast('Metadatos guardados', 'success');
      S.player.coverFor = null;
      await refreshContent({ silent: true });
      await loadLibrary({ silent: true });
    } catch (e) {
      toast(e.message || 'No se pudieron guardar los cambios', 'error', 4800);
      saveBtn.disabled = false;
      saveBtn.innerHTML = `${svg('check', 16)} Guardar cambios`;
    }
  });
  setTimeout(() => { try { $('#metaTitle', m.el).focus(); } catch (_) {} }, 60);
}

/* ─────────────────────────── Editar capítulos ─────────────────────────── */
function chapterTextSentences(ch) {
  const out = [];
  for (const para of (ch && ch.paragraphs) || []) {
    for (const s of para.sentences || []) out.push(s);
  }
  return out;
}

function openChaptersModal() {
  const b = S.content;
  if (!b) return;
  const chapters = b.chapters || [];
  const busy = !!activeJobForBook(b.id);
  const rows = chapters.map((c, i) => {
    const sents = chapterTextSentences(c);
    const hasAudio = chapterHasAudio(c);
    const splitOpts = sents.slice(1).map((s) => {
      const t = String(s.text || '');
      return `<option value="${s.sid}">${esc(t.length > 70 ? t.slice(0, 70).trim() + '…' : t)}</option>`;
    }).join('');
    return `<div class="chapter-edit-item">
      <span class="chapter-edit-num">${i + 1}</span>
      <input class="input" type="text" maxlength="200" value="${esc(c.title)}" data-ch-title="${c.idx}" aria-label="Título del capítulo ${i + 1}" ${busy ? 'disabled' : ''}>
      <span class="chip ${hasAudio ? 'chip-ok' : 'chip-muted'}">${hasAudio ? fmtTime(c.duration_ms) : 'Sin audio'}</span>
      ${i < chapters.length - 1 ? `<button class="btn btn-sm" type="button" data-merge-chapter="${c.idx}" title="Fusionar con el capítulo ${i + 2}" ${busy ? 'disabled' : ''}>${svg('merge', 14)} Fusionar</button>` : ''}
      ${sents.length > 1 ? `<div class="chapter-edit-extra">
        <select class="select" data-split-sid="${c.idx}" aria-label="Frases que pasarán al nuevo capítulo" ${busy ? 'disabled' : ''}>${splitOpts}</select>
        <button class="btn btn-sm" type="button" data-split-chapter="${c.idx}" ${busy ? 'disabled' : ''}>Dividir aquí</button>
      </div>` : ''}
    </div>`;
  }).join('');
  const m = openModal(`<div class="modal wide" role="dialog" aria-modal="true" aria-label="Editar capítulos">
    <div class="modal-head"><div class="modal-title">Editar capítulos</div><button class="icon-btn" data-x type="button" aria-label="Cerrar">${svg('x', 20)}</button></div>
    <div class="modal-body">
      ${busy ? `<div class="alert">Hay una generación en curso. Espera a que termine o cancélala para poder editar los capítulos.</div>` : ''}
      <div class="alert">Renombrar cambia la etiqueta del capítulo; si tiene un encabezado narrado se borrará el audio de ese capítulo para regenerarlo. <b>Fusionar o dividir elimina todo el audio del libro y reinicia el progreso de escucha.</b></div>
      <div style="display:flex;flex-direction:column;gap:8px">${rows || '<div class="reader-empty">Este libro no tiene capítulos.</div>'}</div>
      <div class="hint">Para dividir, elige la frase a partir de la cual empezará el capítulo nuevo. Para fusionar, se unirá el capítulo con el siguiente.</div>
    </div>
    <div class="modal-foot">
      <button class="btn" data-x type="button">Cerrar</button>
      <button class="btn btn-primary" id="chaptersSave" type="button" ${busy ? 'disabled' : ''}>${svg('check', 16)} Guardar títulos</button>
    </div>
  </div>`);

  m.el.addEventListener('click', async (e) => {
    const mergeBtn = e.target.closest('[data-merge-chapter]');
    if (mergeBtn) {
      if (busy) return;
      const idx = Number(mergeBtn.dataset.mergeChapter);
      const pos = chapters.findIndex((c) => c.idx === idx);
      const cur = chapters[pos], nxt = chapters[pos + 1];
      if (!cur || !nxt) return;
      const ok = await confirmDialog({
        title: 'Fusionar capítulos',
        message: `Se unirán <b>${esc(cur.title)}</b> y <b>${esc(nxt.title)}</b> en un solo capítulo. Se borrará <b>todo el audio generado del libro</b> (de todas las voces) y el progreso volverá al principio. Tendrás que generar el audio de nuevo.<br><br>¿Continuar?`,
        confirmText: 'Fusionar capítulos',
        danger: true,
      });
      if (!ok) return;
      try {
        await api(`/api/books/${b.id}/chapters/${idx}/merge`, { method: 'POST' });
        m.close();
        await structureChanged('Capítulos fusionados. Vuelve a generar el audio del libro.');
      } catch (err) {
        toast(err.message || 'No se pudieron fusionar los capítulos', 'error', 4600);
      }
      return;
    }
    const splitBtn = e.target.closest('[data-split-chapter]');
    if (splitBtn) {
      if (busy) return;
      const idx = Number(splitBtn.dataset.splitChapter);
      const cur = chapters.find((c) => c.idx === idx);
      const sel = m.el.querySelector(`[data-split-sid="${idx}"]`);
      const sid = sel ? Number(sel.value) : -1;
      if (!cur || !(sid >= 0)) { toast('Elige la frase donde dividir el capítulo', 'error'); return; }
      const ok = await confirmDialog({
        title: 'Dividir capítulo',
        message: `El capítulo <b>${esc(cur.title)}</b> se dividirá en dos a partir de la frase seleccionada. Se borrará <b>todo el audio generado del libro</b> (de todas las voces) y el progreso volverá al principio.<br><br>¿Continuar?`,
        confirmText: 'Dividir capítulo',
        danger: true,
      });
      if (!ok) return;
      try {
        await api(`/api/books/${b.id}/chapters/${idx}/split`, { method: 'POST', body: { sid } });
        m.close();
        await structureChanged('Capítulo dividido. Vuelve a generar el audio del libro.');
      } catch (err) {
        toast(err.message || 'No se pudo dividir el capítulo', 'error', 4600);
      }
    }
  });

  const saveBtn = $('#chaptersSave', m.el);
  if (saveBtn) saveBtn.addEventListener('click', async () => {
    if (busy) { toast('Espera a que termine la generación para editar los capítulos', 'info'); return; }
    const changes = [];
    for (const inp of $$('[data-ch-title]', m.el)) {
      const idx = Number(inp.dataset.chTitle);
      const ch = chapterByIndex(idx);
      const val = (inp.value || '').trim();
      if (!val) { toast('El título de un capítulo no puede estar vacío', 'error'); inp.focus(); return; }
      if (!ch || val === ch.title) continue;
      changes.push({ idx, title: val, hadHeading: !!(ch.heading && ch.heading.text) });
    }
    if (!changes.length) { toast('No has cambiado ningún título', 'info', 1900); m.close(); return; }
    if (changes.some((c) => c.hadHeading)) {
      const ok = await confirmDialog({
        title: 'Guardar títulos',
        message: 'Algunos capítulos renombrados tienen un encabezado narrado: se borrará el audio de esos capítulos para que lo regeneres con el nuevo título. El resto del audio se conserva.<br><br>¿Guardar los cambios?',
        confirmText: 'Guardar títulos',
      });
      if (!ok) return;
    }
    saveBtn.disabled = true;
    saveBtn.innerHTML = '<span class="spinner" style="width:15px;height:15px;border-width:2px"></span> Guardando…';
    try {
      for (const ch of changes) {
        await api(`/api/books/${b.id}/chapters/${ch.idx}`, { method: 'PATCH', body: { title: ch.title } });
      }
      m.close();
      await refreshJobs();
      await loadLibrary({ silent: true });
      await refreshContent({ silent: true });
      toast(changes.length === 1 ? 'Título del capítulo guardado' : `${changes.length} títulos guardados`, 'success');
    } catch (err) {
      toast(err.message || 'No se pudieron guardar los títulos', 'error', 4800);
      saveBtn.disabled = false;
      saveBtn.innerHTML = `${svg('check', 16)} Guardar títulos`;
    }
  });
}

/* ─────────────────────────── Pronunciación del libro ─────────────────────────── */
function openBookPronModal() {
  const b = S.content;
  if (!b) return;
  const rows = (b.replacements || []).map((r) => ({ from: r.from || '', to: r.to || '' }));
  if (!rows.length) rows.push({ from: '', to: '' });
  const m = openModal(`<div class="modal wide" role="dialog" aria-modal="true" aria-label="Diccionario de pronunciación">
    <div class="modal-head"><div class="modal-title">Diccionario de pronunciación</div><button class="icon-btn" data-x type="button" aria-label="Cerrar">${svg('x', 20)}</button></div>
    <div class="modal-body">
      <div class="alert">Cambia cómo se narran palabras o expresiones (siglas, nombres propios, extranjerismos…). Solo afecta a la voz: el texto que lees no cambia. Si dejas la segunda casilla vacía, la palabra se omite al narrar. <b>Si el libro ya tiene audio, vuelve a generarlo para aplicar los cambios.</b></div>
      <div id="pronRows" style="display:flex;flex-direction:column;gap:8px"></div>
      <div><button class="btn btn-sm" id="pronAdd" type="button">${svg('plus', 15)} Añadir regla</button></div>
      <div class="hint">Estas reglas solo se aplican a este libro. Las reglas globales se configuran en Ajustes → Pronunciación global.</div>
    </div>
    <div class="modal-foot">
      <button class="btn" data-x type="button">Cancelar</button>
      <button class="btn btn-primary" id="pronSave" type="button">${svg('check', 16)} Guardar reglas</button>
    </div>
  </div>`);
  const rowsEl = $('#pronRows', m.el);
  const renderRows = () => {
    rowsEl.innerHTML = rows.length ? rows.map((r, i) => `<div class="chapter-edit-item" style="flex-wrap:nowrap">
      <input class="input" type="text" maxlength="80" placeholder="Texto original (ej.: Samsa)" value="${esc(r.from)}" data-pron-from="${i}" aria-label="Texto original">
      <span class="faint">→</span>
      <input class="input" type="text" maxlength="120" placeholder="Se narra como (ej.: Samsa)" value="${esc(r.to)}" data-pron-to="${i}" aria-label="Se narra como">
      <button class="icon-btn" type="button" data-pron-del="${i}" title="Eliminar regla" aria-label="Eliminar regla">${svg('trash', 16)}</button>
    </div>`).join('') : '<div class="hint">Sin reglas. Añade una si alguna palabra se pronuncia mal.</div>';
  };
  renderRows();
  rowsEl.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.pronFrom != null) rows[Number(t.dataset.pronFrom)].from = t.value;
    else if (t.dataset.pronTo != null) rows[Number(t.dataset.pronTo)].to = t.value;
  });
  rowsEl.addEventListener('click', (e) => {
    const del = e.target.closest('[data-pron-del]');
    if (!del) return;
    rows.splice(Number(del.dataset.pronDel), 1);
    if (!rows.length) rows.push({ from: '', to: '' });
    renderRows();
  });
  const addBtn = $('#pronAdd', m.el);
  addBtn.addEventListener('click', () => {
    rows.push({ from: '', to: '' });
    renderRows();
    const inputs = rowsEl.querySelectorAll('[data-pron-from]');
    const last = inputs[inputs.length - 1];
    if (last) last.focus();
  });
  const saveBtn = $('#pronSave', m.el);
  saveBtn.addEventListener('click', async () => {
    const cleaned = rows.map((r) => ({ from: (r.from || '').trim(), to: (r.to || '').trim() })).filter((r) => r.from);
    saveBtn.disabled = true;
    saveBtn.innerHTML = '<span class="spinner" style="width:15px;height:15px;border-width:2px"></span> Guardando…';
    try {
      await api(`/api/books/${b.id}`, { method: 'PATCH', body: { replacements: cleaned } });
      m.close();
      if (S.content && S.content.id === b.id) S.content.replacements = cleaned;
      syncBookInList({ id: b.id, replacements: cleaned });
      toast(cleaned.length ? 'Diccionario guardado · regenera el audio para aplicarlo' : 'Diccionario del libro vaciado', 'success', 3800);
    } catch (e) {
      toast(e.message || 'No se pudo guardar el diccionario', 'error', 4600);
      saveBtn.disabled = false;
      saveBtn.innerHTML = `${svg('check', 16)} Guardar reglas`;
    }
  });
}

/* ─────────────────────────── Reiniciar progreso y eliminar ─────────────────────────── */
async function resetBookProgress() {
  const b = S.content;
  if (!b) return;
  const ok = await confirmDialog({
    title: 'Reiniciar progreso de escucha',
    message: `La posición de escucha de <b>${esc(b.title)}</b> volverá al principio. El audio y los marcadores no se modifican.`,
    confirmText: 'Reiniciar progreso',
    danger: true,
  });
  if (!ok) return;
  try {
    await api(`/api/books/${b.id}/progress`, { method: 'DELETE' });
    toast('Progreso reiniciado', 'success');
    // La reproducción también vuelve al primer capítulo con audio, en 0:00
    const chapters = b.chapters || [];
    const first = chapters.find((c) => chapterHasAudio(c)) || chapters[0] || null;
    const firstIdx = first ? first.idx : 0;
    stopAudio();
    S.player.chapterIdx = firstIdx;
    S.player.currentMs = 0;
    S.player.durationMs = (first && first.duration_ms) || 0;
    S.chapterIdx = firstIdx;
    await refreshContent({ silent: true, chapterIdx: firstIdx });
    await loadLibrary({ silent: true });
  } catch (e) {
    toast(e.message || 'No se pudo reiniciar el progreso', 'error');
  }
}

async function deleteCurrentBook() {
  const b = S.content;
  if (!b) return;
  if (activeJobForBook(b.id)) { toast('Cancela la generación antes de eliminar el libro', 'info'); return; }
  const ok = await confirmDialog({
    title: 'Eliminar libro',
    message: `Se borrará <b>${esc(b.title)}</b> de tu biblioteca junto con su texto, su portada, todo el audio generado y los marcadores. Esta acción no se puede deshacer.`,
    confirmText: 'Eliminar definitivamente',
    danger: true,
  });
  if (!ok) return;
  try {
    await api(`/api/books/${b.id}`, { method: 'DELETE' });
    stopAudio();
    closeSheet();
    S.content = null;
    S.bookmarks = [];
    S.player.bookId = null;
    S.player.loadedUrl = '';
    S.player.durationMs = 0;
    S.player.currentMs = 0;
    clearHighlightRefs();
    updatePlayerUI();
    toast(`«${b.title}» eliminado de la biblioteca`, 'info');
    showView('library');
    await loadLibrary({ silent: true });
  } catch (e) {
    toast(e.message || 'No se pudo eliminar el libro', 'error', 4600);
  }
}
