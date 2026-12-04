#!/bin/sh
# Builds the Chrome Web Store upload from this repo: only what the extension needs at runtime.
# No host/ (the Mac helper is installed separately), tests, docs or screenshots, and no
# manifest "key" (the store has its own).   Usage: sh .github/scripts/make-store-zip.sh [out.zip]
set -eu
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
B="$(mktemp -d)"; trap 'rm -rf "$B"' EXIT
mkdir -p "$B/pkg"
cp -R "$ROOT/src" "$ROOT/icons" "$B/pkg/"
python3 -I - "$ROOT/manifest.json" "$B/pkg/manifest.json" <<'PY'
import json, sys
m = json.load(open(sys.argv[1]))
m.pop("key", None)
# the store caps the manifest description at 132 characters
m["description"] = m["description"].replace("the exact code", "the code")
assert len(m["description"]) <= 132, len(m["description"])
json.dump(m, open(sys.argv[2], "w"), indent=2, ensure_ascii=False)
PY
find "$B/pkg" \( -name '.DS_Store' -o -name '*.map' -o -name '__pycache__' \) -prune -exec rm -rf {} + 2>/dev/null || true
V="$(python3 -I -c 'import json,sys;print(json.load(open(sys.argv[1]))["version"])' "$B/pkg/manifest.json")"
OUT="${1:-$ROOT/pr-atlas-$V-store.zip}"; case "$OUT" in /*) ;; *) OUT="$PWD/$OUT";; esac
rm -f "$OUT"; (cd "$B/pkg" && zip -qrX "$OUT" .)
echo "Built $OUT"
