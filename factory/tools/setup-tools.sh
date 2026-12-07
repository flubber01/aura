#!/usr/bin/env bash
# CREEDSTREETSTUDIO47 · Werkzeug-Setup (einmalig pro Sandbox / nach jedem Reload)
# Installiert die RENDER-Werkzeuge außerhalb des Repos:
#   ffmpeg  (via imageio-ffmpeg wheel von PyPI)  → /home/user/tools/ffmpeg
#   resvg   (via @resvg/resvg-js von npm)        → /home/user/tools/pngtool
# Danach: "Bind & Prüfen" für ffmpeg im Studio (⚙️ → Bindings) zeigt den Status.
set -e
T=/home/user/tools
mkdir -p "$T"

if [ ! -x "$T/ffmpeg" ]; then
  echo "→ ffmpeg installieren (PyPI wheel) …"
  pip install --target "$T/py" imageio-ffmpeg -q
  ln -sf "$T"/py/imageio_ffmpeg/binaries/ffmpeg-linux-* "$T/ffmpeg"
fi

if [ ! -d "$T/pngtool/node_modules/@resvg/resvg-js" ]; then
  echo "→ resvg installieren (npm) …"
  mkdir -p "$T/pngtool"
  cd "$T/pngtool"
  npm init -y >/dev/null 2>&1 || true
  npm i @resvg/resvg-js --silent
fi

"$T/ffmpeg" -version | head -1
echo "Tools OK — Render-Bindings sind bereit."
