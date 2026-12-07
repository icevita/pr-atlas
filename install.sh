#!/bin/sh
# PR Atlas one-line installer for macOS and Linux.
#   macOS:  curl -fsSL https://raw.githubusercontent.com/icevita/pr-atlas/main/install.sh | zsh
#   Linux:  curl -fsSL https://raw.githubusercontent.com/icevita/pr-atlas/main/install.sh | bash
#   (Windows: irm https://raw.githubusercontent.com/icevita/pr-atlas/main/install.ps1 | iex)
# Pinned to a tagged release: take this script from the tag and name the tag,
#   curl -fsSL https://raw.githubusercontent.com/icevita/pr-atlas/v3.15.0/install.sh | PR_ATLAS_VERSION=v3.15.0 zsh
# Settings, all optional (environment variables for the shell that runs this script):
#   PR_ATLAS_VERSION=vX.Y.Z        install that release tag instead of main; also turns self-update off
#   PR_ATLAS_SHA256=<hex>          refuse the download unless its SHA-256 matches
#   PR_ATLAS_AGENT_LOCK=claude     the helper runs only Claude Code, never Codex or Copilot
#   PR_ATLAS_SELF_UPDATE=off|on    one-click updates in the panel (on by default, off for pinned installs)
#   PR_ATLAS_REQUIRE_RESTRICTED=1  give the PR checkout only to Claude Code builds that have --restricted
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

  TAG="${PR_ATLAS_VERSION:-}"
  if [ -n "$TAG" ]; then
    case "$TAG" in
      v[0-9]*.[0-9]*.[0-9]*) ;;
      [0-9]*.[0-9]*.[0-9]*) TAG="v$TAG" ;;
      *) echo "! PR_ATLAS_VERSION must be a release tag like v3.15.0 (got: $TAG)"; exit 1 ;;
    esac
    case "$TAG" in *[!v0-9.]*) echo "! PR_ATLAS_VERSION must be a release tag like v3.15.0 (got: $TAG)"; exit 1 ;; esac
    URL="https://github.com/$REPO/archive/refs/tags/$TAG.tar.gz"; WHAT="$REPO@$TAG, pinned"
    # a pinned install stays on its tag: no one-click updates unless PR_ATLAS_SELF_UPDATE=on
    PR_ATLAS_SELF_UPDATE="${PR_ATLAS_SELF_UPDATE:-off}"; export PR_ATLAS_SELF_UPDATE
  else
    URL="https://github.com/$REPO/archive/refs/heads/$BRANCH.tar.gz"; WHAT="$REPO@$BRANCH"
  fi

  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  echo "Downloading PR Atlas ($WHAT)…"
  curl -fsSL -o "$TMP/pr-atlas.tar.gz" "$URL"
  if [ -n "${PR_ATLAS_SHA256:-}" ]; then
    if command -v sha256sum >/dev/null 2>&1; then GOT="$(sha256sum "$TMP/pr-atlas.tar.gz" | cut -d' ' -f1)"
    else GOT="$(shasum -a 256 "$TMP/pr-atlas.tar.gz" | cut -d' ' -f1)"; fi
    WANT="$(printf %s "$PR_ATLAS_SHA256" | tr 'A-F' 'a-f')"
    [ "$GOT" = "$WANT" ] || { echo "! Checksum mismatch: expected $WANT, got $GOT. Nothing was installed."; exit 1; }
    echo "✓ Checksum matches"
  fi
  mkdir "$TMP/x"
  tar -xzf "$TMP/pr-atlas.tar.gz" -C "$TMP/x"
  SRC="$(find "$TMP/x" -mindepth 1 -maxdepth 1 -type d | head -1)"
  [ -f "$SRC/manifest.json" ] || { echo "Download looks wrong (no manifest.json)."; exit 1; }
  if [ -n "$TAG" ]; then
    GOTV="$(sed -n 's/^ *"version": *"\([0-9.]*\)".*/\1/p' "$SRC/manifest.json" | head -1)"
    [ "v$GOTV" = "$TAG" ] || { echo "! The $TAG download says it is version $GOTV. Nothing was installed."; exit 1; }
  fi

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
