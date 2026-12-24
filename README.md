# Audiolibro · ReadFlow

Aplicación **100 % gratis, local y de uso personal** para convertir tus propios libros (PDF, EPUB, TXT, MD, DOCX, HTML) en audiolibros con **voces neuronales que se ejecutan en tu propio equipo**, sincronización **frase y palabra por palabra**, karaoke, marcadores y exportación a **M4B, MP3 (ZIP), OPUS, SRT, VTT y JSON**.

- Sin cuentas, sin nube, sin suscripciones y sin límites.
- Interfaz en español, adaptable a **móvil, tablet y escritorio** (se instala como PWA o como acceso directo en la pantalla de inicio).
- Reconocimiento automático del **título, autor, portada, idioma y capítulos** al importar.
- Todas las exportaciones llevan el **título y el autor** en el nombre del archivo y en sus metadatos.

**Sitio público (GitHub Pages):** https://jhonmaix23-stack.github.io/audiolibro/

---

## 1. Sitio público (GitHub Pages)

La carpeta `docs/` contiene el sitio estático **ReadFlow**, listo para publicar con GitHub Pages. Incluye *La metamorfosis* de Franz Kafka ya narrada (7 capítulos, ~1 h 42 min):

- **Biblioteca real en el navegador**: pulsa **Subir libro** (o arrastra archivos) y añade tus propios **PDF, EPUB, TXT, MD o HTML**. El texto extraído y el PDF original se guardan solo en tu navegador (IndexedDB), sin enviar nada a ningún servidor.
- **Lector PDF con páginas reales** (PDF.js): dibuja cada página en un lienzo, permite cambiar de página, hacer zoom, ajustar el brillo y avanzar de página automáticamente al terminar de leerla con la voz del dispositivo. Incluye marcadores por página, barra de progreso y modo concentración.
- **Lector de texto para EPUB, TXT, MD y HTML**: lectura con la voz del dispositivo frase a frase, resaltado de la frase actual, velocidad, voz, tamaño de letra, salto de párrafo, marcadores y progreso persistente. La portada del PDF se genera automáticamente y el título/autor se detectan cuando el archivo los incluye.
- **Apariencia y temas**: estética papel cálida con fuentes autoalojadas (Playfair Display, DM Sans, Lora y JetBrains Mono), 5 temas (**Claro**, **Sepia**, **Oscuro**, **Medianoche** y **Bosque**) elegibles en Ajustes o en el panel Aa del lector.
- Reproducción real por capítulos del audiolibro incluido, karaoke frase a frase y palabra a palabra, cambio de capítulo, velocidad, temporizador de sueño y marcadores con nota (se guardan en el navegador).
- Seis exportaciones ya generadas (M4B, MP3 ZIP, OPUS, SRT, VTT y JSON) que se descargan directamente desde el alojamiento estático.
- PWA instalable: la interfaz y los datos ligeros quedan cacheados para abrirla sin conexión; el audio y las exportaciones se sirven desde la red.

**Qué no hace la versión web:** narrar con voces neuronales (Piper/Kokoro), exportar tus propios libros, editar capítulos o metadatos del libro incluido, añadir reglas de pronunciación ni borrar o limpiar la caché. Todo eso está disponible en la versión local. Los libros subidos en la web se leen con las voces que tenga instaladas tu navegador o sistema; si no aparece ninguna voz en español, instálala desde los ajustes de accesibilidad del dispositivo.

> En la versión web, los lectores de PDF y EPUB (PDF.js y JSZip) se cargan desde archivos incluidos en `docs/static/vendor/` y quedan cacheados por el Service Worker.

### Cómo se publica

1. Sube el repositorio a GitHub (público).
2. En **Settings → Pages**, elige **Deploy from a branch**, rama `main` y carpeta `/docs`.
3. El sitio queda en `https://<usuario>.github.io/<repositorio>/`.

El archivo `docs/.nojekyll` evita que Pages procese la carpeta con Jekyll.

### Cómo se regenera

El sitio se construye a partir de la biblioteca local (base de datos, texto y audio ya generados). Con el libro elegido en `data/`:

```bash
# Genera docs/ (síntesis de la vista previa y exportaciones incluidas)
.venv/bin/python scripts/build_site.py \
  --site-url https://usuario.github.io/audiolibro/ \
  --repo-url https://github.com/usuario/audiolibro

# Reconstrucción rápida reutilizando exportaciones y vista previa ya creadas
.venv/bin/python scripts/build_site.py \
  --site-url https://usuario.github.io/audiolibro/ \
  --repo-url https://github.com/usuario/audiolibro \
  --reuse-exports /ruta/a/exports \
  --reuse-preview /ruta/preview.wav
```

- `--site-url` añade las etiquetas Open Graph y `--repo-url` añade el enlace al repositorio en Ajustes/Acerca de.
- `--book-id` y `--voice` permiten elegir otro libro o voz de la biblioteca local.
- La fuente del sitio está en `scripts/site/` (`index.html`, `static/css/site.css`, `static/js/core.js`, `library.js`, `reader.js`, `app.js`, `sw.js`, `manifest.webmanifest`, fuentes e iconos). `scripts/build_site.py` copia esa interfaz a `docs/`, inyecta los metadatos del libro y genera `docs/data/` + exportaciones.

Claves de datos del navegador (localStorage): `al_web_theme_v1`, `al_web_prefs_v1`, `al_web_progress_v1`, `al_web_last_v1`, `al_web_marks_v1`, `al_sample_progress_v1`, `al_sample_marks_v1`, `al_sample_prefs_v1`. La biblioteca subida se guarda en IndexedDB (`audiolibro-web`).

---

## 2. Inicio rápido (versión local)

Requisitos: **Python 3.11+** (probado con 3.14), **`ffmpeg`/`ffprobe`** y los **modelos de voz** en `models/` (no se incluyen en el repositorio por tamaño; ver sección 3).

```bash
git clone https://github.com/jhonmaix23-stack/audiolibro.git
cd audiolibro
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
./iniciar.sh
```

- En el propio equipo: **http://localhost:8787**
- Desde el móvil o la tablet (misma Wi-Fi): la terminal muestra la dirección, p. ej. `http://192.168.0.104:8787`.
- `Ctrl+C` detiene el servidor. Para cambiar el puerto: `AUDIOLIBRO_PORT=9000 ./iniciar.sh`.

También puedes arrancarlo manualmente:

```bash
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8787
```

La carpeta `data/` se crea sola y guarda la base de datos SQLite (`data/audiobook.db`), los textos y portadas (`data/books/`), el audio de cada capítulo (`data/audio/`), las exportaciones temporales y las cachés.

---

## 3. Voces neuronales locales

Todas las voces se ejecutan en tu CPU con `piper-tts` u `onnxruntime` (Kokoro). No se envía texto a ningún servicio externo.

| Voz | Motor | Notas |
|---|---|---|
| **Dave** (`piper:es_ES-davefx-medium`) | Piper | Española, masculina. **Predeterminada**: la más rápida en CPU y con alineación real por palabra. |
| **Claude** (`piper:es_MX-claude-high`) | Piper | Mexicana, masculina, alta calidad. |
| **Sharvard A / B** (`piper:es_ES-sharvard-medium:0/1`) | Piper | Española, dos voces (masculina y femenina). |
| **Daniela** (`piper:es_AR-daniela-high`) | Piper | Argentina, femenina, alta calidad. |
| **Dora, Alex, Santa** (`kokoro:ef_dora`, `em_alex`, `em_santa`) | Kokoro | Españolas (femenina / masculina). Muy naturales, más lentas en CPU; los tiempos por palabra se estiman proporcionalmente. |

### Modelos necesarios

Colócalos con estos nombres; la app detecta automáticamente los modelos presentes:

```
models/
├── piper/
│   ├── es_ES-davefx-medium.onnx  +  es_ES-davefx-medium.onnx.json
│   ├── es_MX-claude-high.onnx    +  es_MX-claude-high.onnx.json
│   ├── es_AR-daniela-high.onnx   +  es_AR-daniela-high.onnx.json
│   └── es_ES-sharvard-medium.onnx +  es_ES-sharvard-medium.onnx.json
└── kokoro/
    ├── kokoro-v1.0.onnx
    └── voices-v1.0.bin
```

Los modelos de Piper se descargan del proyecto oficial de voces de Piper (`rhasspy/piper-voices` en Hugging Face) y los de Kokoro (`kokoro-v1.0.onnx` y `voices-v1.0.bin`) del proyecto `kokoro-onnx`. Si solo quieres la voz Dave, basta con su pareja `.onnx` + `.onnx.json` en `models/piper/`.

- En **Voces** puedes escuchar una vista previa y elegir la voz predeterminada.
- Cada libro recuerda su propia voz (menú **··· → Cambiar voz**). El audio de cada voz se guarda por separado en `data/audio/<libro>/<voz>/`, así que puedes volver a una voz anterior sin regenerar nada.

## 4. Usarla en laptop, Android e iOS

| Dispositivo | Cómo usarla |
|---|---|
| **Laptop** (Linux, Windows, macOS) | Abre `http://localhost:8787` en Chrome, Edge o Firefox. En Chrome/Edge puedes instalarla como app desde el icono de la barra de direcciones o el botón **Instalar app**. |
| **Android** | Conectado a la misma Wi-Fi, abre `http://IP-del-equipo:8787` en Chrome o Edge. Menú **⋮ → Instalar aplicación / Añadir a pantalla de inicio**. |
| **iPhone / iPad** | En Safari, abre `http://IP-del-equipo:8787`, toca **Compartir → Añadir a pantalla de inicio**. |

Notas importantes:

- **PWA y modo sin conexión**: el *Service Worker* (que permite instalar la PWA completa y abrir la interfaz sin red) solo funciona en **contexto seguro**: `http://localhost:8787` en el propio equipo o bajo **HTTPS**. Al entrar por `http://IP-LAN:8787` desde el móvil la app funciona igual, pero el navegador no registrará el Service Worker; usa **Añadir a pantalla de inicio** para tener el acceso directo a pantalla completa.
- El móvil debe estar en la **misma red local** que el equipo que ejecuta el servidor. Si no carga, permite el puerto en el cortafuegos: `sudo ufw allow 8787/tcp`.
- No expongas este servidor directamente a Internet. Si quieres escuchar fuera de casa, usa una VPN personal (por ejemplo WireGuard o Tailscale).
- En iPhone, si no se oye el audio, comprueba que el interruptor de silencio no esté activado y que el volumen multimedia esté subido.
- El sitio público de GitHub Pages se abre por HTTPS en cualquier móvil sin instalar nada; el audiolibro incluido se transmite desde el alojamiento estático y no requiere servidor propio. También puedes subir tus propios libros para leerlos allí con la voz del dispositivo.

---

## 5. Importar libros y metadatos automáticos

Formatos admitidos: **PDF, EPUB, TXT, MD, DOCX, HTML/XHTML**. Puedes arrastrar varios archivos a la vez o importar desde una ruta local del equipo.

Al importar se detectan automáticamente:

- **Título y autor** a partir de los metadatos internos (EPUB/PDF/DOCX), de las primeras líneas del texto, de etiquetas `Título:` / `Autor:` o del nombre del archivo (`Título - Autor.ext`). Se descartan autores basura de herramientas de conversión (p. ej. el `author` meta `WinuE` en *La metamorfosis*).
- **Portada**: imagen del EPUB, de la página de título del PDF o portada generada automáticamente con el título y el autor.
- **Capítulos**: por encabezados (`Capítulo`, `Parte`, `Libro`, `Prólogo`, `Introducción`… o títulos en negrita); si el libro no trae encabezados se divide en partes equilibradas.

Puedes corregir todo después en **··· → Editar metadatos y portada** y **··· → Editar capítulos**:

- Renombrar capítulos (si el capítulo tiene un encabezado narrado, se invalida solo el audio de ese capítulo).
- **Fusionar** un capítulo con el siguiente o **dividir** un capítulo a partir de una frase. Estas dos operaciones borran todo el audio del libro y reinician el progreso de escucha, porque cambian la estructura.
- **Diccionario de pronunciación** por libro y **Pronunciación global** en Ajustes: sustituye cómo se narra una palabra o sigla sin cambiar el texto mostrado. Si el libro ya tiene audio, vuelve a generarlo para aplicar los cambios.

> Usa solo libros propios, de dominio público o sin DRM. La aplicación **no elimina DRM** ni acepta EPUB/PDF protegidos. Los PDF escaneados sin capa de texto no se pueden leer (no incluye OCR).

---

## 6. Escuchar y leer

- **Reproductor**: reproducir/pausar, ±10 s / ±30 s, capítulo anterior/siguiente (también salta solo al terminar un capítulo), barra de progreso, velocidad (0,75× a 2×), volumen/silencio y **temporizador de sueño** (minutos o fin del capítulo).
- **Sincronización total**: se resalta la frase y la palabra que se está narrando. Pulsa cualquier frase para saltar a ese punto y reproducir.
- **Auto-scroll** para mantener visible la frase actual; tamaño de letra, tipografía (con/sin remates) y temas de lectura **Papel, Sepia y Noche**.
- **Media Session**: controles en la pantalla de bloqueo / notificaciones del móvil y teclas multimedia (con título, autor y portada).
- **Reanudar**: la posición se guarda automáticamente cada pocos segundos y al salir; la tarjeta **Continuar escuchando** de la biblioteca retoma el último libro.
- **Marcadores con nota**: guarda capítulo, minuto, frase y una nota; gestiónalos desde la hoja del reproductor (pestaña Marcadores) o salta a ellos.
- **Cola de generación**: progreso por capítulo y por frase, cancelación (se conserva lo ya generado) y reanudación; si hay error, **Reintentar** continúa donde se quedó.
- **Hoja del reproductor completo** (pulsa la barra inferior o `S`): capítulos, marcadores, velocidades, temporizador.

### Atajos de teclado (laptop)

| Tecla | Acción |
|---|---|
| `Espacio` / `K` | Reproducir / pausar |
| `←` / `J` | Retroceder 10 s |
| `→` / `L` | Avanzar 30 s |
| `Shift` + `←` / `→` | Capítulo anterior / siguiente |
| `+` / `−` | Subir / bajar velocidad |
| `M` | Silenciar / activar sonido |
| `B` | Añadir marcador |
| `S` | Abrir / cerrar reproductor completo |
| `T` | Cambiar tema de lectura |
| `?` | Mostrar ayuda de atajos |
| `Esc` | Cerrar hoja, menú o modal |

Se desactivan mientras escribes en un campo o hay un modal abierto.

---

## 7. Exportaciones

Disponibles en **Exportar** cuando **todos los capítulos** tienen audio con la voz actual (si falta alguno, los botones aparecen desactivados y se indica cuántos faltan). Se preparan en tu equipo y se descargan directamente.

Nombre de archivo: `Título - Autor.ext` (p. ej. `La metamorfosis - Franz Kafka.m4b`).

| Formato | Contenido y metadatos |
|---|---|
| **M4B** | Un solo archivo AAC mono con **capítulos**, **portada** incrustada y etiquetas `title`, `artist`, `album`, `album_artist`, `genre=Audiolibro`. Ideal para iPhone/iPad/Apple Books. |
| **MP3 ZIP** | Una carpeta `Título - Autor/` con un MP3 por capítulo (etiquetas ID3: título del capítulo, artista, álbum, álbum-artista, pista `n/total`, carátula, género, año), `info.json`, `playlist.m3u`, `sincronizacion.srt` y `sincronizacion.vtt`. |
| **OPUS** | Un OGG/Opus mono con capítulos y etiquetas Vorbis (`title`, `artist`, `album`, `album_artist`, `genre`). Máxima compresión. |
| **SRT** | Subtítulos por frase sincronizados con el audio (`hh:mm:ss,mmm`). |
| **VTT** | WebVTT por frase con notas de título y autor. |
| **JSON** | Sincronización completa: título, autor, voz, duración, capítulos y frases con `start_ms`, `end_ms`, `words` (inicio/fin por palabra) y `aligned`. |

La sincronización por palabra usa la **alineación real de fonemas de Piper** cuando el número de palabras coincide; en Kokoro (o si no coincide) se reparte proporcionalmente entre la duración de la frase.

---

## 8. Almacenamiento y ajustes

- **Almacenamiento**: uso de disco, tamaño de datos de la app, audio, textos/portadas, modelos y caché; permite borrar el audio de un libro o de una voz concreta (el texto y los marcadores se conservan) y limpiar cachés/temporales.
- **Ajustes**: voz predeterminada, tema/tipografía/tamaño/auto-scroll del lector, pronunciación global, instalación, atajos e información de versión/estado.

### Copia de seguridad y traslado

Todo lo tuyo está en `data/` (base de datos, textos, portadas y audio). Para una copia completa copia `data/` y `models/`. En otro equipo recrea el entorno con `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt` (y `ffmpeg`). El audio generado es portable; el `.venv` no.

---

## 9. Estructura del proyecto

```
audiolibro/
├── iniciar.sh              Arranque del servidor local
├── requirements.txt        Dependencias Python
├── app/                    Backend FastAPI
│   ├── main.py             API + servicio de la PWA
│   ├── library.py          Importación, contenido, progreso, marcadores, edición
│   ├── parsers.py          PDF, EPUB, TXT, MD, DOCX, HTML y detección de título/autor
│   ├── tts.py              Piper y Kokoro, síntesis, alineación y cola de trabajos
│   ├── exports.py          M4B, MP3 ZIP, OPUS, SRT, VTT y JSON
│   ├── textutil.py         Frases, tokens, limpieza y pronunciación
│   ├── db.py               SQLite
│   └── config.py           Rutas y parámetros
├── web/                    Frontend local sin build (HTML/CSS/JS vanilla) + PWA
│   ├── index.html, styles.css, manifest.webmanifest, sw.js
│   ├── icons/              Iconos PWA
│   └── js/                 util · player · library · book · modals · misc · boot
├── scripts/
│   ├── build_site.py       Genera el sitio estático ReadFlow en docs/
│   └── site/               Fuente del sitio (HTML, CSS, JS, SW, fuentes, iconos, vendor)
├── docs/                   Sitio público ReadFlow para GitHub Pages (salida generada)
├── models/                 Modelos de voz Piper/Kokoro (no versionados)
└── data/                   (se crea al usar) biblioteca, audio y cachés
```
## 10. Solución de problemas

| Problema | Solución |
|---|---|
| El puerto 8787 está ocupado | `AUDIOLIBRO_PORT=9000 ./iniciar.sh` o detén el proceso anterior (`pkill -f "uvicorn app.main:app"`). |
| El móvil no carga la página | Comprueba que está en la misma Wi-Fi y que el cortafuegos permite el puerto: `sudo ufw allow 8787/tcp`. |
| «Sin conexión con el servidor» | El servidor no está arrancado o se ha caído: ejecuta `./iniciar.sh` y recarga. |
| No aparecen voces | Faltan los modelos en `models/piper` o `models/kokoro` (`.onnx` + `.onnx.json` / `kokoro-v1.0.onnx` + `voices-v1.0.bin`). |
| Error al exportar (409) | Falta audio de algún capítulo con la voz seleccionada: genera los restantes y reinténtalo. |
| Un PDF no muestra texto | Es un PDF escaneado sin capa de texto; la app no incluye OCR. |
| Una palabra se pronuncia mal | Añádela al diccionario del libro (**··· → Diccionario de pronunciación**) o a las reglas globales (**Ajustes**), y regenera el audio. |
| La app instalada muestra una versión antigua | Recarga forzada o vuelve a abrirla; si has tocado el código, sube `CACHE_NAME` en `web/sw.js` (y en `scripts/site/sw.js` / `docs/sw.js` para el sitio público). |
| Kokoro tarda mucho | Es normal en CPU; usa Piper (Dave/Claude/Daniela) para mayor velocidad. |
| El sitio de Pages no genera audio ni exporta mis libros | Es estático: solo narra con voz neuronal y exporta el libro incluido. Tus PDF/EPUB/TXT se leen con la voz del navegador. Para narrar tus propios audiolibros usa la versión local. |
| El sitio web no lee en voz alta | El navegador no tiene voces instaladas o el sistema bloqueó la síntesis. Prueba con Chrome, Edge o Safari actualizados; en Android/iOS instala una voz en español en los ajustes de accesibilidad. |
| Un PDF o EPUB no se abre en la web | Comprueba que el archivo no tenga DRM ni contraseña. Los componentes de lectura (PDF.js/JSZip) van incluidos en el propio sitio. |

---

## 11. Privacidad y uso responsable

En la versión local, los libros, el texto, las portadas, el audio y los ajustes se guardan únicamente en tu equipo. La aplicación no tiene cuentas, telemetría ni conexiones a servicios externos. En el sitio público, tu progreso, marcadores, preferencias y los libros que subas (texto, portada y PDF original) se guardan solo en el navegador (IndexedDB y almacenamiento local); los lectores de PDF/EPUB se piden a CDN la primera vez. Úsala solo con libros propios, de dominio público o sin DRM.
