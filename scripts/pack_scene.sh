#!/usr/bin/env bash
# Run from the project root with a 2:1 equirectangular panorama and its scene ID.
# The atlas gives an immediate full view. HD faces are requested individually.
set -euo pipefail
source_image=${1:?Original panorama required}
id=${2:?Scene ID required}
dir=assets/scenes
mkdir -p "$dir/hd"
order='v360=input=e:output=c3x2:out_forder=frblud:interp=cubic'
if [[ ! -f "$dir/$id.webp" ]]; then
  ffmpeg -v error -filter_threads 3 -i "$source_image" -vf "$order:w=3456:h=2304" \
    -c:v libwebp -quality 82 "$dir/$id.webp"
fi
graph="[0:v]$order:w=6144:h=4096,split=6[a0][a1][a2][a3][a4][a5]"
outputs=()
for face in {0..5}; do
  x=$((face % 3 * 2048))
  y=$((face / 3 * 2048))
  graph+=";[a$face]crop=2048:2048:$x:$y[f$face]"
  outputs+=(-map "[f$face]" -c:v libwebp -quality 87 -compression_level 3 "$dir/hd/$id-$face.webp")
done
ffmpeg -v error -y -filter_complex_threads 3 -i "$source_image" -filter_complex "$graph" "${outputs[@]}"
