# Privacy

Short version: **PR Atlas has no server, no account, no analytics and no tracking.** Everything runs in your browser and on your Mac. The only outside services involved are GitHub (where your PR already lives) and Anthropic (through your own Claude Code, under your own Claude account).

## What is sent where

| What | Sent to | When |
|---|---|---|
| Request for the PR's diff and changed files | **github.com** / patch-diff.githubusercontent.com, with your existing browser login | When you open PR Atlas on a PR |
| `git clone` / `git fetch` of the repo, and `gh` API calls (diff fallback, syncing "Viewed" ticks) | **GitHub**, with your git / `gh` credentials | When Claude analyzes a PR, or when a tick can't be synced on the page |
| A PR comment with the review guide | **GitHub**, visible to everyone who can see the PR | Only when you click **Share with team** and confirm |
| The PR's diff and whatever code Claude chooses to read from the checkout, plus PR Atlas's instructions | **Anthropic**, via your local Claude Code (`claude -p`) | Only while the panel is open on a PR and an analysis runs (you can set it to always ask first) |

What Anthropic receives is handled under your own Claude plan's terms, exactly as if you had run Claude Code on that repo yourself. If your company has rules about sending code to AI services, check them before using the ✦ Claude features. The quick outline (no AI) never leaves your browser.

PR Atlas never sends anything to its author or to any third party.

## What is stored on your machine

| Where | What |
|---|---|
| Chrome extension storage | Saved guides per PR version, your ✓ ticks and place, settings, recent run stats |
| `~/Library/Caches/PR-Atlas/` | Cached repo clones and worktrees, per-file diffs, analysis results, `host.log` |
| `~/Library/Application Support/PR-Atlas/` | The helper and `config.json` |

All of it is private to your macOS user. To wipe it: remove the extension, run `host/Uninstall-Claude-Helper.command`, and delete the two folders above.

## Browser permissions, and why

| Permission | Why |
|---|---|
| `github.com`, `patch-diff.githubusercontent.com` | Read the PR diff; show the panel on PR pages |
| `nativeMessaging` | Talk to the local Claude helper |
| `sidePanel`, `scripting` | Open the panel on the current PR tab only |
| `storage`, `unlimitedStorage` | Keep guides and ticks for big PRs |

## Safety around untrusted code

A PR is code written by someone else, so the helper treats it as untrusted: Claude runs with read-only tools only (no shell, no edits, no web, no MCP), may read only the run folder and the PR checkout, and is refused `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config`, `~/.claude`, Keychains and Application Support. Settings, hooks and `env` committed in the PR are never loaded, checkouts are made without symlinks, LFS filters or repo hooks, and your own working copies are never modified. See the [user guide](docs/USER-GUIDE.md#safety) for details.

Found a privacy or security problem? Please open a GitHub issue, or for anything sensitive, use GitHub's private vulnerability reporting on the repo.
