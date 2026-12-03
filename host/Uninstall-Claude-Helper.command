#!/bin/zsh
# Removes the PR Atlas Claude helper registration and cached checkouts.
set -u
for BROWSER in "Google/Chrome" "Google/Chrome Beta" "Google/Chrome Dev" "Google/Chrome Canary" "Chromium" "BraveSoftware/Brave-Browser" "Microsoft Edge" "Arc/User Data" "Vivaldi"; do
  rm -f "$HOME/Library/Application Support/$BROWSER/NativeMessagingHosts/com.pratlas.claude.json"
done
rm -rf "$HOME/Library/Application Support/PR-Atlas"
echo "Removed the helper. Cached checkouts are in ~/Library/Caches/PR-Atlas (delete it to free space)."
