#!/usr/bin/env bash
# PR Atlas: connect the Chrome extension to an AI on this Linux computer (Claude Code, Codex or GitHub Copilot CLI).
# Run: bash /path/to/pr-atlas/host/install-linux.sh     Safe to re-run (after installing a new AI CLI, say).
set -eu
HERE="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
# Chrome only lets the listed extension IDs talk to the helper.
DEV_ID="adabhbfbnhdnkkmcniocbgdapnmbigkh"   # unpacked builds: fixed by the "key" in manifest.json
STORE_ID="dkhjlcnkihdmphcanbipoomphadcpilc"  # Chrome Web Store item
HOST_NAME="com.pratlas.claude"
CONF_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
APP="${XDG_DATA_HOME:-$HOME/.local/share}/pr-atlas"
CONF="$CONF_HOME/pr-atlas"   # the helper reads config.json here (see platform_dirs in pr_atlas_host.py)

echo "PR Atlas · helper installer (Linux)"
echo

# 1. PATH from your login shell, so Chrome (started from the desktop, with a short PATH) can find the CLIs
USER_SHELL="${SHELL:-/bin/bash}"
LOGIN_PATH="$("$USER_SHELL" -ilc 'echo "__PA_PATH__$PATH"' 2>/dev/null </dev/null | grep '__PA_PATH__' | tail -1 | sed 's/^.*__PA_PATH__//')" || true
FULL_PATH="${LOGIN_PATH:+$LOGIN_PATH:}${PATH}:$HOME/.local/bin:$HOME/.claude/local:$HOME/.npm-global/bin:/home/linuxbrew/.linuxbrew/bin:/usr/local/bin:/usr/bin:/bin:/snap/bin"

find_cmd() { PATH="$FULL_PATH" command -v "$1" 2>/dev/null || true; }
PY="$(find_cmd python3)"
if [ -z "$PY" ]; then
  echo "! python3 not found. Install it (e.g. sudo apt install python3, sudo dnf install python3), then re-run."
  exit 1
fi
if ! "$PY" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)'; then
  echo "! $PY is older than Python 3.8. Install a newer python3, then re-run."
  exit 1
fi
CLAUDE="$(find_cmd claude)"; CODEX="$(find_cmd codex)"; COPILOT="$(find_cmd copilot)"; GH="$(find_cmd gh)"; GIT="$(find_cmd git)"

# 2. Install the helper (stable path even if you move the extension folder)
mkdir -p "$APP" "$CONF"
cp "$HERE/pr_atlas_host.py" "$APP/pr_atlas_host.py"
# The wrapper prefers the helper inside the extension folder, so updating the extension updates the helper too.
q() { printf "'%s'" "$(printf %s "$1" | sed "s/'/'\\\\''/g")"; }   # single-quote for sh
cat > "$APP/pr-atlas-host" <<WRAP
#!/bin/sh
PATH=$(q "$FULL_PATH"); export PATH
if [ -f $(q "$HERE/pr_atlas_host.py") ]; then exec $(q "$PY") $(q "$HERE/pr_atlas_host.py") "\$@"; fi
exec $(q "$PY") $(q "$APP/pr_atlas_host.py") "\$@"
WRAP
chmod 755 "$APP/pr-atlas-host" "$APP/pr_atlas_host.py"
[ -f "$CONF/config.json" ] || echo '{ "use_subscription": true, "repos": {} }' > "$CONF/config.json"
# Admin settings, from the one-line installer's environment (see "Optional settings for organizations" in the README).
# Unset variables leave the current setting alone, so a plain re-run never lifts a lock.
set --
if [ -n "${PR_ATLAS_AGENT_LOCK:-}" ]; then set -- "$@" "agent_lock=$PR_ATLAS_AGENT_LOCK"; fi
if [ -n "${PR_ATLAS_SELF_UPDATE:-}" ]; then set -- "$@" "self_update=$PR_ATLAS_SELF_UPDATE"; fi
if [ -n "${PR_ATLAS_REQUIRE_RESTRICTED:-}" ]; then set -- "$@" "require_restricted=$PR_ATLAS_REQUIRE_RESTRICTED"; fi
if [ $# -gt 0 ]; then echo "Settings:     $("$PY" "$HERE/pr_atlas_host.py" --configure "$@")"; fi

# 3. Register the native-messaging host for every Chromium browser that has a profile folder
json_str() { printf '"%s"' "$(printf %s "$1" | sed 's/\\/\\\\/g; s/"/\\"/g')"; }
MANIFEST="{\"name\":\"$HOST_NAME\",\"description\":\"PR Atlas AI helper\",\"path\":$(json_str "$APP/pr-atlas-host"),\"type\":\"stdio\",\"allowed_origins\":[\"chrome-extension://$DEV_ID/\",\"chrome-extension://$STORE_ID/\"]}"
registered=0
for BROWSER in google-chrome google-chrome-beta google-chrome-unstable chromium BraveSoftware/Brave-Browser \
               microsoft-edge microsoft-edge-beta microsoft-edge-dev vivaldi; do
  BASE="$CONF_HOME/$BROWSER"
  if [ -d "$BASE" ]; then
    mkdir -p "$BASE/NativeMessagingHosts"
    printf '%s\n' "$MANIFEST" > "$BASE/NativeMessagingHosts/$HOST_NAME.json"
    echo "✓ Registered for $BROWSER"
    registered=1
  fi
done
if [ $registered = 0 ]; then
  # No profile yet: register for Chrome anyway, so it works once Chrome has been opened
  mkdir -p "$CONF_HOME/google-chrome/NativeMessagingHosts"
  printf '%s\n' "$MANIFEST" > "$CONF_HOME/google-chrome/NativeMessagingHosts/$HOST_NAME.json"
  echo "✓ Registered for google-chrome (no browser profile found yet; open Chrome once if PR Atlas can't connect)"
fi
for SANDBOXED in "$HOME/snap/chromium" "$HOME/.var/app/com.google.Chrome" "$HOME/.var/app/org.chromium.Chromium" "$HOME/.var/app/com.brave.Browser"; do
  [ -d "$SANDBOXED" ] && echo "! Found a Snap/Flatpak browser ($SANDBOXED). Its sandbox can't start local helpers; use the .deb/.rpm Chrome, Chromium or Brave for the AI features."
done

echo
echo "Extension:    $STORE_ID (Chrome Web Store), $DEV_ID (from GitHub)"
echo "Python:       $PY"
ver() { "$1" --version 2>/dev/null | head -1; }
if [ -n "$CLAUDE" ]; then echo "Claude Code:  $CLAUDE ($(ver "$CLAUDE"))"; else echo "Claude Code:  not found"; fi
if [ -n "$CODEX" ]; then echo "Codex:        $CODEX ($(ver "$CODEX"))"; else echo "Codex:        not found"; fi
if [ -n "$COPILOT" ]; then echo "Copilot CLI:  $COPILOT ($(ver "$COPILOT"))"; else echo "Copilot CLI:  not found"; fi
if [ -z "$CLAUDE$CODEX$COPILOT" ]; then
  echo "! No AI found. Install one and sign in, then re-run this installer:"
  echo "    Claude Code:  curl -fsSL https://claude.ai/install.sh | bash   then run: claude"
  echo "    Codex:        npm i -g @openai/codex   then run: codex"
  echo "    Copilot CLI:  npm i -g @github/copilot   then run: copilot  and /login"
fi
[ -n "$GIT" ] || echo "! git not found. Install it (sudo apt install git) so the AI can read the whole repository, not just the diff."
if [ -n "$GH" ]; then echo "GitHub CLI:   $GH (used to clone private repos)"; else echo "GitHub CLI:   not found (optional; git credentials are used instead)"; fi
echo
echo "Self-test:"
"$APP/pr-atlas-host" --self-test || true
echo
echo "Done. Reload any open GitHub tabs, open a PR and press Alt+Shift+A."
