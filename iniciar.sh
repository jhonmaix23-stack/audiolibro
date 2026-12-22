#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════
#  Audiolibro · iniciar.sh
#  Arranca el servidor local (API + interfaz web) en el puerto 8787.
#  Uso:  ./iniciar.sh            (Ctrl+C para detenerlo)
#        AUDIOLIBRO_PORT=9000 ./iniciar.sh
# ═══════════════════════════════════════════════════════════════════════
set -euo pipefail
cd "$(dirname "$0")"

PORT="${AUDIOLIBRO_PORT:-8787}"
HOST="${AUDIOLIBRO_HOST:-0.0.0.0}"
PY=".venv/bin/python"
UVICORN=".venv/bin/uvicorn"

if [ ! -x "$PY" ] || [ ! -x "$UVICORN" ]; then
  echo "No se encontró el entorno .venv en $(pwd)."
  echo "Créalo con:  python3 -m venv .venv && .venv/bin/pip install -r requirements.txt"
  echo "Y comprueba que ffmpeg está instalado (ffmpeg -version) y los modelos en models/."
  exit 1
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "Aviso: no se encontró ffmpeg en el PATH. Sin él no se pueden generar ni exportar audios."
  echo "Instálalo con:  sudo apt install ffmpeg"
fi

LAN_IP="$("$PY" - <<'PYEOF' 2>/dev/null || true
import socket
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
try:
    s.connect(("192.0.2.1", 80))
    print(s.getsockname()[0])
except Exception:
    pass
finally:
    s.close()
PYEOF
)"

show_urls() {
  echo "  · En este equipo:                http://localhost:${PORT}"
  if [ -n "${LAN_IP}" ]; then
    echo "  · En móvil/tablet (misma Wi-Fi): http://${LAN_IP}:${PORT}"
  fi
}

# ¿Ya está en marcha?
if curl -fsS --max-time 1 "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
  echo "Audiolibro ya está en marcha en el puerto ${PORT}."
  show_urls
  exit 0
fi

echo "Iniciando Audiolibro…"
show_urls
echo "  Pulsa Ctrl+C para detenerlo."
echo
exec "$UVICORN" app.main:app --host "$HOST" --port "$PORT"
