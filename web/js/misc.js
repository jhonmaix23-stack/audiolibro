/* ═══════════════════════════════════════════════════════════════════════
   Audiolibro · misc.js
   Vistas de Voces, Almacenamiento y Ajustes.
   ═══════════════════════════════════════════════════════════════════════ */

/* ─────────────────────────── Voces ─────────────────────────── */
function voiceCardHtml(v, defaultKey) {
  const isDef = v.key === defaultKey;
  const initial = String(v.name || '?').trim().charAt(0).toUpperCase();
  return `<div class="voice-card ${isDef ? 'is-default' : ''}">
    <div class="voice-card-head">
      <div class="voice-avatar ${v.gender === 'Femenina' ? 'f' : ''}">${esc(initial)}</div>
      <div style="flex:1;min-width:0">
        <div class="voice-name">${esc(v.name)} ${isDef ? '<span class="chip chip-accent" style="margin-left:4px;vertical-align:middle">Predeterminada</span>' : ''}</div>
        <div class="voice-sub">${esc(v.gender)} · ${esc(v.locale)} · ${esc(v.quality)}</div>
      </div>
    </div>
    <div class="voice-desc">${esc(v.description || '')}</div>
    <div class="voice-tags">
      <span class="chip chip-muted">${esc(v.engine_label)}</span>
      <span class="chip chip-teal">${esc(v.speed_label || 'Local')}</span>
      <span class="chip chip-muted">${esc(v.key)}</span>
    </div>
    <div class="voice-actions">
      <button class="btn btn-sm" type="button" data-preview-voice="${esc(v.key)}">${svg('play', 16)} Vista previa</button>
      <button class="btn btn-sm ${isDef ? '' : 'btn-soft'}" type="button" data-set-default-voice="${esc(v.key)}" ${isDef ? 'disabled' : ''}>${isDef ? 'Voz predeterminada' : 'Usar por defecto'}</button>
    </div>
  </div>`;
}

function renderVoicesView() {
  if (S.view !== 'voices') return;
  const root = $('#view-voices');
  if (!root) return;
  const defaultKey = S.settings.default_voice || (S.voices[0] && S.voices[0].key) || '';
  const cards = (S.voices || []).map((v) => voiceCardHtml(v, defaultKey)).join('');
  root.innerHTML = `
    <div class="lib-hero">
      <div class="eyebrow">Voces neuronales locales</div>
      <h1 class="page-title">Elige cómo suenan tus libros</h1>
      <p class="page-sub">Todas las voces se ejecutan en tu propio equipo: sin enviar texto a Internet, sin cuotas y sin coste. Escucha una vista previa y elige la voz predeterminada para los próximos libros; también puedes cambiarla en cada libro.</p>
    </div>
    <div class="voices-grid">${cards || '<div class="empty-state"><p>No se han encontrado voces instaladas. Revisa la carpeta <code>models/</code> del servidor.</p></div>'}</div>
    <div class="panel" style="margin-top:18px">
      <div class="panel-title">${svg('info', 17)} Piper frente a Kokoro</div>
      <div class="panel-sub" style="margin-bottom:0">Piper es mucho más rápido en CPU y ofrece alineación real por palabra en español, ideal para el karaoke. Kokoro genera una voz muy natural, pero tarda más en CPU y los tiempos por palabra se estiman proporcionalmente. Ambas funcionan sin conexión y puedes mezclarlas: cada libro recuerda su voz y guarda su propio audio.</div>
    </div>`;
}

async function setDefaultVoice(key) {
  if (!key) return;
  try {
    const res = await api('/api/settings', { method: 'PUT', body: { default_voice: key } });
    S.settings = { ...S.settings, ...res };
    toast(`Voz predeterminada: ${voiceName(key)}`, 'success', 2800);
    renderVoicesView();
    renderSettingsView();
  } catch (e) {
    toast(e.message || 'No se pudo guardar la voz predeterminada', 'error');
  }
}

/* ─────────────────────────── Almacenamiento ─────────────────────────── */
async function loadStorageView() {
  if (S.view !== 'storage') return;
  const root = $('#view-storage');
  if (root && !S.storage) root.innerHTML = loadingState('Calculando almacenamiento…');
  try {
    S.storage = await api('/api/storage', { quiet: true });
  } catch (e) {
    if (!S.storage && root) { root.innerHTML = errorState(e.message || 'No se pudo consultar el almacenamiento'); return; }
    toast(e.message || 'No se pudo actualizar el almacenamiento', 'error');
  }
  renderStorageView();
  renderStorageMini();
}

function renderStorageView() {
  const root = $('#view-storage');
  if (!root) return;
  const st = S.storage;
  if (!st) { root.innerHTML = loadingState('Calculando almacenamiento…'); return; }
  const books = st.books || [];
  const rows = books.map((b) => {
    const voices = (b.voices || []).map((v) => `<div class="storage-voice-row">
      <span>${svg('headphones', 14)} ${esc(voiceName(v.voice_key))}</span>
      <span class="chip chip-muted">${v.done_chapters}/${v.total_chapters} capítulos</span>
      <span class="chip chip-muted">${fmtBytes(v.bytes)}</span>
      <button class="btn btn-sm btn-danger" type="button" data-del-audio-book="${esc(b.book_id)}" data-del-audio-voice="${esc(v.voice_key)}">Borrar audio</button>
    </div>`).join('');
    return `<div class="storage-book">
      <div class="storage-book-info">
        <div class="storage-book-title">${esc(b.title)} <span class="faint" style="font-weight:500">· ${esc(b.author || 'Anónimo')}</span></div>
        <div class="storage-book-meta">Texto y portada: ${fmtBytes(b.text_bytes || 0)} · Audio: ${fmtBytes(b.audio_bytes || 0)}</div>
        ${voices || '<div class="hint" style="margin-top:4px">Sin audio generado.</div>'}
      </div>
      ${(b.audio_bytes || 0) > 0 ? `<button class="btn btn-sm" type="button" data-del-audio-book="${esc(b.book_id)}">${svg('trash', 14)} Borrar todo el audio</button>` : ''}
    </div>`;
  }).join('');
  const total = Number(st.disk_total) || 0;
  const free = Number(st.disk_free) || 0;
  const used = Number(st.disk_used) || 0;
  const pct = total > 0 ? Math.round((used / total) * 100) : 0;
  root.innerHTML = `
    <div class="lib-hero">
      <div class="eyebrow">Almacenamiento local</div>
      <h1 class="page-title">Todo se guarda en tu equipo</h1>
      <p class="page-sub">Consulta cuánto ocupan tus libros, el audio generado y los modelos de voz, y libera espacio sin tocar tu biblioteca.</p>
    </div>
    <div class="storage-cards">
      <div class="storage-card"><div class="stat-value">${fmtBytes(st.app_bytes || 0)}</div><div class="stat-label">Datos de la app</div></div>
      <div class="storage-card"><div class="stat-value">${fmtBytes(st.audio_bytes || 0)}</div><div class="stat-label">Audio generado</div></div>
      <div class="storage-card"><div class="stat-value">${fmtBytes(st.text_bytes || 0)}</div><div class="stat-label">Textos y portadas</div></div>
      <div class="storage-card"><div class="stat-value">${fmtBytes(st.models_bytes || 0)}</div><div class="stat-label">Modelos de voz</div></div>
      <div class="storage-card"><div class="stat-value">${fmtBytes(st.cache_bytes || 0)}</div><div class="stat-label">Caché temporal</div></div>
    </div>
    <div class="panel">
      <div class="panel-title">${svg('info', 17)} Disco del equipo</div>
      <div class="panel-sub">${fmtBytes(free)} libres de ${fmtBytes(total)} · ${pct}% usado por todo el sistema</div>
      <div class="progress"><div class="progress-bar" style="width:${pct}%"></div></div>
    </div>
    <div class="panel">
      <div class="panel-title" style="justify-content:space-between;flex-wrap:wrap">
        <span style="display:inline-flex;align-items:center;gap:8px">${svg('folder', 17)} Uso por libro</span>
        <button class="btn btn-sm" type="button" data-cleanup-temp>${svg('refresh', 14)} Limpiar caché y temporales</button>
      </div>
      <div class="panel-sub">Borrar el audio de un libro o de una voz libera espacio; el texto se conserva y puedes volver a generar el audio cuando quieras.</div>
      ${rows || '<div class="empty-state" style="padding:20px"><p>Aún no hay libros en la biblioteca.</p></div>'}
    </div>`;
}

async function deleteAudioForBook(bookId, voiceKey) {
  const b = S.books.find((x) => x.id === bookId) || (S.content && S.content.id === bookId ? S.content : null);
  const title = b ? b.title : 'este libro';
  const specific = !!voiceKey;
  const ok = await confirmDialog({
    title: 'Borrar audio generado',
    message: specific
      ? `Se borrará el audio de la voz <b>${esc(voiceName(voiceKey))}</b> del libro <b>${esc(title)}</b>. El texto, la portada y los marcadores se conservan y podrás volver a generar el audio cuando quieras.`
      : `Se borrará <b>todo el audio generado</b> del libro <b>${esc(title)}</b> (de todas las voces). El texto, la portada y los marcadores se conservan.`,
    confirmText: 'Borrar audio',
    danger: true,
  });
  if (!ok) return;
  try {
    const res = await api(`/api/books/${bookId}/audio/delete`, { method: 'POST', body: { voice_key: voiceKey || null } });
    S.storage = res;
    if (S.player.bookId === bookId) {
      const affectsPlayer = !specific || !S.content || S.content.voice_key === voiceKey;
      if (affectsPlayer) { stopAudio(); closeSheet(); S.player.bookId = null; S.player.loadedUrl = ''; }
    }
    toast('Audio borrado', 'success', 2400);
    renderStorageView();
    renderStorageMini();
    await loadLibrary({ silent: true });
    if (S.view === 'book' && S.content && S.content.id === bookId) await refreshContent({ silent: true });
    renderStorageView();
  } catch (e) {
    toast(e.message || 'No se pudo borrar el audio', 'error', 4600);
  }
}

async function cleanupTemp() {
  const ok = await confirmDialog({
    title: 'Limpiar caché y temporales',
    message: 'Se borrarán las cachés de síntesis y los archivos temporales de exportación. El audio ya generado, los textos y las portadas no se tocan.',
    confirmText: 'Limpiar',
  });
  if (!ok) return;
  try {
    S.storage = await api('/api/storage/cleanup', { method: 'POST' });
    renderStorageView();
    renderStorageMini();
    toast('Caché y temporales limpiados', 'success', 2600);
  } catch (e) {
    toast(e.message || 'No se pudo limpiar', 'error');
  }
}

/* ─────────────────────────── Ajustes ─────────────────────────── */
let settingsPronRows = null;

async function loadSettings() {
  try {
    const res = await api('/api/settings', { quiet: true });
    if (res) S.settings = { ...S.settings, ...res };
  } catch (_) {}
  if (!Array.isArray(S.settings.global_replacements)) S.settings.global_replacements = [];
  if (S.view === 'voices') renderVoicesView();
  if (S.view === 'settings') renderSettingsView();
}

function globalPronSnapshot() {
  if (settingsPronRows && settingsPronRows.length) {
    const fromInputs = $$('#gPronRows [data-gpron-from]');
    const toInputs = $$('#gPronRows [data-gpron-to]');
    if (fromInputs.length === settingsPronRows.length) {
      settingsPronRows = settingsPronRows.map((r, i) => ({
        from: (fromInputs[i] && fromInputs[i].value) || '',
        to: (toInputs[i] && toInputs[i].value) || '',
      }));
      return settingsPronRows;
    }
  }
  return (settingsPronRows || []).map((r) => ({ ...r }));
}

function renderGlobalPronRows() {
  const el = $('#gPronRows');
  if (!el) return;
  const rows = settingsPronRows || [];
  el.innerHTML = rows.length ? rows.map((r, i) => `<div class="chapter-edit-item" style="flex-wrap:nowrap">
      <input class="input" type="text" maxlength="80" placeholder="Texto original (ej.: Kafka)" value="${esc(r.from)}" data-gpron-from="${i}" aria-label="Texto original">
      <span class="faint">→</span>
      <input class="input" type="text" maxlength="120" placeholder="Se narra como (ej.: Kafca)" value="${esc(r.to)}" data-gpron-to="${i}" aria-label="Se narra como">
      <button class="icon-btn" type="button" data-gpron-del="${i}" title="Eliminar regla" aria-label="Eliminar regla">${svg('trash', 16)}</button>
    </div>`).join('') : '<div class="hint">Sin reglas globales. Añade una si alguna palabra se pronuncia mal en todos tus libros.</div>';
}

function renderSettingsView() {
  const root = $('#view-settings');
  if (!root) return;
  if (!Array.isArray(S.settings.global_replacements)) S.settings.global_replacements = [];
  settingsPronRows = S.settings.global_replacements.map((r) => ({ from: r.from || '', to: r.to || '' }));
  const defaultKey = S.settings.default_voice || (S.voices[0] && S.voices[0].key) || '';
  const voiceOpts = (S.voices || []).map((v) => `<option value="${esc(v.key)}" ${v.key === defaultKey ? 'selected' : ''}>${esc(v.name)} · ${esc(v.locale)} · ${esc(v.engine_label)}${v.key === defaultKey ? ' (predeterminada)' : ''}</option>`).join('');
  const defVoice = voiceByKey(defaultKey) || (S.voices || [])[0] || null;
  const r = S.reader;
  const h = S.health || {};
  const themeBtns = READER_THEMES.map((t) => `<button class="btn btn-sm ${r.theme === t ? 'btn-primary' : ''}" type="button" data-set-reader-theme="${t}">${esc(THEME_LABELS[t] || t)}</button>`).join('');
  const secure = window.isSecureContext;
  const swState = ('serviceWorker' in navigator) ? (navigator.serviceWorker.controller ? 'activo' : (secure ? 'registrado' : 'no disponible en HTTP')) : 'no soportado';

  root.innerHTML = `
    <div class="lib-hero">
      <div class="eyebrow">Ajustes</div>
      <h1 class="page-title">Personaliza tu experiencia</h1>
      <p class="page-sub">Voz predeterminada, pronunciación global, preferencias de lectura, instalación y atajos. Todo se guarda en tu propio equipo.</p>
    </div>

    <div class="panel">
      <div class="panel-title">${svg('voices', 17)} Voz predeterminada</div>
      <div class="panel-sub">Se usará en los libros nuevos. Cada libro recuerda su propia voz y puedes cambiarla cuando quieras desde el libro.</div>
      <div style="display:flex;gap:9px;flex-wrap:wrap;align-items:center">
        <select id="setDefaultVoice" class="select" style="flex:1 1 260px" aria-label="Voz predeterminada">${voiceOpts || '<option value="">Sin voces disponibles</option>'}</select>
        ${defVoice ? `<button class="btn" type="button" data-preview-voice="${esc(defVoice.key)}" title="Escuchar vista previa">${svg('play', 16)} Vista previa</button>` : ''}
      </div>
      ${defVoice ? `<div class="hint" style="margin-top:9px">${esc(defVoice.gender)} · ${esc(defVoice.locale)} · ${esc(defVoice.quality)} · ${esc(defVoice.description || '')}</div>` : ''}
    </div>

    <div class="panel">
      <div class="panel-title">${svg('moon', 17)} Preferencias de lectura</div>
      <div class="panel-sub">Se aplican al lector de todos los libros en este dispositivo.</div>
      <div class="form-row">
        <div class="label">Tema de lectura</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">${themeBtns}</div>
      </div>
      <div class="form-row">
        <div class="label">Tipografía y tamaño</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <button class="btn btn-sm ${r.font === 'serif' ? 'btn-primary' : ''}" type="button" data-settings-reader-tool="font-serif">Clásica (con remates)</button>
          <button class="btn btn-sm ${r.font === 'sans' ? 'btn-primary' : ''}" type="button" data-settings-reader-tool="font-sans">Moderna (sin remates)</button>
          <span class="tool-sep"></span>
          <button class="btn btn-sm" type="button" data-settings-reader-tool="size-" aria-label="Reducir tamaño">A−</button>
          <span class="chip chip-muted" style="min-width:52px;justify-content:center">${r.size} px</span>
          <button class="btn btn-sm" type="button" data-settings-reader-tool="size+" aria-label="Aumentar tamaño">A+</button>
        </div>
      </div>
      <div class="form-row" style="margin-bottom:0">
        <div class="label">Desplazamiento automático</div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <button class="btn btn-sm ${r.autoScroll ? 'btn-primary' : ''}" type="button" data-settings-reader-tool="scroll">${r.autoScroll ? 'Activado' : 'Desactivado'}</button>
          <span class="hint" style="margin:0">Sigue la frase que se está narrando y la mantiene visible mientras escuchas.</span>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-title">${svg('keyboard', 17)} Pronunciación global</div>
      <div class="panel-sub">Reglas para todos los libros: cambia cómo se narran siglas, nombres propios o extranjerismos sin modificar el texto. Si dejas la segunda casilla vacía, la palabra se omite al narrar.</div>
      <div id="gPronRows" style="display:flex;flex-direction:column;gap:8px"></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        <button class="btn btn-sm" id="gPronAdd" type="button">${svg('plus', 15)} Añadir regla</button>
        <button class="btn btn-sm btn-primary" id="gPronSave" type="button">${svg('check', 15)} Guardar reglas globales</button>
      </div>
      <div class="hint" style="margin-top:8px">Si un libro ya tiene audio, vuelve a generarlo para aplicar los cambios. Las reglas propias de cada libro se editan en el menú del libro.</div>
    </div>

    <div class="panel">
      <div class="panel-title">${svg('phone', 17)} Instalar y usar en tus dispositivos</div>
      <div class="panel-sub">Úsala en este equipo, en Android y en iPhone o iPad a través de tu red local. Añádela a la pantalla de inicio para abrirla a pantalla completa.</div>
      <div class="install-steps">
        <div class="install-step"><b>Laptop</b>Abre la app en el navegador; si usas Chrome o Edge puedes instalarla como PWA desde la barra de direcciones.</div>
        <div class="install-step"><b>Android</b>Conectado a la misma red, abre la dirección del equipo y añádela a la pantalla de inicio o instálala desde el menú.</div>
        <div class="install-step"><b>iPhone / iPad</b>En Safari, toca Compartir y elige «Añadir a pantalla de inicio».</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-soft" type="button" data-open-install-help>${svg('phone', 16)} Ver instrucciones de instalación</button>
        ${S.deferredInstall ? `<button class="btn btn-primary" type="button" id="btnInstallSettings">${svg('download', 16)} Instalar aplicación</button>` : ''}
      </div>
      <div class="hint" style="margin-top:9px">Service Worker: ${esc(swState)}. ${secure ? 'Contexto seguro activo.' : 'Para la instalación PWA completa y el modo sin conexión de la interfaz se necesita HTTPS o abrir la app como http://localhost:8787 en el propio equipo; por HTTP en red local puedes crear un acceso directo en la pantalla de inicio.'}</div>
    </div>

    <div class="panel">
      <div class="panel-title">${svg('keyboard', 17)} Atajos de teclado</div>
      <div class="panel-sub">En el ordenador puedes controlar la reproducción sin soltar el teclado: espacio para reproducir o pausar, flechas para avanzar o retroceder, B para marcar, S para abrir el reproductor completo y más.</div>
      <button class="btn btn-soft" type="button" data-open-shortcuts>${svg('keyboard', 16)} Ver todos los atajos</button>
    </div>

    <div class="panel">
      <div class="panel-title">${svg('info', 17)} Acerca de Audiolibro</div>
      <div class="panel-sub" style="margin-bottom:10px">Aplicación local y gratuita para convertir tus propios libros en audiolibros con voces neuronales. Sin cuentas, sin nube y sin coste.</div>
      <div class="stats-row" style="margin-bottom:12px">
        <div class="stat-card"><div class="stat-value">${esc(h.version ? 'v' + h.version : '1.0.0')}</div><div class="stat-label">Versión</div></div>
        <div class="stat-card"><div class="stat-value">${(S.voices || []).length}</div><div class="stat-label">Voces instaladas</div></div>
        <div class="stat-card"><div class="stat-value">${h.ffmpeg ? 'OK' : '—'}</div><div class="stat-label">ffmpeg</div></div>
        <div class="stat-card"><div class="stat-value">${S.offline ? 'Sin conexión' : 'Conectado'}</div><div class="stat-label">Servidor local</div></div>
      </div>
      <div class="hint" style="margin:0">Privacidad: los libros, el texto y el audio se quedan en este equipo; no se envía nada a Internet. Usa solo libros propios, de dominio público o sin DRM: la app no elimina protecciones DRM. El título y el autor se incluyen en el nombre y en los metadatos de todas las exportaciones (M4B, MP3 ZIP, OPUS, SRT, VTT y JSON).</div>
    </div>`;

  renderGlobalPronRows();

  const sel = $('#setDefaultVoice', root);
  if (sel) {
    sel.addEventListener('change', () => {
      const key = sel.value;
      setDefaultVoice(key).then(() => { renderSettingsView(); });
    });
  }
  const addBtn = $('#gPronAdd', root);
  if (addBtn) addBtn.addEventListener('click', () => {
    globalPronSnapshot();
    settingsPronRows.push({ from: '', to: '' });
    renderGlobalPronRows();
    const inputs = root.querySelectorAll('[data-gpron-from]');
    const last = inputs[inputs.length - 1];
    if (last) last.focus();
  });
  const rowsEl = $('#gPronRows', root);
  if (rowsEl) rowsEl.addEventListener('click', (e) => {
    const del = e.target.closest('[data-gpron-del]');
    if (!del) return;
    globalPronSnapshot();
    settingsPronRows.splice(Number(del.dataset.gpronDel), 1);
    renderGlobalPronRows();
  });
  const saveBtn = $('#gPronSave', root);
  if (saveBtn) saveBtn.addEventListener('click', async () => {
    globalPronSnapshot();
    const cleaned = (settingsPronRows || []).map((x) => ({ from: (x.from || '').trim(), to: (x.to || '').trim() })).filter((x) => x.from);
    saveBtn.disabled = true;
    saveBtn.innerHTML = '<span class="spinner" style="width:14px;height:14px;border-width:2px"></span> Guardando…';
    try {
      const res = await api('/api/settings', { method: 'PUT', body: { global_replacements: cleaned } });
      S.settings = { ...S.settings, ...res };
      toast(cleaned.length ? 'Reglas globales guardadas · regenera el audio de tus libros para aplicarlas' : 'Reglas globales vaciadas', 'success', 3800);
      renderSettingsView();
    } catch (e) {
      toast(e.message || 'No se pudieron guardar las reglas', 'error', 4600);
      saveBtn.disabled = false;
      saveBtn.innerHTML = `${svg('check', 15)} Guardar reglas globales`;
    }
  });
  const instBtn = $('#btnInstallSettings', root);
  if (instBtn) instBtn.addEventListener('click', () => triggerInstall());
}

