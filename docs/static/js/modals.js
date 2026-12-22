/* ═══════════════════════════════════════════════════════════════════════
   Audiolibro · modals.js
   Modales informativos: atajos de teclado e instalación de la app.
   ═══════════════════════════════════════════════════════════════════════ */

function openShortcutsModal() {
  const rows = [
    ['Reproducir / pausar', '<span class="kbd">Espacio</span> <span class="kbd">K</span>'],
    ['Retroceder 10 segundos', '<span class="kbd">←</span> <span class="kbd">J</span>'],
    ['Avanzar 30 segundos', '<span class="kbd">→</span> <span class="kbd">L</span>'],
    ['Capítulo anterior / siguiente', '<span class="kbd">Shift</span> + <span class="kbd">←</span> / <span class="kbd">→</span>'],
    ['Subir / bajar velocidad', '<span class="kbd">+</span> / <span class="kbd">−</span>'],
    ['Silenciar / activar sonido', '<span class="kbd">M</span>'],
    ['Añadir marcador', '<span class="kbd">B</span>'],
    ['Abrir reproductor completo', '<span class="kbd">S</span>'],
    ['Cambiar tema de lectura', '<span class="kbd">T</span>'],
    ['Cerrar hoja, menú o modal', '<span class="kbd">Esc</span>'],
    ['Mostrar esta ayuda', '<span class="kbd">?</span>'],
  ];
  openModal(`<div class="modal" role="dialog" aria-modal="true" aria-label="Atajos de teclado">
    <div class="modal-head"><div class="modal-title">Atajos de teclado</div><button class="icon-btn" data-x type="button" aria-label="Cerrar">${svg('x', 20)}</button></div>
    <div class="modal-body">
      <div class="shortcuts">${rows.map(([label, keys]) => `<div><span>${esc(label)}</span><span style="display:inline-flex;gap:4px;align-items:center;flex-wrap:wrap;justify-content:flex-end">${keys}</span></div>`).join('')}</div>
      <div class="hint">Los atajos se desactivan mientras escribes en un campo de texto o tienes un modal abierto. En móvil y tablet todas las funciones están disponibles con botones táctiles.</div>
    </div>
    <div class="modal-foot"><button class="btn btn-primary" data-x type="button">Entendido</button></div>
  </div>`);
}

function openInstallHelpModal() {
  const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  const isAndroid = /Android/i.test(navigator.userAgent || '');
  const secure = window.isSecureContext;
  openModal(`<div class="modal wide" role="dialog" aria-modal="true" aria-label="Instalar la aplicación">
    <div class="modal-head"><div class="modal-title">Instalar Audiolibro en tu dispositivo</div><button class="icon-btn" data-x type="button" aria-label="Cerrar">${svg('x', 20)}</button></div>
    <div class="modal-body">
      <div class="alert teal">La app funciona en tu red local: tu laptop hace de servidor y puedes abrirla desde el móvil, la tablet o el propio ordenador. Añadirla a la pantalla de inicio la abre a pantalla completa, como una app nativa.</div>
      <div class="install-steps">
        <div class="install-step"><b>Android · Chrome o Edge</b>${isAndroid ? 'Pulsa el menú ⋮ y elige «Instalar aplicación» o «Añadir a pantalla de inicio».' : 'Menú ⋮ → «Instalar aplicación» o «Añadir a pantalla de inicio».'}</div>
        <div class="install-step"><b>iPhone o iPad · Safari</b>${isIOS ? 'Toca el icono Compartir y elige «Añadir a pantalla de inicio».' : 'Icono Compartir → «Añadir a pantalla de inicio».'}</div>
        <div class="install-step"><b>Laptop · Chrome o Edge</b>Pulsa el icono de instalar que aparece en la barra de direcciones, o Menú → «Instalar Audiolibro». En Firefox funciona como pestaña normal o acceso directo.</div>
      </div>
      <div class="alert ${secure ? 'teal' : ''}">${secure
        ? 'Estás en un contexto seguro (HTTPS o localhost): la app se puede instalar como PWA y guardar la interfaz para abrirla sin conexión. El audio y la biblioteca siempre necesitan el servidor local.'
        : 'Estás accediendo por HTTP en red local: la app funciona con normalidad y puedes crear un acceso directo en la pantalla de inicio, pero la instalación PWA completa (y el modo sin conexión de la interfaz) requiere HTTPS o abrirla como http://localhost:8787 en el propio equipo.'}</div>
      <div class="hint">Consejo: si usas el móvil fuera de casa, conecta los datos del servidor o usa una VPN personal hacia tu equipo; no expongas este servidor directamente a Internet.</div>
    </div>
    <div class="modal-foot"><button class="btn btn-primary" data-x type="button">Cerrar</button></div>
  </div>`);
}
