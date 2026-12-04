#!/usr/bin/env bash
# Removes the PR Atlas helper registration on Linux.
set -u
CONF_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
for BROWSER in google-chrome google-chrome-beta google-chrome-unstable chromium BraveSoftware/Brave-Browser \
               microsoft-edge microsoft-edge-beta microsoft-edge-dev vivaldi; do
  rm -f "$CONF_HOME/$BROWSER/NativeMessagingHosts/com.pratlas.claude.json"
done
rm -rf "${XDG_DATA_HOME:-$HOME/.local/share}/pr-atlas" "$CONF_HOME/pr-atlas"
echo "Removed the helper. Cached checkouts are in ${XDG_CACHE_HOME:-$HOME/.cache}/pr-atlas (delete it to free space)."
