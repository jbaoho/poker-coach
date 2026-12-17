#!/bin/sh
# Renders every icon and launch picture with headless Chrome. No package or build step; run from the repo root.
# Set CHROME to another binary if Chrome is not at its macOS path.
set -e
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
HERE="$(cd "$(dirname "$0")" && pwd)"
# Headless Chrome lays a page out at least 500 px wide, so a smaller picture is drawn in a larger window and cropped from the centre with sips.
shot() { # url out cssWidth cssHeight scale
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --no-sandbox --force-device-scale-factor="$5" \
    --window-size="$3,$4" --virtual-time-budget=2000 --screenshot="$2" "$1" >/dev/null 2>&1
}
icon() { # source out size
  shot "file://$HERE/icons/$1" "$HERE/icons/$2" 1024 1024 1
  sips -z "$3" "$3" "$HERE/icons/$2" >/dev/null
}
icon icon.svg apple-touch-icon.png 180
icon icon.svg icon-192.png 192
icon icon.svg icon-512.png 512
# maskable: the art shrunk to 80% so it survives any mask
sed 's/scale(1)">/scale(.8)">/' "$HERE/icons/icon.svg" > "$HERE/icons/.maskable.svg"
icon .maskable.svg icon-maskable-512.png 512
rm "$HERE/icons/.maskable.svg"
launch() { # cssWidth cssHeight scale
  out="$HERE/launch/$1x$2@$3.png"
  shot "file://$HERE/launch/draw.html#$1x$2" "$out" 1000 1000 "$3"
  sips --cropToHeightWidth $(($2 * $3)) $(($1 * $3)) "$out" >/dev/null
}
# css width, css height, pixel ratio of every iPhone from the SE to the 17 line and Air
while read -r w h r; do
  launch "$w" "$h" "$r"
  launch "$h" "$w" "$r"
done <<'SIZES'
320 568 2
375 667 2
414 736 3
375 812 3
414 896 2
414 896 3
390 844 3
428 926 3
393 852 3
430 932 3
402 874 3
420 912 3
440 956 3
SIZES

# Optional: the glow has under 100 colours, so 8-bit palette PNGs cost a quarter of the size (ImageMagick, if installed).
if command -v magick >/dev/null 2>&1; then
  for f in "$HERE"/launch/*.png; do magick "$f" +profile '*' -strip -dither None -colors 256 "PNG8:$f"; done
fi
