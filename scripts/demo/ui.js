/* ═══════════════════════════════════════════════════════════════════════
   Audiolibro · demo-ui.js
   Capa de experiencia para la demo pública y estática de GitHub Pages.
   - Añade el aviso de «Demo pública» y el modal «Qué es esta demo».
   - La biblioteca y el lector real viven en demo-reader.js: subir PDF/EPUB/TXT
     y leerlos con la voz del navegador.
   - Desactiva solo lo que necesita el motor local (voz neuronal, edición,
     generación, borrado del libro de muestra…).
   - Usa la vista previa de voz estática (./data/preview.wav).
   ═══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  if (window.__AUDIOLIBRO_DEMO_UI__) return;
  window.__AUDIOLIBRO_DEMO_UI__ = true;

  const PAGE_BASE = new URL('./', location.href).href;
  const demoDataUrl = (rel) => new URL(rel, PAGE_BASE).href;

  /* Temas visuales de la demo (estética papel de ReadFlow) */
  const DEMO_THEMES = [
    { id: 'claro', label: 'Claro', bg: '#FDFBF7', fg: '#2C2219', accent: '#C17144', meta: '#FDFBF7' },
    { id: 'sepia', label: 'Sepia', bg: '#F2E6D0', fg: '#382A18', accent: '#A65E2E', meta: '#F2E6D0' },
    { id: 'oscuro', label: 'Oscuro', bg: '#14110E', fg: '#F1E9DF', accent: '#E39A62', meta: '#14110E' },
    { id: 'medianoche', label: 'Medianoche', bg: '#0E1422', fg: '#E8EDF8', accent: '#8FB4FF', meta: '#0E1422' },
    { id: 'bosque', label: 'Bosque', bg: '#0F1A15', fg: '#E9F1E9', accent: '#D7A55E', meta: '#0F1A15' },
  ];
  const LS_THEME = 'al_web_theme_v1';

  function savedDemoTheme() {
    try {
      const raw = JSON.parse(localStorage.getItem(LS_THEME) || '"claro"');
      return DEMO_THEMES.some((t) => t.id === raw) ? raw : 'claro';
    } catch (_) { return 'claro'; }
  }

  function applyDemoThemeDom(theme) {
    const id = DEMO_THEMES.some((t) => t.id === theme) ? theme : 'claro';
    document.body.setAttribute('data-demo-theme', id);
    const meta = document.querySelector('meta[name="theme-color"]');
    const info = DEMO_THEMES.find((t) => t.id === id);
    if (meta && info) meta.setAttribute('content', info.meta);
    document.querySelectorAll('button[data-demo-theme]').forEach((btn) => {
      const on = btn.getAttribute('data-demo-theme') === id;
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.classList.toggle('active', on);
    });
  }

  function setDemoTheme(theme, syncSample) {
    const id = DEMO_THEMES.some((t) => t.id === theme) ? theme : 'claro';
    if (window.DemoWeb && typeof window.DemoWeb.setTheme === 'function') {
      window.DemoWeb.setTheme(id, { syncSample: syncSample !== false });
    } else {
      try { localStorage.setItem(LS_THEME, JSON.stringify(id)); } catch (_) {}
      applyDemoThemeDom(id);
    }
  }

  function repoUrl() {
    try {
      const meta = document.querySelector('meta[name="audiolibro-repo"]');
      if (meta && meta.content) return meta.content.trim();
      const host = location.hostname || '';
      if (/\.github\.io$/i.test(host)) {
        const owner = host.split('.')[0];
        const seg = location.pathname.split('/').filter(Boolean)[0];
        if (owner && seg) return `https://github.com/${owner}/${seg}`;
      }
    } catch (_) {}
    return '';
  }

  /* ─────────────────────────── Acciones bloqueadas ─────────────────────────── */
  const LOCK_REASONS = [
    ['[data-generate], [data-generate-force], [data-cancel-job], [data-export-generate]', 'generate'],
    ['[data-change-voice], [data-set-default-voice], #setDefaultVoice', 'voice'],
    ['[data-edit-meta], [data-chapters-modal], [data-reader-title], [data-pron]', 'edit'],
    ['[data-delete-book], [data-del-audio-book]', 'delete'],
    ['[data-cleanup-temp]', 'cleanup'],
    ['#gPronAdd, #gPronSave, [data-gpron-del]', 'settings'],
  ];

  const REASONS = {
    import: 'La importación con voz neuronal necesita el motor local. En esta demo sí puedes subir PDF, EPUB, TXT, MD o HTML y leerlos con la voz de tu navegador.',
    generate: 'La generación de voz neuronal con Piper/Kokoro y ffmpeg se ejecuta en tu propio equipo, en la versión local. En esta demo el audio ya viene preparado.',
    voice: 'En la demo pública solo se incluye la voz Dave (Piper) con la que está narrada La metamorfosis. La versión local permite elegir entre 8 voces neuronales.',
    edit: 'Editar metadatos, portada, capítulos o pronunciación requiere la versión local: aquí el libro es de solo lectura.',
    delete: 'Borrar libros o audio requiere la versión local. En esta demo el contenido es de solo lectura.',
    cleanup: 'La limpieza de caché y archivos temporales pertenece a la versión local. Esta demo no tiene servidor ni archivos temporales.',
    settings: 'Las reglas de pronunciación se aplican al generar el audio, así que solo están disponibles en la versión local.',
  };

  /* ─────────────────────────── Modal «Qué es esta demo» ─────────────────────────── */
  function openDemoInfoModal(reason) {
    const why = reason && REASONS[reason] ? REASONS[reason] : '';
    const repo = repoUrl();
    const b = (S.books && S.books[0]) || S.content || null;
    const bookLine = b
      ? `Escuchar <b>${esc(b.title)}</b>${b.author ? ` de ${esc(b.author)}` : ''}${b.chapter_count ? ` completa (${b.chapter_count} capítulos)` : ''}${b.duration_ms ? `, ${fmtDur(b.duration_ms)}` : ''}.`
      : 'Escuchar el audiolibro completo ya narrado.';
    const m = openModal(`<div class="modal wide demo-modal" role="dialog" aria-modal="true" aria-label="Qué es esta demo">
      <div class="modal-head">
        <div class="modal-title demo-modal-title">${svg('sparkles', 18)} Qué es esta demo</div>
        <button class="icon-btn" data-x type="button" aria-label="Cerrar">${svg('x', 20)}</button>
      </div>
      <div class="modal-body">
        ${why ? `<div class="alert">${esc(why)}</div>` : ''}
        <p class="demo-lead">Esta es una <b>demo pública y estática</b> de <b>Audiolibro</b>, una app gratuita que convierte tus propios libros en audiolibros con voz neuronal, texto sincronizado y karaoke. Aquí puedes escuchar el libro de muestra ya narrado y <b>subir tus propios PDF, EPUB o TXT</b> para leerlos con la voz de tu dispositivo, sin instalar nada.</p>
        <div class="demo-cols">
          <div class="demo-feature-col">
            <div class="demo-col-title">${svg('check', 15)} Puedes hacer ahora</div>
            <ul>
              <li>${bookLine}</li>
              <li><b>Subir tus propios PDF, EPUB, TXT, MD o HTML</b> y leerlos con la voz del dispositivo.</li>
              <li>Leer <b>PDF con sus páginas reales</b>, zoom, brillo, modo concentración y auto-página mientras te lee en voz alta.</li>
              <li>Elegir entre <b>5 temas</b> (claro, sepia, oscuro, medianoche y bosque) y tamaño de letra.</li>
              <li>Ver el texto sincronizado <b>frase a frase y palabra a palabra</b> en el libro de muestra.</li>
              <li>Añadir <b>marcadores</b>; se guardan en este navegador.</li>
              <li>Descargar <b>M4B, MP3 (ZIP), OPUS, SRT, VTT y JSON</b> del libro de muestra.</li>
            </ul>
          </div>
          <div class="demo-feature-col">
            <div class="demo-col-title">${svg('headphones', 15)} Solo en la versión local</div>
            <ul>
              <li>Narrar tus libros con <b>8 voces neuronales</b> Piper y Kokoro.</li>
              <li>Generar o regenerar el audio con la voz que prefieras.</li>
              <li>Importar también DOCX y conservar portada y capítulos detectados.</li>
              <li>Editar capítulos, metadatos, portada y pronunciación.</li>
              <li>Exportar tus propios libros y gestionar el almacenamiento.</li>
            </ul>
            <div class="demo-note">La versión completa usa Python, Piper/Kokoro, ffmpeg y SQLite, y se ejecuta gratis en tu propio equipo. El código y las instrucciones están en el repositorio.</div>
          </div>
        </div>
        <div class="demo-local-note">${svg('info', 15)} <span>Tu progreso, marcadores, libros subidos y preferencias se guardan solo en este navegador (IndexedDB y almacenamiento local). Esta demo no tiene servidor, cuentas ni envía nada a Internet.</span></div>
      </div>
      <div class="modal-foot">
        ${repo ? `<a class="btn btn-soft" href="${esc(repo)}" target="_blank" rel="noopener noreferrer">${svg('file', 16)} Ver el proyecto en GitHub</a>` : ''}
        <button class="btn btn-primary" data-x type="button">Entendido</button>
      </div>
    </div>`);
    return m;
  }

  /* ─────────────────────────── Shell de la demo ─────────────────────────── */
  function startListening() {
    const b = (S.books && S.books[0]) || S.content || null;
    if (!b) { toast('Cargando la biblioteca…', 'info', 1500); return; }
    try { closeDrawer(); } catch (_) {}
    if (S.view === 'book' && S.content && S.content.id === b.id) {
      if (!S.player.playing) togglePlay();
      const card = $('#readerCard');
      if (card && card.scrollIntoView) {
        try { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (_) {}
      }
      return;
    }
    openBook(b.id, { autoplay: true });
  }

  function initDemoShell() {
    document.body.classList.add('demo-mode');
    applyDemoThemeDom(savedDemoTheme());

    const brandTag = $('.brand-tag');
    if (brandTag) brandTag.textContent = 'Demo pública';

    // "Subir libro" abre el selector real: PDF/EPUB/TXT se leen con la voz del navegador.
    const importBtn = $('#btnImport');
    if (importBtn) {
      importBtn.setAttribute('data-import', '');
      importBtn.innerHTML = `${svg('upload', 18)} Subir libro`;
      importBtn.title = 'Subir un libro (PDF, EPUB, TXT, MD o HTML)';
    }

    const sideHint = $('.side-hint');
    if (sideHint) sideHint.textContent = 'Demo pública: escucha la muestra o sube tus libros para leerlos con la voz del navegador.';

    // La vista de biblioteca ocupa toda la pantalla en móvil (sin barra superior).
    const initialView = (typeof S !== 'undefined' && S && S.view) || 'library';
    document.body.classList.toggle('demo-view-library', initialView === 'library');

    const statusText = $('#topbarStatusText');
    if (statusText) statusText.textContent = 'Demo';
    const statusPill = $('#topbarStatus');
    if (statusPill) statusPill.title = 'Demo estática servida desde GitHub Pages';
  }

  /* ─────────────────────────── Ajustes visuales por vista ─────────────────────────── */
  function enhanceLibraryView() {
    const root = $('#view-library');
    if (!root) return;

    // La portada y la biblioteca real (muestra + libros subidos) las pinta demo-reader.js
    if (window.DemoWeb && typeof window.DemoWeb.renderHome === 'function') {
      try {
        window.DemoWeb.renderHome(root);
        return;
      } catch (err) {
        if (window.console && console.warn) console.warn('[demo-ui] renderHome', err);
      }
    }

    const b = (S.books && S.books[0]) || null;
    const single = (S.books || []).length === 1;
    root.querySelectorAll('.dropzone').forEach((el) => el.remove());

    const hero = root.querySelector('.lib-hero');
    if (hero) {
      const eyebrow = hero.querySelector('.eyebrow');
      if (eyebrow) eyebrow.textContent = single ? 'Demo pública' : 'Biblioteca de la demo';
      const title = hero.querySelector('.page-title');
      if (title) title.textContent = b ? `«${b.title}»` : 'Tu audiolibro, listo para escuchar';
      const sub = hero.querySelector('.page-sub');
      if (sub) {
        sub.textContent = b
          ? `Escucha el libro completo con voz neuronal y texto sincronizado palabra por palabra. Sin instalar nada.`
          : 'Esta demo pública incluye un audiolibro completo con voz neuronal, texto sincronizado palabra por palabra, marcadores y exportaciones.';
      }
    }

    // En una demo de un solo libro, la tarjeta "Continuar" ya es suficiente:
    // ocultamos las estadísticas y la estantería duplicada para que móvil se vea limpio.
    if (single) {
      root.querySelectorAll('.stats-row, .section-head, .book-grid').forEach((el) => el.remove());
      const cont = root.querySelector('.continue-card');
      if (cont && !root.querySelector('.demo-home-actions')) {
        const actions = document.createElement('div');
        actions.className = 'demo-home-actions';
        actions.innerHTML = `<button class="btn btn-ghost btn-sm" type="button" data-demo-about>${svg('info', 15)} Qué incluye esta demo</button>`;
        cont.insertAdjacentElement('afterend', actions);
      }
    } else {
      const addBtn = root.querySelector('.section-head [data-import]');
      if (addBtn) {
        const wrap = addBtn.parentElement;
        addBtn.remove();
        if (wrap && !wrap.children.length) {
          wrap.innerHTML = `<span class="chip chip-ok">${svg('check', 12)} Listo para escuchar</span>`;
        }
      }
    }
  }

  function enhanceBookBanners() {
    const host = $('#bookBanners');
    if (!host || !S.content) return;
    const job = activeJobForBook(S.content.id);
    if (job || !S.content.all_done) return;
    if (host.querySelector('.demo-book-note')) return;
    const note = `<div class="demo-book-note">${svg('sparkles', 16)}
      <span><b>Demo pública.</b> El audio ya está narrado. Cambiar la voz, editar capítulos o regenerar el audio está disponible solo en la versión local.</span>
      <button class="btn btn-sm btn-ghost" type="button" data-demo-about>Más info</button>
    </div>`;
    host.insertAdjacentHTML('afterbegin', note);
  }

  function enhanceBookView() {
    const root = $('#view-book');
    if (root) {
      root.querySelectorAll('[data-generate], [data-change-voice], [data-edit-meta], [data-chapters-modal], [data-pron], [data-delete-book]').forEach((el) => {
        el.title = 'Solo disponible en la versión local';
      });
      root.querySelectorAll('[data-reader-title]').forEach((el) => {
        el.classList.remove('clickable');
        el.title = 'En la demo el libro es de solo lectura';
        el.setAttribute('aria-disabled', 'true');
      });
    }
  }

  function enhanceVoicesView() {
    const root = $('#view-voices');
    if (!root) return;
    const hero = root.querySelector('.lib-hero');
    if (hero) {
      const eyebrow = hero.querySelector('.eyebrow');
      if (eyebrow) eyebrow.textContent = 'Voz de la demo';
      const title = hero.querySelector('.page-title');
      if (title) title.textContent = 'Así suena tu audiolibro';
      const sub = hero.querySelector('.page-sub');
      if (sub) sub.textContent = 'La metamorfosis está narrada con Dave, una voz neuronal en español de España (Piper) que se ejecuta en el equipo que genera el audiolibro. Los libros que subes en la demo se leen con la voz de tu navegador; la versión local añade 8 voces Piper y Kokoro para narrar con voz neuronal.';
    }
  }

  /* Vista de almacenamiento propia de la demo (sin discos ni botones de borrado) */
  function renderDemoStorageView() {
    const root = $('#view-storage');
    if (!root) return;
    const st = S.storage;
    if (!st) { root.innerHTML = loadingState('Calculando el contenido de la demo…'); return; }
    const book = (st.books && st.books[0]) || null;
    const voiceKey = book && book.selected_voice ? book.selected_voice : (S.settings && S.settings.default_voice) || '';
    const voiceRow = book && book.voices && book.voices[0] ? `<div class="storage-voice-row">
        <span>${svg('headphones', 14)} ${esc(voiceName(book.voices[0].voice_key))}</span>
        <span class="chip chip-muted">${book.voices[0].done_chapters}/${book.voices[0].total_chapters} capítulos</span>
        <span class="chip chip-muted">${fmtBytes(book.voices[0].bytes)}</span>
      </div>` : '';
    const bookRow = book ? `<div class="storage-book">
        <div class="storage-book-info">
          <div class="storage-book-title">${esc(book.title)} <span class="faint" style="font-weight:500">· ${esc(book.author || 'Anónimo')}</span></div>
          <div class="storage-book-meta">Texto y portada: ${fmtBytes(book.text_bytes || 0)} · Audio: ${fmtBytes(book.audio_bytes || 0)}</div>
          ${voiceRow}
        </div>
      </div>` : '';
    root.innerHTML = `
      <div class="lib-hero">
        <div class="eyebrow">Esta demo por dentro</div>
        <h1 class="page-title">Ligera, estática y sin servidores</h1>
        <p class="page-sub">Todo lo que escuchas y descargas son archivos estáticos servidos por GitHub Pages. En la versión local, la biblioteca, los modelos de voz y tus exportaciones viven en tu propio equipo.</p>
      </div>
      <div class="storage-cards">
        <div class="storage-card"><div class="stat-value">${fmtBytes(st.app_bytes || 0)}</div><div class="stat-label">Peso total de la demo</div></div>
        <div class="storage-card"><div class="stat-value">${fmtBytes(st.audio_bytes || 0)}</div><div class="stat-label">Audio por capítulos</div></div>
        <div class="storage-card"><div class="stat-value">${fmtBytes(st.exports_bytes || 0)}</div><div class="stat-label">6 exportaciones</div></div>
        <div class="storage-card"><div class="stat-value">${fmtBytes(st.text_bytes || 0)}</div><div class="stat-label">Texto, portada y datos</div></div>
      </div>
      <div class="panel">
        <div class="panel-title">${svg('folder', 17)} Contenido incluido</div>
        <div class="panel-sub">Un libro completo con su texto sincronizado, el audio de cada capítulo y las seis exportaciones ya preparadas.</div>
        ${bookRow || `<div class="hint">${esc(voiceKey || 'Voz narrativa')} · biblioteca de demostración</div>`}
        <div class="hint">El audio se sirve por capítulos para empezar a escuchar cuanto antes. Las exportaciones son archivos ya generados con las mismas etiquetas, capítulos y marcas de tiempo que produce la app local.</div>
      </div>
      <div class="panel">
        <div class="panel-title">${svg('info', 17)} ¿Dónde se guarda lo que hago?</div>
        <div class="panel-sub" style="margin-bottom:0">Tu progreso de escucha, marcadores, tema de lectura, tamaño de letra, velocidad y volumen se guardan solo en este navegador. Los libros que subes (PDF, EPUB, TXT, MD o HTML) se guardan en IndexedDB dentro de este navegador. No se envía nada a ningún servidor y puedes empezar de cero borrando los datos del sitio desde tu navegador.</div>
      </div>
      <div class="demo-local-cta">
        <div class="demo-local-cta-text">
          <b>¿Y si quiero narrar mis propios libros?</b>
          <span>La versión local importa PDF, EPUB, TXT, MD, DOCX o HTML, elige entre 8 voces Piper/Kokoro, genera el audio en tu equipo y permite editar capítulos, portada y pronunciación. Es gratis y no requiere cuentas.</span>
        </div>
        <button class="btn btn-soft" type="button" data-demo-about>${svg('sparkles', 16)} Qué es esta demo</button>
      </div>`;
  }

  function renderDemoStorageMini() {
    const el = $('#storageMini');
    if (!el) return;
    const st = S.storage;
    if (!st) { el.innerHTML = ''; return; }
    const bookCount = (st.books || []).length;
    el.innerHTML = `<div>Contenido de la demo: <b style="color:var(--text)">${fmtBytes(st.app_bytes || 0)}</b></div>
      <div class="progress"><div class="progress-bar" style="width:100%"></div></div>
      <div style="margin-top:5px">${bookCount} ${bookCount === 1 ? 'libro' : 'libros'} · ${fmtBytes(st.audio_bytes || 0)} de audio · ${fmtBytes(st.exports_bytes || 0)} en exportaciones</div>`;
  }

  function enhanceSettingsView() {
    const root = $('#view-settings');
    if (!root) return;

    const hero = root.querySelector('.lib-hero');
    if (hero) {
      const eyebrow = hero.querySelector('.eyebrow');
      if (eyebrow) eyebrow.textContent = 'Ajustes de la demo';
      const title = hero.querySelector('.page-title');
      if (title) title.textContent = 'Personaliza tu experiencia';
      const sub = hero.querySelector('.page-sub');
      if (sub) sub.textContent = 'La apariencia, el tema de lectura, la tipografía, el tamaño y las preferencias del reproductor se guardan en este navegador. Las opciones de voz y pronunciación pertenecen a la versión local.';
    }

    // Apariencia de toda la demo: 5 temas conmutables (estética papel de ReadFlow)
    if (!root.querySelector('[data-demo-appearance]')) {
      const current = document.body.getAttribute('data-demo-theme') || savedDemoTheme();
      const swatches = DEMO_THEMES.map((t) => {
        const on = t.id === current;
        return `<button class="demo-theme-swatch${on ? ' active' : ''}" type="button" data-demo-theme="${t.id}" aria-pressed="${on ? 'true' : 'false'}" title="Tema ${esc(t.label)}">
          <span class="demo-theme-dot" style="--sw-bg:${t.bg};--sw-fg:${t.fg};--sw-accent:${t.accent}" aria-hidden="true">Aa</span>
          <span>${esc(t.label)}</span>
        </button>`;
      }).join('');
      const panel = document.createElement('div');
      panel.className = 'panel demo-appearance-panel';
      panel.setAttribute('data-demo-appearance', '');
      panel.innerHTML = `<div class="panel-title">${svg('moon', 17)} Apariencia</div>
        <div class="panel-sub">Elige el aspecto de la biblioteca, del lector y de los paneles. El cambio se guarda en este navegador.</div>
        <div class="demo-theme-grid" role="group" aria-label="Tema de la interfaz">${swatches}</div>`;
      const heroEl = root.querySelector('.lib-hero');
      if (heroEl && heroEl.nextSibling) heroEl.parentNode.insertBefore(panel, heroEl.nextSibling);
      else root.insertBefore(panel, root.firstChild);
    }

    // "Qué es esta demo" vive en Ajustes (pedido por el usuario)
    if (!root.querySelector('[data-demo-about-settings]')) {
      const panel = document.createElement('div');
      panel.className = 'panel';
      panel.innerHTML = `<div class="panel-title">${svg('info', 17)} Qué es esta demo</div>
        <div class="panel-sub">Esta es una demo pública y estática de Audiolibro. Puedes escuchar la muestra completa, usar karaoke, marcadores y descargar sus exportaciones, además de subir tus propios PDF, EPUB o TXT para leerlos con la voz del navegador. La narración con voces neuronales y las exportaciones de tus libros requieren la versión local.</div>
        <div style="margin-top:10px"><button class="btn btn-soft" type="button" data-demo-about data-demo-about-settings>${svg('sparkles', 16)} Ver explicación completa</button></div>`;
      const heroEl = root.querySelector('.lib-hero');
      const after = root.querySelector('[data-demo-appearance]') || heroEl;
      if (after && after.nextSibling) after.parentNode.insertBefore(panel, after.nextSibling);
      else if (after && after.parentNode) after.parentNode.insertBefore(panel, after.nextSibling);
      else root.insertBefore(panel, root.firstChild);
    }

    const panels = Array.from(root.querySelectorAll('.panel'));
    const findPanel = (needle) => panels.find((p) => {
      const t = p.querySelector('.panel-title');
      return t && t.textContent.toLowerCase().includes(needle.toLowerCase());
    });

    // Voz predeterminada: solo lectura en la demo
    const voicePanel = findPanel('Voz predeterminada');
    if (voicePanel) {
      voicePanel.classList.add('demo-readonly-panel');
      const sub = voicePanel.querySelector('.panel-sub');
      if (sub) sub.textContent = 'En la demo solo se incluye la voz Dave con la que está narrada La metamorfosis. La versión local permite elegir entre 8 voces Piper y Kokoro.';
      const sel = voicePanel.querySelector('#setDefaultVoice');
      if (sel) {
        sel.disabled = true;
        sel.title = 'Solo hay una voz en la demo pública';
        sel.setAttribute('aria-label', 'Voz de la demo (solo lectura)');
      }
      const preview = voicePanel.querySelector('[data-preview-voice]');
      if (preview) preview.title = 'Escuchar la voz de la demo';
    }

    // Pronunciación global: explicación en lugar de editor
    const pronPanel = findPanel('Pronunciación global');
    if (pronPanel) {
      pronPanel.innerHTML = `
        <div class="panel-title">${svg('keyboard', 17)} Pronunciación y voz</div>
        <div class="panel-sub" style="margin-bottom:10px">Las reglas de pronunciación global y por libro se aplican al generar el audio. En esta demo el audio ya está narrado con la voz Dave, así que no hace falta configurarlas.</div>
        <div class="demo-inline-note">${svg('info', 15)} <span>En la versión local puedes añadir reglas para siglas, nombres propios o extranjerismos, elegir otra voz y regenerar el audio para aplicar los cambios.</span></div>`;
    }

    // Instalar app: textos adaptados a la demo pública
    const installPanel = findPanel('Instalar y usar');
    if (installPanel) {
      const sub = installPanel.querySelector('.panel-sub');
      if (sub) sub.textContent = 'Puedes instalar esta demo como app en tu móvil u ordenador y abrirla a pantalla completa, incluso sin conexión para la interfaz.';
      const steps = installPanel.querySelector('.install-steps');
      if (steps) {
        steps.innerHTML = `
          <div class="install-step"><b>Laptop</b>Abre la demo en Chrome o Edge y pulsa el icono de instalar de la barra de direcciones, o usa «Instalar app» arriba.</div>
          <div class="install-step"><b>Android</b>En Chrome, abre el menú ⋮ y elige «Instalar aplicación» o «Añadir a pantalla de inicio».</div>
          <div class="install-step"><b>iPhone / iPad</b>En Safari, toca Compartir y elige «Añadir a pantalla de inicio».</div>`;
      }
    }

    // Acerca de: privacidad y etiquetas adaptadas
    const aboutPanel = findPanel('Acerca de');
    if (aboutPanel) {
      aboutPanel.querySelectorAll('.stat-card').forEach((card) => {
        const label = card.querySelector('.stat-label');
        const value = card.querySelector('.stat-value');
        if (!label) return;
        const t = label.textContent.trim();
        if (t === 'Servidor local') {
          label.textContent = 'Alojamiento';
          if (value) value.textContent = 'Estático';
        } else if (t === 'Voces instaladas') {
          label.textContent = 'Voz incluida';
        } else if (t.toLowerCase() === 'ffmpeg') {
          label.textContent = 'Exportaciones';
          if (value) value.textContent = '6 formatos';
        }
      });
      const hint = Array.from(aboutPanel.querySelectorAll('.hint')).find((el) => el.textContent.toLowerCase().startsWith('privacidad'));
      if (hint) {
        hint.textContent = 'Privacidad: en esta demo todo es estático y tu progreso se guarda en este navegador. En la versión local, los libros, el texto y el audio se quedan en tu equipo y no se envía nada a Internet. Usa solo libros propios, de dominio público o sin DRM: la app no elimina protecciones DRM.';
      }
    }
  }

  /* ─────────────────────────── Instrucciones de instalación para la demo ─────────────────────────── */
  function openDemoInstallHelpModal() {
    const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
    const isAndroid = /Android/i.test(navigator.userAgent || '');
    openModal(`<div class="modal wide" role="dialog" aria-modal="true" aria-label="Instalar la aplicación">
      <div class="modal-head"><div class="modal-title">Instalar la demo en tu dispositivo</div><button class="icon-btn" data-x type="button" aria-label="Cerrar">${svg('x', 20)}</button></div>
      <div class="modal-body">
        <div class="alert teal">Esta demo se publica como web estática con HTTPS. Puedes añadirla a la pantalla de inicio o instalarla como app para abrirla a pantalla completa; la interfaz quedará guardada para abrirla sin conexión.</div>
        <div class="install-steps">
          <div class="install-step"><b>Android · Chrome o Edge</b>${isAndroid ? 'Pulsa el menú ⋮ y elige «Instalar aplicación» o «Añadir a pantalla de inicio».' : 'Menú ⋮ → «Instalar aplicación» o «Añadir a pantalla de inicio».'}</div>
          <div class="install-step"><b>iPhone o iPad · Safari</b>${isIOS ? 'Toca el icono Compartir y elige «Añadir a pantalla de inicio».' : 'Icono Compartir → «Añadir a pantalla de inicio».'}</div>
          <div class="install-step"><b>Laptop · Chrome o Edge</b>Pulsa el icono de instalar que aparece en la barra de direcciones, o Menú → «Instalar Audiolibro». En Firefox funciona como pestaña normal o acceso directo.</div>
        </div>
        <div class="alert teal">El audio se reproduce en streaming desde la demo y las exportaciones se descargan directamente. Para escuchar sin conexión, descarga antes el audiolibro en M4B o MP3 ZIP. En la versión local, la app y los audiolibros viven en tu propio equipo.</div>
      </div>
      <div class="modal-foot"><button class="btn btn-primary" data-x type="button">Cerrar</button></div>
    </div>`);
  }

  /* ─────────────────────────── Vista previa de voz estática ─────────────────────────── */
  function demoPlayVoicePreview(key, btn) {
    if (S.previewKey === key && S.previewAudio) { stopVoicePreview(); return; }
    stopVoicePreview();
    S.previewKey = key;
    const a = new Audio(demoDataUrl('data/preview.wav'));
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
      const p = a.play();
      if (p && p.catch) p.catch(() => { reset(); toast('No se pudo reproducir la vista previa', 'error'); });
    } catch (_) {
      reset();
      toast('No se pudo reproducir la vista previa', 'error');
    }
  }

  /* ─────────────────────────── Envolver funciones de la app ─────────────────────────── */
  function wrap(name, after) {
    const orig = window[name];
    if (typeof orig !== 'function') return;
    window[name] = function wrapped() {
      const out = orig.apply(this, arguments);
      try { after(out, arguments); } catch (err) {
        if (window.console && console.warn) console.warn('[demo-ui]', name, err);
      }
      return out;
    };
  }

  wrap('showView', () => {
    const view = (typeof S !== 'undefined' && S && S.view) || 'library';
    document.body.classList.toggle('demo-view-library', view === 'library');
  });
  wrap('renderLibrary', () => enhanceLibraryView());
  wrap('renderBook', () => enhanceBookView());
  wrap('renderBookBanners', () => enhanceBookBanners());
  wrap('renderVoicesView', () => enhanceVoicesView());
  wrap('renderSettingsView', () => enhanceSettingsView());

  window.renderStorageView = renderDemoStorageView;
  window.renderStorageMini = renderDemoStorageMini;
  window.playVoicePreview = async function playVoicePreview(key, btn) {
    return demoPlayVoicePreview(key, btn);
  };
  window.openInstallHelpModal = openDemoInstallHelpModal;

  // El modal de exportación explica que los archivos ya están preparados
  wrap('openExportModal', () => {
    const overlays = $$('#modalRoot .modal-overlay');
    const el = overlays[overlays.length - 1];
    if (!el) return;
    const hint = el.querySelector('.hint');
    if (hint) hint.textContent = 'En esta demo las seis exportaciones ya están preparadas con la misma estructura que genera la app local y se descargan directamente desde el alojamiento estático.';
  });

  // Exportaciones: descarga directa del archivo estático (sin cargar 50-75 MB en memoria)
  const EXPORT_FALLBACK = {
    m4b: ['exports/export-m4b.m4b', 'audio/mp4'],
    mp3: ['exports/export-mp3.zip', 'application/zip'],
    opus: ['exports/export-opus.opus', 'audio/ogg'],
    srt: ['exports/export-srt.srt', 'application/x-subrip'],
    vtt: ['exports/export-vtt.vtt', 'text/vtt'],
    json: ['exports/export.json', 'application/json'],
  };
  let exportsManifestPromise = null;
  function loadExportsManifest() {
    if (!exportsManifestPromise) {
      exportsManifestPromise = fetch(demoDataUrl('data/exports.json'), { cache: 'no-cache' })
        .then((r) => (r.ok ? r.json() : {}))
        .catch(() => ({}));
    }
    return exportsManifestPromise;
  }

  async function demoDownloadExport(fmt, btn) {
    const b = S.content || (S.books && S.books[0]) || null;
    if (!b) return;
    const prev = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner" style="width:14px;height:14px;border-width:2px"></span> Preparando…';
    }
    try {
      const manifest = await loadExportsManifest();
      const entry = manifest && manifest[fmt];
      const fallback = EXPORT_FALLBACK[fmt];
      if (!entry && !fallback) throw new Error('Formato no disponible en esta demo');
      const rel = (entry && entry.file) || fallback[0];
      const ext = fmt === 'mp3' ? 'zip' : fmt;
      const filename = (entry && entry.filename) || `${b.title || 'Audiolibro'} - ${b.author || 'Anónimo'}.${ext}`;
      const a = document.createElement('a');
      a.href = demoDataUrl('data/' + rel);
      a.download = filename;
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast(`Descarga iniciada: ${filename}`, 'success', 3800);
    } catch (e) {
      toast(e.message || 'No se pudo descargar el archivo', 'error', 5600);
    } finally {
      if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = prev; }
    }
  }
  window.downloadExport = demoDownloadExport;

  // El estado de la barra superior debe decir «Demo» también tras comprobar la conexión
  wrap('setOffline', (out, args) => {
    const offline = !!args[0];
    if (!offline) {
      const t = $('#topbarStatusText');
      if (t) t.textContent = 'Demo';
      const pill = $('#topbarStatus');
      if (pill) pill.title = 'Demo estática servida desde GitHub Pages';
    }
  });

  /* ─────────────────────────── Interceptar acciones no disponibles ─────────────────────────── */
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!t || !t.closest) return;

    if (t.closest('[data-demo-about]')) {
      e.preventDefault();
      e.stopPropagation();
      openDemoInfoModal('');
      return;
    }
    const swatch = t.closest('button[data-demo-theme]');
    if (swatch) {
      e.preventDefault();
      e.stopPropagation();
      setDemoTheme(swatch.getAttribute('data-demo-theme'), true);
      return;
    }
    if (t.closest('[data-demo-listen]')) {
      e.preventDefault();
      e.stopPropagation();
      startListening();
      return;
    }
    if (t.closest('[data-home-install]')) {
      e.preventDefault();
      e.stopPropagation();
      try { closeDrawer(); } catch (_) {}
      if (typeof triggerInstall === 'function') triggerInstall();
      else if (typeof window.triggerInstall === 'function') window.triggerInstall();
      return;
    }
    // "Subir libro": selector real de archivos (PDF, EPUB, TXT, MD o HTML).
    // El texto se guarda en el navegador y se lee con la voz del dispositivo.
    if (t.closest('[data-import], [data-import-path]')) {
      e.preventDefault();
      e.stopPropagation();
      try { closeMenu(); } catch (_) {}
      if (window.DemoWeb && typeof window.DemoWeb.openFilePicker === 'function') {
        window.DemoWeb.openFilePicker();
      } else {
        openDemoInfoModal('import');
      }
      return;
    }

    for (const [selector, reason] of LOCK_REASONS) {
      const hit = t.closest(selector);
      if (!hit) continue;
      e.preventDefault();
      e.stopPropagation();
      try { closeMenu(); } catch (_) {}
      openDemoInfoModal(reason);
      return;
    }
  }, true);

  // El selector de voz de Ajustes no debe quedar editable
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t && t.id === 'setDefaultVoice') {
      e.preventDefault();
      e.stopPropagation();
      openDemoInfoModal('voice');
    }
  }, true);

  initDemoShell();
})();
