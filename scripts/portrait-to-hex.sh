#!/usr/bin/env bash
# Gera o retrato da tela de abertura: uma linha por linha de pixels, 6 dígitos hex (RGB) por pixel.
# Cada linha do terminal desenha duas linhas de pixels com o caractere ▀ (cor de frente em cima, de fundo embaixo).
# Uso: scripts/portrait-to-hex.sh foto.jpg 30 > assets/portrait/large.hex   (22 para o pequeno)
set -euo pipefail
photo="$1"; width="$2"
height=$(( (width * 147 / 100 + 1) / 2 * 2 ))
ffmpeg -loglevel error -i "$photo" \
  -vf "crop=360:530:200:370,eq=brightness=0.04:contrast=1.15:saturation=1.1,scale=${width}:${height}:flags=area" \
  -f rawvideo -pix_fmt rgb24 - | od -An -v -tx1 -w$(( width * 3 )) | tr -d ' '
