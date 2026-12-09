#!/bin/zsh
# PR Atlas: connect the Chrome extension to an AI on this Mac (Claude Code, Codex or GitHub Copilot CLI).
# Safe to re-run (e.g. after updating the extension or installing a new AI CLI).
set -eu
HERE="${0:A:h}"
# Chrome only lets the listed extension IDs talk to the helper.
DEV_ID="adabhbfbnhdnkkmcniocbgdapnmbigkh"   # unpacked builds: fixed by the "key" in manifest.json
STORE_ID="dkhjlcnkihdmphcanbipoomphadcpilc"  # Chrome Web Store item
EXT_IDS=($DEV_ID ${STORE_ID:+$STORE_ID})
HOST_NAME="com.pratlas.claude"
APP="$HOME/Library/Application Support/PR-Atlas"

echo "PR Atlas · helper installer"
echo

# 1. PATH from your login shell, so Chrome can find claude, codex, copilot, git and gh
LOGIN_PATH="$(/bin/zsh -ilc 'echo "__PA_PATH__$PATH"' 2>/dev/null | grep '__PA_PATH__' | tail -1 | sed 's/^.*__PA_PATH__//')" || true
FULL_PATH="${LOGIN_PATH:+$LOGIN_PATH:}$HOME/.local/bin:$HOME/.claude/local:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"

PY="$(PATH="$FULL_PATH" command -v python3 || true)"
[[ -z "$PY" ]] && PY=/usr/bin/python3
CLAUDE="$(PATH="$FULL_PATH" command -v claude || true)"
CODEX="$(PATH="$FULL_PATH" command -v codex || true)"
COPILOT="$(PATH="$FULL_PATH" command -v copilot || true)"
GH="$(PATH="$FULL_PATH" command -v gh || true)"

# 2. Install the helper into Application Support (stable path even if you move the extension)
mkdir -p "$APP"
cp "$HERE/pr_atlas_host.py" "$APP/pr_atlas_host.py"
# The wrapper prefers the helper inside the extension folder, so updating the extension
# updates the helper too (no need to re-run this installer). The copy is the fallback.
cat > "$APP/pr-atlas-host" <<WRAP
#!/bin/zsh
export PATH="$FULL_PATH"
if [[ -f "$HERE/pr_atlas_host.py" ]]; then exec "$PY" "$HERE/pr_atlas_host.py" "\$@"; fi
exec "$PY" "$APP/pr_atlas_host.py" "\$@"
WRAP
chmod 755 "$APP/pr-atlas-host" "$APP/pr_atlas_host.py"
[[ -f "$APP/config.json" ]] || echo '{ "use_subscription": true, "repos": {} }' > "$APP/config.json"
# Admin settings, from the one-line installer's environment (see "Optional settings for organizations" in the README).
# Unset variables leave the current setting alone, so a plain re-run never lifts a lock.
SET=()
if [[ -n "${PR_ATLAS_AGENT_LOCK:-}" ]]; then SET+=("agent_lock=$PR_ATLAS_AGENT_LOCK"); fi
if [[ -n "${PR_ATLAS_SELF_UPDATE:-}" ]]; then SET+=("self_update=$PR_ATLAS_SELF_UPDATE"); fi
if [[ -n "${PR_ATLAS_REQUIRE_RESTRICTED:-}" ]]; then SET+=("require_restricted=$PR_ATLAS_REQUIRE_RESTRICTED"); fi
if [[ ${#SET[@]} -gt 0 ]]; then echo "Settings:     $("$PY" "$HERE/pr_atlas_host.py" --configure "${SET[@]}")"; fi

# 3. Register the native-messaging host for every Chromium browser that is installed
ORIGINS=""; for id in $EXT_IDS; do ORIGINS+="${ORIGINS:+,}\"chrome-extension://$id/\""; done
MANIFEST="{\"name\":\"$HOST_NAME\",\"description\":\"PR Atlas Claude Code helper\",\"path\":\"$APP/pr-atlas-host\",\"type\":\"stdio\",\"allowed_origins\":[$ORIGINS]}"
registered=0
for BROWSER in "Google/Chrome" "Google/Chrome Beta" "Google/Chrome Dev" "Google/Chrome Canary" "Chromium" "BraveSoftware/Brave-Browser" "Microsoft Edge" "Arc/User Data" "Vivaldi"; do
  BASE="$HOME/Library/Application Support/$BROWSER"
  if [[ -d "$BASE" ]]; then
    mkdir -p "$BASE/NativeMessagingHosts"
    print -r -- "$MANIFEST" > "$BASE/NativeMessagingHosts/$HOST_NAME.json"
    echo "✓ Registered for $BROWSER"
    registered=1
  fi
done
[[ $registered == 1 ]] || echo "! No Chromium browser profile folder found. Open Chrome once, then re-run."

echo
echo "Extension:    ${STORE_ID:+$STORE_ID (Chrome Web Store), }$DEV_ID (from GitHub)"
echo "Python:       $PY"
if [[ -n "$CLAUDE" ]]; then echo "Claude Code:  $CLAUDE ($("$CLAUDE" --version 2>/dev/null | head -1))"; else echo "Claude Code:  not found"; fi
if [[ -n "$CODEX" ]]; then echo "Codex:        $CODEX ($("$CODEX" --version 2>/dev/null | head -1))"; else echo "Codex:        not found"; fi
if [[ -n "$COPILOT" ]]; then echo "Copilot CLI:  $COPILOT ($("$COPILOT" --version 2>/dev/null | head -1))"; else echo "Copilot CLI:  not found"; fi
if [[ -z "$CLAUDE$CODEX$COPILOT" ]]; then
  echo "! No AI found. Install one and sign in, then re-run this installer:"
  echo "    Claude Code:  curl -fsSL https://claude.ai/install.sh | bash   then run: claude"
  echo "    Codex:        brew install codex   then run: codex"
  echo "    Copilot CLI:  brew install copilot-cli   then run: copilot  and /login"
fi
if [[ -n "$GH" ]]; then echo "GitHub CLI:   $GH (used to clone private repos)"; else echo "GitHub CLI:   not found (optional; git credentials are used instead)"; fi
echo
echo "Self-test:"
"$APP/pr-atlas-host" --self-test || true
echo
echo "Done. Reload any open GitHub tabs, open a PR and press Option+Shift+A."
