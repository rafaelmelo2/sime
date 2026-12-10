#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if ! command -v bun >/dev/null 2>&1; then
  echo "bun não encontrado. Instale em https://bun.sh e rode de novo." >&2
  exit 1
fi

bun install --frozen-lockfile
bun run build

bin_dir="${SIME_BIN_DIR:-$HOME/.local/bin}"
mkdir -p "$bin_dir"
cp dist/sime "$bin_dir/sime"
chmod +x "$bin_dir/sime"

case ":$PATH:" in
  *":$bin_dir:"*) ;;
  *) echo "Aviso: $bin_dir não está no PATH. Adicione-o ao seu shell." ;;
esac

echo "Rode: sime setup"
