# Privacy

Short version: **PR Atlas has no server, no account, no analytics and no tracking.** Everything runs in your browser and on your own computer (or, with PR Atlas for Teams, in your own CI). The only outside services involved are your code host (GitHub or GitLab, where your PR already lives) and the AI provider you choose: Anthropic (Claude Code), OpenAI (Codex) or GitHub (Copilot CLI), under your own account.

## What is sent where

| What | Sent to | When |
|---|---|---|
| Request for the PR's diff and changed files | **github.com** / patch-diff.githubusercontent.com, or **gitlab.com** / your self-hosted GitLab, with your existing browser login | When you open PR Atlas on a PR or merge request, and again after the PR gets new commits |
| The PR's latest commit id (GitHub's own PR page data, or GitLab's merge request API), to notice new commits | **github.com** or your **GitLab**, with your browser login | About once a minute while the panel is visible, and when you reload the PR page |
| `git clone` / `git fetch` of the repo, and `gh` API calls on GitHub (diff fallback, syncing "Viewed" ticks) | **GitHub** or **GitLab**, with your git / `gh` credentials | When the AI analyzes a PR, or when a tick can't be synced on the page |
| A PR comment with the review guide | **GitHub**, visible to everyone who can see the PR | Only when you click **Share with team** and confirm |
| Reading the PR's comments, to find a guide your team posted | **github.com** or your **GitLab**, with your browser login; for public GitHub repos also GitHub's public API (**api.github.com**, no login sent) | When you open PR Atlas on a PR |
| The PR's diff and whatever code the AI chooses to read from the checkout, plus PR Atlas's instructions | **Anthropic** (`claude -p`), **OpenAI** (`codex exec`) or **GitHub** (`copilot -p`), whichever AI you picked, via its local CLI | Only while the panel is open on a PR and an analysis runs (you can set it to always ask first) |

What your AI provider receives is handled under your own plan's terms, exactly as if you had run that CLI on the repo yourself. If your company has rules about sending code to AI services, check them before using the ✦ AI features. The quick outline (no AI) never leaves your browser.

PR Atlas never sends anything to its author or to any third party.

### PR Atlas for Teams (CI)

If your repository adds the PR Atlas for Teams action or GitLab template, the analysis runs on your CI runner instead of a Mac: the runner sends the PR's diff and the code the AI chooses to read to the AI provider configured in the workflow (Anthropic, OpenAI or GitHub), under the repository's API key and that provider's API terms, and posts the guide as a PR comment with the repository's own token. The repository owner decides this and pays for it; reviewers' browsers only read the comment. Details and the safety model: [ci/README.md](ci/README.md).

## What is stored on your machine

| Where | What |
|---|---|
| Chrome extension storage | Saved guides per PR version, your ✓ ticks and place, settings, recent run stats |
| `~/Library/Caches/PR-Atlas/` (Linux `~/.cache/pr-atlas/`, Windows `%LOCALAPPDATA%\\PR-Atlas\\Cache\\`) | Cached repo clones and worktrees, per-file diffs, analysis results, `host.log` |
| `~/Library/Application Support/PR-Atlas/` (Linux `~/.local/share/pr-atlas/` and `~/.config/pr-atlas/`, Windows `%LOCALAPPDATA%\\PR-Atlas\\`) | The helper and `config.json` |

All of it is private to your user account. To wipe it: remove the extension, run the helper's uninstaller for your system (see the README), and delete the folders above.

## Browser permissions, and why

| Permission | Why |
|---|---|
| `github.com`, `patch-diff.githubusercontent.com`, `gitlab.com` | Read the PR / merge request diff; show the panel on those pages |
| Optional: your self-hosted GitLab server | Asked only if you add your server in Settings → Self-hosted GitLab; PR Atlas then reads merge request pages there |
| `nativeMessaging` | Talk to the local PR Atlas helper |
| `sidePanel`, `scripting` | Open the panel on the current PR tab only |
| `storage`, `unlimitedStorage` | Keep guides and ticks for big PRs |

## Safety around untrusted code

A PR is code written by someone else, so the helper treats it as untrusted: the AI runs read-only (no shell, no edits, no web, no MCP; Codex inside a sandbox with no network), may read only the run folder and the PR checkout, and is refused `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config`, `~/.claude`, Keychains and Application Support. Settings, hooks and `env` committed in the PR are never loaded, checkouts are made without symlinks, LFS filters or repo hooks, and your own working copies are never modified. See the [user guide](docs/USER-GUIDE.md#safety) for details.

Found a privacy or security problem? Please open a GitHub issue, or for anything sensitive, use GitHub's private vulnerability reporting on the repo.
