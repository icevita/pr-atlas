#!/bin/zsh
set -e
cd "${0:A:h}/../.."
export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"
if ! command -v node >/dev/null; then
  source "$HOME/.nvm/nvm.sh"
fi
python3 -u tools/bench/codex_matrix.py --run
