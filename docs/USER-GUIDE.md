# PR Atlas user guide

Review a GitHub pull request or a GitLab merge request by its **main ideas**, not file by file. Your **local AI coding agent** reads the PR: Claude Code, OpenAI Codex or GitHub Copilot CLI, on the subscription you already have (Codex and Copilot support is in beta: Claude Code is the most tested). It splits it into the few ideas that matter. Each idea gets its files in the order the code runs, what each file does for that idea, what to check, and the exact lines to look at. Clicking a spot scrolls GitHub's (or GitLab's) own diff there, so you comment and approve there as usual. Everything mechanical (renames, the same edit repeated, generated files, lockfiles) is grouped into a short **Skim** list. This works for small PRs and for the 300-file ones.

## Install (about 2 minutes)

### 1. Add PR Atlas to Chrome
**[Add PR Atlas to Chrome](https://chromewebstore.google.com/detail/pr-atlas/dkhjlcnkihdmphcanbipoomphadcpilc)** from the Chrome Web Store, then pin it to the toolbar if you like. Store installs update automatically.

#### For developers / newest build: load it unpacked
Each version goes through Google's review before it reaches the store, so GitHub can be a little ahead. To run the newest build, or to work on PR Atlas itself:
1. Get the folder: the install command in step 2 puts it in `~/PR-Atlas`, or clone this repository.
2. Open `chrome://extensions` and switch on **Developer mode** (top right).
3. Click **Load unpacked** and pick that folder (the one containing `manifest.json`).

Unpacked installs update with the **Update** button: when GitHub has a newer version, the settings gear gets a small dot and Settings offers **Update to X.Y.Z**. Use one install, not both: if you move to the store version, remove the unpacked one in `chrome://extensions`.

An unpacked folder always has the extension ID `adabhbfbnhdnkkmcniocbgdapnmbigkh`. It is fixed by the key in `manifest.json`, so moving the folder doesn't break the Claude connection. The Chrome Web Store version has its own ID, `dkhjlcnkihdmphcanbipoomphadcpilc`, and the helper installer registers both.

### 2. Connect an AI (optional, needed for the ✦ features)
Requirements: at least one of these installed and signed in. Desktop apps alone don't add the command.

| AI | Command | Install (macOS / Linux) | Install (Windows) | Sign in |
|---|---|---|---|---|
| [Claude Code](https://claude.com/claude-code) | `claude` | `curl -fsSL https://claude.ai/install.sh \| bash` | `irm https://claude.ai/install.ps1 \| iex` | run `claude` |
| [OpenAI Codex](https://developers.openai.com/codex/cli) | `codex` | `brew install codex` or `npm i -g @openai/codex`. On a Mac, the Codex that comes with the ChatGPT app is found too, with no PATH setup | `npm i -g @openai/codex` | run `codex` (ChatGPT account or API key) |
| [GitHub Copilot CLI](https://docs.github.com/copilot/how-tos/copilot-cli) | `copilot` | `brew install copilot-cli` or `npm i -g @github/copilot` | `npm i -g @github/copilot` | run `copilot`, then `/login` (needs a Copilot plan) |

With more than one installed, pick in Settings → **AI**. Results are saved per AI. When a Mac has more than one Codex (an old npm install and the ChatGPT app's, say), PR Atlas uses the newest.

**Speed and depth** (Settings → AI) picks the model and reasoning effort for you. The panel always shows what a run used, for example "Claude (Sonnet · low)".

| Preset | Claude Code | Codex | What it does | Measured (432-file / 47-file / 17-file PR) |
|---|---|---|---|---|
| **Quick** | Sonnet · low | GPT-6.2 Astra · low | Reads only the diff; no copy of the repository, so it starts at once even on a repository it has never cloned | Claude 22–32 s / 27–30 s / 15 s; Codex 52 s / 52 s / 33 s |
| **Balanced** (default) | Sonnet · medium | GPT-6.3 Astra · low | Reads the diff and looks up unchanged code when it needs to | Claude 26–27 s / 29–30 s / 14–17 s; Codex 104–117 s / 91–97 s / 37–39 s |
| **Deep** | Opus · medium | GPT-6.3 Astra · medium | Thinks longer and checks more of the repository before it reports a risk | Claude 120 s / 70 s / 40 s; Codex 119 s / 96 s |

GitHub Copilot CLI uses its own default model with low, medium or high effort.

Custom lets you choose the model and effort yourself. Quick and Balanced read the diff excerpts PR Atlas puts in the prompt; Balanced and Deep can also open unchanged code in a read-only checkout of the PR. The GitHub CLI `gh` is optional but recommended for private repos.

Open a plain terminal, not a Claude Code prompt, and paste the line for your system:

| System | Where | Command |
|---|---|---|
| macOS | Terminal (⌘ Space → Terminal) | `curl -fsSL https://raw.githubusercontent.com/icevita/pr-atlas/main/install.sh \| zsh` |
| Linux | any terminal | `curl -fsSL https://raw.githubusercontent.com/icevita/pr-atlas/main/install.sh \| bash` |
| Windows | PowerShell | `irm https://raw.githubusercontent.com/icevita/pr-atlas/main/install.ps1 \| iex` |

It downloads PR Atlas to `~/PR-Atlas` (`%USERPROFILE%\PR-Atlas` on Windows), or updates it, and runs the helper installer from there. This works for both the Chrome Web Store version and an unpacked folder, and the panel's setup card shows the command for your system.

Loaded a downloaded folder that includes `host/`? You can run its installer directly instead: `zsh host/Install-Claude-Helper.command` (macOS), `bash host/install-linux.sh` (Linux), or double-click `host\Install-Helper-Windows.cmd` (Windows).

What the installer does:

| | macOS | Linux | Windows |
|---|---|---|---|
| Helper and `config.json` | `~/Library/Application Support/PR-Atlas/` | `~/.local/share/pr-atlas/`, config in `~/.config/pr-atlas/` | `%LOCALAPPDATA%\PR-Atlas\` |
| Cache (clones, results, `host.log`) | `~/Library/Caches/PR-Atlas/` | `~/.cache/pr-atlas/` | `%LOCALAPPDATA%\PR-Atlas\Cache\` |
| Registers with | Chrome, Brave, Edge, Arc, Vivaldi, Chromium | Chrome, Chromium, Brave, Edge, Vivaldi (`~/.config/<browser>/NativeMessagingHosts`) | Chrome, Chromium, Edge, Brave, Vivaldi (registry, `HKCU` only, no admin) |
| Needs | the system `python3` | Python 3.8+, `git` | Python 3.8+ from python.org or winget, Git for Windows |

It also records your `PATH` so Chrome can find `claude`, `codex`, `copilot`, `git` and `gh`, and runs a self-test. Reload your GitHub tabs afterwards. Re-run it when the panel asks for a newer helper, or after installing a new AI CLI.

To remove it: `zsh ~/PR-Atlas/host/Uninstall-Claude-Helper.command` (macOS), `bash ~/PR-Atlas/host/uninstall-linux.sh` (Linux), or `powershell -ExecutionPolicy Bypass -File "$HOME\PR-Atlas\host\Uninstall-Helper-Windows.ps1"` (Windows).

Linux: Snap and Flatpak browsers can't start local helpers; use a .deb/.rpm build.

### 3. GitLab (optional)
**gitlab.com** works out of the box: open a merge request's **Changes** tab and click the PR Atlas icon. For **self-hosted GitLab**, open Settings → **Self-hosted GitLab**, enter your server (for example `https://gitlab.example.com`) and press **Add**; Chrome asks once to let PR Atlas read pages there. The helper clones with your normal git credentials (Keychain or a credential helper), fetching `refs/merge-requests/N/head`; if that fails it works from the diff only.

What differs from GitHub: **Share with team** and the API side of the Viewed sync use the GitHub CLI, so they are GitHub only (ticks still sync with GitLab's Viewed boxes on the page while you are signed in). Team guides made in CI with [PR Atlas for Teams](../ci/README.md#set-up-on-gitlab) do work on GitLab. Full screen works on gitlab.com but not on self-hosted servers, where the side panel does everything. PR Atlas is built for GitLab's current diffs view (what gitlab.com shows); the classic view on older servers should work but is less tested. Jumps put only the file in the address bar, never a line.

## Use

Open any PR on github.com and click the PR Atlas toolbar icon (or press **⌥⇧A**). A **thin side panel** opens on the right for that tab only (other tabs stay clean). Click the icon again to close it.

**Updates.** The Chrome Web Store version updates itself. An unpacked folder updates in one click: when a newer PR Atlas is on GitHub, the settings gear gets a small dot, and Settings offers **Update to X.Y.Z**. The Claude helper downloads it into your PR Atlas folder, keeps a backup of the old version in `~/Library/Application Support/PR-Atlas/backups/`, and restarts PR Atlas; open GitHub tabs get the new version without a reload. The helper checks GitHub at most once a day. Pinned installs and `"self_update": false` turn this off. It only updates the folder Chrome actually loads, and it leaves a git checkout with local changes alone.

Updated the folder some other way? Reload PR Atlas in `chrome://extensions`. (If a GitHub tab still misbehaves, full screen tells you to reload it.)

The panel follows the way people review:

1. **Orient.** A short summary of what the PR does (about three lines, **Read more** for the rest), the one or two risks Claude rates high ("Watch out"), and the plan in one line: how many ideas, how many files to read closely, how many to glance at, how many to skim.
2. **Start or continue.** One button (or `Space`) opens the first unreviewed step. Your place and your ✓ marks are saved per PR version, so closing the panel or the tab loses nothing.
3. **Walk one idea at a time.** Each idea opens with its title and one sentence, and, when behaviour changes, a **Before / After** line (what a user or caller saw before this PR and what they see now); **Why and details** shows why it matters and the concrete changes. Below, one line per file in the order the code runs: its name and a short label of its job. Only the file you are on opens up, with what it does, what to **check** (copy it as a review comment with one click) and the **code spots**. Files with **risks** flagged by Claude show an amber ⚠ count; click it to read them (high risks are shown right away). Clicking a file or a spot scrolls GitHub's own diff to those exact lines and highlights them. **Reviewed · Next** (`Space`) checks the file off and moves on. `N`/`P` jump between ideas.
   **Follow the calls.** A small line between files says how one leads to the next ("↓ calls `createOrder()`"). If an idea uses code from another idea, its card says **Builds on idea N**, so you know which to read first. Both come from the diff itself, so they work without an AI too.
4. **Skim the rest.** Mechanical or low-risk files (renames, the same edit repeated, generated files, lockfiles) are grouped; mark a whole group reviewed at once.

- **Every idea has a number and a color**, the same on the idea cards, the idea header, the "Continue" button, the In GitHub bar and the map, so "idea 4" is always recognizable. The colors are a calm palette that works in light and dark mode. Numbers stay visible once an idea is reviewed (a small ✓ marks it done).
- **The panel follows GitHub.** Scroll the diff and the panel moves to the file you are reading; that step gets an "in GitHub" tag. If the file belongs to another idea, a "Now on screen in GitHub" bar shows the file and its idea (number, color, title); **Open step** takes you there.
- **✓ is GitHub's "Viewed".** Ticking a file in PR Atlas ticks GitHub's own Viewed checkbox (GitHub then collapses it, as usual), and ticking Viewed on the page ticks it in PR Atlas. Files GitHub hasn't rendered yet, and whole skim groups, go through the GitHub CLI instead. When the panel opens it compares with GitHub: anything changed on GitHub since you last looked wins, anything changed here gets sent. The first time on a PR, ticks from both sides are kept. Jumping to a file you marked reviewed opens it again. Viewed is private to you on GitHub. Settings → Reading turns syncing off. The CLI part needs `gh auth login`; without it only files on the page sync.
- **Faster clicks on big PRs.** While you read a step, PR Atlas asks GitHub to load the next files' diffs ("Load diff", the next batch of files), so jumping there doesn't wait. Jumps also stay on target when GitHub collapses or loads a file above them right after.
- **The idea stays on top.** While you scroll an idea's steps, its number, title and summary stay pinned at the top (click the summary to read all of it). The pin button in the idea header, or Settings → Reading, turns that off.
- **Claude runs only when the panel is open on a PR**, never because you visited one. Settings → "When you open PR Atlas on a PR": analyze right away (default), analyze PRs with 10+ files and ask for smaller ones, or always ask. The "ask" card shows what a run will likely take, based on your past runs. With the Balanced preset it usually takes under a minute, a little more for huge PRs, and the first ideas appear while the rest is still being written. It keeps running if you close the panel, and each PR version is analyzed once and saved, so reopening is free.
- **Cost**: the line at the bottom of the overview shows when Claude ran, how long it took and its cost at API prices (hover for tokens and model). On a Claude subscription that counts toward your usage limits instead of being billed. Settings shows your last 30 days.
- **Short notes by design**: Claude works to hard word limits, and any note that still runs long is shortened by a quick second pass with a small model (set `"tighten": false` in the config to turn it off). PRs analyzed with an older prompt say so and offer a re-run.
- **⤢ (full screen)** opens the same review over the GitHub page: ideas on the left, the current idea in the middle with the code of every spot shown inline (syntax colors, long lines wrap, **Show more lines** for more context, copy button on hover; the wrap button switches to sideways scrolling), and a map on the right. It reuses the diff the side panel already loaded, so it opens instantly and can never disagree with the panel about new commits. It opens on the step you were on. Clicking **Open in GitHub** on a spot jumps there and brings the side panel back. `Esc` also returns to the side panel. The side panel only closes once the big view is actually on screen.
- **New commits** are noticed while the panel is open: it checks the PR's latest commit about once a minute while visible (and right away when you reload the PR page or come back to the panel), and only downloads the diff again when that commit moved. New commits never trigger a silent re-run. The guide stays on screen with a bar saying how many files changed since it was made; those files are marked "changed" and unticked (like GitHub's "Viewed"), and every other tick is kept. **Update** gives Claude the previous guide plus only the changed and new files, so it is faster and cheaper than a full run and the ideas stay where they were. **Re-run** still starts from scratch.
- **Share with team** (bottom of the overview) posts one comment on the PR through your GitHub CLI (`gh`), after you confirm. Everyone who can see the PR gets a short readable summary (ideas, files to read, what to check); the full guide is hidden inside the comment. When a teammate with PR Atlas opens the panel on that PR, the guide loads from the comment instantly, with no AI run and no cost; they don't even need the helper or an AI of their own. If the PR moved on since, they get "Open their guide" (then **Update**) or "Analyze from scratch". Sharing again updates your same comment instead of adding a new one. Review ticks always stay personal. Needs `gh auth login` once.
- **PR Atlas for Teams**: when your repository runs the PR Atlas for Teams action (or GitLab template), CI makes the guide on every PR and posts it as the same kind of comment. The panel loads it on open with no AI or helper on your computer; the source line at the bottom of the overview says "Team guide · made in CI with …". Guides are only taken from the repository's own CI bot or from people with write access; anything else is ignored. If the PR has moved on since, you can open the guide with the changed files marked, or wait for CI to update it. Setup: [ci/README.md](../ci/README.md).
- **Map** (`M`): the files of the current idea and what calls what. **Data flow / Sequence**: diagrams Claude draws on demand (links at the bottom of the overview).

### Keyboard (side panel)
| Key | Action |
|---|---|
| `Space` | Start or continue (overview). On a file: mark reviewed, go to the next |
| `J` / `K` | Next / previous file |
| `N` / `P` | Next / previous idea |
| `1`–`9` | Show code spot 1–9 of the current file in GitHub |
| `Enter` | Show the current file in GitHub |
| `Esc` | Back to all ideas (full screen: back to the side panel) |
| `E` | ✦ Ask the AI about the current file |
| `C` | ✦ Run the AI again |
| `/` | Find a file |
| `M` | Map of the current idea |
| `?` | All shortcuts |
| `⌥⇧A` | Open or close PR Atlas on this tab |
| `⌥⇧J` / `⌥⇧K` | Next / previous file from anywhere. Change these at `chrome://extensions/shortcuts` |

## How it works

**Quick outline (no AI, under a second).** The extension downloads `<PR>.diff` with your GitHub session, parses imports and calls across the changed files (JS/TS, Python, Go, Java/Kotlin, C#, Ruby, Rust, PHP, Dart, C/C++), and detects mechanical changes: the same edit in many files, the same rename, pure moves, generated files and lockfiles, files where only formatting or comments changed, and TypeScript files where only types changed (annotations, casts, type imports: the compiled JavaScript is the same). A file with any change to what runs is never put in those groups. This is only a stand-in until Claude answers, and it becomes Claude's cheat sheet.

**Main ideas (✦ AI).** The helper makes a blobless clone of the repo in `~/Library/Caches/PR-Atlas` (first time only), checks out the PR head in a separate worktree, and runs your AI there with **read-only access only**: `claude -p` with Read, Grep and Glob; `codex exec` in a sandbox that can read only the checkout and the diffs, with no network; or `copilot -p` with only its view, grep and glob tools. No edits, no web, no MCP. The AI gets a one-line digest of every file that needs reading (mechanical groups are listed by file number), and the changed lines of those files with their line numbers, right in the prompt, so it can start writing at once instead of opening files one by one. For huge PRs the most important files get excerpts first and the rest are in one small diff file per changed file. It refers to files by number, which keeps its answer short. It returns a fixed JSON structure: summary, 1 to 7 ideas (each with its files in flow order, what to check, code spots), skim groups and risks. The helper checks that every changed file appears exactly once and puts anything missing into Skim. The run happens in a background process, so it survives closing the panel. Results are cached per PR revision, in the browser and on disk. Claude Code sends each idea to the panel as soon as it is written. The Quick preset needs no checkout at all.

Your repositories are never modified: everything happens in the cache folder. `ANTHROPIC_API_KEY` (for Claude) and `OPENAI_API_KEY` (for Codex) are removed from the AI's environment so your subscription is used, not API billing. Set `"use_subscription": false` in the config to change that.

### Config (`~/Library/Application Support/PR-Atlas/config.json`)
```json
{
  "use_subscription": true,
  "repos": { "my-org/my-repo": "/Users/me/code/my-repo" },
  "claude_path": "/custom/path/to/claude",
  "codex_path": "/custom/path/to/codex",
  "copilot_path": "/custom/path/to/copilot",
  "tighten": true,
  "tighten_model": "haiku",
  "codex_user_config": false,
  "agent_lock": "claude",
  "self_update": false,
  "require_restricted": true
}
```
The last three are optional settings for organizations; leave them out and nothing changes. `agent_lock` lets only that AI run (`claude`, `codex` or `copilot`), and the panel's AI picker is locked. `self_update: false` turns off update checks and one-click updates. `require_restricted: true` gives the repo checkout only to Claude Code builds that support `--restricted`. The extension shows them but can't change them. Set them with the installer (`PR_ATLAS_AGENT_LOCK=claude`, `PR_ATLAS_SELF_UPDATE=off`, `PR_ATLAS_REQUIRE_RESTRICTED=1`), by editing this file, or with `python3 ~/PR-Atlas/host/pr_atlas_host.py --configure agent_lock=claude` (`agent_lock=none` undoes it). Re-running the installer keeps them.

**Pinned install.** To install a fixed release instead of the newest code, take the installer from the release tag and name the tag: `curl -fsSL https://raw.githubusercontent.com/icevita/pr-atlas/v3.15.0/install.sh | PR_ATLAS_VERSION=v3.15.0 zsh` (Windows: `$env:PR_ATLAS_VERSION='v3.15.0'; irm https://raw.githubusercontent.com/icevita/pr-atlas/v3.15.0/install.ps1 | iex`). The installer checks the download is that version, and `PR_ATLAS_SHA256` can verify the archive. A pinned install turns one-click updates off, so it stays on its release; add `PR_ATLAS_SELF_UPDATE=on` to keep them.
`tighten` / `tighten_model` control the quick pass that shortens notes over their word limit (Claude; Codex and Copilot use `tighten_model_codex` / `tighten_model_copilot`, default: their default model). `codex_user_config: true` lets Codex load your `~/.codex/config.toml` (for example a company model provider); by default it is ignored so that no MCP servers or sandbox overrides from it apply. `repos` lets the helper reuse an existing local clone instead of cloning again. It only adds a worktree and fetches the PR ref, and never touches your working copy.

## Safety
The AI reads code that someone else wrote, so the helper treats the PR as untrusted:
- Claude runs in restricted mode (or, on older Claude Code, with only your own user settings): a `.claude/settings.json`, hooks or `env` committed in the PR are never loaded, and hooks are off. If your Claude Code is too old for either, Claude works from the diff only and the panel says so.
- Claude may read only the run folder and the PR's checkout. Read, Grep and Glob outside them are refused (Grep and Glob are not pre-approved on every path). Reads of `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config`, `~/.claude`, Keychains and Application Support are refused. It has no shell, no edits and no web access.
- Codex runs `codex exec` with a permission profile that denies every file read except the system basics, the Codex install, the run folder and the PR's checkout (and explicitly `~/.codex`, where its login lives). Its sandbox blocks writes and the network, web search is off, and `AGENTS.md` files in the PR are ignored. Your `~/.codex/config.toml` is not loaded unless you opt in.
- Copilot runs `copilot -p` with only the view, grep and glob tools, shell/write/URL/memory denied, file access limited to the checkout and the run folder (not even the temp folder), the built-in GitHub MCP server off (so it can't act on GitHub), and the PR's `AGENTS.md` / Copilot instructions ignored. The checkout is never marked as a trusted folder, so its hooks and MCP servers don't load.
- Checkouts are made without symlinks (a committed link can't point at your files), without Git LFS or other filters, and without repository hooks. Checkouts made by older helpers are rebuilt automatically.
- The AI's answer is rebuilt from known fields only, so nothing extra can ride along into a shared comment.
- **Shared guides** are read only from the repository's team (owner, members, collaborators). A guide shared by the PR's own author is never used silently: you choose "Use their guide" or "Analyze it myself". File names in the comment are escaped so they can't add lines such as bot commands.
- The cache (code, diffs, results) is private to your user account.

## Tests
`sh tests/run.sh` from this folder runs the analyzer, highlighter and helper tests (Node and Python, no network).

## Troubleshooting
- **"Claude helper is not installed"**: run the installer, then reload the GitHub tab.
- **"Update the Claude helper"** (when sharing or updating): Chrome is still using an older copy of the helper. Run the install command again.
- **"Chrome loads PR Atlas from another folder"** (when updating): the helper runs from a different PR Atlas folder than the one Chrome loads, so an update there would not reach you. Run the install command, then Load unpacked `~/PR-Atlas`; the panel shows both steps.
- **"Reload the GitHub tab once, then try full screen again"**: the tab was open before the extension was (re)loaded and Chrome blocked the fix-up. Press ⌘R on the GitHub tab.
- **"Could not load this PR / GitHub answered 503"**: GitHub's `.diff` page timed out or was overloaded (it happens on busy moments and on big PRs). PR Atlas retries both of GitHub's diff addresses, then loads the diff through the GitHub CLI (`gh`, via the helper), which uses GitHub's API instead of the web page. GitHub's API leaves out the diff of very large files; those files say so, and they never count as "changed by new commits". If that fails too, it tries again by itself every 20 seconds while the panel is visible, or press **Try again now**. For the fallback, `gh auth login` must have been run once.
- **"No AI found" / "… CLI not found"**: install Claude Code, Codex or Copilot CLI, run it once, then re-run the installer so it picks up the new PATH.
- **Authentication errors**: run `claude`, `codex` or `copilot` in a terminal and sign in.
- **Copilot "premium requests"**: each Copilot run uses premium requests from your plan; the overview's hover text shows how many.
- **Private repo clone fails**: run `gh auth login`, or make sure `git clone https://github.com/<org>/<repo>` works in a terminal. If the clone fails, Claude still runs, but only from the diff.
- **Logs**: `~/Library/Caches/PR-Atlas/host.log`. Self-test: `~/Library/Application\ Support/PR-Atlas/pr-atlas-host --self-test`.

## Files
```
manifest.json          MV3 manifest (fixed extension key)
src/content.js         on PR pages: full screen, keyboard commands, page side of steps
src/page.js            finds files/lines in GitHub's diff, jumps, Viewed checkboxes
src/github.js          GitHub/GitLab PR detection, diff download, file anchors
src/background.js      shortcuts, diff fetching, bridge to the native helper
src/analyzer.js        diff parsing, import/call analysis, chapters, reading order
src/analyzer-worker.js runs the analyzer off the UI thread
src/guide.js           turns the analysis or Claude's guide into ideas and steps
src/layout.js, graph.js  the map (layered layout, SVG pan/zoom, edge labels)
src/highlight.js       small syntax highlighter
src/panel.html, panel/ side panel and full-screen UI (ES modules + panel.css)
host/pr_atlas_host.py  native-messaging helper that runs Claude Code, Codex or Copilot CLI
host/*.command         macOS install / uninstall
host/*linux.sh         Linux install / uninstall
host/*Windows.*        Windows install / uninstall (PowerShell)
tests/                 analyzer, guide, storage, highlighter and helper tests (sh tests/run.sh)
```
