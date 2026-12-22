# Audiolibro · tu biblioteca narrada

Aplicación **100 % gratis, local y de uso personal** para convertir tus propios libros (PDF, EPUB, TXT, MD, DOCX, HTML) en audiolibros con **voces neuronales que se ejecutan en tu propio equipo**, sincronización **frase y palabra por palabra**, karaoke, marcadores y exportación a **M4B, MP3 (ZIP), OPUS, SRT, VTT y JSON**.

- Sin cuentas, sin nube, sin suscripciones y sin límites.
- Interfaz en español, adaptable a **laptop, Android e iOS** (se instala como PWA o como acceso directo en la pantalla de inicio).
- Reconocimiento automático del **título, autor, portada, idioma y capítulos** al importar.
- Todas las exportaciones llevan el **título y el autor** en el nombre del archivo y en sus metadatos.

**Demo pública (sin instalar nada):** https://jhonmaix23-stack.github.io/audiolibro/

---

## 1. Demo pública (GitHub Pages)

La carpeta `docs/` contiene una **demo estática** lista para publicar con GitHub Pages. Incluye *La metamorfosis* de Franz Kafka ya narrada (7 capítulos, ~1 h 42 min) con la voz Dave:

- **Biblioteca real en el navegador**: pulsa **Subir libro** (o arrastra archivos) y añade tus propios **PDF, EPUB, TXT, MD o HTML** (hasta 220 MB por archivo). El texto extraído y el PDF original se guardan solo en tu navegador (IndexedDB), sin enviar nada a ningún servidor.
- **Lector PDF con páginas reales** (estilo ReadFlow, con PDF.js): dibuja cada página en un lienzo, permite cambiar de página, hacer zoom, ajustar el brillo y avanzar de página automáticamente al terminar de leerla con la voz del dispositivo. Incluye marcadores por página, barra de progreso y modo concentración.
- **Lector de texto para EPUB, TXT, MD y HTML**: lectura con SpeechSynthesis frase a frase, resaltado de la frase actual, velocidad, voz, tamaño de letra, salto de párrafo, marcadores y progreso persistente. La portada del PDF se genera automáticamente y el título/autor se detectan cuando el archivo los incluye (descartando autores basura de conversores).
- **Apariencia y temas**: estética papel cálida con fuentes autoalojadas (Playfair Display, DM Sans y JetBrains Mono), 5 temas (**Claro**, **Sepia**, **Oscuro**, **Medianoche** y **Bosque**) elegibles en Ajustes o en el panel Aa del lector, y sincronizados con el libro de muestra.
- Reproducción real por capítulos del libro de muestra, karaoke frase a frase y palabra a palabra, cambio de capítulo, velocidad, temporizador de sueño y marcadores con nota (se guardan en el navegador).
- Seis exportaciones ya generadas (M4B, MP3 ZIP, OPUS, SRT, VTT y JSON) que se descargan directamente desde el alojamiento estático.
- PWA instalable: la interfaz y los datos ligeros quedan cacheados para abrirla sin conexión; el audio y las exportaciones se sirven desde la red.
- Textos y avisos adaptados («Demo pública» y «Qué es esta demo» en Ajustes).

**Qué no se puede hacer en la demo:** narrar con voces neuronales (Piper/Kokoro), exportar tus propios libros, editar capítulos o metadatos del libro de muestra, añadir reglas de pronunciación ni borrar o limpiar la caché. Todo eso está disponible en la versión local. Los libros subidos en la demo se leen con las voces que tenga instaladas tu navegador o sistema; si no aparece ninguna voz en español, instálala desde los ajustes de accesibilidad del dispositivo.

> En la demo, los lectores de PDF y EPUB (PDF.js y JSZip) se descargan desde CDN la primera vez y quedan cacheados por el Service Worker para próximas importaciones sin conexión. Por eso la primera importación de un PDF/EPUB necesita conexión.

### Cómo se publica

1. Sube el repositorio a GitHub (público).
2. En **Settings → Pages**, elige **Deploy from a branch**, rama `main` y carpeta `/docs`.
3. La demo queda en `https://<usuario>.github.io/<repositorio>/`.

El archivo `docs/.nojekyll` evita que Pages procese la carpeta con Jekyll. La demo ocupa ~205 MB (audio por capítulos y exportaciones); GitHub acepta archivos de hasta 100 MB y Pages hasta 1 GB.

### Cómo se regenera

La demo se construye a partir de la biblioteca local (base de datos, texto y audio ya generados). Con el libro elegido en `data/`:

```bash
# Genera docs/ (síntesis de la vista previa y exportaciones incluidas)
.venv/bin/python scripts/build_demo.py \
  --site-url https://usuario.github.io/audiolibro/ \
  --repo-url https://github.com/usuario/audiolibro

# Reconstrucción rápida (~0,2 s) reutilizando exportaciones y vista previa ya creadas
.venv/bin/python scripts/build_demo.py \
  --site-url https://usuario.github.io/audiolibro/ \
  --repo-url https://github.com/usuario/audiolibro \
  --reuse-exports /ruta/a/out.{m4b,mp3,opus,srt,vtt,json} \
  --reuse-preview /ruta/preview.wav
```

- `--site-url` añade las etiquetas Open Graph (vista previa al compartir el enlace) y `--repo-url` añade el enlace al repositorio en el modal de la demo.
- `--book-id` y `--voice` permiten elegir otro libro o voz de la biblioteca local.
- La demo es la propia interfaz de `web/` con rutas relativas más una capa de adaptación en `scripts/demo/`: `adapter.js` responde a las llamadas `/api/*` con los JSON de `docs/data/`, `ui.js` adapta textos y acciones, `reader.js` implementa la biblioteca, la importación en el navegador y los lectores (PDF con páginas reales y texto con voz del dispositivo), `sw.js` es el Service Worker estático (caché `audiolibro-demo-v4`), `demo.css` añade los temas y estilos propios, y `fonts/` contiene las fuentes woff2 autoalojadas que se copian a `docs/static/fonts/`.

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
- Piper tarda aproximadamente 1–2 minutos por cada 10 minutos de audio en un equipo de escritorio; Kokoro es bastante más lento. El resto del libro se puede leer mientras se genera.

---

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
- La demo pública de GitHub Pages se abre por HTTPS en cualquier móvil sin instalar nada; allí el audio se transmite desde el alojamiento estático y no requiere servidor propio.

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
├── web/                    Frontend sin build (HTML/CSS/JS vanilla) + PWA
│   ├── index.html, styles.css, manifest.webmanifest, sw.js
│   ├── icons/              Iconos PWA
│   └── js/                 util · player · library · book · modals · misc · boot
├── scripts/
│   ├── build_demo.py       Genera la demo estática en docs/
│   └── demo/               Adaptador, UI, lector, Service Worker y estilos de la demo
├── docs/                   Demo pública generada (lista para GitHub Pages)
├── models/                 Modelos de voz (no versionados; piper/, kokoro/)
└── data/                   Base de datos, libros, audio, caché y exportaciones (no versionado)
```

### Notas técnicas

- Backend: FastAPI + uvicorn + SQLite; `ffmpeg`/`ffprobe` para audio y etiquetas; PyMuPDF, ebooklib, BeautifulSoup y python-docx para importar.
- Cada capítulo se guarda como AAC mono 24 kHz 64 kbps en `data/audio/<book_id>/<voz>/ch_XXXX.m4a`, con los tiempos por frase y palabra en SQLite.
- Frontend sin paso de compilación: scripts clásicos con `defer` (`util.js` → `player.js` → `library.js` → `book.js` → `modals.js` → `misc.js` → `boot.js`).
- El Service Worker local cachea el shell de la interfaz (no la API ni el audio) solo en localhost/HTTPS; al cambiar estáticos se sube `CACHE_NAME` en `web/sw.js`.
- En la demo de `docs/`, el Service Worker (`scripts/demo/sw.js`, caché `audiolibro-demo-v4`) usa rutas relativas, cachea el shell, las fuentes, los JSON ligeros y los lectores de PDF/EPUB (PDF.js y JSZip), y deja el audio y las exportaciones grandes directamente a la red. Los libros subidos (texto, páginas y PDF original) y su progreso viven en IndexedDB (`audiolibro-web`, versión 2)/`localStorage` del navegador.
- Los capítulos y el audio de cada voz se almacenan por separado; las exportaciones se crean en una carpeta temporal dentro de `data/exports/` y se borran tras la descarga.

---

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
| La app instalada muestra una versión antigua | Recarga forzada o vuelve a abrirla; si has tocado el código, sube `CACHE_NAME` en `web/sw.js` (y en `scripts/demo/sw.js` para la demo). |
| Kokoro tarda mucho | Es normal en CPU; usa Piper (Dave/Claude/Daniela) para mayor velocidad. |
| La demo de Pages no genera audio ni exporta mis libros | La demo es estática: solo narra con voz neuronal y exporta el libro de muestra. Tus PDF/EPUB/TXT se leen con la voz del navegador. Para narrar tus propios audiolibros usa la versión local. |
| La demo no lee en voz alta | El navegador no tiene voces instaladas o el sistema bloqueó la síntesis. Prueba con Chrome, Edge o Safari actualizados; en Android/iOS instala una voz en español en los ajustes de accesibilidad. |
| Un PDF o EPUB no se abre en la demo | Comprueba la conexión (PDF.js/JSZip se descargan de CDN la primera vez) y que el archivo no tenga DRM ni sea un PDF escaneado sin texto. |

---

## 11. Privacidad y uso responsable

En la versión local, los libros, el texto, las portadas, el audio y los ajustes se guardan únicamente en tu equipo. La aplicación no tiene cuentas, telemetría ni conexiones a servicios externos. En la demo pública, tu progreso, marcadores, preferencias y los libros que subas (texto, portada y PDF original) se guardan solo en el navegador (IndexedDB y almacenamiento local); los lectores de PDF/EPUB se piden a CDN la primera vez. Úsala solo con libros propios, de dominio público o sin DRM.
