# Contributing to PR Atlas

Thanks for helping! Bug reports, ideas and pull requests are all welcome.

## Reporting a bug

Open an issue with:
- what you did and what you expected,
- your browser and OS version, `claude --version`,
- the last lines of `~/Library/Caches/PR-Atlas/host.log` if Claude was involved (check it for private repo names or code first).

Please don't paste code from private repositories.

## Development setup

There is no build step and no dependencies.

1. Clone the repo, open `chrome://extensions`, switch on Developer mode, **Load unpacked** the folder.
2. For the ✦ Claude features, run the helper installer once (`zsh Install.command` on macOS, `bash host/install-linux.sh` on Linux, `host\\Install-Helper-Windows.cmd` on Windows). The helper runs straight from `host/pr_atlas_host.py` in your clone, so edits there take effect on the next run.
3. After editing, press reload ↻ on PR Atlas in `chrome://extensions`, then reload the GitHub tab.

Tests need Node 18+ and Python 3, and use no network:

```bash
sh tests/run.sh
```

## Where things are

```
manifest.json          MV3 manifest (fixed extension key)
src/content.js         on PR pages: full screen, keyboard commands, page side of steps
src/page.js            finds files/lines in GitHub's diff, jumps, Viewed checkboxes
src/github.js          PR detection, diff download, file anchors
src/background.js      shortcuts, diff fetching, bridge to the native helper
src/analyzer.js        diff parsing, import/call analysis, chapters, reading order
src/analyzer-worker.js runs the analyzer off the UI thread
src/guide.js           turns the analysis or Claude's guide into ideas and steps
src/layout.js, graph.js  the map (layered layout, SVG pan/zoom, edge labels)
src/highlight.js       small syntax highlighter
src/panel.html, panel/ side panel and full-screen UI (ES modules + panel.css)
host/pr_atlas_host.py  native-messaging helper that runs Claude Code
host/*.command         macOS install / uninstall
host/*linux.sh         Linux install / uninstall
host/*Windows.*        Windows install / uninstall (PowerShell)
tests/                 analyzer, guide, storage, highlighter and helper tests (sh tests/run.sh)
docs/                  website (GitHub Pages) and user guide
```

## Ground rules for changes

- **Keep Claude read-only.** Never give the analysis run shell, edit, web or MCP tools, and never widen what it may read. PR code is untrusted input.
- **No new network destinations.** The extension talks to GitHub only; the helper to GitHub and the local `claude` CLI only. No analytics.
- **No build step, no runtime dependencies.** Plain JS and Python standard library.
- Add or update a test for analyzer or helper changes, and keep `sh tests/run.sh` green.
- Keep UI text short and plain.

Good first contributions: testing the Windows helper on real machines, more languages in the import analyzer, and screenshots or docs fixes.

## Pull requests

Small, focused PRs are easiest to review (yes, we see the irony). Describe what changed and how you tested it; a screenshot helps for UI changes.

By submitting a contribution you agree it is licensed under the [Apache License 2.0](LICENSE), as described in section 5 of the license.
