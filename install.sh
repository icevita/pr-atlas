#!/bin/zsh
# PR Atlas one-line installer for macOS.
#   curl -fsSL https://raw.githubusercontent.com/icevita/pr-atlas/main/install.sh | zsh
# Downloads PR Atlas to ~/PR-Atlas (override with PR_ATLAS_DIR), connects it to Claude Code,
# and opens chrome://extensions so you can "Load unpacked". Re-run to update.
set -eu
REPO="icevita/pr-atlas"
BRANCH="${PR_ATLAS_BRANCH:-main}"
DEST="${PR_ATLAS_DIR:-$HOME/PR-Atlas}"

[[ "$(uname)" == "Darwin" ]] || { echo "PR Atlas's Claude helper is macOS-only for now."; exit 1; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
echo "Downloading PR Atlas ($REPO@$BRANCH)…"
curl -fsSL "https://github.com/$REPO/archive/refs/heads/$BRANCH.tar.gz" | tar -xz -C "$TMP"
SRC="$(find "$TMP" -mindepth 1 -maxdepth 1 -type d | head -1)"
[[ -f "$SRC/manifest.json" ]] || { echo "Download looks wrong (no manifest.json)."; exit 1; }

if [[ -d "$DEST" ]]; then
  [[ -f "$DEST/manifest.json" ]] || { echo "$DEST exists and is not PR Atlas. Set PR_ATLAS_DIR to another folder."; exit 1; }
  echo "Updating $DEST"
  rsync -a --delete "$SRC/" "$DEST/"
else
  mv "$SRC" "$DEST"
fi
xattr -dr com.apple.quarantine "$DEST" 2>/dev/null || true

echo
/bin/zsh "$DEST/host/Install-Claude-Helper.command"

echo
echo "Installed PR Atlas from the Chrome Web Store? You're done: reload your GitHub tabs."
echo
echo "Otherwise, in Chrome:"
echo "  1. Switch on Developer mode (top right of chrome://extensions)"
echo "  2. Load unpacked → choose $DEST   (⌘⇧G in the picker, paste the path)"
echo "  Already loaded? Just press the reload ↻ button on PR Atlas there."
