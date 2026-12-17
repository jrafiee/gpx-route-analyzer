#!/bin/sh
# Downloads the third-party libraries into vendor/ (run once, with internet).
set -e
cd "$(dirname "$0")"
# go up until the folder that contains index.html is found
[ -f index.html ] || cd ..

mkdir -p vendor/plotly vendor/leaflet/images vendor/maplibre

curl -fL -o vendor/plotly/plotly-basic-2.35.2.min.js \
  https://cdn.plot.ly/plotly-basic-2.35.2.min.js

L=https://unpkg.com/leaflet@1.9.4/dist
curl -fL -o vendor/leaflet/leaflet.js  $L/leaflet.js
curl -fL -o vendor/leaflet/leaflet.css $L/leaflet.css
for f in layers.png layers-2x.png marker-icon.png marker-icon-2x.png marker-shadow.png; do
  curl -fL -o vendor/leaflet/images/$f $L/images/$f
done

# MapLibre 6.x is split into several files: maplibre-gl.mjs imports chunks such
# as maplibre-gl-shared.mjs. They are found automatically and downloaded too.
M=https://unpkg.com/maplibre-gl@6.9.0/dist
curl -fL -o vendor/maplibre/maplibre-gl.mjs $M/maplibre-gl.mjs
curl -fL -o vendor/maplibre/maplibre-gl.css $M/maplibre-gl.css
curl -fL -o vendor/maplibre/maplibre-gl-shared.mjs $M/maplibre-gl-shared.mjs

DONE=" maplibre-gl.mjs maplibre-gl-shared.mjs "
while :; do
  FOUND=0
  for f in $(cat vendor/maplibre/*.mjs | grep -ohE '(\./)?maplibre-gl[A-Za-z0-9_.-]*\.m?js' | sed 's|^\./||' | sort -u); do
    case "$DONE" in *" $f "*) continue ;; esac
    DONE="$DONE$f "
    if curl -fL -o "vendor/maplibre/$f" "$M/$f"; then
      echo "downloaded extra MapLibre file: $f"
      FOUND=1
    else
      rm -f "vendor/maplibre/$f"
    fi
  done
  [ "$FOUND" = 1 ] || break
done

echo "MapLibre files in vendor/maplibre:"
ls vendor/maplibre

mkdir -p fonts
curl -fL -o fonts/Vazirmatn-variable.woff2 \
  "https://unpkg.com/vazirmatn@33.0.3/fonts/webfonts/Vazirmatn%5Bwght%5D.woff2"

echo "Done. Bump VERSION in sw.js so the new files are cached."
