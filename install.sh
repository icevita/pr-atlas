#!/bin/sh
# PR Atlas one-line installer for macOS and Linux.
#   macOS:  curl -fsSL https://raw.githubusercontent.com/icevita/pr-atlas/main/install.sh | zsh
#   Linux:  curl -fsSL https://raw.githubusercontent.com/icevita/pr-atlas/main/install.sh | bash
#   (Windows: irm https://raw.githubusercontent.com/icevita/pr-atlas/main/install.ps1 | iex)
# Downloads PR Atlas to ~/PR-Atlas (override with PR_ATLAS_DIR), connects it to your AI CLI,
# and tells you how to add it to Chrome. Re-run to update. Works in zsh, bash and sh.
# Everything is inside main(), called on the last line, so a cut-off download runs nothing.
main() {
  set -eu
  REPO="icevita/pr-atlas"
  BRANCH="${PR_ATLAS_BRANCH:-main}"
  DEST="${PR_ATLAS_DIR:-$HOME/PR-Atlas}"

  OS="$(uname)"
  case "$OS" in
    Darwin) KEYS="⌘⇧G"; SHORTCUT="⌥⇧A" ;;
    Linux) KEYS="Ctrl+L"; SHORTCUT="Alt+Shift+A" ;;
    *) echo "This installer is for macOS and Linux. On Windows, run in PowerShell:"
       echo "  irm https://raw.githubusercontent.com/$REPO/main/install.ps1 | iex"; exit 1 ;;
  esac
  for c in curl tar python3 bash; do  # a list, not "$VAR": zsh doesn't split variables into words
    [ "$c" = bash ] && [ "$OS" = Darwin ] && continue
    command -v "$c" >/dev/null 2>&1 || { echo "! $c is required. Install it, then re-run."; exit 1; }
  done

  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  echo "Downloading PR Atlas ($REPO@$BRANCH)…"
  curl -fsSL "https://github.com/$REPO/archive/refs/heads/$BRANCH.tar.gz" | tar -xz -C "$TMP"
  SRC="$(find "$TMP" -mindepth 1 -maxdepth 1 -type d | head -1)"
  [ -f "$SRC/manifest.json" ] || { echo "Download looks wrong (no manifest.json)."; exit 1; }

  if [ -d "$DEST" ]; then
    [ -f "$DEST/manifest.json" ] && [ -f "$DEST/host/pr_atlas_host.py" ] || { echo "$DEST exists and is not PR Atlas. Set PR_ATLAS_DIR to another folder."; exit 1; }
    echo "Updating $DEST"
    if command -v rsync >/dev/null 2>&1; then
      rsync -a --delete --exclude=/.git "$SRC/" "$DEST/"
    else
      find "$DEST" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
      cp -R "$SRC/." "$DEST/"
    fi
  else
    mv "$SRC" "$DEST"
  fi

  echo
  if [ "$OS" = Darwin ]; then
    xattr -dr com.apple.quarantine "$DEST" 2>/dev/null || true
    /bin/zsh "$DEST/host/Install-Claude-Helper.command" </dev/null
  else
    bash "$DEST/host/install-linux.sh" </dev/null  # stdin is the rest of this script under curl | sh
  fi

  echo
  echo "Last step, in Chrome:"
  echo "  • Got PR Atlas from the Chrome Web Store? You're done: reload your GitHub tabs."
  echo "  • Otherwise open chrome://extensions, switch on Developer mode (top right),"
  echo "    click Load unpacked, press $KEYS, paste $DEST and open it."
  echo "    Already loaded from $DEST? Just press reload ↻ on PR Atlas there."
  echo
  echo "Then open a pull request on github.com and press $SHORTCUT."
}

main "$@"
