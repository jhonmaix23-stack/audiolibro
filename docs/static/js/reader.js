/* ═══════════════════════════════════════════════════════════════════════
   ReadFlow · reader.js
   Lector a pantalla completa con tres modos:
   - sample: La metamorfosis (audio por capítulos, karaoke palabra a palabra,
     capítulos, velocidad, volumen, temporizador, marcadores, Media Session
     y descargas en seis formatos).
   - text:   libros subidos en TXT, MD, HTML o EPUB (voz del dispositivo,
     resaltado de frase, tamaño y tipografía ajustables, marcadores).
   - pdf:    PDF subidos dibujados en canvas con PDF.js (zoom, brillo,
     auto-página, deslizar para cambiar de página y voz del dispositivo).
   ═══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const RF = window.RF;
  const { icon, esc, toast, fmtTime, fmtDur, fmtSpeed, fmtMinutes, store, openModal, confirmDialog } = RF;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const BASE_TITLE = 'ReadFlow · Audiolibros y lectura';
  const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];
  const ZOOM_STEPS = [0, 0.8, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
  const SLEEP_OPTS = [
    ['off', 'Desactivado'], ['5', '5 minutos'], ['10', '10 minutos'], ['15', '15 minutos'],
    ['30', '30 minutos'], ['45', '45 minutos'], ['60', '60 minutos'], ['end', 'Al terminar el capítulo'],
  ];
  const DL_META = {
    m4b: ['M4B', 'Audiolibro completo con capítulos', 'headphones'],
    mp3: ['MP3 (ZIP)', 'Un MP3 por capítulo dentro de un ZIP', 'folder'],
    opus: ['OPUS', 'Audio comprimido de alta calidad', 'file'],
    srt: ['SRT', 'Subtítulos sincronizados', 'list'],
    vtt: ['WebVTT', 'Subtítulos para la web', 'eye'],
    json: ['JSON', 'Texto y tiempos palabra por palabra', 'sliders'],
  };

  let prefs = store.readerPrefs();
  let sprefs = store.samplePrefs();
  let voices = [];

  const S = {
    open: false, current: null, root: null, ui: {}, panelOpen: false,
    seekDragging: false, seq: 0, preview: null, previewPlaying: false, previewUrl: '',
    resizeTimer: 0, keyBound: false,
  };

  const SP = {
    chapterIdx: 0, currentMs: 0, chDur: 0, loadedUrl: '', playing: false,
    pendingSeek: null, pendingAutoplay: false, raf: 0, lastSave: 0, lastMedia: 0,
    finished: false, flat: [], sentData: [], curSent: null, curWordEl: null,
    sleepMode: 'off', sleepUntil: 0, sleepInterval: 0, wakeLock: null,
    userScrollAt: 0, failToast: false, loadedChapter: -1, audio: null,
  };

  const W = {
    id: null, meta: null, mode: 'text', paras: [], sentCache: new Map(), offsets: [],
    total: 0, para: 0, sent: 0, playing: false, finished: false, token: 0, utter: null,
    pdfDoc: null, pdfTask: null, pdfTotal: 0, pdfPages: [], pdfSentCache: new Map(),
    pdfPage: 0, pdfSent: 0, renderToken: 0, renderTask: null, fitScale: 1, scale: 1,
    fallbackText: false,
  };

  /* ─────────────────────────── Utilidades ─────────────────────────── */
  const dataUrl = (rel) => new URL('./' + String(rel || '').replace(/^\.?\//, ''), document.baseURI).href;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const savePrefs = () => store.saveReaderPrefs(prefs);
  const saveSprefs = () => store.saveSamplePrefs(sprefs);
  const sampleData = () => (RF.App && RF.App.sample) || null;
  const sampleTotal = (d) => {
    const chs = (d && d.chapters) || [];
    return Number(d && d.total_duration_ms) || chs.reduce((n, c) => n + (Number(c.duration_ms) || 0), 0);
  };
  function chapterStart(d, idx) {
    const chs = (d && d.chapters) || [];
    let sum = 0;
    for (let i = 0; i < idx && i < chs.length; i++) sum += Number(chs[i].duration_ms) || 0;
    return sum;
  }
  function setRangeFill(el) {
    if (!el) return;
    const min = Number(el.min) || 0;
    const max = Number(el.max) || 100;
    const val = Number(el.value) || 0;
    const pct = max > min ? clamp(((val - min) / (max - min)) * 100, 0, 100) : 0;
    el.style.setProperty('--fill', pct.toFixed(1) + '%');
  }
  function paintAllRanges() {
    if (!S.root) return;
    $$('input[type="range"]', S.root).forEach(setRangeFill);
  }
  function scrollToEl(el, sc) {
    if (!el || !sc) return;
    const rect = el.getBoundingClientRect();
    const srect = sc.getBoundingClientRect();
    const top = sc.scrollTop + (rect.top - srect.top) - Math.max(90, sc.clientHeight * 0.34);
    try { sc.scrollTo({ top: Math.max(0, top), behavior: 'smooth' }); }
    catch (_) { sc.scrollTop = Math.max(0, top); }
  }
  function isTypingTarget(t) {
    if (!t || !t.tagName) return false;
    const tag = t.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button' || tag === 'a' || t.isContentEditable;
  }

  /* ─────────────────────────── Estructura del lector ─────────────────────────── */
  function ensureReader() {
    if (S.root) return S.root;
    const root = $('#readerRoot');
    if (!root) return null;
    const themesHtml = RF.THEMES.map((t) => `<button class="rd-theme" type="button" data-theme-btn="${t.id}" aria-pressed="false" title="Tema ${esc(t.label)}"><i style="--sw-bg:${t.sw[0]};--sw-fg:${t.sw[1]};--sw-accent:${t.sw[2]}" aria-hidden="true">Aa</i><span>${esc(t.label)}</span></button>`).join('');
    const speedsHtml = SPEEDS.map((v) => `<button class="rd-chip" type="button" data-rd-speed="${v}">${fmtSpeed(v)}</button>`).join('');
    const sleepHtml = SLEEP_OPTS.map(([v, label]) => `<option value="${v}">${esc(label)}</option>`).join('');
    root.innerHTML = `<div class="rd hidden" id="rd" data-mode="sample" role="dialog" aria-modal="true" aria-label="Lector" tabindex="-1">
      <header class="rd-head">
        <button class="rd-icon" type="button" data-rd-back aria-label="Volver" title="Volver">${icon('arrowLeft', 22)}</button>
        <div class="rd-head-info">
          <div class="rd-title" id="rdTitle">—</div>
          <div class="rd-sub" id="rdSub"></div>
        </div>
        <div class="rd-head-actions">
          <button class="rd-icon rd-mark-btn" id="rdMarkBtn" type="button" data-rd-mark aria-label="Añadir marcador en esta posición" aria-pressed="false" title="Añadir marcador">${icon('bookmark', 20)}</button>
          <button class="rd-icon" type="button" data-rd-chapters data-for="sample" aria-label="Capítulos" title="Capítulos">${icon('list', 20)}</button>
          <button class="rd-icon" type="button" data-rd-download data-for="sample" aria-label="Descargar exportaciones" title="Descargar">${icon('download', 20)}</button>
          <button class="rd-aa" type="button" data-rd-settings aria-label="Ajustes de lectura" title="Ajustes de lectura">Aa</button>
        </div>
      </header>

      <div class="rd-body">
        <div class="rd-scroll" id="rdScroll">
          <div class="rd-inner" id="rdInner">
            <div class="rd-chapter-head" id="rdChapterHead" data-for="sample"></div>
            <article class="rd-article" id="rdArticle"></article>
          </div>
        </div>

        <div class="rd-pdf hidden" id="rdPdf" data-for="pdf">
          <div class="rd-pdf-tools">
            <div class="rd-pt-group">
              <button class="rd-ptool" type="button" data-rd-page="-1" id="rdPdfPrev" aria-label="Página anterior" title="Página anterior">${icon('chevronLeft', 20)}</button>
              <span class="rd-pdf-pos" id="rdPdfPos">Página 1 de 1</span>
              <button class="rd-ptool" type="button" data-rd-page="1" id="rdPdfNext" aria-label="Página siguiente" title="Página siguiente">${icon('chevronRight', 20)}</button>
            </div>
            <div class="rd-pt-group rd-pt-zoom">
              <button class="rd-ptool" type="button" data-rd-zoom="-1" aria-label="Alejar" title="Alejar">−</button>
              <button class="rd-ptool rd-ptool-label" type="button" data-rd-zoom="0" id="rdPdfZoom" aria-label="Ajustar zoom" title="Ajustar a la pantalla">Ajustar</button>
              <button class="rd-ptool" type="button" data-rd-zoom="1" aria-label="Acercar" title="Acercar">+</button>
            </div>
          </div>
          <div class="rd-pdf-now hidden" id="rdPdfNow" aria-live="off"></div>
          <div class="rd-pdf-scroll" id="rdPdfScroll">
            <div class="rd-pdf-loading hidden" id="rdPdfLoad">Cargando página…</div>
            <div class="rd-pdf-page" id="rdPdfPage"><canvas id="rdCanvas"></canvas></div>
          </div>
        </div>
      </div>

      <footer class="rd-bar">
        <div class="rd-bar-inner">
          <div class="rd-track">
            <input class="range rd-seek" id="rdSeek" type="range" min="0" max="1000" step="1" value="0" aria-label="Progreso">
            <div class="rd-times">
              <span id="rdTimeA">0:00</span>
              <span class="rd-times-mid" id="rdTimeMid"></span>
              <span id="rdTimeB">0:00</span>
            </div>
          </div>
          <div class="rd-controls">
            <button class="rd-ctl" type="button" id="rdPrevBtn" data-rd-prev aria-label="Anterior" title="Anterior">${icon('chevronLeft', 24)}</button>
            <button class="rd-ctl rd-ctl-skip" type="button" data-rd-back10 data-for="sample" aria-label="Retroceder 10 segundos" title="Retroceder 10 s">${icon('back10', 23)}</button>
            <button class="rd-ctl rd-ctl-main" type="button" id="rdPlay" data-rd-play aria-label="Reproducir" title="Reproducir">${icon('play', 25)}</button>
            <button class="rd-ctl rd-ctl-skip" type="button" data-rd-fwd30 data-for="sample" aria-label="Avanzar 30 segundos" title="Avanzar 30 s">${icon('fwd30', 23)}</button>
            <button class="rd-ctl" type="button" id="rdNextBtn" data-rd-next aria-label="Siguiente" title="Siguiente">${icon('chevronRight', 24)}</button>
            <button class="rd-ctl rd-ctl-text" type="button" id="rdRate" data-rd-rate aria-label="Velocidad de reproducción" title="Velocidad">1×</button>
            <button class="rd-ctl" type="button" id="rdTimer" data-rd-timer data-for="sample" aria-label="Temporizador" title="Temporizador">${icon('timer', 21)}</button>
          </div>
        </div>
      </footer>

      <div class="rd-panel-backdrop hidden" id="rdPanelBackdrop" data-rd-close-panel></div>
      <aside class="rd-panel hidden" id="rdPanel" role="dialog" aria-label="Ajustes de lectura">
        <div class="rd-panel-head">
          <b>Ajustes de lectura</b>
          <button class="rd-icon" type="button" data-rd-close-panel aria-label="Cerrar ajustes">${icon('x', 20)}</button>
        </div>
        <div class="rd-panel-body">
          <div class="rd-group">
            <div class="rd-label">Tema</div>
            <div class="rd-themes" role="group" aria-label="Tema de la interfaz">${themesHtml}</div>
          </div>

          <div class="rd-group">
            <div class="rd-label">Voz y reproducción</div>
            <div class="rd-field" data-for="sample">
              <div class="rd-field-head"><span>Velocidad</span><b id="rdSpeedVal">1×</b></div>
              <div class="rd-chips" id="rdSpeedChips" role="group" aria-label="Velocidad de reproducción">${speedsHtml}</div>
            </div>
            <div class="rd-field" data-for="sample">
              <div class="rd-field-head"><span>Volumen</span><b id="rdVolVal">100%</b></div>
              <input class="range" id="rdVol" type="range" min="0" max="1" step="0.05" value="1" aria-label="Volumen">
            </div>
            <div class="rd-field" data-for="sample">
              <div class="rd-preview-row">
                <button class="btn btn-soft btn-sm" type="button" data-rd-preview>${icon('play', 15)}<span>Probar voz neuronal</span></button>
                <span class="rd-note" id="rdPreviewNote"></span>
              </div>
            </div>
            <div class="rd-field" data-for="text pdf">
              <label class="rd-field-head" for="rdVoice"><span>Voz del dispositivo</span></label>
              <select class="rd-select" id="rdVoice"></select>
            </div>
            <div class="rd-field" data-for="text pdf">
              <div class="rd-field-head"><span>Velocidad de la voz</span><b id="rdRateVal">1×</b></div>
              <input class="range" id="rdRateRange" type="range" min="0.6" max="2" step="0.05" value="1" aria-label="Velocidad de la voz">
            </div>
            <div class="rd-field rd-field-row" data-for="sample">
              <div><span>Desplazamiento automático</span><small>Sigue la frase que se está leyendo</small></div>
              <button class="rd-switch" id="rdAutoScroll" type="button" role="switch" aria-checked="true" aria-label="Desplazamiento automático"><i></i></button>
            </div>
            <div class="rd-field rd-field-row" data-for="pdf">
              <div><span>Auto-página</span><small>Avanza sola al terminar la página</small></div>
              <button class="rd-switch" id="rdAutoPage" type="button" role="switch" aria-checked="true" aria-label="Auto-página"><i></i></button>
            </div>
          </div>

          <div class="rd-group">
            <div class="rd-label">Texto</div>
            <div class="rd-field rd-field-row" data-for="sample text pdf">
              <div><span>Tamaño de letra</span><small>Para la lectura en pantalla</small></div>
              <div class="rd-size"><button type="button" data-rd-font="-1" aria-label="Reducir letra">A−</button><b id="rdFontVal">19</b><button type="button" data-rd-font="1" aria-label="Aumentar letra">A+</button></div>
            </div>
            <div class="rd-field" data-for="text">
              <div class="rd-field-head"><span>Tipografía</span></div>
              <div class="rd-seg" role="group" aria-label="Tipografía">
                <button type="button" data-rd-type="serif">Clásica</button>
                <button type="button" data-rd-type="sans">Sans</button>
              </div>
            </div>
            <div class="rd-field" data-for="sample text pdf">
              <div class="rd-field-head"><span>Brillo</span><b id="rdBrightVal">100%</b></div>
              <input class="range" id="rdBright" type="range" min="0.6" max="1.3" step="0.05" value="1" aria-label="Brillo">
            </div>
            <div class="rd-field rd-field-row" data-for="sample">
              <div><span>Temporizador</span><small>Pausa la reproducción sola</small></div>
              <select class="rd-select rd-select-sm" id="rdSleep" aria-label="Temporizador">${sleepHtml}</select>
            </div>
          </div>

          <div class="rd-group">
            <div class="rd-label">Marcadores</div>
            <div class="rd-marks-list" id="rdMarksList"></div>
          </div>
          <p class="rd-hint" data-for="text pdf">La voz la pone tu dispositivo. Si no aparece ninguna voz en español, revisa los ajustes de accesibilidad o idioma del sistema.</p>
          <button class="btn btn-danger rd-delete" type="button" data-rd-delete data-for="text pdf">${icon('trash', 16)}<span>Eliminar de este navegador</span></button>
        </div>
      </aside>
    </div>`;

    S.root = $('#rd', root);
    S.ui = {
      rd: $('#rd', root), title: $('#rdTitle', root), sub: $('#rdSub', root),
      scroll: $('#rdScroll', root), inner: $('#rdInner', root), chapterHead: $('#rdChapterHead', root),
      article: $('#rdArticle', root), pdf: $('#rdPdf', root), pdfScroll: $('#rdPdfScroll', root),
      pdfNow: $('#rdPdfNow', root), pdfLoad: $('#rdPdfLoad', root), pdfPage: $('#rdPdfPage', root),
      canvas: $('#rdCanvas', root), pdfPos: $('#rdPdfPos', root), pdfZoom: $('#rdPdfZoom', root),
      seek: $('#rdSeek', root), timeA: $('#rdTimeA', root), timeB: $('#rdTimeB', root), timeMid: $('#rdTimeMid', root),
      play: $('#rdPlay', root), prev: $('#rdPrevBtn', root), next: $('#rdNextBtn', root),
      rate: $('#rdRate', root), timer: $('#rdTimer', root), mark: $('#rdMarkBtn', root),
      panel: $('#rdPanel', root), panelBackdrop: $('#rdPanelBackdrop', root),
      speedVal: $('#rdSpeedVal', root), speedChips: $('#rdSpeedChips', root),
      vol: $('#rdVol', root), volVal: $('#rdVolVal', root), previewBtn: $('[data-rd-preview]', root), previewNote: $('#rdPreviewNote', root),
      voice: $('#rdVoice', root), rateVal: $('#rdRateVal', root), rateRange: $('#rdRateRange', root),
      fontVal: $('#rdFontVal', root), bright: $('#rdBright', root), brightVal: $('#rdBrightVal', root),
      autoScroll: $('#rdAutoScroll', root), autoPage: $('#rdAutoPage', root), sleep: $('#rdSleep', root),
      marksList: $('#rdMarksList', root),
    };
    bindReaderEvents(root);
    return root;
  }

  /* ─────────────────────────── Visibilidad por modo y panel ─────────────────────────── */
  function syncModeVisibility(mode) {
    if (!S.root) return;
    $$('#rd [data-for]', S.root).forEach((el) => {
      const list = (el.getAttribute('data-for') || '').split(/\s+/);
      const hideBuiltinDelete = el.matches('[data-rd-delete]') && !!(W && W.meta && W.meta.builtin);
      el.classList.toggle('hidden', !list.includes(mode) || hideBuiltinDelete);
    });
    // El contenedor PDF lo controla el modo; el resto de [data-for] también.
    if (S.ui.scroll) S.ui.scroll.classList.toggle('hidden', mode === 'pdf');
  }

  function fillVoiceSelect() {
    const sel = S.ui.voice;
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

  function refreshVoices() {
    try {
      voices = window.speechSynthesis ? (speechSynthesis.getVoices() || []) : [];
    } catch (_) { voices = []; }
    return voices;
  }
  function voiceByURI(uri) {
    if (!voices.length) refreshVoices();
    return voices.find((v) => v.voiceURI === uri) || null;
  }

  function syncPanelUI() {
    if (!S.root) return;
    const mode = S.current || 'sample';
    if (mode === 'sample') {
      if (S.ui.speedVal) S.ui.speedVal.textContent = fmtSpeed(sprefs.speed);
      $$('[data-rd-speed]', S.ui.speedChips || S.root).forEach((b) => {
        b.classList.toggle('active', Math.abs(Number(b.getAttribute('data-rd-speed')) - sprefs.speed) < 0.01);
      });
      if (S.ui.vol) { S.ui.vol.value = String(sprefs.volume); setRangeFill(S.ui.vol); }
      if (S.ui.volVal) S.ui.volVal.textContent = `${Math.round(sprefs.volume * 100)}%`;
      if (S.ui.autoScroll) {
        S.ui.autoScroll.classList.toggle('on', !!sprefs.autoScroll);
        S.ui.autoScroll.setAttribute('aria-checked', sprefs.autoScroll ? 'true' : 'false');
      }
      if (S.ui.sleep) S.ui.sleep.value = SP.sleepMode;
      if (S.ui.previewNote) {
        const d = sampleData();
        S.ui.previewNote.textContent = d && d.voice_key ? `Voz neuronal · ${d.voice_key}` : 'Voz neuronal del audiolibro';
      }
      syncPreviewButton();
    } else {
      fillVoiceSelect();
      if (S.ui.rateVal) S.ui.rateVal.textContent = fmtSpeed(prefs.rate);
      if (S.ui.rateRange) { S.ui.rateRange.value = String(prefs.rate); setRangeFill(S.ui.rateRange); }
      if (S.ui.autoPage) {
        S.ui.autoPage.classList.toggle('on', !!prefs.autoPage);
        S.ui.autoPage.setAttribute('aria-checked', prefs.autoPage ? 'true' : 'false');
      }
      $$('[data-rd-type]', S.root).forEach((b) => {
        const on = b.getAttribute('data-rd-type') === prefs.readerFont;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    if (S.ui.fontVal) S.ui.fontVal.textContent = String(prefs.fontSize);
    if (S.ui.bright) { S.ui.bright.value = String(prefs.brightness); setRangeFill(S.ui.bright); }
    if (S.ui.brightVal) S.ui.brightVal.textContent = `${Math.round(prefs.brightness * 100)}%`;
    RF.applyThemeDom(RF.getTheme());
    $$('[data-theme-btn]', S.root).forEach((b) => {
      const on = b.getAttribute('data-theme-btn') === RF.getTheme();
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    paintAllRanges();
    updateMarkButton();
  }

  function togglePanel(force) {
    if (!S.root) return;
    const show = force != null ? !!force : !S.panelOpen;
    S.panelOpen = show;
    S.ui.panel.classList.toggle('hidden', !show);
    S.ui.panelBackdrop.classList.toggle('hidden', !show);
    if (show) {
      syncPanelUI();
      renderMarksList();
    }
  }

  /* ─────────────────────────── Tema, fuente y brillo ─────────────────────────── */
  function applyReadingStyle() {
    if (!S.root) return;
    S.root.style.setProperty('--rd-size', `${prefs.fontSize}px`);
    S.root.style.setProperty('--rd-bright', String(prefs.brightness));
    if (S.ui.article) S.ui.article.classList.toggle('is-sans', S.current === 'web' && prefs.readerFont === 'sans');
  }
  function setFontSize(delta) {
    prefs.fontSize = clamp(prefs.fontSize + delta, 15, 30);
    savePrefs();
    applyReadingStyle();
    if (S.ui.fontVal) S.ui.fontVal.textContent = String(prefs.fontSize);
  }
  function setReaderFont(font) {
    prefs.readerFont = font === 'sans' ? 'sans' : 'serif';
    savePrefs();
    applyReadingStyle();
    syncPanelUI();
  }
  function setBrightness(value, persist) {
    prefs.brightness = clamp(Number(value) || 1, 0.6, 1.3);
    if (persist) savePrefs();
    applyReadingStyle();
    if (S.ui.bright) { S.ui.bright.value = String(prefs.brightness); setRangeFill(S.ui.bright); }
    if (S.ui.brightVal) S.ui.brightVal.textContent = `${Math.round(prefs.brightness * 100)}%`;
  }

  /* ─────────────────────────── Marcadores ─────────────────────────── */
  function newId() { return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  const sampleMarks = () => store.sampleMarks();
  function webMarksOf(id) {
    const map = store.webMarks();
    const list = map && map[id];
    return Array.isArray(list) ? list : [];
  }
  function writeWebMarks(id, list) {
    const map = store.webMarks();
    if (list && list.length) map[id] = list; else delete map[id];
    store.saveWebMarks(map);
  }
  function notifyMarks() { window.dispatchEvent(new CustomEvent('rf:marks')); }

  function currentExcerpt() {
    if (S.current === 'sample') {
      const cur = sampleCurFlat(sampleMs());
      return cur ? String(cur.text || '').slice(0, 140) : '';
    }
    if (S.current === 'web') {
      if (W.mode === 'pdf') {
        const list = pdfSentences(W.pdfPage);
        const rec = W.pdfPages[W.pdfPage];
        return String(list[W.pdfSent] || (rec && rec.text) || '').slice(0, 140);
      }
      const list = sentencesOf(W.para);
      return String(list[W.sent] || W.paras[W.para] || '').slice(0, 140);
    }
    return '';
  }

  function markAt() {
    if (S.current === 'sample') {
      if (!SP.loadedUrl) return null;
      const ms = Math.round(sampleMs());
      return sampleMarks().find((m) => Number(m.chapterIdx) === SP.chapterIdx && Math.abs(Number(m.timeMs) - ms) <= 600) || null;
    }
    if (S.current === 'web' && W.id) {
      const list = webMarksOf(W.id);
      if (W.mode === 'pdf') return list.find((m) => m.kind === 'pdf' && Number(m.page) === W.pdfPage && (Number(m.sent) || 0) === W.pdfSent) || null;
      return list.find((m) => m.kind !== 'pdf' && Number(m.para) === W.para && (Number(m.sent) || 0) === W.sent) || null;
    }
    return null;
  }

  function updateMarkButton() {
    const btn = S.ui.mark;
    if (!btn) return;
    const on = !!markAt();
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', on ? 'Quitar marcador de esta posición' : 'Añadir marcador en esta posición');
    btn.title = on ? 'Quitar marcador' : 'Añadir marcador';
  }

  function toggleMark() {
    if (S.current === 'sample') {
      if (!SP.loadedUrl) return;
      const existing = markAt();
      const marks = sampleMarks().slice();
      if (existing) {
        store.saveSampleMarks(marks.filter((m) => m.id !== existing.id));
        toast('Marcador quitado', 'info', 1400);
      } else {
        const ms = Math.round(sampleMs());
        const d = sampleData();
        const pct = samplePercent(ms, SP.chapterIdx);
        marks.push({
          id: newId(), type: 'sample', chapterIdx: SP.chapterIdx, timeMs: ms,
          percent: Math.round(pct * 10) / 10, label: `Parte ${SP.chapterIdx + 1} · ${fmtTime(ms)}`,
          excerpt: currentExcerpt() || (d && d.chapters && d.chapters[SP.chapterIdx] && d.chapters[SP.chapterIdx].title) || 'La metamorfosis',
          createdAt: Date.now(),
        });
        store.saveSampleMarks(marks);
        toast('Marcador añadido', 'success', 1500);
      }
      notifyMarks();
      updateMarkButton();
      renderMarksList();
      return;
    }
    if (S.current === 'web' && W.id && W.meta) {
      const existing = markAt();
      const list = webMarksOf(W.id).slice();
      if (existing) {
        writeWebMarks(W.id, list.filter((m) => m.id !== existing.id));
        toast('Marcador quitado', 'info', 1400);
      } else {
        const item = W.mode === 'pdf'
          ? { id: newId(), type: 'web', kind: 'pdf', page: W.pdfPage, sent: W.pdfSent, label: `Página ${W.pdfPage + 1}`, excerpt: currentExcerpt(), createdAt: Date.now() }
          : { id: newId(), type: 'web', kind: 'text', para: W.para, sent: W.sent, label: `Párrafo ${W.para + 1}`, excerpt: currentExcerpt(), createdAt: Date.now() };
        list.push(item);
        writeWebMarks(W.id, list);
        toast('Marcador añadido', 'success', 1500);
      }
      notifyMarks();
      updateMarkButton();
      renderMarksList();
    }
  }

  function marksForCurrent() {
    if (S.current === 'sample') {
      return sampleMarks().slice().sort((a, b) => (Number(a.chapterIdx) - Number(b.chapterIdx)) || (Number(a.timeMs) - Number(b.timeMs)));
    }
    if (S.current === 'web' && W.id) {
      return webMarksOf(W.id).slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    }
    return [];
  }

  function renderMarksList() {
    const host = S.ui.marksList;
    if (!host) return;
    const list = marksForCurrent();
    if (!list.length) {
      host.innerHTML = '<div class="rd-marks-empty">Sin marcadores todavía. Pulsa el icono de marcador en la cabecera para guardar este punto.</div>';
      return;
    }
    host.innerHTML = list.map((m) => `<div class="rd-mark-row">
      <button class="rd-mark-main" type="button" data-mark-jump="${esc(m.id)}">
        <span class="rd-mark-label">${esc(m.label || 'Marcador')}</span>
        <span class="rd-mark-text">${esc((m.excerpt || '').slice(0, 120))}</span>
      </button>
      <button class="rd-mark-del" type="button" data-mark-del="${esc(m.id)}" aria-label="Quitar marcador" title="Quitar marcador">${icon('x', 15)}</button>
    </div>`).join('');
  }

  function jumpToMark(id) {
    if (S.current === 'sample') {
      const m = sampleMarks().find((x) => x.id === id);
      if (!m) return;
      togglePanel(false);
      sampleLoadChapter(Number(m.chapterIdx) || 0, { startMs: Number(m.timeMs) || 0, autoplay: SP.playing, forceScroll: true });
    } else if (S.current === 'web') {
      const m = marksForCurrent().find((x) => x.id === id);
      if (!m) return;
      togglePanel(false);
      if (m.kind === 'pdf' && W.mode === 'pdf') {
        seekPage(Number(m.page) || 0, { sent: Number(m.sent) || 0, play: W.playing });
      } else if (m.kind !== 'pdf' && W.mode === 'text') {
        seekTo(Number(m.para) || 0, Number(m.sent) || 0, { play: W.playing, scroll: true });
      } else {
        toast('Este marcador pertenece al otro modo de lectura de este PDF', 'info', 2800);
      }
    }
  }

  function deleteMarkById(id) {
    if (S.current === 'sample') {
      store.saveSampleMarks(sampleMarks().filter((m) => m.id !== id));
      notifyMarks();
    } else if (S.current === 'web' && W.id) {
      writeWebMarks(W.id, webMarksOf(W.id).filter((m) => m.id !== id));
      notifyMarks();
    }
    updateMarkButton();
    renderMarksList();
    toast('Marcador eliminado', 'info', 1400);
  }

  /* ─────────────────────────── Audio de «La metamorfosis» ─────────────────────────── */
  function sampleMs() {
    const a = SP.audio;
    if (a && SP.loadedUrl && SP.pendingSeek == null && a.readyState >= 1) {
      return clamp(a.currentTime * 1000, 0, SP.chDur || Number.MAX_SAFE_INTEGER);
    }
    return SP.currentMs || 0;
  }
  function samplePercent(ms, idx) {
    const d = sampleData();
    const total = sampleTotal(d);
    if (!d || !total) return 0;
    return clamp(((chapterStart(d, idx) + (Number(ms) || 0)) / total) * 100, 0, 100);
  }
  function sampleCurFlat(ms) {
    const flat = SP.flat;
    if (!flat.length) return null;
    let lo = 0, hi = flat.length - 1, idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (flat[mid].start <= ms + 40) { idx = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return idx >= 0 ? flat[idx] : null;
  }
  function setLastSample() { store.setLast({ type: 'sample' }); }

  function applySampleAudio() {
    const a = ensureAudio();
    a.playbackRate = clamp(Number(sprefs.speed) || 1, 0.5, 2);
    a.volume = clamp(Number(sprefs.volume), 0, 1);
    try { a.preservesPitch = true; a.mozPreservesPitch = true; a.webkitPreservesPitch = true; } catch (_) {}
  }

  async function acquireWake() {
    try {
      if ('wakeLock' in navigator && !SP.wakeLock) {
        SP.wakeLock = await navigator.wakeLock.request('screen');
        SP.wakeLock.addEventListener('release', () => { SP.wakeLock = null; });
      }
    } catch (_) {}
  }
  function releaseWake() {
    try { if (SP.wakeLock) { SP.wakeLock.release(); SP.wakeLock = null; } } catch (_) {}
  }

  function updatePlayUI() {
    const btn = S.ui.play;
    if (!btn) return;
    const on = S.current === 'sample' ? SP.playing : W.playing;
    btn.innerHTML = icon(on ? 'pause' : 'play', 25);
    btn.classList.toggle('is-playing', on);
    btn.setAttribute('aria-label', on ? 'Pausar' : 'Reproducir');
    btn.title = on ? 'Pausar' : 'Reproducir';
  }

  function updateSampleProgressUI(ms) {
    if (!S.root) return;
    const dur = SP.chDur || 0;
    const val = clamp(ms, 0, dur || 0);
    if (S.ui.seek && !draggingSeek) {
      S.ui.seek.value = String(dur > 0 ? Math.round((val / dur) * 1000) : 0);
      setRangeFill(S.ui.seek);
    }
    if (S.ui.timeA) S.ui.timeA.textContent = fmtTime(val);
    if (S.ui.timeB) S.ui.timeB.textContent = fmtTime(dur);
    if (S.ui.timeMid) {
      const chs = (sampleData() && sampleData().chapters) || [];
      S.ui.timeMid.textContent = `Parte ${SP.chapterIdx + 1} de ${chs.length || 1}`;
    }
  }
  let draggingSeek = false;

  function updateSampleUI() {
    if (!S.root || S.current !== 'sample') return;
    const d = sampleData();
    const chs = (d && d.chapters) || [];
    const dur = SP.chDur || 0;
    const ms = clamp(sampleMs(), 0, dur || Number.MAX_SAFE_INTEGER);
    if (!draggingSeek) updateSampleProgressUI(ms);
    updatePlayUI();
    if (S.ui.rate) S.ui.rate.textContent = fmtSpeed(sprefs.speed);
    if (S.ui.prev) {
      S.ui.prev.disabled = false;
      S.ui.prev.setAttribute('aria-label', 'Capítulo anterior');
      S.ui.prev.title = 'Reiniciar capítulo o ir al anterior';
    }
    if (S.ui.next) {
      const last = chs.length > 0 && SP.chapterIdx >= chs.length - 1;
      S.ui.next.disabled = last;
      S.ui.next.setAttribute('aria-label', 'Capítulo siguiente');
      S.ui.next.title = 'Capítulo siguiente';
    }
    updateTimerUI();
    updateMarkButton();
  }

  function renderSampleChapter(idx) {
    const d = sampleData();
    if (!d || !S.ui.article) return;
    const chs = d.chapters || [];
    const ch = chs[idx];
    if (!ch) return;
    SP.loadedChapter = idx;
    SP.sentData = [];
    SP.flat = [];
    SP.curSent = null;
    SP.curWordEl = null;

    if (S.ui.chapterHead) {
      const bits = [d.title || 'La metamorfosis', d.author || '', fmtDur(ch.duration_ms) || ''].filter(Boolean).map(esc).join(' · ');
      S.ui.chapterHead.innerHTML = `<div class="eyebrow">Parte ${idx + 1} de ${chs.length} · Audiolibro con voz neuronal</div>
        <h2 class="rd-chapter-title">${esc(ch.title || ('Parte ' + (idx + 1)))}</h2>
        <div class="rd-chapter-sub">${bits}</div>`;
    }

    let html = '';
    for (const para of ch.paragraphs || []) {
      const sents = para.sentences || [];
      if (!sents.length) continue;
      const first = String(sents[0].text || '').trim();
      const dialogue = /^[—–\-«"“]/.test(first);
      const inner = sents.map((s) => {
        const si = SP.sentData.length;
        SP.sentData.push({
          start: Number(s.start_ms) || 0, end: Number(s.end_ms) || 0,
          words: Array.isArray(s.words) ? s.words : null, text: String(s.text || ''),
        });
        return sampleSentenceHtml(s, si);
      }).join(' ');
      html += `<p class="rd-p${dialogue ? ' is-dialogue' : ''}">${inner}</p>`;
    }
    S.ui.article.className = 'rd-article is-sample';
    S.ui.article.innerHTML = html || '<p class="rd-empty">Este capítulo no tiene texto disponible.</p>';

    const els = $$('.rd-s', S.ui.article);
    SP.flat = SP.sentData.map((item, i) => ({
      start: item.start, end: item.end, words: item.words || [], text: item.text,
      el: els[i] || null, wordsEls: els[i] ? $$('.rd-w', els[i]) : [],
    })).filter((x) => x.el).sort((a, b) => a.start - b.start);
  }

  function sampleSentenceHtml(s, si) {
    const tokens = String(s.text || '').split(/\s+/).filter(Boolean);
    const words = Array.isArray(s.words) ? s.words : null;
    let wi = 0;
    const inner = tokens.map((tok) => {
      const idx = wi++;
      if (words && words[idx]) return `<span class="rd-w" data-wi="${idx}">${esc(tok)}</span>`;
      return esc(tok);
    }).join(' ');
    return `<span class="rd-s" data-si="${si}" data-start="${Number(s.start_ms) || 0}" data-end="${Number(s.end_ms) || 0}">${inner}</span>`;
  }

  function applySampleHighlight(ms, opts = {}) {
    const flat = SP.flat;
    if (!flat.length) return;
    let lo = 0, hi = flat.length - 1, idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (flat[mid].start <= ms + 40) { idx = mid; lo = mid + 1; } else hi = mid - 1;
    }
    const cur = idx >= 0 ? flat[idx] : null;
    let changed = false;
    if (cur !== SP.curSent) {
      if (SP.curSent && SP.curSent.el) SP.curSent.el.classList.remove('active');
      if (cur && cur.el) cur.el.classList.add('active');
      SP.curSent = cur;
      SP.curWordEl = null;
      changed = true;
      updateMarkButton();
    }
    let wordEl = null;
    if (cur && cur.words && ms <= cur.end + 300) {
      for (let i = 0; i < cur.words.length; i++) {
        const w = cur.words[i];
        if (w && ms >= w[0] - 30 && ms <= w[1] + 70) { wordEl = cur.wordsEls[i] || null; break; }
      }
    }
    if (wordEl !== SP.curWordEl) {
      if (SP.curWordEl) SP.curWordEl.classList.remove('active');
      if (wordEl) wordEl.classList.add('active');
      SP.curWordEl = wordEl;
    }
    if (changed && cur && opts.scroll) {
      const quiet = Date.now() - SP.userScrollAt < 1800;
      if (opts.force || !quiet) scrollToEl(cur.el, S.ui.scroll);
    }
  }

  let sampleBound = false;
  function ensureAudio() {
    if (SP.audio) return SP.audio;
    const a = new Audio();
    a.preload = 'metadata';
    a.addEventListener('loadedmetadata', () => {
      if (SP.pendingSeek != null) {
        const realDur = (isFinite(a.duration) && a.duration > 0) ? a.duration * 1000 : (SP.chDur || 0);
        const target = clamp(SP.pendingSeek, 0, Math.max(0, realDur - 30));
        try { a.currentTime = target / 1000; } catch (_) {}
        SP.currentMs = target;
        SP.pendingSeek = null;
      }
      applySampleHighlight(SP.currentMs, { scroll: false });
      updateSampleUI();
      if (SP.pendingAutoplay) { SP.pendingAutoplay = false; safeSamplePlay(); }
    });
    a.addEventListener('play', () => {
      if (S.current !== 'sample') { try { a.pause(); } catch (_) {} return; }
      SP.playing = true;
      SP.pendingAutoplay = false;
      startSampleRaf();
      updatePlayUI();
      updateMediaState('playing');
      acquireWake();
    });
    a.addEventListener('pause', () => {
      if (!a.paused) return;
      if (SP.pendingSeek == null && SP.loadedUrl) SP.currentMs = sampleMs();
      SP.playing = false;
      stopSampleRaf();
      if (S.current === 'sample') {
        updatePlayUI();
        updateMediaState('paused');
        updateSampleUI();
        if (SP.loadedUrl && !a.ended) saveSampleProgress();
      }
      releaseWake();
    });
    a.addEventListener('ended', onSampleEnded);
    a.addEventListener('error', () => {
      if (S.current !== 'sample' || !SP.loadedUrl) return;
      SP.playing = false;
      stopSampleRaf();
      updatePlayUI();
      if (!SP.failToast) {
        SP.failToast = true;
        toast('No se pudo reproducir el audio. Comprueba tu conexión.', 'error', 5200);
      }
    });
    SP.audio = a;
    return a;
  }

  function safeSamplePlay() {
    const a = SP.audio;
    if (!a || !SP.loadedUrl) return;
    if (S.previewPlaying) stopPreview();
    SP.pendingAutoplay = false;
    let p;
    try { p = a.play(); } catch (_) { p = null; }
    if (p && typeof p.catch === 'function') {
      p.catch((err) => {
        if (err && err.name === 'AbortError') return;
        SP.playing = false;
        if (S.current === 'sample') updatePlayUI();
        if (err && err.name === 'NotAllowedError') toast('Pulsa reproducir para escuchar', 'info', 2200);
        else toast('No se pudo reproducir el audio. Comprueba tu conexión.', 'error', 4800);
      });
    }
  }

  function startSampleRaf() {
    if (SP.raf) return;
    const loop = () => {
      if (!SP.playing) { SP.raf = 0; return; }
      sampleFrame();
      SP.raf = requestAnimationFrame(loop);
    };
    SP.raf = requestAnimationFrame(loop);
  }
  function stopSampleRaf() {
    if (SP.raf) { cancelAnimationFrame(SP.raf); SP.raf = 0; }
  }

  function sampleFrame() {
    const a = SP.audio;
    if (!a || S.current !== 'sample') return;
    let ms = a.currentTime * 1000;
    if (!isFinite(ms) || ms < 0) ms = SP.currentMs;
    ms = clamp(ms, 0, SP.chDur || ms);
    SP.currentMs = ms;
    if (!draggingSeek) updateSampleProgressUI(ms);
    applySampleHighlight(ms, { scroll: !!sprefs.autoScroll });
    const now = performance.now();
    if (now - SP.lastSave > 3000) { SP.lastSave = now; saveSampleProgress(); }
    if (now - SP.lastMedia > 1000) { SP.lastMedia = now; updateMediaPosition(); }
    updateTimerUI();
  }

  function sampleSeek(ms, opts = {}) {
    if (S.current !== 'sample' || !SP.loadedUrl) return;
    const a = ensureAudio();
    const dur = SP.chDur || 0;
    const target = clamp(Number(ms) || 0, 0, Math.max(0, dur - 40));
    SP.finished = false;
    SP.currentMs = target;
    if (a.readyState >= 1) {
      const realDur = (isFinite(a.duration) && a.duration > 0) ? a.duration * 1000 : dur;
      const t = clamp(target, 0, Math.max(0, realDur - 30)) / 1000;
      try { a.currentTime = t; } catch (_) {}
      SP.pendingSeek = null;
    } else {
      SP.pendingSeek = target;
    }
    SP.curWordEl = null;
    applySampleHighlight(target, { scroll: opts.scroll !== false, force: !!opts.forceScroll });
    updateSampleProgressUI(target);
    if (opts.play) {
      if (a.readyState >= 1) safeSamplePlay(); else SP.pendingAutoplay = true;
    }
    if (!opts.skipSave) saveSampleProgress();
    updatePlayUI();
    updateMarkButton();
  }

  function samplePause() {
    const a = SP.audio;
    if (a && !a.paused) { try { a.pause(); } catch (_) {} }
  }

  function sampleTogglePlay() {
    if (S.current !== 'sample') return;
    if (!sampleData()) return;
    const a = ensureAudio();
    if (SP.finished) { sampleLoadChapter(0, { startMs: 0, autoplay: true }); return; }
    if (!SP.loadedUrl || !a.src) {
      sampleLoadChapter(SP.chapterIdx, { startMs: SP.currentMs || 0, autoplay: true });
      return;
    }
    if (a.paused) {
      if (a.ended) { try { a.currentTime = 0; } catch (_) {} SP.currentMs = 0; }
      safeSamplePlay();
    } else {
      a.pause();
    }
  }

  function onSampleEnded() {
    if (S.current !== 'sample') return;
    SP.playing = false;
    stopSampleRaf();
    SP.currentMs = SP.chDur || SP.currentMs;
    if (SP.sleepMode === 'end') {
      setSleepMode('off', true);
      updateSampleUI();
      saveSampleProgress();
      toast('Temporizador: reproducción pausada al terminar el capítulo', 'info', 3000);
      return;
    }
    const d = sampleData();
    const chs = (d && d.chapters) || [];
    const next = SP.chapterIdx + 1;
    if (next < chs.length) {
      sampleLoadChapter(next, { startMs: 0, autoplay: true });
      return;
    }
    SP.finished = true;
    saveSampleProgress(100);
    updateSampleUI();
    updateMediaState('none');
    releaseWake();
    toast('Has terminado «La metamorfosis»', 'success', 4200);
  }

  function sampleLoadChapter(idx, opts = {}) {
    const d = sampleData();
    if (!d) return;
    const chs = d.chapters || [];
    if (!chs.length) return;
    idx = clamp(Math.floor(Number(idx) || 0), 0, chs.length - 1);
    const ch = chs[idx];
    const a = ensureAudio();
    const url = dataUrl(ch.audio_url || `data/audio/ch_${String(idx).padStart(4, '0')}.m4a`);
    const dur = Number(ch.duration_ms) || 0;
    const startMs = clamp(Number(opts.startMs) || 0, 0, Math.max(0, dur - 20));
    const same = SP.loadedUrl === url && a.src;

    if (same) {
      SP.chapterIdx = idx;
      SP.chDur = dur;
      SP.finished = false;
      if (SP.loadedChapter !== idx || !SP.flat.length) renderSampleChapter(idx);
      applySampleAudio();
      sampleSeek(startMs, { play: !!opts.autoplay, forceScroll: opts.forceScroll !== false || opts.scroll !== false, skipSave: opts.skipSave });
      updateSampleUI();
      setLastSample();
      return;
    }

    if (SP.loadedUrl) saveSampleProgress();
    a.pause();
    SP.playing = false;
    SP.pendingAutoplay = false;
    stopSampleRaf();
    SP.chapterIdx = idx;
    SP.chDur = dur;
    SP.finished = false;
    SP.currentMs = startMs;
    SP.pendingSeek = startMs;
    SP.pendingAutoplay = !!opts.autoplay;
    SP.loadedUrl = url;
    SP.failToast = false;
    SP.userScrollAt = 0;
    SP.curSent = null;
    SP.curWordEl = null;
    renderSampleChapter(idx);
    a.src = url;
    a.load();
    applySampleAudio();
    applySampleHighlight(startMs, { scroll: opts.scroll !== false, force: true });
    updateSampleUI();
    setLastSample();
    if (!opts.skipSave) saveSampleProgress();
    updateMediaMetadata();
  }

  function samplePrev() {
    if (S.current !== 'sample' || !SP.loadedUrl) return;
    const ms = sampleMs();
    if (ms > 3500 || SP.chapterIdx <= 0) {
      sampleSeek(0, { play: SP.playing, forceScroll: true });
    } else {
      sampleLoadChapter(SP.chapterIdx - 1, { startMs: 0, autoplay: SP.playing });
    }
  }
  function sampleNext() {
    if (S.current !== 'sample' || !SP.loadedUrl) return;
    const d = sampleData();
    const chs = (d && d.chapters) || [];
    if (SP.chapterIdx >= chs.length - 1) return;
    sampleLoadChapter(SP.chapterIdx + 1, { startMs: 0, autoplay: SP.playing });
  }

  function saveSampleProgress(forcedPercent) {
    if (!SP.loadedUrl) return;
    const d = sampleData();
    if (!d) return;
    const dur = SP.chDur || 0;
    const ms = clamp(Math.round(sampleMs()), 0, dur);
    const total = sampleTotal(d);
    let pct = total ? ((chapterStart(d, SP.chapterIdx) + ms) / total) * 100 : 0;
    if (forcedPercent != null) pct = forcedPercent;
    const chs = d.chapters || [];
    const atEnd = chs.length > 0 && SP.chapterIdx >= chs.length - 1 && dur > 0 && ms >= dur - 250;
    const finished = forcedPercent != null ? forcedPercent >= 100 : (!!SP.finished || atEnd);
    const prog = {
      chapter_idx: SP.chapterIdx, position_ms: ms,
      percent: Math.round(clamp(pct, 0, 100) * 10) / 10,
      finished, updated_at: Date.now(),
    };
    store.saveSampleProgress(prog);
    window.dispatchEvent(new CustomEvent('rf:progress', { detail: { type: 'sample' } }));
  }

  function setSampleSpeed(v) {
    sprefs.speed = clamp(Number(v) || 1, 0.5, 2);
    saveSprefs();
    applySampleAudio();
    updateSampleUI();
    syncPanelUI();
  }
  function cycleSampleSpeed() {
    const next = SPEEDS.find((s) => s > sprefs.speed + 0.01);
    setSampleSpeed(next != null ? next : SPEEDS[0]);
    toast(`Velocidad ${fmtSpeed(sprefs.speed)}`, 'info', 1200);
  }
  function setSampleVolume(v) {
    sprefs.volume = clamp(Number(v) || 0, 0, 1);
    saveSprefs();
    applySampleAudio();
    if (S.ui.volVal) S.ui.volVal.textContent = `${Math.round(sprefs.volume * 100)}%`;
    if (S.ui.vol) { S.ui.vol.value = String(sprefs.volume); setRangeFill(S.ui.vol); }
  }
  function toggleAutoScroll(force) {
    sprefs.autoScroll = force != null ? !!force : !sprefs.autoScroll;
    saveSprefs();
    syncPanelUI();
    toast(sprefs.autoScroll ? 'Desplazamiento automático activado' : 'Desplazamiento automático desactivado', 'info', 1500);
  }
  function toggleAutoPage(force) {
    prefs.autoPage = force != null ? !!force : !prefs.autoPage;
    savePrefs();
    syncPanelUI();
    toast(prefs.autoPage ? 'Auto-página activada' : 'Auto-página desactivada', 'info', 1500);
  }

  /* ─────────────────────────── Temporizador ─────────────────────────── */
  function clearSleepInterval() {
    if (SP.sleepInterval) { clearInterval(SP.sleepInterval); SP.sleepInterval = 0; }
  }
  function setSleepMode(mode, silent) {
    const val = String(mode == null ? 'off' : mode);
    SP.sleepMode = SLEEP_OPTS.some(([v]) => v === val) ? val : 'off';
    clearSleepInterval();
    SP.sleepUntil = 0;
    if (SP.sleepMode !== 'off' && SP.sleepMode !== 'end') {
      SP.sleepUntil = Date.now() + Number(SP.sleepMode) * 60000;
      SP.sleepInterval = setInterval(checkSleep, 1000);
      if (!silent) toast(`Temporizador: ${SP.sleepMode} minutos`, 'info', 1800);
    } else if (SP.sleepMode === 'end' && !silent) {
      toast('Se detendrá al terminar el capítulo', 'info', 1800);
    }
    if (S.ui.sleep) S.ui.sleep.value = SP.sleepMode;
    updateTimerUI();
  }
  function checkSleep() {
    if (SP.sleepMode === 'off' || SP.sleepMode === 'end') { clearSleepInterval(); return; }
    if (Date.now() >= SP.sleepUntil) {
      SP.sleepMode = 'off';
      SP.sleepUntil = 0;
      clearSleepInterval();
      if (S.ui.sleep) S.ui.sleep.value = 'off';
      if (SP.playing) samplePause();
      updateTimerUI();
      toast('Temporizador: reproducción pausada', 'info', 2800);
      return;
    }
    updateTimerUI();
  }
  function updateTimerUI() {
    const btn = S.ui.timer;
    if (!btn) return;
    let mode = 'off';
    let label = '';
    let html = '';
    if (SP.sleepMode === 'end') {
      mode = 'end'; label = 'Fin';
      html = `<span class="rd-ctl-ictext">${icon('timer', 15)}<span>Fin</span></span>`;
    } else if (SP.sleepMode !== 'off' && SP.sleepUntil) {
      const left = Math.max(0, Math.ceil((SP.sleepUntil - Date.now()) / 1000));
      label = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
      mode = 'min';
      html = `<span class="rd-ctl-ictext">${icon('timer', 15)}<span>${label}</span></span>`;
    } else {
      label = 'off';
      html = icon('timer', 21);
    }
    if (btn.dataset.timerKey !== `${mode}|${label}`) {
      btn.dataset.timerKey = `${mode}|${label}`;
      btn.innerHTML = html;
    }
    btn.classList.toggle('is-active', mode !== 'off');
    btn.title = mode === 'off' ? 'Temporizador' : (mode === 'end' ? 'Se detendrá al terminar el capítulo' : `Temporizador: ${label}`);
  }

  /* ─────────────────────────── Vista previa de la voz neuronal ─────────────────────────── */
  function previewAudio() {
    if (!S.preview) {
      const a = new Audio(dataUrl('data/preview.wav'));
      a.preload = 'none';
      a.addEventListener('ended', () => { S.previewPlaying = false; syncPreviewButton(); });
      a.addEventListener('pause', () => { S.previewPlaying = false; syncPreviewButton(); });
      a.addEventListener('error', () => {
        S.previewPlaying = false; syncPreviewButton();
        toast('No se pudo cargar la vista previa de la voz', 'error', 3600);
      });
      S.preview = a;
    }
    return S.preview;
  }
  function syncPreviewButton() {
    const b = S.ui.previewBtn;
    if (!b) return;
    b.innerHTML = `${icon(S.previewPlaying ? 'pause' : 'play', 15)}<span>${S.previewPlaying ? 'Pausar vista previa' : 'Probar voz neuronal'}</span>`;
  }
  function stopPreview() {
    if (S.preview && !S.preview.paused) { try { S.preview.pause(); } catch (_) {} }
    S.previewPlaying = false;
    syncPreviewButton();
  }
  function togglePreview() {
    const a = previewAudio();
    if (S.previewPlaying) { try { a.pause(); } catch (_) {} return; }
    if (SP.playing) samplePause();
    try { a.currentTime = 0; } catch (_) {}
    let p;
    try { p = a.play(); } catch (_) { p = null; }
    if (p && typeof p.then === 'function') {
      p.then(() => { S.previewPlaying = true; syncPreviewButton(); })
        .catch(() => toast('No se pudo reproducir la vista previa', 'error', 3200));
    }
  }

  /* ─────────────────────────── Media Session ─────────────────────────── */
  function updateMediaMetadata() {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    const d = sampleData();
    const chs = (d && d.chapters) || [];
    const ch = chs[SP.chapterIdx];
    const artwork = [];
    if (d && d.cover_url) artwork.push({ src: dataUrl(d.cover_url), sizes: '640x906', type: 'image/jpeg' });
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: (ch && ch.title) || (d && d.title) || 'La metamorfosis',
        artist: (d && d.author) || 'Franz Kafka',
        album: (d && d.title) || 'La metamorfosis',
        artwork,
      });
    } catch (_) {}
  }
  function updateMediaState(state) {
    if (!('mediaSession' in navigator)) return;
    try { navigator.mediaSession.playbackState = state; } catch (_) {}
  }
  function updateMediaPosition() {
    if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
    const dur = (SP.chDur || 0) / 1000;
    if (!(dur > 0)) return;
    try {
      const pos = clamp(sampleMs() / 1000, 0, dur);
      navigator.mediaSession.setPositionState({ duration: dur, playbackRate: SP.audio ? (SP.audio.playbackRate || 1) : 1, position: Math.min(pos, dur) });
    } catch (_) {}
  }
  let mediaBound = false;
  function bindMediaSession() {
    if (mediaBound || !('mediaSession' in navigator)) return;
    mediaBound = true;
    const ms = navigator.mediaSession;
    const set = (action, fn) => { try { ms.setActionHandler(action, fn); } catch (_) {} };
    set('play', () => {
      if (S.current === 'sample') safeSamplePlay();
      else if (S.current === 'web' && !W.playing) startWebPlayback();
    });
    set('pause', () => {
      if (S.current === 'sample') samplePause();
      else if (S.current === 'web' && W.playing) pauseWebPlayback();
    });
    set('seekbackward', () => { if (S.current === 'sample') sampleSeek(sampleMs() - 10000); });
    set('seekforward', () => { if (S.current === 'sample') sampleSeek(sampleMs() + 30000); });
    set('seekto', (e) => { if (S.current === 'sample' && e && e.seekTime != null) sampleSeek(Number(e.seekTime) * 1000); });
    set('previoustrack', () => { if (S.current === 'sample') samplePrev(); });
    set('nexttrack', () => { if (S.current === 'sample') sampleNext(); });
  }

  /* ─────────────────────────── Descargas de la muestra ─────────────────────────── */
  async function openDownloads() {
    let manifest = null;
    try {
      if (RF.App && typeof RF.App.loadExports === 'function') manifest = await RF.App.loadExports();
      else {
        const res = await fetch(dataUrl('data/exports.json'));
        if (res.ok) manifest = await res.json();
      }
    } catch (_) { manifest = null; }
    if (!manifest || typeof manifest !== 'object') {
      toast('No se pudieron cargar las descargas. Comprueba tu conexión.', 'error', 4400);
      return;
    }
    const order = ['m4b', 'mp3', 'opus', 'srt', 'vtt', 'json'];
    const rows = order.filter((k) => manifest[k]).map((k) => {
      const e = manifest[k];
      const [title, sub, ic] = DL_META[k] || [k.toUpperCase(), 'Archivo', 'download'];
      const href = dataUrl('data/' + String(e.file || '').replace(/^\/+/, ''));
      return `<a class="dl-item" href="${esc(href)}" download="${esc(e.filename || k)}" data-dl="${esc(k)}">
        <span class="dl-ic">${icon(ic, 19)}</span>
        <span class="dl-text"><b>${esc(title)}</b><small>${esc(sub)} · ${esc(RF.fmtBytes(e.bytes || 0))}</small></span>
        <span class="dl-arrow">${icon('download', 18)}</span>
      </a>`;
    }).join('');
    if (!rows) { toast('Las descargas aún no están disponibles', 'info', 3000); return; }
    const m = openModal(`<div class="modal sheet dl-sheet" role="dialog" aria-modal="true" aria-label="Descargar La metamorfosis" tabindex="-1">
      <div class="sheet-head">
        <div class="sheet-head-text">
          <div class="sheet-title">Descargar «La metamorfosis»</div>
          <div class="sheet-sub">Llévatela en audio o con subtítulos sincronizados. Los archivos se descargan desde este sitio.</div>
        </div>
        <button class="icon-btn" data-x type="button" aria-label="Cerrar">${icon('x', 20)}</button>
      </div>
      <div class="modal-body"><div class="dl-list">${rows}</div></div>
      <div class="modal-foot"><button class="btn" data-x type="button">Volver</button></div>
    </div>`);
    m.el.querySelectorAll('[data-dl]').forEach((a) => {
      a.addEventListener('click', () => setTimeout(() => { try { m.close(); } catch (_) {} }, 500));
    });
  }

  /* ─────────────────────────── Libros subidos: texto ─────────────────────────── */
  function sentencesOf(i) {
    if (W.sentCache.has(i)) return W.sentCache.get(i);
    const list = RF.splitSentences(W.paras[i] || '');
    W.sentCache.set(i, list);
    return list;
  }
  function buildOffsets() {
    let acc = 0;
    W.offsets = W.paras.map((p) => {
      const at = acc;
      acc += String(p).length + 1;
      return at;
    });
    W.total = Math.max(1, acc);
  }
  function percentAt(i, j) {
    if (!W.total) return 0;
    let off = W.offsets[i] || 0;
    const list = sentencesOf(i);
    for (let k = 0; k < j && k < list.length; k++) off += list[k].length + 1;
    return clamp(Math.round((off / W.total) * 100), 0, 100);
  }
  function paragraphAtPercent(pct) {
    if (!W.paras.length) return 0;
    const target = (W.total * clamp(Number(pct) || 0, 0, 100)) / 100;
    let lo = 0, hi = W.paras.length - 1, idx = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if ((W.offsets[mid] || 0) <= target) { idx = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return idx;
  }

  function renderWebText() {
    const host = S.ui.article;
    if (!host) return;
    W.sentCache = new Map();
    const html = W.paras.map((_, i) => {
      const list = sentencesOf(i);
      return `<p class="rd-p" data-p="${i}">${list.map((s, j) => `<span class="rd-s" data-p="${i}" data-s="${j}">${esc(s)}</span>`).join(' ')}</p>`;
    }).join('');
    host.className = 'rd-article is-web' + (prefs.readerFont === 'sans' ? ' is-sans' : '');
    host.innerHTML = html || '<p class="rd-empty">Este libro no tiene texto disponible.</p>';
  }

  function highlightWeb(scroll) {
    const host = S.ui.article;
    if (!host) return;
    $$('.rd-s.active', host).forEach((el) => el.classList.remove('active'));
    $$('.rd-p.is-current', host).forEach((el) => el.classList.remove('is-current'));
    const p = host.querySelector(`.rd-p[data-p="${W.para}"]`);
    let target = null;
    if (p) {
      p.classList.add('is-current');
      target = p.querySelector(`.rd-s[data-s="${W.sent}"]`) || p;
      if (target && target.classList.contains('rd-s')) target.classList.add('active');
    }
    if (scroll && target) scrollToEl(target, S.ui.scroll);
    updateMarkButton();
  }

  /* ─────────────────────────── PDF (texto por página y render) ─────────────────────────── */
  function pdfSentences(page) {
    if (W.pdfSentCache.has(page)) return W.pdfSentCache.get(page);
    const rec = W.pdfPages[page];
    const list = RF.splitSentences(rec && rec.text ? rec.text : '');
    W.pdfSentCache.set(page, list);
    return list;
  }
  function pdfPercent(page, sent) {
    if (!W.pdfTotal) return 0;
    const list = pdfSentences(page);
    const frac = list.length ? Math.min(1, (sent + 1) / list.length) : 0;
    return clamp(Math.round(((page + frac) / W.pdfTotal) * 100), 0, 100);
  }
  function pdfPageAtPercent(pct) {
    if (!W.pdfTotal) return 0;
    const p = Math.floor((clamp(Number(pct) || 0, 0, 100) / 100) * W.pdfTotal);
    return clamp(p, 0, W.pdfTotal - 1);
  }
  function nextReadablePage(from, dir = 1) {
    let p = from + dir;
    while (p >= 0 && p < W.pdfTotal) {
      if (pdfSentences(p).length) return p;
      p += dir;
    }
    return -1;
  }
  function zoomLabel() { return prefs.pdfZoom > 0 ? `${Math.round(prefs.pdfZoom * 100)}%` : 'Ajustar'; }
  function applyZoomLabel() {
    const el = S.ui.pdfZoom;
    if (!el) return;
    el.textContent = zoomLabel();
    el.title = prefs.pdfZoom > 0 ? 'Restablecer zoom (ajustar a la pantalla)' : 'Ajustar a la pantalla';
  }
  function stepZoom(delta) {
    if (!delta) prefs.pdfZoom = 0;
    else if (prefs.pdfZoom <= 0) prefs.pdfZoom = delta > 0 ? 1.25 : 0.8;
    else {
      const cur = Math.max(1, ZOOM_STEPS.indexOf(prefs.pdfZoom));
      const idx = clamp(cur + (delta > 0 ? 1 : -1), 0, ZOOM_STEPS.length - 1);
      prefs.pdfZoom = ZOOM_STEPS[idx];
    }
    prefs.pdfZoom = clamp(prefs.pdfZoom, 0, 3);
    savePrefs();
    applyZoomLabel();
    if (W.mode === 'pdf' && W.pdfDoc) renderPdfPage(W.pdfPage, { keepScroll: true });
  }

  function cancelPdfRender() {
    W.renderToken++;
    if (W.renderTask) { try { W.renderTask.cancel(); } catch (_) {} W.renderTask = null; }
  }
  function destroyPdf() {
    cancelPdfRender();
    try {
      if (W.pdfTask && typeof W.pdfTask.destroy === 'function') W.pdfTask.destroy();
      else if (W.pdfDoc && typeof W.pdfDoc.destroy === 'function') W.pdfDoc.destroy();
    } catch (_) {}
    W.pdfTask = null; W.pdfDoc = null; W.pdfTotal = 0; W.pdfPages = []; W.pdfSentCache = new Map();
    W.pdfPage = 0; W.pdfSent = 0;
    const canvas = S.ui.canvas;
    if (canvas) { try { canvas.width = 0; canvas.height = 0; } catch (_) {} }
    if (S.ui.pdfPage) S.ui.pdfPage.style.width = '';
    if (S.ui.pdfNow) { S.ui.pdfNow.innerHTML = ''; S.ui.pdfNow.classList.add('hidden'); }
    if (S.ui.pdfLoad) S.ui.pdfLoad.classList.add('hidden');
  }

  async function renderPdfPage(n, opts = {}) {
    if (!S.root || !W.pdfDoc) return;
    const host = S.ui.pdfScroll, wrap = S.ui.pdfPage, canvas = S.ui.canvas, loading = S.ui.pdfLoad;
    if (!host || !wrap || !canvas) return;
    const num = clamp(Math.floor(Number(n) || 0), 0, W.pdfTotal - 1);
    cancelPdfRender();
    const token = W.renderToken;
    if (loading) { loading.textContent = 'Cargando página…'; loading.classList.remove('hidden'); }
    try {
      const page = await W.pdfDoc.getPage(num + 1);
      if (token !== W.renderToken || !W.pdfDoc) return;
      const base = page.getViewport({ scale: 1 });
      const avail = Math.max(220, host.clientWidth - (window.innerWidth < 640 ? 20 : 56));
      W.fitScale = avail / base.width;
      W.scale = prefs.pdfZoom > 0 ? W.fitScale * prefs.pdfZoom : W.fitScale;
      const vp = page.getViewport({ scale: W.scale });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(vp.width * dpr));
      canvas.height = Math.max(1, Math.floor(vp.height * dpr));
      canvas.style.width = `${Math.floor(vp.width)}px`;
      canvas.style.height = `${Math.floor(vp.height)}px`;
      wrap.style.width = `${Math.floor(vp.width)}px`;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (ctx) { ctx.save(); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.restore(); }
      const task = page.render({ canvasContext: ctx, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null });
      W.renderTask = task;
      await task.promise;
      if (token !== W.renderToken || !W.pdfDoc) return;
      W.renderTask = null;
      if (loading) loading.classList.add('hidden');
      if (opts.scrollTop && host) {
        try { host.scrollTo({ top: 0, left: 0, behavior: 'auto' }); }
        catch (_) { host.scrollTop = 0; host.scrollLeft = 0; }
      }
    } catch (err) {
      if (token !== W.renderToken) return;
      if (err && err.name === 'RenderingCancelledException') return;
      if (loading) { loading.textContent = 'No se pudo dibujar esta página'; loading.classList.remove('hidden'); }
    }
  }

  function renderPdfNow() {
    const el = S.ui.pdfNow;
    if (!el) return;
    if (W.mode !== 'pdf') { el.classList.add('hidden'); el.innerHTML = ''; return; }
    const list = pdfSentences(W.pdfPage);
    const text = list[W.pdfSent] || '';
    if (!text) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    el.classList.remove('hidden');
    el.innerHTML = `<span class="rd-pdf-now-label">Leyendo</span><span class="rd-pdf-now-text">${esc(text)}</span>`;
  }

  function saveWebProgress(forcedPct) {
    if (!W.id) return;
    const map = store.webProgress();
    const entry = {
      percent: forcedPct != null ? forcedPct : (W.mode === 'pdf' ? pdfPercent(W.pdfPage, W.pdfSent) : percentAt(W.para, W.sent)),
      updatedAt: Date.now(),
    };
    if (W.mode === 'pdf') { entry.page = W.pdfPage; entry.sent = W.pdfSent; entry.mode = 'pdf'; }
    else { entry.para = W.para; entry.sent = W.sent; }
    map[W.id] = entry;
    store.saveWebProgress(map);
    store.setLast({ type: 'web', id: W.id });
    window.dispatchEvent(new CustomEvent('rf:progress', { detail: { type: 'web', id: W.id } }));
  }

  function updateWebUI() {
    if (!S.root || S.current !== 'web' || !W.id) return;
    updatePlayUI();
    if (S.ui.rate) S.ui.rate.textContent = fmtSpeed(prefs.rate);
    if (W.mode === 'pdf') {
      const pct = pdfPercent(W.pdfPage, W.pdfSent);
      const pos = `Página ${W.pdfPage + 1} de ${W.pdfTotal || 1}`;
      if (!draggingSeek && S.ui.seek) { S.ui.seek.value = String(Math.round(pct * 10)); setRangeFill(S.ui.seek); }
      if (S.ui.timeA) S.ui.timeA.textContent = `${pct}%`;
      if (S.ui.timeB) S.ui.timeB.textContent = pos;
      if (S.ui.timeMid) S.ui.timeMid.textContent = '';
      if (S.ui.pdfPos) S.ui.pdfPos.textContent = pos;
      if (S.ui.prev) { S.ui.prev.disabled = W.pdfPage <= 0; S.ui.prev.setAttribute('aria-label', 'Página anterior'); S.ui.prev.title = 'Página anterior'; }
      if (S.ui.next) { S.ui.next.disabled = !W.pdfDoc || W.pdfPage >= W.pdfTotal - 1; S.ui.next.setAttribute('aria-label', 'Página siguiente'); S.ui.next.title = 'Página siguiente'; }
      const pdfPrev = $('#rdPdfPrev', S.root), pdfNext = $('#rdPdfNext', S.root);
      if (pdfPrev) pdfPrev.disabled = W.pdfPage <= 0;
      if (pdfNext) pdfNext.disabled = !W.pdfDoc || W.pdfPage >= Math.max(0, W.pdfTotal - 1);
      applyZoomLabel();
      renderPdfNow();
    } else {
      const pct = percentAt(W.para, W.sent);
      const pos = `Párrafo ${W.para + 1} de ${W.paras.length}`;
      if (!draggingSeek && S.ui.seek) { S.ui.seek.value = String(Math.round(pct * 10)); setRangeFill(S.ui.seek); }
      if (S.ui.timeA) S.ui.timeA.textContent = `${pct}%`;
      if (S.ui.timeB) S.ui.timeB.textContent = pos;
      if (S.ui.timeMid) S.ui.timeMid.textContent = '';
      if (S.ui.prev) { S.ui.prev.disabled = W.para <= 0 && W.sent <= 0; S.ui.prev.setAttribute('aria-label', 'Párrafo anterior'); S.ui.prev.title = 'Párrafo anterior'; }
      if (S.ui.next) { S.ui.next.disabled = W.para >= W.paras.length - 1; S.ui.next.setAttribute('aria-label', 'Párrafo siguiente'); S.ui.next.title = 'Párrafo siguiente'; }
    }
    updateMarkButton();
  }

  /* ─────────────────────────── Voz del dispositivo ─────────────────────────── */
  function stopSpeech() {
    try { if (window.speechSynthesis) speechSynthesis.cancel(); } catch (_) {}
    W.utter = null;
  }

  function speakText(text, onEnd) {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'es-ES';
    u.rate = clamp(prefs.rate, 0.6, 2);
    const voice = voiceByURI(prefs.voiceURI);
    if (voice) u.voice = voice;
    const token = ++W.token;
    u.onend = () => { if (token !== W.token || !W.playing) return; onEnd(); };
    u.onerror = (ev) => {
      if (token !== W.token) return;
      const err = (ev && ev.error) || '';
      if (err === 'interrupted' || err === 'canceled') return;
      W.playing = false;
      releaseWake();
      updatePlayUI();
      saveWebProgress();
      toast('La voz del dispositivo se detuvo. Pulsa Reproducir para continuar.', 'error', 4800);
    };
    W.utter = u;
    try { speechSynthesis.speak(u); }
    catch (_) {
      W.playing = false; updatePlayUI();
      toast('No se pudo iniciar la voz del dispositivo', 'error', 3600);
    }
  }

  function startWebPlayback() {
    if (S.current !== 'web' || !W.id) return;
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      toast('Este navegador no permite leer en voz alta. Prueba con Chrome, Edge o Safari.', 'error', 5600);
      return;
    }
    if (W.playing) { pauseWebPlayback(); return; }
    if (W.mode === 'pdf') {
      if (!W.pdfDoc || !W.pdfTotal) return;
      if (W.finished) { W.finished = false; W.pdfPage = 0; W.pdfSent = 0; }
      let list = pdfSentences(W.pdfPage);
      if (!list.length) {
        const nxt = nextReadablePage(W.pdfPage, 1);
        if (nxt >= 0) {
          W.pdfPage = nxt; W.pdfSent = 0;
          renderPdfPage(nxt, { scrollTop: true });
          list = pdfSentences(nxt);
          updateWebUI();
          saveWebProgress();
        }
      }
      if (!list.length) { toast('Este PDF no tiene texto legible para leer en voz alta', 'info', 3200); return; }
      W.playing = true;
      W.token++;
      acquireWake();
      updatePlayUI();
      speakPdfCurrent();
      return;
    }
    if (W.finished) { W.finished = false; W.para = 0; W.sent = 0; }
    let p = W.para;
    while (p < W.paras.length && !sentencesOf(p).length) p++;
    if (p >= W.paras.length) { toast('Este libro no tiene texto legible para leer en voz alta', 'info', 3200); return; }
    if (p !== W.para) { W.para = p; W.sent = 0; }
    W.playing = true;
    W.token++;
    acquireWake();
    refreshVoices();
    updatePlayUI();
    speakCurrent();
  }

  function pauseWebPlayback() {
    W.playing = false;
    W.token++;
    stopSpeech();
    releaseWake();
    updatePlayUI();
    saveWebProgress();
  }

  function speakCurrent() {
    if (!W.playing) return;
    if (W.mode === 'pdf') { speakPdfCurrent(); return; }
    let list = sentencesOf(W.para);
    if (W.sent >= list.length) { W.sent = 0; W.para++; }
    while (W.para < W.paras.length && !sentencesOf(W.para).length) { W.sent = 0; W.para++; }
    if (W.para >= W.paras.length) { finishWebBook(); return; }
    list = sentencesOf(W.para);
    const text = list[W.sent];
    if (!text) { advanceWeb(); return; }
    speakText(text, () => { advanceWeb(); });
    highlightWeb(true);
    updateWebUI();
    saveWebProgress();
  }

  function advanceWeb() {
    if (W.mode !== 'text') return;
    const list = sentencesOf(W.para);
    if (W.sent + 1 < list.length) W.sent++;
    else { W.sent = 0; W.para++; }
    while (W.para < W.paras.length && !sentencesOf(W.para).length) { W.sent = 0; W.para++; }
    if (W.para >= W.paras.length) { finishWebBook(); return; }
    saveWebProgress();
    updateWebUI();
    highlightWeb(true);
    if (W.playing) speakCurrent();
  }

  function finishWebBook() {
    W.playing = false;
    W.finished = true;
    W.token++;
    stopSpeech();
    releaseWake();
    W.para = Math.max(0, W.paras.length - 1);
    W.sent = Math.max(0, sentencesOf(W.para).length - 1);
    saveWebProgress(100);
    updateWebUI();
    highlightWeb(true);
    toast('Has terminado el libro', 'success', 4000);
  }

  function speakPdfCurrent() {
    if (!W.playing || W.mode !== 'pdf') return;
    let list = pdfSentences(W.pdfPage);
    if (!list.length || W.pdfSent >= list.length) {
      const nxt = nextReadablePage(W.pdfPage, 1);
      if (nxt < 0) { finishPdfBook(); return; }
      W.pdfPage = nxt; W.pdfSent = 0;
      renderPdfPage(nxt, { scrollTop: true });
      list = pdfSentences(nxt);
      updateWebUI();
      saveWebProgress();
    }
    const text = list[W.pdfSent];
    if (!text) { advancePdf(); return; }
    speakText(text, () => { if (W.playing) advancePdf(); });
    renderPdfNow();
    updateMarkButton();
  }

  function advancePdf() {
    if (!W.playing || W.mode !== 'pdf') return;
    const list = pdfSentences(W.pdfPage);
    if (W.pdfSent + 1 < list.length) {
      W.pdfSent++;
      saveWebProgress();
      updateWebUI();
      speakPdfCurrent();
      return;
    }
    if (!prefs.autoPage) {
      W.playing = false;
      W.token++;
      stopSpeech();
      releaseWake();
      W.finished = false;
      saveWebProgress();
      updatePlayUI();
      updateWebUI();
      toast('Fin de la página. Activa «Auto-página» o pasa a la siguiente para continuar.', 'info', 3400);
      return;
    }
    const nxt = nextReadablePage(W.pdfPage, 1);
    if (nxt < 0) { finishPdfBook(); return; }
    W.pdfPage = nxt;
    W.pdfSent = 0;
    W.finished = false;
    renderPdfPage(nxt, { scrollTop: true });
    saveWebProgress();
    updateWebUI();
    speakPdfCurrent();
  }

  function finishPdfBook() {
    W.playing = false;
    W.finished = true;
    W.token++;
    stopSpeech();
    releaseWake();
    W.pdfPage = Math.max(0, W.pdfTotal - 1);
    const list = pdfSentences(W.pdfPage);
    W.pdfSent = Math.max(0, list.length - 1);
    saveWebProgress(100);
    updateWebUI();
    renderPdfPage(W.pdfPage, { scrollTop: true });
    toast('Has terminado el libro', 'success', 4000);
  }

  function seekTo(para, sent, opts = {}) {
    if (S.current !== 'web' || !W.id) return;
    const shouldPlay = opts.play != null ? !!opts.play : W.playing;
    W.playing = false;
    W.token++;
    stopSpeech();
    releaseWake();
    W.para = clamp(Number(para) || 0, 0, Math.max(0, W.paras.length - 1));
    while (W.para < W.paras.length - 1 && !sentencesOf(W.para).length) W.para++;
    const list = sentencesOf(W.para);
    W.sent = clamp(Number(sent) || 0, 0, Math.max(0, list.length - 1));
    W.finished = false;
    updateWebUI();
    highlightWeb(opts.scroll === true);
    saveWebProgress();
    if (shouldPlay) {
      W.playing = true;
      W.token++;
      acquireWake();
      updatePlayUI();
      speakCurrent();
    } else {
      updatePlayUI();
    }
  }

  function stepParagraph(delta) {
    if (S.current !== 'web' || W.mode !== 'text') return;
    const target = clamp((W.para || 0) + delta, 0, Math.max(0, W.paras.length - 1));
    if (target === W.para) { seekTo(target, 0, { play: W.playing, scroll: true }); return; }
    seekTo(target, 0, { play: W.playing, scroll: true });
  }

  function seekPage(n, opts = {}) {
    if (S.current !== 'web' || W.mode !== 'pdf' || !W.pdfDoc) return;
    const shouldPlay = opts.play != null ? !!opts.play : W.playing;
    W.playing = false;
    W.token++;
    stopSpeech();
    releaseWake();
    let p = clamp(Number(n) || 0, 0, W.pdfTotal - 1);
    if (shouldPlay && !pdfSentences(p).length) {
      const dir = opts.dir || 1;
      const alt = nextReadablePage(p - dir, dir);
      if (alt >= 0) p = alt;
    }
    W.pdfPage = p;
    const list = pdfSentences(p);
    const wanted = opts.sent != null ? Number(opts.sent) || 0 : 0;
    W.pdfSent = clamp(wanted, 0, Math.max(0, list.length - 1));
    W.finished = false;
    renderPdfPage(p, { scrollTop: opts.keepScroll !== true });
    updateWebUI();
    saveWebProgress();
    if (shouldPlay) {
      if (!list.length) {
        const alt = nextReadablePage(p, 1);
        if (alt >= 0) { seekPage(alt, { play: true }); return; }
        W.playing = false;
        updatePlayUI();
        return;
      }
      W.playing = true;
      W.token++;
      acquireWake();
      updatePlayUI();
      speakPdfCurrent();
    } else {
      updatePlayUI();
    }
  }

  function stepPage(delta) {
    if (S.current !== 'web') return;
    if (W.mode === 'pdf') seekPage(W.pdfPage + delta, { play: W.playing, dir: delta > 0 ? 1 : -1 });
    else stepParagraph(delta);
  }

  function webSetRate(value, restart) {
    prefs.rate = clamp(Number(value) || 1, 0.6, 2);
    savePrefs();
    if (S.ui.rateVal) S.ui.rateVal.textContent = fmtSpeed(prefs.rate);
    if (S.ui.rateRange) { S.ui.rateRange.value = String(prefs.rate); setRangeFill(S.ui.rateRange); }
    if (S.ui.rate && S.current === 'web') S.ui.rate.textContent = fmtSpeed(prefs.rate);
    if (restart && W.playing) { W.token++; stopSpeech(); speakCurrent(); }
  }
  function cycleWebRate() {
    const next = SPEEDS.find((s) => s > prefs.rate + 0.01);
    webSetRate(next != null ? next : SPEEDS[0], true);
    toast(`Velocidad ${fmtSpeed(prefs.rate)}`, 'info', 1200);
  }

  /* ─────────────────────────── Abrir y cerrar el lector ─────────────────────────── */
  function openShell(kind, layout) {
    ensureReader();
    if (!S.root) return;
    const wasOpen = S.open;
    if (wasOpen) stopCurrentMode();
    S.open = true;
    S.current = kind;
    S.root.classList.remove('hidden');
    S.ui.rd.setAttribute('data-mode', layout);
    if (kind !== 'sample') stopPreview();
    syncModeVisibility(layout);
    document.body.classList.add('reader-open');
    const already = history.state && history.state.rfReader;
    try {
      if (wasOpen || already) history.replaceState({ rfReader: kind }, '', location.pathname + location.search + '#leer');
      else history.pushState({ rfReader: kind }, '', location.pathname + location.search + '#leer');
    } catch (_) {}
    setTimeout(() => { try { S.ui.rd.focus({ preventScroll: true }); } catch (_) {} }, 30);
  }

  function stopSample() {
    stopPreview();
    if (SP.loadedUrl) saveSampleProgress();
    if (SP.audio) { try { SP.audio.pause(); } catch (_) {} }
    SP.playing = false;
    SP.pendingAutoplay = false;
    SP.pendingSeek = null;
    stopSampleRaf();
    if (SP.sleepMode !== 'off') {
      clearSleepInterval();
      SP.sleepMode = 'off';
      SP.sleepUntil = 0;
      if (S.ui.sleep) S.ui.sleep.value = 'off';
      updateTimerUI();
    }
    releaseWake();
    updateMediaState('none');
  }

  function stopWeb() {
    W.token++;
    W.playing = false;
    stopSpeech();
    releaseWake();
    if (W.id) saveWebProgress();
    destroyPdf();
    W.id = null; W.meta = null; W.paras = []; W.sentCache = new Map();
    W.offsets = []; W.total = 0; W.para = 0; W.sent = 0; W.finished = false;
    W.mode = 'text'; W.utter = null; W.fallbackText = false;
  }

  function stopCurrentMode() {
    if (S.current === 'sample') stopSample();
    else if (S.current === 'web') stopWeb();
    S.current = null;
  }

  function closeReader() {
    if (!S.open) return;
    if (S.panelOpen) togglePanel(false);
    stopCurrentMode();
    S.open = false;
    S.seq++;
    if (S.root) S.root.classList.add('hidden');
    document.body.classList.remove('reader-open');
    document.title = BASE_TITLE;
    updatePlayUI();
    window.dispatchEvent(new CustomEvent('rf:reader-closed'));
  }

  function requestClose() {
    if (!S.open) return;
    if (S.panelOpen) { togglePanel(false); return; }
    if (history.state && history.state.rfReader) {
      try { history.back(); return; } catch (_) {}
    }
    closeReader();
  }

  async function openSample(opts = {}) {
    let d = sampleData();
    if (!d && RF.App && typeof RF.App.loadSample === 'function') {
      try { d = await RF.App.loadSample(); } catch (_) { d = null; }
    }
    if (!d || !(d.chapters || []).length) {
      toast('No se pudo cargar «La metamorfosis». Comprueba tu conexión.', 'error', 4600);
      return;
    }
    const chs = d.chapters;
    S.seq++;
    const saved = store.sampleProgress();
    let chapterIdx, startMs, fresh = false;
    if (opts.chapterIdx != null || opts.timeMs != null) {
      chapterIdx = opts.chapterIdx != null ? Number(opts.chapterIdx) : (Number(saved.chapter_idx) || 0);
      startMs = opts.timeMs != null ? Number(opts.timeMs) : 0;
    } else {
      chapterIdx = Number(saved.chapter_idx) || 0;
      startMs = saved.finished ? 0 : (Number(saved.position_ms) || 0);
      fresh = !!saved.finished;
    }
    chapterIdx = clamp(Math.floor(chapterIdx) || 0, 0, chs.length - 1);
    startMs = Math.max(0, Number(startMs) || 0);

    openShell('sample', 'sample');
    S.ui.title.textContent = d.title || 'La metamorfosis';
    S.ui.sub.textContent = [d.author || '', 'Voz neuronal'].filter(Boolean).join(' · ');
    document.title = `${d.title || 'La metamorfosis'} · ReadFlow`;
    applyReadingStyle();
    S.ui.article.className = 'rd-article is-sample';
    if (S.ui.previewNote) S.ui.previewNote.textContent = d.voice_key ? `Voz neuronal · ${d.voice_key}` : 'Voz neuronal del audiolibro';
    bindMediaSession();
    sampleLoadChapter(chapterIdx, { startMs, autoplay: !!opts.autoplay, scroll: true, skipSave: fresh });
    updateMediaMetadata();
    syncPanelUI();
  }

  async function openWeb(id, opts = {}) {
    const meta = RF.Library.getMeta(id);
    if (!meta) { toast('No se encontró ese libro en este navegador', 'error', 3000); return; }
    const seq = ++S.seq;
    let rec = null;
    try { rec = await RF.Library.loadRecord(id); } catch (_) { rec = null; }
    if (seq !== S.seq) return;
    const paras = rec && Array.isArray(rec.paragraphs) ? rec.paragraphs : null;
    if (!paras || !paras.length) { toast('No se pudo cargar el texto del libro', 'error', 3400); return; }

    let pdfDoc = null, pdfTask = null;
    if (meta.kind === 'PDF') {
      try {
        const blob = await RF.Library.loadBlob(id);
        if (blob) {
          const pdfjs = await RF.ensurePdfJs();
          const buf = new Uint8Array(await blob.arrayBuffer());
          pdfTask = pdfjs.getDocument({ data: buf });
          pdfDoc = await pdfTask.promise;
        }
      } catch (_) {
        try { if (pdfTask && pdfTask.destroy) pdfTask.destroy(); } catch (__) {}
        try { if (pdfDoc && pdfDoc.destroy) pdfDoc.destroy(); } catch (__) {}
        pdfTask = null; pdfDoc = null;
      }
    }
    if (seq !== S.seq) {
      try { if (pdfTask && pdfTask.destroy) pdfTask.destroy(); else if (pdfDoc && pdfDoc.destroy) pdfDoc.destroy(); } catch (_) {}
      return;
    }

    const hasPdf = !!(pdfDoc && meta.kind === 'PDF' && pdfDoc.numPages > 0);
    openShell('web', hasPdf ? 'pdf' : 'text');
    W.id = id; W.meta = meta; W.paras = paras; W.sentCache = new Map();
    W.playing = false; W.finished = false; W.token++; stopSpeech(); W.utter = null;
    W.fallbackText = (meta.kind === 'PDF' && !hasPdf);
    syncModeVisibility(hasPdf ? 'pdf' : 'text');
    S.ui.title.textContent = meta.title || 'Libro';
    S.ui.sub.textContent = [meta.author || '', RF.kindLabel(meta.kind), fmtMinutes(RF.estMinutes(meta.chars))].filter(Boolean).join(' · ');
    document.title = `${meta.title || 'Libro'} · ReadFlow`;
    const saved = store.webProgress()[id] || {};

    if (hasPdf) {
      W.mode = 'pdf';
      W.pdfDoc = pdfDoc; W.pdfTask = pdfTask; W.pdfTotal = pdfDoc.numPages; W.pdfSentCache = new Map();
      let pages = Array.isArray(rec.pages) ? rec.pages.slice() : [];
      if (pages.length !== W.pdfTotal) {
        if (!pages.length) pages = Array.from({ length: W.pdfTotal }, (_, i) => ({ text: paras[Math.min(i, paras.length - 1)] || '' }));
        else if (pages.length < W.pdfTotal) pages = pages.concat(Array.from({ length: W.pdfTotal - pages.length }, () => ({ text: '' })));
        else pages = pages.slice(0, W.pdfTotal);
      }
      W.pdfPages = pages;
      const markPdf = opts.mark && opts.mark.kind === 'pdf' ? opts.mark : null;
      if (opts.mark && opts.mark.kind !== 'pdf') toast('Ese marcador pertenece al modo texto de este PDF', 'info', 2800);
      W.pdfPage = markPdf
        ? clamp(Number(markPdf.page) || 0, 0, W.pdfTotal - 1)
        : (saved.page != null ? clamp(Number(saved.page) || 0, 0, W.pdfTotal - 1) : pdfPageAtPercent(saved.percent || 0));
      const list = pdfSentences(W.pdfPage);
      const wantedSent = markPdf ? (Number(markPdf.sent) || 0) : (saved.page != null ? (Number(saved.sent) || 0) : 0);
      W.pdfSent = clamp(wantedSent, 0, Math.max(0, list.length - 1));
      applyReadingStyle();
      applyZoomLabel();
      updateWebUI();
      renderPdfPage(W.pdfPage, { scrollTop: true });
      saveWebProgress();
    } else {
      W.mode = 'text';
      try { if (pdfTask && pdfTask.destroy) pdfTask.destroy(); } catch (_) {}
      W.pdfDoc = null; W.pdfTask = null;
      buildOffsets();
      const markText = opts.mark && opts.mark.kind !== 'pdf' ? opts.mark : null;
      if (opts.mark && opts.mark.kind === 'pdf') toast('Ese marcador pertenece al modo PDF de este libro', 'info', 2800);
      W.para = markText
        ? clamp(Number(markText.para) || 0, 0, paras.length - 1)
        : (saved.para != null ? clamp(Number(saved.para) || 0, 0, paras.length - 1) : paragraphAtPercent(saved.percent || 0));
      const list = sentencesOf(W.para);
      W.sent = clamp(markText ? (Number(markText.sent) || 0) : (saved.para != null ? (Number(saved.sent) || 0) : 0), 0, Math.max(0, list.length - 1));
      if (W.fallbackText) toast('Mostrando el PDF como texto: el archivo original no está disponible en este navegador.', 'info', 4400);
      renderWebText();
      applyReadingStyle();
      updateWebUI();
      highlightWeb(false);
      requestAnimationFrame(() => { if (S.current === 'web' && W.id === id && W.mode === 'text') highlightWeb(true); });
      saveWebProgress();
    }

    syncPanelUI();
    if (opts.autoplay) setTimeout(() => { if (S.current === 'web' && W.id === id && !W.playing) startWebPlayback(); }, 160);
  }

  async function deleteCurrentBook() {
    if (S.current !== 'web' || !W.id) return;
    const id = W.id;
    const title = (W.meta && W.meta.title) || 'este libro';
    const ok = await confirmDialog({
      title: 'Eliminar libro',
      message: `¿Quitar «${esc(title)}» de este navegador? Se borrarán su texto, su portada y sus marcadores. El archivo original no se toca.`,
      confirmText: 'Eliminar', danger: true,
    });
    if (!ok || S.current !== 'web' || W.id !== id) return;
    await RF.Library.removeBook(id);
    try { await RF.Library.refresh(); } catch (_) {}
    if (S.panelOpen) togglePanel(false);
    closeReader();
    try {
      if (history.state && history.state.rfReader) history.replaceState(null, '', location.pathname + location.search);
    } catch (_) {}
    if (RF.App && typeof RF.App.onLibraryChanged === 'function') RF.App.onLibraryChanged([]);
    toast('Libro eliminado de este navegador', 'info', 2600);
  }

  function prevAction() {
    if (S.current === 'sample') samplePrev();
    else if (S.current === 'web') { if (W.mode === 'pdf') stepPage(-1); else stepParagraph(-1); }
  }
  function nextAction() {
    if (S.current === 'sample') sampleNext();
    else if (S.current === 'web') { if (W.mode === 'pdf') stepPage(1); else stepParagraph(1); }
  }

  /* ─────────────────────────── Eventos del lector ─────────────────────────── */
  function onRootClick(e) {
    if (!S.open) return;
    const t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('[data-rd-close-panel]')) { togglePanel(false); return; }
    if (t.closest('[data-rd-back]')) { requestClose(); return; }
    if (t.closest('[data-rd-settings]')) { togglePanel(); return; }
    if (t.closest('[data-rd-mark]')) { toggleMark(); return; }
    if (t.closest('[data-rd-chapters]')) { if (RF.App && RF.App.openChaptersModal) RF.App.openChaptersModal(); return; }
    if (t.closest('[data-rd-download]')) { openDownloads(); return; }
    if (t.closest('[data-rd-play]')) { if (S.current === 'sample') sampleTogglePlay(); else startWebPlayback(); return; }
    if (t.closest('[data-rd-prev]')) { prevAction(); return; }
    if (t.closest('[data-rd-next]')) { nextAction(); return; }
    if (t.closest('[data-rd-back10]')) { sampleSeek(sampleMs() - 10000, { play: SP.playing, scroll: true }); return; }
    if (t.closest('[data-rd-fwd30]')) { sampleSeek(sampleMs() + 30000, { play: SP.playing, scroll: true }); return; }
    if (t.closest('[data-rd-rate]')) { if (S.current === 'sample') cycleSampleSpeed(); else if (S.current === 'web') cycleWebRate(); return; }
    if (t.closest('[data-rd-timer]')) {
      togglePanel(true);
      const sel = S.ui.sleep;
      if (sel) setTimeout(() => { try { sel.scrollIntoView({ block: 'center', behavior: 'smooth' }); sel.focus({ preventScroll: true }); } catch (_) {} }, 90);
      return;
    }
    const speedBtn = t.closest('[data-rd-speed]');
    if (speedBtn) { setSampleSpeed(Number(speedBtn.getAttribute('data-rd-speed'))); return; }
    const fontBtn = t.closest('[data-rd-font]');
    if (fontBtn) { setFontSize(Number(fontBtn.getAttribute('data-rd-font'))); return; }
    const typeBtn = t.closest('[data-rd-type]');
    if (typeBtn) { setReaderFont(typeBtn.getAttribute('data-rd-type')); return; }
    if (t.closest('[data-rd-preview]')) { togglePreview(); return; }
    if (t.closest('#rdAutoScroll')) { toggleAutoScroll(); return; }
    if (t.closest('#rdAutoPage')) { toggleAutoPage(); return; }
    if (t.closest('[data-rd-delete]')) { deleteCurrentBook(); return; }
    const pageBtn = t.closest('[data-rd-page]');
    if (pageBtn) { stepPage(Number(pageBtn.getAttribute('data-rd-page')) || 0); return; }
    const zoomBtn = t.closest('[data-rd-zoom]');
    if (zoomBtn) { stepZoom(Number(zoomBtn.getAttribute('data-rd-zoom')) || 0); return; }
    const markDel = t.closest('[data-mark-del]');
    if (markDel) { deleteMarkById(markDel.getAttribute('data-mark-del')); return; }
    const markJump = t.closest('[data-mark-jump]');
    if (markJump) { jumpToMark(markJump.getAttribute('data-mark-jump')); return; }

    const sentEl = t.closest('.rd-s');
    if (sentEl && S.ui.article && S.ui.article.contains(sentEl)) {
      if (S.current === 'sample') {
        const si = Number(sentEl.getAttribute('data-si'));
        const info = SP.sentData[si];
        let ms = info ? info.start : (Number(sentEl.getAttribute('data-start')) || 0);
        const wordEl = t.closest('.rd-w');
        if (wordEl && info && info.words) {
          const w = info.words[Number(wordEl.getAttribute('data-wi'))];
          if (w) ms = w[0];
        }
        sampleSeek(ms, { play: true, scroll: true });
        return;
      }
      if (S.current === 'web' && W.mode === 'text') {
        seekTo(Number(sentEl.getAttribute('data-p')) || 0, Number(sentEl.getAttribute('data-s')) || 0, { play: true, scroll: true });
      }
    }
  }

  function bindReaderEvents(root) {
    root.addEventListener('click', onRootClick);

    const seek = S.ui.seek;
    if (seek) {
      seek.addEventListener('input', () => {
        if (!S.open) return;
        S.seekDragging = true;
        const v = Number(seek.value) || 0;
        if (S.current === 'sample') {
          if (S.ui.timeA) S.ui.timeA.textContent = fmtTime((SP.chDur || 0) * v / 1000);
          setRangeFill(seek);
        } else if (S.current === 'web') {
          const pct = v / 10;
          if (S.ui.timeA) S.ui.timeA.textContent = `${Math.round(pct)}%`;
          if (W.mode === 'pdf') {
            const pg = pdfPageAtPercent(pct);
            if (S.ui.timeB) S.ui.timeB.textContent = `Página ${pg + 1} de ${W.pdfTotal || 1}`;
          } else {
            const pi = paragraphAtPercent(pct);
            if (S.ui.timeB) S.ui.timeB.textContent = `Párrafo ${pi + 1} de ${W.paras.length}`;
          }
          setRangeFill(seek);
        }
      });
      seek.addEventListener('change', () => {
        const v = Number(seek.value) || 0;
        S.seekDragging = false;
        if (S.current === 'sample') sampleSeek((SP.chDur || 0) * v / 1000, { play: SP.playing });
        else if (S.current === 'web' && W.mode === 'pdf') seekPage(pdfPageAtPercent(v / 10), { play: W.playing, dir: 1 });
        else if (S.current === 'web') seekTo(paragraphAtPercent(v / 10), 0, { play: W.playing, scroll: true });
      });
    }

    if (S.ui.vol) {
      S.ui.vol.addEventListener('input', () => setSampleVolume(Number(S.ui.vol.value)));
    }
    if (S.ui.rateRange) {
      S.ui.rateRange.addEventListener('input', () => {
        if (S.ui.rateVal) S.ui.rateVal.textContent = fmtSpeed(Number(S.ui.rateRange.value));
        setRangeFill(S.ui.rateRange);
      });
      S.ui.rateRange.addEventListener('change', () => webSetRate(Number(S.ui.rateRange.value), true));
    }
    if (S.ui.bright) {
      S.ui.bright.addEventListener('input', () => setBrightness(Number(S.ui.bright.value), false));
      S.ui.bright.addEventListener('change', () => setBrightness(Number(S.ui.bright.value), true));
    }
    if (S.ui.voice) {
      S.ui.voice.addEventListener('change', () => {
        prefs.voiceURI = S.ui.voice.value;
        savePrefs();
        if (S.current === 'web' && W.playing) { W.token++; stopSpeech(); speakCurrent(); }
      });
    }
    if (S.ui.sleep) {
      S.ui.sleep.addEventListener('change', () => setSleepMode(S.ui.sleep.value));
    }

    const markUserScroll = () => { SP.userScrollAt = Date.now(); };
    if (S.ui.scroll) {
      S.ui.scroll.addEventListener('wheel', markUserScroll, { passive: true });
      S.ui.scroll.addEventListener('touchmove', markUserScroll, { passive: true });
      S.ui.scroll.addEventListener('pointerdown', markUserScroll, { passive: true });
    }

    let tx = 0, ty = 0, tt = 0;
    if (S.ui.pdfScroll) {
      S.ui.pdfScroll.addEventListener('touchstart', (e) => {
        if (!e.touches || e.touches.length !== 1) return;
        tx = e.touches[0].clientX; ty = e.touches[0].clientY; tt = Date.now();
      }, { passive: true });
      S.ui.pdfScroll.addEventListener('touchend', (e) => {
        if (S.current !== 'web' || W.mode !== 'pdf' || !e.changedTouches || !e.changedTouches.length) return;
        if (Date.now() - tt > 700) return;
        const sc = S.ui.pdfScroll;
        if (sc.scrollWidth > sc.clientWidth + 8) return;
        const dx = e.changedTouches[0].clientX - tx;
        const dy = e.changedTouches[0].clientY - ty;
        if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.6) stepPage(dx < 0 ? 1 : -1);
      }, { passive: true });
    }
  }

  function onGlobalKey(e) {
    if (!S.open) return;
    if (document.body.classList.contains('modal-open')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (S.panelOpen) togglePanel(false);
      else requestClose();
      return;
    }
    if (isTypingTarget(e.target)) return;
    if (e.key === ' ' || e.code === 'Space') {
      if (S.panelOpen) return;
      e.preventDefault();
      if (S.current === 'sample') sampleTogglePlay(); else if (S.current === 'web') startWebPlayback();
      return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (S.panelOpen) return;
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      if (S.current === 'sample') {
        e.preventDefault();
        sampleSeek(sampleMs() + (dir > 0 ? 30000 : -10000), { play: SP.playing, scroll: true });
      } else if (S.current === 'web' && W.mode === 'pdf') {
        e.preventDefault();
        stepPage(dir);
      } else if (S.current === 'web') {
        e.preventDefault();
        stepParagraph(dir);
      }
    }
  }

  let globalBound = false;
  function bindGlobalOnce() {
    if (globalBound) return;
    globalBound = true;
    window.addEventListener('resize', () => {
      clearTimeout(S.resizeTimer);
      S.resizeTimer = setTimeout(() => {
        if (S.open && S.current === 'web' && W.mode === 'pdf' && W.pdfDoc) renderPdfPage(W.pdfPage, { keepScroll: true });
      }, 170);
    });
    window.addEventListener('popstate', () => { if (S.open) closeReader(); });
    document.addEventListener('keydown', onGlobalKey);
    const persist = () => {
      if (!S.open) return;
      if (S.current === 'sample') saveSampleProgress();
      else if (S.current === 'web') saveWebProgress();
    };
    window.addEventListener('pagehide', persist);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') persist(); });
    if ('speechSynthesis' in window) {
      try {
        speechSynthesis.addEventListener('voiceschanged', () => {
          refreshVoices();
          if (S.panelOpen && S.current === 'web') fillVoiceSelect();
        });
      } catch (_) {}
    }
  }

  RF.Reader = {
    init() { ensureReader(); bindGlobalOnce(); },
    openSample,
    openWeb,
    openDownloads,
    setVoice(uri) {
      prefs.voiceURI = String(uri || '');
      savePrefs();
      refreshVoices();
      fillVoiceSelect();
      if (S.panelOpen) syncPanelUI();
    },
    isOpen() { return S.open; },
    refreshMarks() { if (S.open) { updateMarkButton(); renderMarksList(); } },
  };
})();
