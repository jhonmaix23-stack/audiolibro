/* ═══════════════════════════════════════════════════════════════════════
   ReadFlow · app.js
   Interfaz principal: inicio con «La metamorfosis», biblioteca local
   (IndexedDB), estadísticas, ajustes, marcadores, capítulos, navegación
   lateral/inferior y arrastrar y soltar archivos.
   ═══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const RF = window.RF;
  const { icon, esc, toast, fmtTime, fmtDur, fmtMinutes, fmtBytes, fmtDate, store, openModal, confirmDialog } = RF;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const BASE_TITLE = 'ReadFlow · Audiolibros y lectura';
  const VIEW_TITLES = { home: 'Inicio', library: 'Biblioteca', stats: 'Estadísticas', settings: 'Ajustes' };
  const FILTERS = [
    ['all', 'Todos'], ['reading', 'En curso'], ['done', 'Terminados'],
    ['pdf', 'PDF'], ['epub', 'EPUB'], ['txt', 'TXT'], ['md', 'MD'], ['html', 'HTML'],
  ];
  const SAMPLE_BLURB = 'Gregorio Samsa despierta convertido en un insecto monstruoso. Escucha la obra completa con voz neuronal y sigue el texto palabra a palabra.';
  const SAMPLE_TEXT = 'Así se leerán los libros que subas a ReadFlow. Puedes cambiar la voz y la velocidad dentro del lector.';

  const state = {
    view: 'home', sample: null, sampleError: false, samplePromise: null, exports: null, exportsPromise: null,
    query: '', filter: 'all', marksModal: null, renderSeq: 0, drawerOpen: false, dragDepth: 0,
  };

  /* ─────────────────────────── Datos del sitio ─────────────────────────── */
  const dataUrl = (rel) => new URL('./' + String(rel || '').replace(/^\.?\//, ''), document.baseURI).href;

  function fetchJSON(rel) {
    return fetch(dataUrl(rel), { cache: 'no-cache' }).then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    });
  }

  function loadSample() {
    if (state.sample) return Promise.resolve(state.sample);
    if (state.samplePromise) return state.samplePromise;
    state.sampleError = false;
    state.samplePromise = fetchJSON('data/content.json').then((data) => {
      if (!data || !Array.isArray(data.chapters) || !data.chapters.length) throw new Error('Contenido vacío');
      state.sample = data;
      state.sampleError = false;
      return data;
    }).catch((err) => {
      state.sampleError = true;
      state.samplePromise = null;
      throw err;
    });
    return state.samplePromise;
  }

  function loadExports() {
    if (state.exports) return Promise.resolve(state.exports);
    if (state.exportsPromise) return state.exportsPromise;
    state.exportsPromise = fetchJSON('data/exports.json').then((data) => {
      state.exports = data;
      return data;
    }).catch((err) => {
      state.exportsPromise = null;
      throw err;
    });
    return state.exportsPromise;
  }

  function sampleTotalMs(d) {
    if (!d) return 0;
    const total = Number(d.total_duration_ms);
    if (total > 0) return total;
    return (d.chapters || []).reduce((n, c) => n + (Number(c.duration_ms) || 0), 0);
  }

  function sampleInfo() {
    const d = state.sample;
    const chapters = (d && d.chapters) || [];
    const totalMs = sampleTotalMs(d);
    const p = store.sampleProgress();
    const finished = !!p.finished || Number(p.percent) >= 99.9;
    let pct = clamp(Number(p.percent) || 0, 0, 100);
    if (finished) pct = 100;
    const chapterIdx = chapters.length ? clamp(Math.floor(Number(p.chapter_idx) || 0), 0, chapters.length - 1) : 0;
    const positionMs = Math.max(0, Number(p.position_ms) || 0);
    const started = !finished && !!p.updated_at && (pct > 0.3 || chapterIdx > 0 || positionMs > 1000);
    return { p, pct, finished, started, chapterIdx, positionMs, totalMs, chapters };
  }

  function webInfo(meta) {
    const p = store.webProgress()[meta.id] || {};
    const pct = clamp(Number(p.percent) || 0, 0, 100);
    return {
      p, pct,
      finished: pct >= 99.9,
      started: pct > 0.3,
      minutes: RF.estMinutes(meta.chars),
    };
  }

  function webMarksOf(id) {
    const list = store.webMarks()[id];
    return Array.isArray(list) ? list : [];
  }

  function totalMarks() {
    let n = store.sampleMarks().length;
    const map = store.webMarks();
    Object.keys(map).forEach((k) => { if (Array.isArray(map[k])) n += map[k].length; });
    return n;
  }

  function sampleCoverHtml(cls = '', eager = false) {
    const d = state.sample || {};
    const title = d.title || 'La metamorfosis';
    const author = d.author || 'Franz Kafka';
    const hue = RF.hashHue(title + author);
    const src = d.cover_url ? dataUrl(d.cover_url) : '';
    const img = src
      ? `<img class="cover-img" src="${esc(src)}" alt="" ${eager ? 'loading="eager"' : 'loading="lazy"'} decoding="async" onerror="this.remove()">`
      : '';
    return `<div class="cover ${cls}">
      <div class="cover-gen" style="--h:${hue};--h2:${(hue + 36) % 360}" aria-hidden="true">
        <span class="cover-gen-title">${esc(title)}</span>
        <span class="cover-gen-rule"></span>
        <span class="cover-gen-author">${esc(author)}</span>
      </div>
      ${img}
    </div>`;
  }

  /* ─────────────────────────── Progreso y etiquetas ─────────────────────────── */
  function progressKeyPct(key) {
    if (key === 'sample') return sampleInfo().pct;
    if (key.indexOf('web:') === 0) {
      const meta = RF.Library.getMeta(key.slice(4));
      return meta ? webInfo(meta).pct : 0;
    }
    return 0;
  }

  function paintProgress() {
    const cache = {};
    const val = (k) => (k in cache ? cache[k] : (cache[k] = clamp(progressKeyPct(k), 0, 100)));
    $$('[data-prog]').forEach((el) => {
      const key = el.getAttribute('data-prog') || '';
      const pct = val(key);
      const fill = el.querySelector('[data-prog-fill]');
      if (fill) fill.style.width = `${pct.toFixed(1)}%`;
      el.setAttribute('aria-valuenow', String(Math.round(pct)));
      el.classList.toggle('is-full', pct >= 99.9);
    });
    $$('[data-prog-label]').forEach((el) => {
      const key = el.getAttribute('data-prog-label') || '';
      el.textContent = `${Math.round(val(key))}%`;
    });
  }

  function sampleButtonLabel(si) {
    if (si.finished) return 'Escuchar de nuevo';
    if (si.started) return 'Continuar';
    return 'Escuchar ahora';
  }

  function sampleHeroStatus(si) {
    if (!state.sample) return 'Cargando el audiolibro…';
    if (si.finished) return 'Terminado · vuelve a escucharlo cuando quieras';
    if (si.started) {
      const ch = si.chapters[si.chapterIdx];
      const name = (ch && ch.title) || `Parte ${si.chapterIdx + 1}`;
      return `${name} · ${fmtTime(si.positionMs)} de ${fmtTime(ch ? ch.duration_ms : 0)}`;
    }
    return `${si.chapters.length} partes · ${fmtDur(si.totalMs)} con voz neuronal`;
  }

  function sampleNowMeta(si) {
    if (si.finished) return 'Terminado';
    if (si.started) return `Parte ${si.chapterIdx + 1} · ${fmtTime(si.positionMs)}`;
    return `${si.chapters.length} partes · ${fmtDur(si.totalMs)}`;
  }

  function paintHeroBits() {
    const si = sampleInfo();
    const label = sampleButtonLabel(si);
    $$('[data-open-sample-label]').forEach((el) => { el.textContent = label; });
    $$('[data-hero-status]').forEach((el) => { el.textContent = sampleHeroStatus(si); });
    $$('[data-open-sample]').forEach((el) => {
      el.setAttribute('aria-label', `${label}: La metamorfosis`);
    });
  }

  /* ─────────────────────────── Barra lateral ─────────────────────────── */
  function updateSideCounts() {
    const metas = RF.Library.metas();
    const sc = $('#sideCount');
    if (sc) { sc.textContent = metas.length ? String(metas.length) : ''; sc.classList.toggle('hidden', !metas.length); }
    const mc = $('#sideMarksCount');
    const marks = totalMarks();
    if (mc) { mc.textContent = marks ? String(marks) : ''; mc.classList.toggle('hidden', !marks); }
  }

  function updateSideNow() {
    const host = $('#sideNow');
    if (!host) return;
    const metas = RF.Library.metas();
    const last = store.last();
    const webMeta = last && last.type === 'web' ? metas.find((m) => m.id === last.id) : null;
    if (webMeta) {
      const wi = webInfo(webMeta);
      const kicker = wi.finished ? 'Volver a leer' : wi.started ? 'Seguir leyendo' : 'Último libro abierto';
      host.innerHTML = `<button class="now-card" type="button" data-open-web="${esc(webMeta.id)}" aria-label="Abrir «${esc(webMeta.title)}»">
        ${RF.Library.coverHtml(webMeta, 'cover-now')}
        <span class="now-body">
          <span class="now-kicker">${kicker}</span>
          <b class="now-title">${esc(webMeta.title)}</b>
          <span class="now-meta">${esc(webMeta.author || RF.kindLabel(webMeta.kind))}</span>
          <span class="prog prog-sm" data-prog="web:${esc(webMeta.id)}"><i data-prog-fill></i></span>
        </span>
        <span class="now-go" aria-hidden="true">${icon('chevronRight', 18)}</span>
      </button>`;
      paintProgress();
      return;
    }
    const si = sampleInfo();
    const kicker = si.finished ? 'Volver a escuchar' : si.started ? 'Seguir escuchando' : 'Audiolibro incluido';
    host.innerHTML = `<button class="now-card" type="button" data-open-sample aria-label="Escuchar La metamorfosis">
      ${sampleCoverHtml('cover-now')}
      <span class="now-body">
        <span class="now-kicker">${kicker}</span>
        <b class="now-title">La metamorfosis</b>
        <span class="now-meta">${esc(sampleNowMeta(si))}</span>
        <span class="prog prog-sm" data-prog="sample"><i data-prog-fill></i></span>
      </span>
      <span class="now-go now-go-play" aria-hidden="true">${icon('play', 15)}</span>
    </button>`;
    paintProgress();
  }

  /* ─────────────────────────── Piezas de biblioteca ─────────────────────────── */
  function progressHtml(key, cls = '') {
    return `<div class="prog ${cls}" data-prog="${esc(key)}" role="progressbar" aria-label="Progreso" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i data-prog-fill></i></div>`;
  }

  function toolsHtml() {
    if (!RF.Library.metas().length) return '';
    const chips = FILTERS.map(([id, label]) => {
      const on = state.filter === id;
      return `<button class="chip-btn${on ? ' active' : ''}" type="button" data-filter="${id}" aria-pressed="${on ? 'true' : 'false'}">${esc(label)}</button>`;
    }).join('');
    return `<div class="lib-tools">
      <label class="search-box">
        <span class="search-ic" aria-hidden="true">${icon('search', 18)}</span>
        <input id="libSearch" type="search" placeholder="Buscar por título o autor" value="${esc(state.query)}" autocomplete="off" enterkeyhint="search" aria-label="Buscar en tu biblioteca">
      </label>
      <div class="chips" role="group" aria-label="Filtrar libros">${chips}</div>
    </div>`;
  }

  function filterMetas() {
    const q = state.query.trim().toLowerCase();
    const f = state.filter;
    return RF.Library.metas().filter((m) => {
      const wi = webInfo(m);
      if (f === 'reading' && !(wi.started && !wi.finished)) return false;
      if (f === 'done' && !wi.finished) return false;
      if (f !== 'all' && f !== 'reading' && f !== 'done' && String(m.kind || '').toLowerCase() !== f) return false;
      if (!q) return true;
      const hay = `${m.title || ''} ${m.author || ''} ${RF.kindLabel(m.kind)}`.toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  function bookActionText(m) {
    const wi = webInfo(m);
    if (wi.finished) return 'Releer';
    if (wi.started) return 'Continuar';
    return 'Leer';
  }

  function bookCardHtml(m) {
    const wi = webInfo(m);
    const metaLine = [
      m.author || '',
      `${fmtMinutes(wi.minutes)} de lectura`,
      m.pages ? `${m.pages} pág.` : '',
      fmtBytes(m.size || 0),
    ].filter(Boolean).join(' · ');
    const key = `web:${m.id}`;
    return `<article class="book-card">
      <button class="book-cover-btn" type="button" data-open-web="${esc(m.id)}" aria-label="Abrir «${esc(m.title)}»">
        ${RF.Library.coverHtml(m, 'cover-card')}
        <span class="cover-badge">${esc(RF.kindLabel(m.kind))}</span>
      </button>
      <div class="book-info">
        <h3 class="book-title">${esc(m.title)}</h3>
        <div class="book-author">${esc(m.author || 'Autor desconocido')}</div>
        <div class="book-prog-row">
          ${progressHtml(key, 'prog-sm')}
          <span class="book-pct" data-prog-label="${esc(key)}">0%</span>
        </div>
        <div class="book-meta">${esc(metaLine)}</div>
        <div class="book-actions">
          <button class="btn btn-soft btn-sm" type="button" data-open-web="${esc(m.id)}">${icon('eye', 15)}<span>${bookActionText(m)}</span></button>
          ${m.builtin ? '' : `<button class="btn btn-ghost btn-sm book-del" type="button" data-delete-book="${esc(m.id)}" aria-label="Eliminar «${esc(m.title)}» de este navegador" title="Eliminar de este navegador">${icon('trash', 15)}<span>Eliminar</span></button>`}
        </div>
      </div>
    </article>`;
  }

  function resultsHtml() {
    const metas = RF.Library.metas();
    if (!metas.length) {
      return `<div class="empty-lib">
        <div class="empty-ic" aria-hidden="true">${icon('library', 30)}</div>
        <h3>Aún no has subido libros</h3>
        <p>Sube un PDF, EPUB, TXT, MD o HTML y léelo aquí mismo con la voz de tu dispositivo. Se queda guardado solo en este navegador.</p>
        <button class="btn btn-gold btn-lg" type="button" data-action="upload">${icon('upload', 18)}<span>Subir mi primer libro</span></button>
        <span class="empty-hint">También puedes arrastrar archivos hasta esta ventana · hasta 220 MB</span>
      </div>`;
    }
    const list = filterMetas();
    if (!list.length) {
      return `<div class="empty-lib empty-lib-sm">
        <div class="empty-ic" aria-hidden="true">${icon('search', 26)}</div>
        <h3>Sin resultados</h3>
        <p>No hay libros que coincidan con tu búsqueda o filtro.</p>
        <button class="btn btn-soft" type="button" data-clear-filters>${icon('refresh', 16)}<span>Ver todos mis libros</span></button>
      </div>`;
    }
    return `<div class="book-grid">${list.map(bookCardHtml).join('')}</div>`;
  }

  function renderResults() {
    const host = $('#libResults');
    if (host) host.innerHTML = resultsHtml();
    const count = $('#libCount');
    if (count) count.textContent = String(RF.Library.metas().length);
    paintProgress();
  }

  function clearFilters() {
    state.query = '';
    state.filter = 'all';
    const input = $('#libSearch');
    if (input) input.value = '';
    $$('[data-filter]').forEach((b) => {
      const on = b.getAttribute('data-filter') === 'all';
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    renderResults();
  }

  function uploadButtonHtml(cls = 'btn btn-gold') {
    return `<button class="${cls}" type="button" data-action="upload">${icon('plus', 18)}<span>Subir libro</span></button>`;
  }

  /* ─────────────────────────── Vistas ─────────────────────────── */
  function heroHtml() {
    if (!state.sample) {
      return `<section class="hero hero-error">
        <div class="hero-body">
          <div class="eyebrow">${icon('headphones', 14)} Audiolibro incluido</div>
          <h2 class="hero-title">La metamorfosis</h2>
          <p class="hero-desc">No se pudo cargar el audiolibro. Comprueba tu conexión y vuelve a intentarlo; tus libros guardados siguen disponibles.</p>
          <div class="hero-actions"><button class="btn btn-primary" type="button" data-action="retry-sample">${icon('refresh', 17)}<span>Reintentar</span></button></div>
        </div>
      </section>`;
    }
    const d = state.sample;
    const si = sampleInfo();
    const title = d.title || 'La metamorfosis';
    const author = d.author || 'Franz Kafka';
    const chips = [
      `<span class="chip">${icon('list', 14)} ${si.chapters.length} partes</span>`,
      `<span class="chip">${icon('clock', 14)} ${esc(fmtDur(si.totalMs))}</span>`,
      `<span class="chip">${icon('mic', 14)} Voz neuronal</span>`,
    ].join('');
    return `<section class="hero" aria-labelledby="heroTitle">
      <div class="hero-cover">${sampleCoverHtml('cover-hero', true)}</div>
      <div class="hero-body">
        <div class="eyebrow">${icon('sparkles', 14)} Audiolibro incluido</div>
        <h2 class="hero-title" id="heroTitle">${esc(title)}</h2>
        <div class="hero-author">${esc(author)}</div>
        <p class="hero-desc">${esc(d.description || SAMPLE_BLURB)}</p>
        <div class="hero-chips">${chips}</div>
        <div class="hero-progress">
          <div class="hero-prog-row">
            ${progressHtml('sample')}
            <b class="hero-pct" data-prog-label="sample">0%</b>
          </div>
          <div class="hero-status" data-hero-status>${esc(sampleHeroStatus(si))}</div>
        </div>
        <div class="hero-actions">
          <button class="btn btn-primary btn-lg" type="button" data-open-sample>${icon('play', 19)}<span data-open-sample-label>${esc(sampleButtonLabel(si))}</span></button>
          <button class="btn btn-ghost" type="button" data-open-chapters>${icon('list', 18)}<span>Capítulos</span></button>
          <button class="btn btn-ghost" type="button" data-open-downloads>${icon('download', 18)}<span>Descargar</span></button>
        </div>
        <p class="hero-foot">${icon('shield', 14)} <span>Con voz neuronal, karaoke palabra a palabra y seis formatos de descarga.</span></p>
      </div>
    </section>`;
  }

  function booksSectionHtml() {
    const metas = RF.Library.metas();
    const count = `<span class="count-pill" id="libCount">${metas.length}</span>`;
    return `<section class="section" id="tusLibros" aria-labelledby="tusLibrosTitle">
      <div class="section-head">
        <div class="section-head-text">
          <div class="eyebrow">Biblioteca local</div>
          <h2 class="section-title" id="tusLibrosTitle">Tus libros ${count}</h2>
          <p class="section-sub">Sube un PDF, EPUB, TXT, MD o HTML y léelo con la voz de tu dispositivo.</p>
        </div>
        <div class="section-head-actions">${uploadButtonHtml()}</div>
      </div>
      <div id="libTools">${toolsHtml()}</div>
      <div id="libResults">${resultsHtml()}</div>
      <div class="voice-note">
        <span class="voice-note-ic" aria-hidden="true">${icon('mic', 18)}</span>
        <p><b>Voz de tu dispositivo.</b> Los libros que subes se leen con la voz de tu móvil u ordenador. <em>La metamorfosis</em> ya viene narrada con voz neuronal.</p>
      </div>
    </section>`;
  }

  function homeHtml() {
    const greeting = RF.greeting();
    const metas = RF.Library.metas();
    return `<div class="view-home">
      <div class="hello">
        <div>
          <div class="eyebrow">${esc(greeting)}</div>
          <h2 class="page-title">¿Qué escuchamos o leemos hoy?</h2>
        </div>
        <div class="hello-chips">
          <span class="chip">${icon('library', 14)} ${metas.length ? `${metas.length} ${metas.length === 1 ? 'libro subido' : 'libros subidos'}` : 'Sin libros subidos aún'}</span>
        </div>
      </div>
      ${heroHtml()}
      ${booksSectionHtml()}
    </div>`;
  }

  function libraryHtml() {
    const si = sampleInfo();
    const metas = RF.Library.metas();
    const totalMin = Math.round(si.totalMs / 60000) + metas.reduce((n, m) => n + RF.estMinutes(m.chars), 0);
    return `<div class="view-library">
      <div class="view-head">
        <div>
          <div class="eyebrow">Tu colección</div>
          <h2 class="page-title">Biblioteca</h2>
          <p class="page-sub">Un audiolibro incluido y tus propios libros, guardados solo en este navegador.</p>
        </div>
        <div class="view-head-actions">${uploadButtonHtml()}</div>
      </div>
      <section class="lib-sample" aria-labelledby="libSampleTitle">
        <div class="lib-sample-cover">${sampleCoverHtml('cover-lib')}</div>
        <div class="lib-sample-body">
          <div class="eyebrow">${icon('sparkles', 13)} Audiolibro incluido</div>
          <h3 class="lib-sample-title" id="libSampleTitle">${esc((state.sample && state.sample.title) || 'La metamorfosis')}</h3>
          <div class="lib-sample-sub">${esc((state.sample && state.sample.author) || 'Franz Kafka')} · ${si.chapters.length || 7} partes · ${esc(fmtDur(si.totalMs) || '1 h 42 min')} · Voz neuronal</div>
          <p class="lib-sample-desc">${esc(SAMPLE_BLURB)}</p>
          <div class="lib-sample-prog">
            ${progressHtml('sample')}
            <b data-prog-label="sample">0%</b>
          </div>
          <div class="lib-sample-actions">
            <button class="btn btn-primary" type="button" data-open-sample>${icon('play', 17)}<span data-open-sample-label>${esc(sampleButtonLabel(si))}</span></button>
            <button class="btn btn-ghost" type="button" data-open-chapters>${icon('list', 17)}<span>Capítulos</span></button>
            <button class="btn btn-ghost" type="button" data-open-downloads>${icon('download', 17)}<span>Descargar</span></button>
          </div>
        </div>
      </section>
      <section class="section" aria-labelledby="libMineTitle">
        <div class="section-head">
          <div class="section-head-text">
            <div class="eyebrow">Lectura con voz del dispositivo</div>
            <h2 class="section-title" id="libMineTitle">Tus libros</h2>
            <p class="section-sub">${metas.length ? `${metas.length} ${metas.length === 1 ? 'libro' : 'libros'} en este navegador · unos ${esc(fmtMinutes(totalMin))} de lectura y escucha.` : 'Aquí aparecerán los libros que subas.'}</p>
          </div>
        </div>
        <div id="libTools">${toolsHtml()}</div>
        <div id="libResults">${resultsHtml()}</div>
      </section>
    </div>`;
  }

  function fmtSpent(min) {
    if (!(min > 0)) return '0 min';
    if (min < 1) return 'menos de 1 min';
    return fmtMinutes(min);
  }

  function statsHtml() {
    const si = sampleInfo();
    const metas = RF.Library.metas();
    const sampleMin = si.totalMs / 60000;
    let totalMin = sampleMin * (si.pct / 100);
    let finishedCount = si.finished ? 1 : 0;
    let readingCount = si.started ? 1 : 0;
    const rows = [];
    rows.push({ key: 'sample', html: `<button class="stat-row" type="button" data-open-sample>
      ${sampleCoverHtml('cover-row')}
      <span class="stat-row-body">
        <span class="stat-row-top"><b>La metamorfosis</b><span class="stat-row-pct" data-prog-label="sample">0%</span></span>
        <span class="stat-row-sub">${esc(si.finished ? 'Terminado' : si.started ? `En curso · parte ${si.chapterIdx + 1}` : 'Sin empezar')} · Franz Kafka</span>
        ${progressHtml('sample', 'prog-sm')}
      </span>
      <span class="stat-row-go" aria-hidden="true">${icon('chevronRight', 18)}</span>
    </button>` });
    metas.forEach((m) => {
      const wi = webInfo(m);
      totalMin += wi.minutes * (wi.pct / 100);
      if (wi.finished) finishedCount++;
      else if (wi.started) readingCount++;
      const key = `web:${m.id}`;
      rows.push({ key, html: `<button class="stat-row" type="button" data-open-web="${esc(m.id)}">
        ${RF.Library.coverHtml(m, 'cover-row')}
        <span class="stat-row-body">
          <span class="stat-row-top"><b>${esc(m.title)}</b><span class="stat-row-pct" data-prog-label="${esc(key)}">0%</span></span>
          <span class="stat-row-sub">${esc(m.author || 'Autor desconocido')} · ${esc(RF.kindLabel(m.kind))} · ${esc(wi.finished ? 'Terminado' : wi.started ? 'En curso' : 'Sin empezar')}</span>
          ${progressHtml(key, 'prog-sm')}
        </span>
        <span class="stat-row-go" aria-hidden="true">${icon('chevronRight', 18)}</span>
      </button>` });
    });
    const marks = totalMarks();
    const cards = [
      ['clock', 'Tiempo dedicado', fmtSpent(Math.round(totalMin)), 'entre audiolibro y libros'],
      ['check', 'Terminados', String(finishedCount), finishedCount === 1 ? 'libro completado' : 'libros completados'],
      ['eye', 'En curso', String(readingCount), readingCount === 1 ? 'libro empezado' : 'libros empezados'],
      ['bookmark', 'Marcadores', String(marks), marks === 1 ? 'punto guardado' : 'puntos guardados'],
    ].map(([ic, label, val, hint]) => `<div class="stat-card">
      <span class="stat-ic" aria-hidden="true">${icon(ic, 20)}</span>
      <span class="stat-label">${label}</span>
      <b class="stat-val">${esc(val)}</b>
      <span class="stat-hint">${esc(hint)}</span>
    </div>`).join('');
    return `<div class="view-stats">
      <div class="view-head">
        <div>
          <div class="eyebrow">Tu actividad</div>
          <h2 class="page-title">Estadísticas</h2>
          <p class="page-sub">Un resumen de lo que has escuchado y leído. Todo se calcula en tu navegador.</p>
        </div>
      </div>
      <div class="stat-grid">${cards}</div>
      <section class="section" aria-labelledby="statsListTitle">
        <div class="section-head">
          <div class="section-head-text">
            <div class="eyebrow">Punto de lectura</div>
            <h2 class="section-title" id="statsListTitle">Progreso por libro</h2>
            <p class="section-sub">Toca un libro para continuar donde lo dejaste.</p>
          </div>
          ${marks ? `<button class="btn btn-ghost btn-sm" type="button" data-open-marks>${icon('bookmark', 16)}<span>Ver marcadores</span></button>` : ''}
        </div>
        <div class="stat-list">${rows.map((r) => r.html).join('')}</div>
      </section>
      <p class="stats-note">${icon('info', 14)} <span>El tiempo es una estimación: en «La metamorfosis» se calcula con la duración real del audio y en tus libros con unas 850 letras por minuto. No se envía nada a ningún servidor.</span></p>
    </div>`;
  }

  /* ─────────────────────────── Voz del dispositivo ─────────────────────────── */
  let testToken = null;

  function deviceVoices() {
    try { return window.speechSynthesis ? (speechSynthesis.getVoices() || []) : []; } catch (_) { return []; }
  }

  function sortedVoices() {
    return deviceVoices().slice().sort((a, b) => {
      const ae = /^es/i.test(a.lang || '') ? 0 : 1;
      const be = /^es/i.test(b.lang || '') ? 0 : 1;
      return ae - be || String(a.name).localeCompare(String(b.name));
    });
  }

  function voiceOptionsHtml(selected) {
    const list = sortedVoices();
    const opts = ['<option value="">Voz predeterminada del dispositivo</option>'];
    list.forEach((v) => {
      const sel = v.voiceURI === selected ? ' selected' : '';
      opts.push(`<option value="${esc(v.voiceURI)}"${sel}>${esc(v.name)}${v.lang ? ` (${esc(v.lang)})` : ''}</option>`);
    });
    return opts.join('');
  }

  function voiceNoteText() {
    const prefs = store.readerPrefs();
    const list = sortedVoices();
    if (prefs.voiceURI) {
      const v = list.find((x) => x.voiceURI === prefs.voiceURI);
      if (v) return `Voz activa: ${v.name} (${v.lang}).`;
      if (!list.length) return 'Tu navegador aún no ha cargado la lista de voces.';
    }
    if (!list.length) return 'Tu navegador cargará las voces disponibles en un momento.';
    const es = list.find((v) => /^es/i.test(v.lang || ''));
    if (es) return `Se usará ${es.name} (${es.lang}) si no eliges otra.`;
    return `No se detectan voces en español; se usará ${list[0].name} (${list[0].lang || 'predeterminada'}).`;
  }

  function refreshVoiceSelect() {
    const sel = $('#setVoice');
    if (sel) {
      const prefs = store.readerPrefs();
      sel.innerHTML = voiceOptionsHtml(prefs.voiceURI);
      sel.value = prefs.voiceURI || '';
      if (sel.value !== (prefs.voiceURI || '')) sel.value = '';
    }
    const note = $('#setVoiceNote');
    if (note) note.textContent = voiceNoteText();
  }

  function stopTestVoice() {
    testToken = null;
    try { if (window.speechSynthesis) speechSynthesis.cancel(); } catch (_) {}
    const b = $('[data-action="test-voice"]');
    if (b) b.innerHTML = `${icon('volume', 16)}<span>Probar voz</span>`;
  }

  function toggleTestVoice() {
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      toast('Este navegador no permite usar la voz del dispositivo. Prueba con Chrome, Edge o Safari.', 'error', 4600);
      return;
    }
    if (testToken) { stopTestVoice(); return; }
    try { speechSynthesis.cancel(); } catch (_) {}
    const prefs = store.readerPrefs();
    const u = new SpeechSynthesisUtterance(SAMPLE_TEXT);
    u.lang = 'es-ES';
    u.rate = clamp(Number(prefs.rate) || 1, 0.6, 2);
    const list = deviceVoices();
    const voice = list.find((v) => v.voiceURI === prefs.voiceURI) || list.find((v) => /^es/i.test(v.lang || ''));
    if (voice) u.voice = voice;
    const token = {};
    testToken = token;
    const done = () => {
      if (testToken !== token) return;
      testToken = null;
      const b = $('[data-action="test-voice"]');
      if (b) b.innerHTML = `${icon('volume', 16)}<span>Probar voz</span>`;
    };
    u.onend = done;
    u.onerror = (ev) => {
      if (testToken !== token) return;
      const err = ev && ev.error;
      done();
      if (err && err !== 'interrupted' && err !== 'canceled') toast('No se pudo reproducir la voz de prueba', 'error', 3200);
    };
    const b = $('[data-action="test-voice"]');
    if (b) b.innerHTML = `${icon('pause', 16)}<span>Detener prueba</span>`;
    try { speechSynthesis.speak(u); } catch (_) { done(); toast('No se pudo reproducir la voz de prueba', 'error', 3200); }
  }

  /* ─────────────────────────── Ajustes ─────────────────────────── */
  function themeCardsHtml() {
    const current = RF.getTheme();
    return RF.THEMES.map((t) => {
      const on = t.id === current;
      return `<button class="theme-card${on ? ' active' : ''}" type="button" data-theme-btn="${t.id}" aria-pressed="${on ? 'true' : 'false'}">
        <span class="theme-prev" style="--pv-bg:${t.sw[0]};--pv-fg:${t.sw[1]};--pv-ac:${t.sw[2]};--pv-panel:${t.id === 'claro' ? '#F4EFE5' : t.id === 'sepia' ? '#EFE3CE' : t.id === 'oscuro' ? '#1B2230' : t.id === 'medianoche' ? '#141D33' : '#16281F'}" aria-hidden="true">
          <i class="tp-bar"></i><i class="tp-line"></i><i class="tp-line tp-line-2"></i><i class="tp-ac"></i>
        </span>
        <span class="theme-name">${esc(t.label)}</span>
        <span class="theme-check" aria-hidden="true">${icon('check', 13)}</span>
      </button>`;
    }).join('');
  }

  function repoMeta() {
    const el = document.querySelector('meta[name="readflow-repo"]');
    return el ? String(el.getAttribute('content') || '').trim() : '';
  }

  function settingsHtml() {
    const metas = RF.Library.metas();
    const marks = totalMarks();
    const letters = metas.reduce((n, m) => n + (Number(m.chars) || 0), 0);
    const size = metas.reduce((n, m) => n + (Number(m.size) || 0), 0);
    const repo = repoMeta();
    const repoLine = repo
      ? `<p class="about-repo">${icon('external', 14)} <span>Código y documentación del proyecto: <a href="${esc(repo)}" target="_blank" rel="noopener noreferrer">${esc(repo.replace(/^https?:\/\//, ''))}</a></span></p>`
      : '';
    return `<div class="view-settings">
      <div class="view-head">
        <div>
          <div class="eyebrow">Preferencias</div>
          <h2 class="page-title">Ajustes</h2>
          <p class="page-sub">Tema, voz, instalación y almacenamiento. Cada cambio se guarda solo en este navegador.</p>
        </div>
      </div>
      <div class="settings-grid">
        <section class="panel panel-theme" aria-labelledby="setThemeTitle">
          <div class="panel-head">
            <span class="panel-ic" aria-hidden="true">${icon('sun', 19)}</span>
            <div><h3 id="setThemeTitle">Tema</h3><p>Elige el aspecto que más te guste para leer y escuchar.</p></div>
          </div>
          <div class="theme-grid" role="group" aria-label="Tema de la interfaz">${themeCardsHtml()}</div>
        </section>

        <section class="panel" aria-labelledby="setVoiceTitle">
          <div class="panel-head">
            <span class="panel-ic" aria-hidden="true">${icon('mic', 19)}</span>
            <div><h3 id="setVoiceTitle">Voz de tu dispositivo</h3><p>Se usa para leer en voz alta los libros que subes.</p></div>
          </div>
          <div class="field">
            <label for="setVoice">Voz preferida</label>
            <select id="setVoice" class="select">${voiceOptionsHtml(store.readerPrefs().voiceURI)}</select>
          </div>
          <div class="field-row">
            <button class="btn btn-soft" type="button" data-action="test-voice">${icon('volume', 16)}<span>Probar voz</span></button>
            <span class="field-note" id="setVoiceNote">${esc(voiceNoteText())}</span>
          </div>
          <p class="panel-note">${icon('info', 14)} <span>Los libros que subes se leen con la voz de tu móvil u ordenador. <em>La metamorfosis</em> ya viene narrada con voz neuronal; su velocidad, volumen y temporizador se ajustan dentro del lector.</span></p>
        </section>

        <section class="panel" aria-labelledby="setAppTitle">
          <div class="panel-head">
            <span class="panel-ic" aria-hidden="true">${icon('phone', 19)}</span>
            <div><h3 id="setAppTitle">Aplicación</h3><p>Instálala para abrirla a pantalla completa desde tu inicio.</p></div>
          </div>
          <div class="field-row">
            <button class="btn btn-primary" type="button" data-install>${icon('download', 16)}<span>Instalar ReadFlow</span></button>
            <span class="field-note">Funciona en Android, iPhone, iPad y ordenador.</span>
          </div>
          <p class="panel-note" id="swNote">${icon('wifiOff', 14)} <span>Sin conexión: la interfaz y <em>La metamorfosis</em> se guardan para abrir la app aunque falle la red; el audio y las descargas necesitan conexión la primera vez.</span></p>
        </section>

        <section class="panel" aria-labelledby="setStoreTitle">
          <div class="panel-head">
            <span class="panel-ic" aria-hidden="true">${icon('storage', 19)}</span>
            <div><h3 id="setStoreTitle">Almacenamiento y progreso</h3><p>Tus libros y tu avance viven solo en este navegador.</p></div>
          </div>
          <div class="store-grid">
            <div><span>Libros subidos</span><b>${metas.length}</b></div>
            <div><span>Archivos originales</span><b>${esc(fmtBytes(size))}</b></div>
            <div><span>Letras guardadas</span><b>${esc(letters.toLocaleString('es'))}</b></div>
            <div><span>Marcadores</span><b>${marks}</b></div>
          </div>
          <p class="panel-note" id="storageNote">${icon('info', 14)} <span>El navegador puede borrar estos datos si limpias su almacenamiento; no se sincronizan con ningún servidor.</span></p>
          <div class="field-row">
            <button class="btn btn-soft" type="button" data-action="reset-progress">${icon('refresh', 16)}<span>Reiniciar progreso y marcadores</span></button>
            <button class="btn btn-ghost" type="button" data-open-marks>${icon('bookmark', 16)}<span>Ver marcadores</span></button>
          </div>
        </section>

        <section class="panel panel-about" aria-labelledby="setAboutTitle">
          <div class="panel-head">
            <span class="panel-ic" aria-hidden="true">${icon('sparkles', 19)}</span>
            <div><h3 id="setAboutTitle">Acerca de ReadFlow</h3><p>Audiolibros y lectura, sin cuentas ni servidores.</p></div>
          </div>
          <p class="about-text">ReadFlow reúne un audiolibro incluido con voz neuronal y un lector personal para tus propios libros. La biblioteca, el progreso y los marcadores se quedan en tu dispositivo.</p>
          <ul class="about-list">
            <li>${icon('headphones', 15)} <span><b>La metamorfosis</b>, de Franz Kafka: audio por capítulos, karaoke palabra a palabra y descargas en M4B, MP3, OPUS, SRT, VTT y JSON.</span></li>
            <li>${icon('library', 15)} <span><b>Tus libros</b> (PDF, EPUB, TXT, MD y HTML): se leen con la voz de tu dispositivo, con tamaño de letra, brillo, temas y marcadores.</span></li>
            <li>${icon('shield', 15)} <span><b>Privacidad:</b> no hay cuentas ni servidores; solo se descargan los archivos públicos del sitio. Usa únicamente libros propios, de dominio público o sin DRM.</span></li>
          </ul>
          ${repoLine}
        </section>
      </div>
    </div>`;
  }

  function afterSettingsRender() {
    refreshVoiceSelect();
    const note = $('#storageNote');
    if (note && navigator.storage && typeof navigator.storage.estimate === 'function') {
      navigator.storage.estimate().then((est) => {
        if (!est || !est.quota) return;
        const used = fmtBytes(est.usage || 0);
        const quota = fmtBytes(est.quota || 0);
        note.innerHTML = `${icon('shield', 14)} <span>El navegador ha usado ${esc(used)} de ${esc(quota)} disponibles para este sitio. Puede borrar estos datos si limpias su almacenamiento; no se sincronizan con ningún servidor.</span>`;
      }).catch(() => {});
    }
  }

  /* ─────────────────────────── Navegación y render ─────────────────────────── */
  function syncNav() {
    $$('[data-nav]').forEach((b) => {
      const v = b.getAttribute('data-nav');
      const on = v === state.view;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    const map = { home: 'home', book: 'library', settings: 'settings' };
    $$('[data-mnav]').forEach((b) => {
      const on = map[b.getAttribute('data-mnav')] === state.view;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
  }

  function updateChrome() {
    const title = VIEW_TITLES[state.view] || 'Inicio';
    const tb = $('#topbarTitle');
    if (tb) tb.textContent = title;
    document.title = state.view === 'home' ? BASE_TITLE : `${title} · ReadFlow`;
  }

  function scrollMainTop() {
    const main = $('#main');
    if (main) { try { main.scrollTo({ top: 0, behavior: 'auto' }); } catch (_) { main.scrollTop = 0; } }
    try { window.scrollTo(0, 0); } catch (_) {}
  }

  function viewHtml(name) {
    if (name === 'library') return libraryHtml();
    if (name === 'stats') return statsHtml();
    if (name === 'settings') return settingsHtml();
    return homeHtml();
  }

  function renderCurrentView(opts = {}) {
    const host = $('#view');
    if (!host) return;
    state.renderSeq++;
    host.innerHTML = viewHtml(state.view);
    paintProgress();
    paintHeroBits();
    if (state.view === 'settings') afterSettingsRender();
    updateChrome();
    updateSideCounts();
    updateSideNow();
  }

  function setView(name, opts = {}) {
    if (!VIEW_TITLES[name]) name = 'home';
    if (testToken) stopTestVoice();
    state.view = name;
    closeDrawer();
    syncNav();
    renderCurrentView(opts);
    if (!opts.keepScroll) scrollMainTop();
  }

  function closeDrawer() {
    state.drawerOpen = false;
    document.body.classList.remove('drawer-open');
    const bd = $('#drawerBackdrop');
    if (bd) bd.setAttribute('aria-hidden', 'true');
  }

  function openDrawer() {
    state.drawerOpen = true;
    document.body.classList.add('drawer-open');
    const bd = $('#drawerBackdrop');
    if (bd) bd.setAttribute('aria-hidden', 'false');
  }

  /* ─────────────────────────── Acciones ─────────────────────────── */
  async function openSampleUi() {
    closeDrawer();
    if (!state.sample) {
      try { await loadSample(); } catch (_) {
        toast('No se pudo cargar «La metamorfosis». Comprueba tu conexión.', 'error', 4400);
        return;
      }
    }
    RF.Reader.openSample({ autoplay: true });
  }

  async function retrySample() {
    try {
      await loadSample();
    } catch (_) {
      toast('Sigue sin haber conexión para cargar el audiolibro', 'error', 3600);
      renderCurrentView({ keepScroll: true });
      return;
    }
    renderCurrentView({ keepScroll: true });
    toast('«La metamorfosis» está lista', 'success', 2200);
  }

  function openChaptersModal() {
    const d = state.sample;
    if (!d || !(d.chapters || []).length) { toast('El audiolibro aún no está disponible', 'info', 2400); return; }
    const chapters = d.chapters;
    const si = sampleInfo();
    const rows = chapters.map((ch, i) => {
      const current = i === si.chapterIdx && !si.finished;
      const dur = Number(ch.duration_ms) || 0;
      return `<button class="chapter-row${current ? ' is-current' : ''}" type="button" data-chapter="${i}">
        <span class="chapter-num" aria-hidden="true">${i + 1}</span>
        <span class="chapter-body">
          <span class="chapter-title">${esc(ch.title || `Parte ${i + 1}`)}</span>
          <span class="chapter-meta">${esc(fmtTime(dur))} · ${esc(fmtDur(dur))}${current ? ' · En curso' : ''}</span>
        </span>
        <span class="chapter-play" aria-hidden="true">${icon('play', 16)}</span>
      </button>`;
    }).join('');
    const m = openModal(`<div class="modal sheet chapters-sheet" role="dialog" aria-modal="true" aria-label="Capítulos de La metamorfosis" tabindex="-1">
      <div class="sheet-head">
        <div class="sheet-head-text">
          <div class="sheet-title">Capítulos</div>
          <div class="sheet-sub">${esc(d.title || 'La metamorfosis')} · ${esc(d.author || 'Franz Kafka')} · ${chapters.length} partes · ${esc(fmtDur(sampleTotalMs(d)))}</div>
        </div>
        <button class="icon-btn" type="button" data-x aria-label="Cerrar">${icon('x', 20)}</button>
      </div>
      <div class="modal-body"><div class="chapter-list">${rows}</div></div>
      <div class="modal-foot"><button class="btn" type="button" data-x>Volver</button></div>
    </div>`);
    m.el.querySelectorAll('[data-chapter]').forEach((b) => {
      b.addEventListener('click', () => {
        const idx = Number(b.getAttribute('data-chapter')) || 0;
        m.close();
        RF.Reader.openSample({ chapterIdx: idx, autoplay: true });
      });
    });
  }

  function markRowHtml(attrs, label, excerpt, date) {
    return `<div class="mark-item">
      <button class="mark-main" type="button" ${attrs.jump}>
        <span class="mark-where">${esc(label || 'Marcador')}</span>
        <span class="mark-excerpt">${esc(excerpt || 'Sin texto guardado')}</span>
        <span class="mark-date">${esc(fmtDate(date))}</span>
      </button>
      <button class="icon-btn mark-del" type="button" ${attrs.del} aria-label="Eliminar marcador" title="Eliminar marcador">${icon('trash', 16)}</button>
    </div>`;
  }

  function marksBodyHtml() {
    const sample = store.sampleMarks().slice().sort((a, b) => (Number(a.chapterIdx) - Number(b.chapterIdx)) || (Number(a.timeMs) - Number(b.timeMs)));
    const webMap = store.webMarks();
    const metas = RF.Library.metas();
    const groups = [];
    if (sample.length) {
      const rows = sample.map((m) => markRowHtml({
        jump: `data-mark-sample="${esc(m.id)}"`,
        del: `data-mark-del="sample" data-mark-id="${esc(m.id)}"`,
      }, m.label || 'La metamorfosis', m.excerpt, m.createdAt)).join('');
      groups.push(`<section class="marks-group">
        <div class="marks-group-head">${icon('headphones', 15)} <b>${esc((state.sample && state.sample.title) || 'La metamorfosis')}</b><span>${sample.length}</span></div>
        <div class="marks-list">${rows}</div>
      </section>`);
    }
    metas.forEach((meta) => {
      const list = Array.isArray(webMap[meta.id]) ? webMap[meta.id].slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)) : [];
      if (!list.length) return;
      const rows = list.map((m) => markRowHtml({
        jump: `data-mark-web="${esc(m.id)}" data-book-id="${esc(meta.id)}"`,
        del: `data-mark-del="web" data-book-id="${esc(meta.id)}" data-mark-id="${esc(m.id)}"`,
      }, m.label || meta.title, m.excerpt, m.createdAt)).join('');
      groups.push(`<section class="marks-group">
        <div class="marks-group-head">${icon('library', 15)} <b>${esc(meta.title)}</b><span>${list.length}</span></div>
        <div class="marks-list">${rows}</div>
      </section>`);
    });
    if (!groups.length) {
      return `<div class="marks-empty">
        <div class="empty-ic" aria-hidden="true">${icon('bookmark', 28)}</div>
        <b>Sin marcadores todavía</b>
        <p>Abre un libro o <em>La metamorfosis</em> y pulsa el icono de marcador en la cabecera del lector para guardar tu punto. Aquí podrás volver a él con un toque.</p>
      </div>`;
    }
    return groups.join('');
  }

  function openMarksModal() {
    const modal = openModal(`<div class="modal sheet marks-sheet" role="dialog" aria-modal="true" aria-label="Marcadores" tabindex="-1">
      <div class="sheet-head">
        <div class="sheet-head-text">
          <div class="sheet-title">Marcadores</div>
          <div class="sheet-sub">Tus puntos guardados en <em>La metamorfosis</em> y en tus libros.</div>
        </div>
        <button class="icon-btn" type="button" data-marks-close aria-label="Cerrar">${icon('x', 20)}</button>
      </div>
      <div class="modal-body"><div id="marksBody">${marksBodyHtml()}</div></div>
      <div class="modal-foot"><button class="btn" type="button" data-marks-close>Volver</button></div>
    </div>`, {
      onClose: () => { if (state.marksModal && state.marksModal.handle === modal) state.marksModal = null; },
    });
    const render = () => {
      const body = modal.el.querySelector('#marksBody');
      if (body) body.innerHTML = marksBodyHtml();
    };
    state.marksModal = { handle: modal, render };
    modal.el.addEventListener('click', (e) => {
      const t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('[data-marks-close]')) { modal.close(); return; }
      const jumpSample = t.closest('[data-mark-sample]');
      if (jumpSample) {
        const m = store.sampleMarks().find((x) => x.id === jumpSample.getAttribute('data-mark-sample'));
        if (!m) { render(); return; }
        modal.close();
        RF.Reader.openSample({ chapterIdx: Number(m.chapterIdx) || 0, timeMs: Number(m.timeMs) || 0, autoplay: true });
        return;
      }
      const jumpWeb = t.closest('[data-mark-web]');
      if (jumpWeb) {
        const bookId = jumpWeb.getAttribute('data-book-id') || '';
        const markId = jumpWeb.getAttribute('data-mark-web');
        const list = webMarksOf(bookId);
        const mark = list.find((x) => x.id === markId);
        if (!mark) { render(); return; }
        modal.close();
        RF.Reader.openWeb(bookId, { mark });
        return;
      }
      const del = t.closest('[data-mark-del]');
      if (del) {
        const kind = del.getAttribute('data-mark-del');
        const markId = del.getAttribute('data-mark-id') || '';
        if (kind === 'sample') {
          store.saveSampleMarks(store.sampleMarks().filter((m) => m.id !== markId));
        } else {
          const bookId = del.getAttribute('data-book-id') || '';
          const map = store.webMarks();
          const next = (Array.isArray(map[bookId]) ? map[bookId] : []).filter((m) => m.id !== markId);
          if (next.length) map[bookId] = next; else delete map[bookId];
          store.saveWebMarks(map);
        }
        window.dispatchEvent(new CustomEvent('rf:marks'));
        toast('Marcador eliminado', 'info', 1500);
      }
    });
  }

  async function removeBookFlow(id) {
    const meta = RF.Library.getMeta(id);
    if (!meta) return;
    const ok = await confirmDialog({
      title: 'Eliminar libro',
      message: `¿Quitar «${esc(meta.title)}» de este navegador? Se borrarán su texto, su portada, su progreso y sus marcadores. El archivo original no se toca.`,
      confirmText: 'Eliminar', cancelText: 'Cancelar', danger: true,
    });
    if (!ok) return;
    await RF.Library.removeBook(id);
    try { await RF.Library.refresh(); } catch (_) {}
    toast('Libro eliminado de tu biblioteca', 'info', 2600);
    onLibraryChanged([]);
  }

  async function resetProgressFlow() {
    const ok = await confirmDialog({
      title: 'Reiniciar progreso',
      message: 'Se borrará el progreso de escucha y lectura de todos los libros, y también sus marcadores. Los libros que has subido se conservan.',
      confirmText: 'Reiniciar', cancelText: 'Cancelar', danger: true,
    });
    if (!ok) return;
    store.saveSampleProgress({});
    store.saveWebProgress({});
    store.saveWebMarks({});
    store.saveSampleMarks([]);
    store.setLast(null);
    window.dispatchEvent(new CustomEvent('rf:progress', { detail: { type: 'reset' } }));
    window.dispatchEvent(new CustomEvent('rf:marks', { detail: { type: 'reset' } }));
    toast('Progreso y marcadores reiniciados', 'success', 2800);
    renderCurrentView({ keepScroll: true });
  }

  function onLibraryChanged(added) {
    const list = Array.isArray(added) ? added.filter(Boolean) : [];
    updateSideCounts();
    updateSideNow();
    if (list.length) {
      const first = list[0];
      if (list.length === 1) toast(`«${first.title}» ya está en tu biblioteca`, 'success', 3200);
      else toast(`${list.length} libros añadidos a tu biblioteca`, 'success', 3200);
      state.query = '';
      state.filter = 'all';
      setView('library');
      return;
    }
    renderCurrentView({ keepScroll: true });
  }

  function onAction(action, el) {
    if (action === 'upload') { closeDrawer(); RF.Library.pickFiles(); return; }
    if (action === 'menu') { if (state.drawerOpen) closeDrawer(); else openDrawer(); return; }
    if (action === 'retry-sample') { retrySample(); return; }
    if (action === 'test-voice') { toggleTestVoice(); return; }
    if (action === 'reset-progress') { resetProgressFlow(); return; }
    if (action === 'go-library') { setView('library'); return; }
  }

  /* ─────────────────────────── Eventos ─────────────────────────── */
  function bindGlobalEvents() {
    document.addEventListener('click', (e) => {
      const t = e.target;
      if (!t || !t.closest) return;

      const nav = t.closest('[data-nav]');
      if (nav) {
        const target = nav.getAttribute('data-nav');
        if (target === 'marks') { closeDrawer(); openMarksModal(); return; }
        setView(target);
        return;
      }
      const mnav = t.closest('[data-mnav]');
      if (mnav) {
        const target = mnav.getAttribute('data-mnav');
        if (target === 'upload') { closeDrawer(); RF.Library.pickFiles(); return; }
        if (target === 'book') { setView('library'); return; }
        if (target === 'settings') { setView('settings'); return; }
        setView('home');
        return;
      }
      const action = t.closest('[data-action]');
      if (action) { onAction(action.getAttribute('data-action'), action); return; }
      if (t.closest('[data-install]')) { RF.pwa.promptInstall(); return; }
      if (t.closest('[data-close-drawer]')) { closeDrawer(); return; }
      const themeBtn = t.closest('[data-theme-btn]');
      if (themeBtn) { RF.setTheme(themeBtn.getAttribute('data-theme-btn')); return; }
      if (t.closest('[data-open-sample]')) { openSampleUi(); return; }
      if (t.closest('[data-open-chapters]')) { openChaptersModal(); return; }
      if (t.closest('[data-open-downloads]')) { RF.Reader.openDownloads(); return; }
      if (t.closest('[data-open-marks]')) { openMarksModal(); return; }
      const openWeb = t.closest('[data-open-web]');
      if (openWeb) { closeDrawer(); RF.Reader.openWeb(openWeb.getAttribute('data-open-web')); return; }
      const delBook = t.closest('[data-delete-book]');
      if (delBook) { removeBookFlow(delBook.getAttribute('data-delete-book')); return; }
      const filterBtn = t.closest('[data-filter]');
      if (filterBtn) {
        state.filter = filterBtn.getAttribute('data-filter') || 'all';
        $$('[data-filter]').forEach((b) => {
          const on = b.getAttribute('data-filter') === state.filter;
          b.classList.toggle('active', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        renderResults();
        return;
      }
      if (t.closest('[data-clear-filters]')) { clearFilters(); return; }
    });

    document.addEventListener('input', (e) => {
      const t = e.target;
      if (t && t.id === 'libSearch') {
        state.query = t.value || '';
        renderResults();
      }
    });

    document.addEventListener('change', (e) => {
      const t = e.target;
      if (t && t.id === 'setVoice') {
        const value = t.value || '';
        if (RF.Reader && typeof RF.Reader.setVoice === 'function') RF.Reader.setVoice(value);
        else {
          const prefs = store.readerPrefs();
          prefs.voiceURI = value;
          store.saveReaderPrefs(prefs);
        }
        refreshVoiceSelect();
        toast('Voz guardada para leer tus libros', 'info', 1800);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.drawerOpen) { closeDrawer(); return; }
      if ((e.key === '/' || (e.key === 'k' && (e.metaKey || e.ctrlKey))) && !RF.Reader.isOpen() && !document.body.classList.contains('modal-open')) {
        const input = $('#libSearch');
        if (input) { e.preventDefault(); input.focus(); input.select(); }
      }
    });

    window.addEventListener('rf:progress', () => {
      updateSideNow();
      paintProgress();
      paintHeroBits();
    });

    window.addEventListener('rf:marks', () => {
      updateSideCounts();
      if (state.marksModal) state.marksModal.render();
      if (RF.Reader && typeof RF.Reader.refreshMarks === 'function') RF.Reader.refreshMarks();
    });

    window.addEventListener('rf:reader-closed', () => {
      renderCurrentView({ keepScroll: true });
    });

    window.addEventListener('rf:library', () => {
      updateSideCounts();
      updateSideNow();
      renderCurrentView({ keepScroll: true });
    });

    window.addEventListener('online', () => { RF.updateNet(); toast('De nuevo en línea', 'success', 2000); });
    window.addEventListener('offline', () => { RF.updateNet(); toast('Sin conexión: seguimos con lo guardado en este navegador', 'info', 3000); });

    if ('speechSynthesis' in window) {
      try {
        speechSynthesis.addEventListener('voiceschanged', () => {
          if (state.view === 'settings') refreshVoiceSelect();
        });
      } catch (_) {}
    }

    if (navigator.serviceWorker) {
      try {
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (state.view === 'settings') { /* la nota ya indica el modo sin conexión */ }
        });
      } catch (_) {}
    }

    bindDropEvents();
  }

  function hasFiles(e) {
    const dt = e.dataTransfer;
    if (!dt) return false;
    const types = Array.from(dt.types || []);
    return types.indexOf('Files') >= 0;
  }

  function bindDropEvents() {
    const overlay = $('#dropOverlay');
    const show = (on) => { if (overlay) overlay.classList.toggle('hidden', !on); };
    window.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      state.dragDepth++;
      show(true);
    });
    window.addEventListener('dragover', (e) => {
      if (!hasFiles(e) && state.dragDepth === 0) return;
      e.preventDefault();
      if (e.dataTransfer) { try { e.dataTransfer.dropEffect = 'copy'; } catch (_) {} }
    });
    window.addEventListener('dragleave', (e) => {
      if (state.dragDepth === 0) return;
      state.dragDepth = Math.max(0, state.dragDepth - 1);
      if (state.dragDepth === 0) show(false);
    });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      state.dragDepth = 0;
      show(false);
      const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
      if (files.length) RF.Library.handleFiles(files);
    });
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (!/^https?:$/.test(location.protocol)) return;
    try {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
    } catch (_) {}
  }

  /* ─────────────────────────── Arranque ─────────────────────────── */
  async function boot() {
    RF.applyThemeDom(RF.getTheme());
    RF.Reader.init();
    RF.pwa.init();
    RF.updateNet();
    bindGlobalEvents();
    try { history.replaceState(null, '', location.pathname + location.search); } catch (_) {}

    const results = await Promise.allSettled([loadSample(), RF.Library.init()]);
    if (results[0].status === 'rejected') state.sampleError = true;
    updateSideCounts();
    updateSideNow();
    setView('home');
    registerServiceWorker();
  }

  RF.App = {
    get sample() { return state.sample; },
    get exports() { return state.exports; },
    loadSample,
    loadExports,
    onLibraryChanged,
    openChaptersModal,
    openMarksModal,
    refresh() { renderCurrentView({ keepScroll: true }); },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
