/* ═══════════════════════════════════════════════════════════════════════
   Audiolibro · player.js
   Motor de reproducción: audio, resaltado sincronizado, Media Session,
   barra inferior, hoja de reproductor completa, temporizador y marcadores.
   ═══════════════════════════════════════════════════════════════════════ */

let wakeLock = null;
let sleepSaveT = null;

async function acquireWakeLock() {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch (_) {}
}
function releaseWakeLock() {
  try { if (wakeLock) { wakeLock.release(); wakeLock = null; } } catch (_) {}
}

/* ─────────────────────────── Tiempo actual ─────────────────────────── */
function currentChapterMs() {
  if (audioEl && audioEl.getAttribute('src') && audioEl.readyState >= 1) return audioEl.currentTime * 1000;
  return S.player.currentMs || 0;
}

/* ─────────────────────────── Carga de capítulo ─────────────────────────── */
function safePlay() {
  const p = audioEl.play();
  if (p && p.catch) {
    p.catch((err) => {
      S.player.playing = false;
      updatePlayerUI();
      if (err && err.name === 'NotAllowedError') toast('Pulsa reproducir para escuchar', 'info');
      else if (!err || err.name !== 'AbortError') toast('No se pudo reproducir el audio', 'error');
    });
  }
}

function setAudioTime(sec) {
  if (!audioEl || !audioEl.getAttribute('src')) return;
  const dur = (S.player.durationMs || 0) / 1000;
  const t = Math.max(0, Math.min(dur > 0 ? dur - 0.05 : sec, sec));
  try { audioEl.currentTime = t; } catch (_) {}
  S.player.currentMs = t * 1000;
}

function stopAudio() {
  if (!audioEl) return;
  try { audioEl.pause(); } catch (_) {}
  S.player.playing = false;
  audioEl.removeAttribute('src');
  try { audioEl.load(); } catch (_) {}
  S.player.loadedUrl = '';
  S.player.hasPlayed = false;
  S.player.dirty = false;
  S.player.pendingSeek = null;
  S.player.pendingAutoplay = false;
  stopTick();
  releaseWakeLock();
}

function loadChapterAudio(chapterIdx, { startMs = 0, autoplay = false } = {}) {
  const b = S.content;
  if (!b) return;
  // guardar progreso del capítulo anterior antes de cambiar
  if (S.player.loadedUrl && S.player.dirty) flushProgress();

  const ch = chapterByIndex(chapterIdx);
  const switching = S.player.chapterIdx !== chapterIdx;
  S.player.bookId = b.id;
  S.player.chapterIdx = chapterIdx;

  if (S.view === 'book' && S.chapterIdx !== chapterIdx && chapterByIndex(chapterIdx)) {
    S.chapterIdx = chapterIdx;
    renderReader();
    updateChapterSelect();
  }
  if (!ch || !ch.audio_url) {
    stopAudio();
    S.player.bookId = b.id;
    S.player.chapterIdx = chapterIdx;
    S.player.durationMs = 0;
    S.player.currentMs = Math.max(0, startMs || 0);
    updatePlayerUI();
    updateProgressUI(S.player.currentMs);
    updateHighlightForPosition();
    return;
  }

  const url = ch.audio_url;
  S.player.durationMs = ch.duration_ms || S.player.durationMs || 0;
  S.player.currentMs = Math.max(0, startMs || 0);

  if (S.player.loadedUrl === url && audioEl.getAttribute('src')) {
    if (startMs > 0) setAudioTime(startMs / 1000);
    if (autoplay) safePlay();
    updatePlayerUI();
    updateProgressUI(currentChapterMs());
    updateMediaSession();
    updateHighlightForPosition();
    syncSheetDynamic();
    return;
  }

  // guardar estado antes de sustituir la fuente
  S.player.loadedUrl = url;
  S.player.hasPlayed = false;
  S.player.dirty = false;
  S.player.playing = false;
  S.player.pendingSeek = Math.max(0, startMs || 0);
  S.player.pendingAutoplay = !!autoplay;
  stopTick();
  audioEl.src = url;
  try { audioEl.load(); } catch (_) {}
  if (S.player.loadedUrl === url) {
    updatePlayerUI();
    updateProgressUI(S.player.currentMs);
    updateMediaSession();
    updateHighlightForPosition();
    syncSheetDynamic();
  }
}

async function togglePlay() {
  if (!S.content) return;
  if (audioEl && !audioEl.paused && audioEl.getAttribute('src')) {
    audioEl.pause();
    return;
  }
  if (S.player.bookId !== S.content.id) {
    S.player.bookId = S.content.id;
    S.player.chapterIdx = S.chapterIdx;
  }
  let ch = chapterByIndex(S.player.chapterIdx);
  if (!S.player.loadedUrl || !audioEl.getAttribute('src') || !ch || !ch.audio_url) {
    const target = (ch && ch.audio_url) ? ch.idx : findPlayableChapter(S.player.chapterIdx);
    if (target == null) {
      toast('Genera el audio del libro para poder escucharlo', 'info');
      return;
    }
    const startMs = (target === S.player.chapterIdx) ? (S.player.currentMs || 0) : 0;
    loadChapterAudio(target, { startMs, autoplay: true });
    return;
  }
  if (audioEl.ended) setAudioTime(0);
  safePlay();
}

function seekTo(seconds, playAfter = false) {
  if (!audioEl || !audioEl.getAttribute('src')) return;
  setAudioTime(seconds);
  S.player.dirty = true;
  S.player.hasPlayed = true;
  if (playAfter) safePlay();
  if (S.player.playing) {
    clearTimeout(sleepSaveT);
    sleepSaveT = setTimeout(() => flushProgress(), 800);
  } else {
    flushProgress();
  }
  updateProgressUI(S.player.currentMs);
  updateHighlightForPosition();
  updateMediaPosition();
}

function seekBy(deltaMs) {
  if (!S.content || !S.player.loadedUrl || !audioEl.getAttribute('src')) {
    toast('Este capítulo no tiene audio cargado', 'info');
    return;
  }
  const target = Math.max(0, Math.min(S.player.durationMs || 0, currentChapterMs() + deltaMs));
  seekTo(target / 1000, false);
}

function goChapter(delta, autoplay = false) {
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
  if (autoplay) {
    if (!chapterHasAudio(target)) {
      toast(`El capítulo ${pos + delta + 1} aún no tiene audio`, 'info');
      return;
    }
    loadChapterAudio(target.idx, { startMs: 0, autoplay: true });
  } else if (S.view === 'book') {
    selectReaderChapter(target.idx);
  }
}

/* ─────────────────────────── Bucle de reproducción ─────────────────────────── */
function startTick() {
  if (S.player.tickRaf) return;
  const loop = () => {
    if (!S.player.playing) { S.player.tickRaf = 0; return; }
    tick();
    S.player.tickRaf = requestAnimationFrame(loop);
  };
  S.player.tickRaf = requestAnimationFrame(loop);
}
function stopTick() {
  if (S.player.tickRaf) cancelAnimationFrame(S.player.tickRaf);
  S.player.tickRaf = 0;
}

function tick() {
  if (!audioEl || !audioEl.getAttribute('src')) return;
  const ms = audioEl.currentTime * 1000;
  S.player.currentMs = ms;
  if (S.player.playing) S.player.dirty = true;
  updateProgressUI(ms);
  updateHighlightForPosition();
  const now = performance.now();
  if (now - (S.player.lastSave || 0) > 4000) {
    S.player.lastSave = now;
    if (S.player.dirty) flushProgress();
  }
  if (now - (S.player.lastMedia || 0) > 1000) {
    S.player.lastMedia = now;
    updateMediaPosition();
  }
  checkSleepTimer();
}

/* ─────────────────────────── Progreso y guardado ─────────────────────────── */
function flushProgress() {
  if (!audioEl || !audioEl.getAttribute('src')) return;
  const bookId = S.player.bookId;
  if (!bookId || !S.player.hasPlayed || !S.player.dirty) return;
  const chIdx = S.player.chapterIdx;
  const ms = Math.max(0, Math.round(S.player.currentMs));
  S.player.dirty = false;
  fetch(`/api/books/${bookId}/progress`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chapter_idx: chIdx, offset_ms: ms }),
    keepalive: true,
  }).then((r) => (r.ok ? r.json() : null)).then((res) => {
    if (!res || !res.progress) return;
    const lb = S.books.find((b) => b.id === bookId);
    if (lb) lb.progress = res.progress;
    if (S.content && S.content.id === bookId) S.content.progress = res.progress;
  }).catch(() => {
    if (S.player.bookId === bookId) S.player.dirty = true;
  });
}

function updateProgressUI(ms) {
  const dur = S.player.durationMs || 0;
  const cur = Math.max(0, Math.min(Number(ms) || 0, dur > 0 ? dur : (Number(ms) || 0)));
  const pct = dur > 0 ? Math.max(0, Math.min(100, (cur / dur) * 100)) : 0;
  setText('#pbCur', fmtTime(cur));
  setText('#pbDur', fmtTime(dur));
  setText('#sheetCur', fmtTime(cur));
  setText('#sheetDur', fmtTime(dur));
  const pbFill = $('#pbProgFill'), pbFillM = $('#pbProgFillM'), sFill = $('#sheetProgFill');
  if (pbFill) pbFill.style.width = pct + '%';
  if (pbFillM) pbFillM.style.width = pct + '%';
  if (sFill) sFill.style.width = pct + '%';
  if (!S.seeking) {
    const pbSeek = $('#pbSeek'), sSeek = $('#sheetSeek');
    if (pbSeek) pbSeek.value = String(Math.round(pct * 10));
    if (sSeek) sSeek.value = String(Math.round(pct * 10));
  }
}

/* ─────────────────────────── Resaltado sincronizado ─────────────────────────── */
function clearHighlightRefs() {
  S.flat = [];
  S.activeSid = null;
  S.activeSentEl = null;
  S.activeWordEl = null;
}

function maybeAutoScroll(el) {
  const r = el.getBoundingClientRect();
  const topLimit = 170;
  const bottomLimit = window.innerHeight - 190;
  if (r.top < topLimit || r.bottom > bottomLimit) {
    try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) {
      try { el.scrollIntoView(); } catch (__) {}
    }
  }
}

function setActive(sid, wordIdx) {
  let sEl = S.activeSentEl;
  if (sid !== S.activeSid || (sEl && !sEl.isConnected)) {
    if (S.activeWordEl) { S.activeWordEl.classList.remove('active'); S.activeWordEl = null; }
    if (S.activeSentEl) S.activeSentEl.classList.remove('active');
    S.activeSid = sid;
    sEl = (sid == null) ? null : document.querySelector(`#readerInner .sent[data-sid="${sid}"]`);
    S.activeSentEl = sEl;
    if (sEl) {
      sEl.classList.add('active');
      if (S.player.playing && S.reader.autoScroll && S.view === 'book') maybeAutoScroll(sEl);
    }
  }
  let wEl = null;
  if (sEl && wordIdx >= 0) wEl = sEl.querySelector(`.w[data-w="${wordIdx}"]`);
  if (wEl !== S.activeWordEl) {
    if (S.activeWordEl) S.activeWordEl.classList.remove('active');
    S.activeWordEl = wEl;
    if (wEl) wEl.classList.add('active');
  }
}

function updateHighlightForPosition() {
  if (!S.content || S.view !== 'book') return;
  const ch = chapterByIndex(S.chapterIdx);
  const inReaderChapter = S.player.bookId === S.content.id && S.player.chapterIdx === S.chapterIdx && S.player.loadedUrl && ch && ch.audio_url;
  if (!inReaderChapter || !S.flat.length) { setActive(null, -1); return; }
  const ms = currentChapterMs();
  let sent = null;
  for (const s of S.flat) {
    if (s.start <= ms + 40) sent = s;
    else break;
  }
  if (sent && ms > sent.end + 1100) sent = null;
  if (!sent) { setActive(null, -1); return; }
  let wordIdx = -1;
  if (sent.words && sent.words.length) {
    for (let i = 0; i < sent.words.length; i++) {
      const ws = sent.words[i][0], we = sent.words[i][1];
      if (ms >= ws - 35 && ms <= we + 35) { wordIdx = i; break; }
      if (ws > ms) break;
    }
    if (wordIdx < 0 && ms <= sent.end + 60) {
      for (let i = 0; i < sent.words.length; i++) {
        if (sent.words[i][0] <= ms) wordIdx = i;
        else break;
      }
    }
  }
  setActive(sent.sid, wordIdx);
}

/* ─────────────────────────── Media Session ─────────────────────────── */
function setupMediaSession() {
  if (!('mediaSession' in navigator)) return;
  const ms = navigator.mediaSession;
  const bind = (name, fn) => { try { ms.setActionHandler(name, fn); } catch (_) {} };
  bind('play', () => { if (S.content) togglePlay(); });
  bind('pause', () => { if (audioEl) audioEl.pause(); });
  bind('stop', () => { if (audioEl) audioEl.pause(); });
  bind('previoustrack', () => goChapter(-1, true));
  bind('nexttrack', () => goChapter(1, true));
  bind('seekbackward', (d) => seekBy(-((d && d.seekOffset) || 10) * 1000));
  bind('seekforward', (d) => seekBy(((d && d.seekOffset) || 30) * 1000));
  bind('seekto', (d) => {
    if (!d) return;
    if (d.fastSeek && 'fastSeek' in audioEl) { try { audioEl.fastSeek(d.seekTime); } catch (_) { seekTo(d.seekTime, false); } }
    else seekTo(d.seekTime, false);
  });
}

function updateMediaSession() {
  if (!('mediaSession' in navigator) || !S.content) return;
  const b = S.content;
  const ch = chapterByIndex(S.player.chapterIdx);
  const artwork = [];
  if (b.cover_url) {
    const abs = new URL(b.cover_url, location.href).href;
    artwork.push({ src: abs, sizes: '512x512', type: 'image/jpeg' });
  } else {
    artwork.push({ src: makeIconDataUrl(), sizes: '512x512', type: 'image/svg+xml' });
  }
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: ch ? ch.title : b.title,
      artist: b.author || 'Anónimo',
      album: b.title,
      artwork,
    });
    navigator.mediaSession.playbackState = S.player.playing ? 'playing' : 'paused';
  } catch (_) {}
  updateMediaPosition();
}

function updateMediaPosition() {
  if (!('mediaSession' in navigator) || !('setPositionState' in navigator.mediaSession)) return;
  const dur = (S.player.durationMs || 0) / 1000;
  if (!(dur > 0)) return;
  try {
    const pos = Math.max(0, Math.min(dur, audioEl && audioEl.readyState >= 1 ? audioEl.currentTime : (S.player.currentMs || 0) / 1000));
    navigator.mediaSession.setPositionState({ duration: dur, playbackRate: S.player.speed, position: pos });
  } catch (_) {}
}

/* ─────────────────────────── Velocidad, volumen, sueño ─────────────────────────── */
function setSpeed(v, { silent = false } = {}) {
  let sp = Math.round(Number(v) * 100) / 100;
  if (!(sp >= 0.5)) sp = 0.5;
  if (sp > 3) sp = 3;
  S.player.speed = sp;
  if (audioEl) {
    audioEl.playbackRate = sp;
    try { audioEl.preservesPitch = true; audioEl.webkitPreservesPitch = true; } catch (_) {}
  }
  savePlayerPrefs();
  updatePlayerUI();
  updateMediaPosition();
  if (!silent) toast(`Velocidad ${fmtSpeed(sp)}`, 'info', 1400);
}

function cycleSpeed(dir = 1) {
  let idx = 0, best = Infinity;
  SPEEDS.forEach((s, i) => { const d = Math.abs(s - S.player.speed); if (d < best) { best = d; idx = i; } });
  let next = idx + dir;
  if (next >= SPEEDS.length) next = 0;
  if (next < 0) next = SPEEDS.length - 1;
  setSpeed(SPEEDS[next]);
}

function applyVolume() {
  if (!audioEl) return;
  audioEl.volume = Math.max(0, Math.min(1, S.player.volume));
  audioEl.muted = !!S.player.muted;
  savePlayerPrefs();
  updatePlayerUI();
}

function setVolume(v) {
  S.player.volume = Math.max(0, Math.min(1, Number(v) || 0));
  if (S.player.volume > 0) S.player.muted = false;
  applyVolume();
}

function toggleMute() {
  S.player.muted = !S.player.muted;
  applyVolume();
}

function sleepLabel() {
  const m = S.player.sleepMode;
  if (m === 'off' || !m) return '';
  if (m === 'end') return 'Fin de capítulo';
  const remain = Math.max(0, S.player.sleepUntil - Date.now());
  const min = Math.max(1, Math.ceil(remain / 60000));
  return `${min} min`;
}

function setSleepMode(v, { silent = false } = {}) {
  const mode = String(v);
  if (mode === 'off' || !mode) {
    S.player.sleepMode = 'off';
    S.player.sleepUntil = 0;
    if (!silent) toast('Temporizador desactivado', 'info', 1600);
  } else if (mode === 'end') {
    S.player.sleepMode = 'end';
    S.player.sleepUntil = 0;
    if (!silent) toast('Se pausará al terminar el capítulo', 'info');
  } else {
    const mins = Number(mode) || 15;
    S.player.sleepMode = String(mins);
    S.player.sleepUntil = Date.now() + mins * 60000;
    if (!silent) toast(`Se pausará en ${mins} min`, 'info');
  }
  updatePlayerUI();
}

function checkSleepTimer() {
  if (S.player.sleepMode === 'off' || S.player.sleepMode === 'end') return;
  if (S.player.sleepUntil && Date.now() >= S.player.sleepUntil) {
    if (audioEl && !audioEl.paused) audioEl.pause();
    S.player.sleepMode = 'off';
    S.player.sleepUntil = 0;
    updatePlayerUI();
    toast('Temporizador de sueño: reproducción pausada', 'info');
  }
}

/* ─────────────────────────── Barra y hoja de reproductor ─────────────────────────── */
function updatePlayerUI() {
  const book = S.content;
  const bar = $('#playerbar');
  if (!bar) return;
  if (!book || !S.player.bookId) { bar.classList.add('hidden'); document.body.classList.remove('has-player'); return; }
  bar.classList.remove('hidden');
  document.body.classList.add('has-player');
  const playing = S.player.playing;
  const ch = chapterByIndex(S.player.chapterIdx);
  const pbPlay = $('#pbPlay');
  if (pbPlay) {
    pbPlay.innerHTML = svg(playing ? 'pause' : 'play', 22);
    pbPlay.setAttribute('aria-label', playing ? 'Pausar' : 'Reproducir');
  }
  setText('#pbTitle', book.title || '—');
  setText('#pbChapter', ch ? `Cap. ${posOfChapter(ch.idx) + 1} · ${ch.title}` : 'Sin capítulos');
  if (S.player.coverFor !== book.id || !$('#pbCover').firstElementChild) {
    S.player.coverFor = book.id;
    $('#pbCover').innerHTML = coverInnerHtml(book);
  }
  setText('#pbSpeed', fmtSpeed(S.player.speed));
  const sleepBtn = $('#pbSleep');
  const sleepOn = S.player.sleepMode !== 'off';
  if (sleepBtn) {
    sleepBtn.classList.toggle('active', sleepOn);
    const lbl = sleepOn ? `Temporizador de sueño: ${sleepLabel()}` : 'Temporizador de sueño';
    sleepBtn.title = lbl;
    sleepBtn.setAttribute('aria-label', lbl);
  }
  const muteBtn = $('#pbMute');
  if (muteBtn) muteBtn.innerHTML = svg(S.player.muted || S.player.volume === 0 ? 'mute' : 'volume', 18);
  const vol = $('#pbVol');
  if (vol && document.activeElement !== vol) vol.value = String(S.player.muted ? 0 : S.player.volume);
  // botón de reproducir en la vista del libro
  const btnPlay = $('#btnPlayBook');
  if (btnPlay) {
    const pct = (S.content.progress && S.content.progress.percent) || 0;
    const resume = pct > 0 || S.player.currentMs > 1500 || book.all_done;
    const label = playing ? 'Pausar' : (audioEl && audioEl.currentTime > 1 ? 'Pausar' : (resume ? 'Continuar' : 'Reproducir'));
    btnPlay.innerHTML = `${svg(playing ? 'pause' : 'play', 18)} <span>${playing ? 'Pausar' : (resume ? 'Continuar' : 'Reproducir')}</span>`;
  }
  syncSheetDynamic();
}

function sheetChaptersHtml(chapters) {
  if (!chapters || !chapters.length) return '<div class="sheet-empty">Este libro no tiene capítulos.</div>';
  return `<div class="chapter-list">${chapters.map((c) => {
    const active = c.idx === S.player.chapterIdx;
    const done = chapterHasAudio(c);
    const num = posOfChapter(c.idx) + 1;
    return `<button class="chapter-item ${active ? 'active' : ''}" data-sheet-chapter="${c.idx}" type="button">
      <span class="ci-num">${done ? num : '·'}</span>
      <span class="ci-title">${esc(c.title)}</span>
      <span class="ci-meta">${done ? fmtTime(c.duration_ms) : 'Sin audio'}</span>
    </button>`;
  }).join('')}</div>`;
}

function sheetBookmarksHtml() {
  if (!S.bookmarks.length) {
    return '<div class="sheet-empty">Aún no hay marcadores. Pulsa «Marcador» mientras escuchas para guardar un punto y una nota.</div>';
  }
  return S.bookmarks.map((bm) => {
    const ch = chapterByIndex(bm.chapter_idx);
    const chTitle = ch ? ch.title : `Capítulo ${bm.chapter_idx + 1}`;
    return `<div class="bookmark-item" data-bm-id="${bm.id}">
      <div class="bookmark-main" data-bm-jump="${bm.id}" role="button" tabindex="0">
        <div class="bookmark-meta">${esc(chTitle)} · ${fmtTime(bm.chapter_offset_ms)}</div>
        ${bm.note ? `<div class="bookmark-note">${esc(bm.note)}</div>` : ''}
        ${bm.excerpt ? `<div class="bookmark-excerpt">${esc(bm.excerpt)}</div>` : ''}
      </div>
      <button class="icon-btn" data-bm-del="${bm.id}" type="button" title="Eliminar marcador" aria-label="Eliminar marcador">${svg('trash', 16)}</button>
    </div>`;
  }).join('');
}

function sheetTabBodyHtml() {
  const tab = S.player.sheetTab || 'chapters';
  if (tab === 'bookmarks') return sheetBookmarksHtml();
  return sheetChaptersHtml((S.content && S.content.chapters) || []);
}

function renderSheet() {
  const sheet = $('#playerSheet');
  if (!sheet || !S.player.sheetOpen) return;
  const b = S.content;
  if (!b) return;
  const ch = chapterByIndex(S.player.chapterIdx);
  const tab = S.player.sheetTab || 'chapters';
  const playing = S.player.playing;
  const sleepMode = S.player.sleepMode;
  sheet.innerHTML = `
    <div class="sheet-backdrop" data-close-sheet></div>
    <div class="sheet-card" role="document">
      <div class="sheet-grab"></div>
      <div class="sheet-head">
        <div class="sheet-head-title">Reproductor</div>
        <button class="icon-btn" data-close-sheet type="button" aria-label="Cerrar">${svg('x', 20)}</button>
      </div>
      <div class="sheet-hero">
        <div class="cover">${coverInnerHtml(b)}</div>
        <div class="sheet-hero-info">
          <div class="sheet-title">${esc(b.title)}</div>
          <div class="sheet-author">${esc(b.author || 'Anónimo')}</div>
          <div class="sheet-chapter" id="sheetChapter">${ch ? `Cap. ${posOfChapter(ch.idx) + 1} · ${esc(ch.title)}` : ''}</div>
        </div>
      </div>
      <div class="sheet-progress">
        <div class="range-wrap"><div id="sheetProgFill" class="pb-prog-fill"></div><input id="sheetSeek" type="range" min="0" max="1000" value="0" step="1" aria-label="Progreso del capítulo"></div>
        <div class="sheet-time-row"><span id="sheetCur">0:00</span><span id="sheetDur">0:00</span></div>
      </div>
      <div class="sheet-controls">
        <button class="icon-btn" id="sheetPrevCh" type="button" aria-label="Capítulo anterior" title="Capítulo anterior">${svg('prev', 20)}</button>
        <button class="icon-btn" id="sheetBack" type="button" aria-label="Retroceder 10 segundos" title="Retroceder 10 s">${svg('back10', 24)}</button>
        <button class="play-btn" id="sheetPlay" type="button" aria-label="Reproducir / pausar">${svg(playing ? 'pause' : 'play', 28)}</button>
        <button class="icon-btn" id="sheetFwd" type="button" aria-label="Avanzar 30 segundos" title="Avanzar 30 s">${svg('fwd30', 24)}</button>
        <button class="icon-btn" id="sheetNextCh" type="button" aria-label="Capítulo siguiente" title="Capítulo siguiente">${svg('next', 20)}</button>
      </div>
      <div class="sheet-extra">
        <div class="chip-row">
          <button class="pill-btn" id="sheetSpeedBtn" type="button">${fmtSpeed(S.player.speed)}</button>
          <button class="pill-btn" id="sheetSleepBtn" type="button" title="Temporizador de sueño">${svg('moon', 14)} <span>Temporizador</span></button>
          <button class="pill-btn" id="sheetBookmarkBtn" type="button">${svg('bookmark', 14)} <span>Marcador</span></button>
        </div>
      </div>
      <div class="sheet-section-title">Velocidad</div>
      <div class="speed-presets">${SPEEDS.map((sp) => `<button class="speed-preset ${Math.abs(sp - S.player.speed) < 0.001 ? 'active' : ''}" data-speed="${sp}" type="button">${fmtSpeed(sp)}</button>`).join('')}</div>
      <div class="sheet-section-title">Temporizador de sueño <span id="sheetSleepInfo" class="faint" style="text-transform:none;letter-spacing:0;font-weight:600"></span></div>
      <div class="chip-row">${SLEEP_OPTS.map(([v, l]) => `<button class="pill-btn ${sleepMode === v ? 'active' : ''}" data-sleep="${v}" type="button">${l}</button>`).join('')}</div>
      <div class="sheet-section-title">Volumen</div>
      <div class="slider-row">
        <button class="icon-btn" id="sheetMute" type="button" aria-label="Silenciar">${svg(S.player.muted || S.player.volume === 0 ? 'mute' : 'volume', 18)}</button>
        <input id="sheetVol" type="range" min="0" max="1" step="0.01" value="${S.player.muted ? 0 : S.player.volume}" aria-label="Volumen">
      </div>
      <div class="sheet-tabs" style="margin-top:16px">
        <button class="sheet-tab ${tab === 'chapters' ? 'active' : ''}" data-sheet-tab="chapters" type="button">Capítulos</button>
        <button class="sheet-tab ${tab === 'bookmarks' ? 'active' : ''}" data-sheet-tab="bookmarks" type="button">Marcadores (<span id="sheetBmCount">${S.bookmarks.length}</span>)</button>
      </div>
      <div id="sheetTabBody">${sheetTabBodyHtml()}</div>
    </div>`;
  syncSheetDynamic();
  updateProgressUI(currentChapterMs());
}

function syncSheetDynamic() {
  if (!S.player.sheetOpen) return;
  const playing = S.player.playing;
  const playBtn = $('#sheetPlay');
  if (playBtn) playBtn.innerHTML = svg(playing ? 'pause' : 'play', 28);
  const ch = chapterByIndex(S.player.chapterIdx);
  setText('#sheetChapter', ch ? `Cap. ${posOfChapter(ch.idx) + 1} · ${ch.title}` : '');
  $$('#playerSheet [data-sheet-chapter]').forEach((el) => {
    el.classList.toggle('active', Number(el.dataset.sheetChapter) === S.player.chapterIdx);
  });
  $$('#playerSheet [data-speed]').forEach((el) => {
    el.classList.toggle('active', Math.abs(Number(el.dataset.speed) - S.player.speed) < 0.001);
  });
  $$('#playerSheet [data-sleep]').forEach((el) => {
    el.classList.toggle('active', el.dataset.sleep === S.player.sleepMode);
  });
  const spBtn = $('#sheetSpeedBtn');
  if (spBtn) spBtn.textContent = fmtSpeed(S.player.speed);
  const slBtn = $('#sheetSleepBtn');
  if (slBtn) slBtn.classList.toggle('active', S.player.sleepMode !== 'off');
  const slInfo = $('#sheetSleepInfo');
  if (slInfo) slInfo.textContent = S.player.sleepMode !== 'off' ? `· ${sleepLabel()}` : '';
  const mute = $('#sheetMute');
  if (mute) mute.innerHTML = svg(S.player.muted || S.player.volume === 0 ? 'mute' : 'volume', 18);
  const vol = $('#sheetVol');
  if (vol && document.activeElement !== vol) vol.value = String(S.player.muted ? 0 : S.player.volume);
}

function openSheet(tab = null) {
  if (!S.content || !S.player.bookId) return;
  if (tab) S.player.sheetTab = tab;
  S.player.sheetOpen = true;
  const sheet = $('#playerSheet');
  sheet.classList.remove('hidden');
  sheet.setAttribute('aria-hidden', 'false');
  renderSheet();
}

function closeSheet() {
  const sheet = $('#playerSheet');
  if (!sheet) return;
  sheet.classList.add('hidden');
  sheet.setAttribute('aria-hidden', 'true');
  S.player.sheetOpen = false;
}

function refreshSheetBookmarks() {
  if (!S.player.sheetOpen) return;
  setText('#sheetBmCount', String(S.bookmarks.length));
  const tab = S.player.sheetTab || 'chapters';
  const body = $('#sheetTabBody');
  if (body && tab === 'bookmarks') body.innerHTML = sheetTabBodyHtml();
}

/* ─────────────────────────── Marcadores ─────────────────────────── */
function sentenceAt(chapterIdx, ms) {
  const ch = chapterByIndex(chapterIdx);
  if (!ch) return { sid: -1, text: '' };
  let best = null;
  for (const para of ch.paragraphs || []) {
    for (const s of para.sentences || []) {
      if (s.start_ms == null || s.end_ms == null) continue;
      if (ms >= s.start_ms - 50 && ms <= s.end_ms + 50) return { sid: s.sid, text: s.text };
      if (s.start_ms <= ms) best = s;
    }
  }
  return best ? { sid: best.sid, text: best.text } : { sid: -1, text: '' };
}

function addBookmarkAt() {
  if (!S.content) return;
  const book = S.content;
  const chapterIdx = S.player.bookId === book.id ? S.player.chapterIdx : S.chapterIdx;
  const ms = Math.max(0, Math.round(S.player.bookId === book.id ? currentChapterMs() : 0));
  const near = sentenceAt(chapterIdx, ms);
  const ch = chapterByIndex(chapterIdx);
  const chTitle = ch ? ch.title : `Capítulo ${chapterIdx + 1}`;
  const m = openModal(`<div class="modal" role="dialog" aria-modal="true" aria-label="Añadir marcador">
    <div class="modal-head"><div class="modal-title">Añadir marcador</div><button class="icon-btn" data-x type="button" aria-label="Cerrar">${svg('x', 20)}</button></div>
    <div class="modal-body">
      <div class="detail-list">
        <div><b>${esc(chTitle)}</b> · ${fmtTime(ms)}</div>
        ${near.text ? `<div class="bookmark-excerpt" style="font-family:var(--font-serif);font-size:14px">«${esc(near.text)}»</div>` : ''}
      </div>
      <div class="form-row">
        <label class="label" for="bmNote">Nota (opcional)</label>
        <textarea class="textarea" id="bmNote" maxlength="1000" placeholder="Ej.: Idea interesante, repasar mañana…" style="font-family:inherit;font-size:14px;min-height:84px"></textarea>
      </div>
      <div class="hint">El marcador guarda el capítulo, el minuto exacto y la frase en la que estás.</div>
    </div>
    <div class="modal-foot">
      <button class="btn" data-x type="button">Cancelar</button>
      <button class="btn btn-primary" id="bmSave" type="button">${svg('bookmark', 16)} Guardar marcador</button>
    </div>
  </div>`);
  const save = async () => {
    const note = ($('#bmNote', m.el).value || '').trim();
    try {
      const res = await api(`/api/books/${book.id}/bookmarks`, {
        method: 'POST',
        body: { chapter_idx: chapterIdx, sid: near.sid, chapter_offset_ms: ms, note, excerpt: near.text || '' },
      });
      S.bookmarks.unshift(res.bookmark);
      m.close();
      toast('Marcador añadido', 'success', 2000);
      refreshSheetBookmarks();
      const pbB = $('#pbBookmark');
      if (pbB) { pbB.classList.add('active'); setTimeout(() => pbB.classList.remove('active'), 900); }
    } catch (e) { toast(e.message, 'error'); }
  };
  $('#bmSave', m.el).onclick = save;
  $('#bmNote', m.el).addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }
  });
  setTimeout(() => { try { $('#bmNote', m.el).focus(); } catch (_) {} }, 60);
}

async function jumpToBookmark(bm) {
  if (!bm) return;
  closeSheet();
  const bookId = S.player.bookId || (S.content && S.content.id);
  if (!bookId) return;
  if (S.view !== 'book' || !S.content || S.content.id !== bookId) {
    await openBook(bookId);
  }
  const ch = chapterByIndex(bm.chapter_idx);
  if (!ch || !chapterHasAudio(ch)) { toast('Ese capítulo aún no tiene audio', 'info'); return; }
  loadChapterAudio(bm.chapter_idx, { startMs: bm.chapter_offset_ms, autoplay: true });
}

async function deleteBookmark(id) {
  try {
    await api(`/api/bookmarks/${id}`, { method: 'DELETE' });
    S.bookmarks = S.bookmarks.filter((b) => b.id !== id);
    refreshSheetBookmarks();
    toast('Marcador eliminado', 'info', 1800);
  } catch (e) { toast(e.message, 'error'); }
}

/* ─────────────────────────── Eventos del reproductor ─────────────────────────── */
function initPlayer() {
  audioEl = $('#audioEl');
  audioEl.volume = S.player.volume;
  audioEl.muted = S.player.muted;
  audioEl.playbackRate = S.player.speed;
  try { audioEl.preservesPitch = true; audioEl.webkitPreservesPitch = true; } catch (_) {}

  // Iconos fijos de la barra inferior (el play y el volumen se actualizan en updatePlayerUI)
  const setBarIcon = (sel, name, size) => { const el = $(sel); if (el) el.innerHTML = svg(name, size); };
  setBarIcon('#pbPrevCh', 'prev', 20);
  setBarIcon('#pbBack', 'back10', 22);
  setBarIcon('#pbFwd', 'fwd30', 22);
  setBarIcon('#pbNextCh', 'next', 20);
  setBarIcon('#pbNextM', 'next', 20);
  setBarIcon('#pbSleep', 'moon', 19);
  setBarIcon('#pbBookmark', 'bookmark', 19);
  setBarIcon('#pbExpand', 'expand', 19);

  audioEl.addEventListener('loadedmetadata', () => {
    if (!audioEl.getAttribute('src')) return;
    if (isFinite(audioEl.duration) && audioEl.duration > 0) {
      S.player.durationMs = Math.round(audioEl.duration * 1000);
    }
    if (S.player.pendingSeek != null) {
      const dur = S.player.durationMs || 0;
      const ms = Math.max(0, Math.min(S.player.pendingSeek, Math.max(0, dur - 100)));
      try { audioEl.currentTime = ms / 1000; } catch (_) {}
      S.player.currentMs = ms;
      S.player.pendingSeek = null;
    }
    const auto = S.player.pendingAutoplay;
    S.player.pendingAutoplay = false;
    updateProgressUI(S.player.currentMs);
    if (auto) safePlay();
    updateMediaPosition();
    updateHighlightForPosition();
  });

  audioEl.addEventListener('play', () => {
    if (!audioEl.getAttribute('src')) return;
    S.player.playing = true;
    S.player.hasPlayed = true;
    S.player.dirty = true;
    startTick();
    updatePlayerUI();
    updateMediaSession();
    acquireWakeLock();
  });

  audioEl.addEventListener('pause', () => {
    if (!S.player.playing) return;
    S.player.playing = false;
    stopTick();
    if (S.player.dirty) flushProgress();
    updatePlayerUI();
    if ('mediaSession' in navigator) {
      try { navigator.mediaSession.playbackState = 'paused'; } catch (_) {}
    }
    releaseWakeLock();
    updateHighlightForPosition();
  });

  audioEl.addEventListener('ended', () => {
    if (!audioEl.getAttribute('src')) return;
    S.player.playing = false;
    stopTick();
    S.player.currentMs = S.player.durationMs || currentChapterMs();
    if (S.player.dirty) flushProgress();
    updatePlayerUI();
    releaseWakeLock();
    if (S.player.sleepMode === 'end') {
      S.player.sleepMode = 'off';
      S.player.sleepUntil = 0;
      updatePlayerUI();
      toast('Temporizador: pausado al terminar el capítulo', 'info');
      return;
    }
    const chapters = (S.content && S.content.chapters) || [];
    const next = chapters.find((c) => c.idx > S.player.chapterIdx && chapterHasAudio(c));
    if (next) {
      loadChapterAudio(next.idx, { startMs: 0, autoplay: true });
    } else {
      if ('mediaSession' in navigator) {
        try { navigator.mediaSession.playbackState = 'paused'; } catch (_) {}
      }
      toast('Has llegado al final del audiolibro', 'success');
    }
  });

  audioEl.addEventListener('timeupdate', () => {
    if (S.player.playing) return;
    if (!audioEl.getAttribute('src')) return;
    S.player.currentMs = audioEl.currentTime * 1000;
    updateProgressUI(S.player.currentMs);
    updateHighlightForPosition();
  });

  audioEl.addEventListener('error', () => {
    if (!audioEl.getAttribute('src')) return;
    toast('No se pudo cargar el audio del capítulo. Comprueba la conexión con el servidor.', 'error', 5000);
  });

  // Botones de la barra inferior
  const pbPlay = $('#pbPlay');
  if (pbPlay) pbPlay.addEventListener('click', togglePlay);
  const pbLeft = $('#pbLeft');
  if (pbLeft) {
    pbLeft.addEventListener('click', () => openSheet());
    pbLeft.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSheet(); } });
  }
  const bindClick = (sel, fn) => { const el = $(sel); if (el) el.addEventListener('click', fn); };
  bindClick('#pbPrevCh', () => goChapter(-1, true));
  bindClick('#pbNextCh', () => goChapter(1, true));
  bindClick('#pbNextM', () => goChapter(1, true));
  bindClick('#pbBack', () => seekBy(-10000));
  bindClick('#pbFwd', () => seekBy(30000));
  bindClick('#pbSpeed', () => cycleSpeed(1));
  bindClick('#pbSleep', () => openSheet());
  bindClick('#pbBookmark', () => addBookmarkAt());
  bindClick('#pbMute', () => toggleMute());
  bindClick('#pbExpand', () => openSheet());
  const pbVol = $('#pbVol');
  if (pbVol) pbVol.addEventListener('input', () => setVolume(pbVol.value));

  // Sliders de progreso (delegado: la hoja se recrea)
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (!t || (t.id !== 'pbSeek' && t.id !== 'sheetSeek')) return;
    S.seeking = true;
    const dur = S.player.durationMs || 0;
    const ms = (Number(t.value) / 1000) * dur;
    if (S.player.loadedUrl && audioEl.getAttribute('src')) {
      setAudioTime(ms / 1000);
      S.player.dirty = true;
      S.player.hasPlayed = true;
      updateProgressUI(ms);
      updateHighlightForPosition();
    }
  });
  const endSeek = (e) => {
    const t = e.target;
    if (!t || (t.id !== 'pbSeek' && t.id !== 'sheetSeek')) return;
    if (!S.seeking) return;
    S.seeking = false;
    if (S.player.loadedUrl && audioEl.getAttribute('src')) {
      flushProgress();
      updateMediaPosition();
    }
  };
  document.addEventListener('change', endSeek);
  document.addEventListener('pointerup', endSeek);

  // Controles de la hoja del reproductor (delegado)
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('[data-close-sheet]')) { closeSheet(); return; }
    const sheet = $('#playerSheet');
    if (!sheet || sheet.classList.contains('hidden')) return;
    if (!t.closest('#playerSheet')) return;
    if (t.closest('#sheetPlay')) { togglePlay(); return; }
    if (t.closest('#sheetPrevCh')) { goChapter(-1, true); return; }
    if (t.closest('#sheetNextCh')) { goChapter(1, true); return; }
    if (t.closest('#sheetBack')) { seekBy(-10000); return; }
    if (t.closest('#sheetFwd')) { seekBy(30000); return; }
    if (t.closest('#sheetSpeedBtn')) { cycleSpeed(1); return; }
    if (t.closest('#sheetBookmarkBtn')) { addBookmarkAt(); return; }
    const sp = t.closest('[data-speed]');
    if (sp) { setSpeed(Number(sp.dataset.speed)); return; }
    const sl = t.closest('[data-sleep]');
    if (sl) { setSleepMode(sl.dataset.sleep); return; }
    if (t.closest('#sheetMute')) { toggleMute(); return; }
    const tabBtn = t.closest('[data-sheet-tab]');
    if (tabBtn) {
      S.player.sheetTab = tabBtn.dataset.sheetTab;
      $$('#playerSheet [data-sheet-tab]').forEach((b) => b.classList.toggle('active', b === tabBtn));
      const body = $('#sheetTabBody');
      if (body) body.innerHTML = sheetTabBodyHtml();
      return;
    }
    const chBtn = t.closest('[data-sheet-chapter]');
    if (chBtn) {
      const idx = Number(chBtn.dataset.sheetChapter);
      const ch = chapterByIndex(idx);
      if (!ch || !chapterHasAudio(ch)) { toast('Ese capítulo aún no tiene audio', 'info'); return; }
      if (idx === S.player.chapterIdx && S.player.loadedUrl === ch.audio_url) {
        if (S.player.playing) return;
        safePlay();
      } else {
        loadChapterAudio(idx, { startMs: 0, autoplay: true });
      }
      return;
    }
    const jump = t.closest('[data-bm-jump]');
    if (jump) {
      const bm = S.bookmarks.find((b) => b.id === Number(jump.dataset.bmJump));
      if (bm) jumpToBookmark(bm);
      return;
    }
    const del = t.closest('[data-bm-del]');
    if (del) {
      const bm = S.bookmarks.find((b) => b.id === Number(del.dataset.bmDel));
      if (bm) deleteBookmark(bm.id);
    }
  });

  document.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'sheetVol') setVolume(e.target.value);
  });

  // Guardar progreso al salir u ocultar la pestaña
  window.addEventListener('pagehide', () => flushProgress());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushProgress();
    else if (S.player.playing) acquireWakeLock();
  });

  setupMediaSession();
  updatePlayerUI();
}
