<p align="center">
  <img src="icons/128.png" width="80" alt="PR Atlas logo">
</p>

<h1 align="center">PR Atlas</h1>

<p align="center">
  <b>Read large pull requests one change at a time.</b><br>
  PR Atlas is a Chrome extension for GitHub and GitLab. It groups related edits, suggests where to start and links to the lines to read next. Generate a guide with Claude Code, OpenAI Codex (beta) or GitHub Copilot CLI (beta), or open a guide shared by your team.
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/pr-atlas/dkhjlcnkihdmphcanbipoomphadcpilc"><b>Add to Chrome</b></a> ·
  <a href="https://icevita.github.io/pr-atlas/demo/"><b>Try the 2,000-file sample</b></a> ·
  <a href="https://icevita.github.io/pr-atlas/">Website</a> ·
  <a href="#install">Install</a> ·
  <a href="#pr-atlas-for-teams">For Teams</a> ·
  <a href="docs/USER-GUIDE.md">User guide</a> ·
  <a href="PRIVACY.md">Privacy</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <a href="https://icevita.github.io/pr-atlas/demo/"><img src="docs/img/large-pr.png" width="800" alt="Prepared checkout guide for a synthetic 2,000-file PR"></a>
</p>

<p align="center">
  <img src="docs/img/demo.gif" alt="Real run of PR Atlas on react/react #18000: main ideas, files in flow order, GitHub scrolling to each spot, full screen" width="900"><br>
  <i>A real run on <a href="https://github.com/react/react/pull/18000">react/react #18000</a> (24 files): 3 main ideas in 73 seconds.</i>
</p>

## Why

AI made code cheap. Understanding it didn't get any cheaper.

Agents and copilots now produce pull requests faster than people can read them. Teams with high AI adoption see [154% bigger PRs and 91% longer reviews](https://www.faros.ai/blog/ai-productivity-paradox-report-2025), while a person can only review about [200 to 400 lines well in one sitting](https://smartbear.com/learn/code-review/best-practices-for-peer-code-review/). And GitHub still shows every PR as a flat list of files, A to Z, top to bottom. You open the first file, it makes no sense yet, and twenty minutes later you still don't know where the change starts.

PR Atlas reads the PR first and answers three questions:

1. **What is this PR really doing?** A short summary, split into 1 to 7 main ideas.
2. **Where do I start, and where do I go next?** For each idea, the files in the order the code runs, with the exact lines to look at and what to check.
3. **What can I skip?** Renames, repeated edits, generated files and lockfiles go into a short Skim list you can tick off in one click.

**For solo builders and vibe coders:** your agent just changed 80 files. See what it actually did in three ideas before you merge.
**For teams shipping to production:** reviewers start at the entry point instead of file one, and the guide can be shared on the PR so every reviewer gets it for free. With [PR Atlas for Teams](#pr-atlas-for-teams), your CI makes the guide for every PR, so reviewers on Windows, Linux or without an AI of their own get it too.

**It's not another AI reviewer bot.** It never comments, approves or decides for you. You still review in GitHub; PR Atlas just gets you to real understanding faster, so the person who clicks Approve knows what's in it.

## Highlights

| | |
|---|---|
| <img src="docs/img/panel-overview.png" width="300" alt="The plan: summary, risks, main ideas, skim groups"> | **The plan in one screen.** What the PR does, the one or two risks worth watching, how many files to read closely and how many to skim. One button (or `Space`) starts or continues. |
| <img src="docs/img/panel-idea.png" width="300" alt="One idea with its files in flow order"> | **One idea at a time.** Each file says what it does for this idea, what to check (copy it as a review comment), and which lines matter. Click a spot and GitHub's diff jumps there. A short line between files says how one calls the next. |
| <img src="docs/img/panel-follow.png" width="300" alt="The panel follows the GitHub page"> | **It follows GitHub.** Scroll the diff and the panel keeps up. Ticking a file in PR Atlas ticks GitHub's own "Viewed" checkbox, and the other way round. |

<p align="center">
  <img src="docs/img/full-screen.png" alt="Full screen view with inline code and a map" width="900"><br>
  <i>Full screen: ideas on the left, every code spot inline in the middle, a map of what calls what on the right.</i>
</p>

More: progress saved per PR version, new commits never trigger a silent re-run (you get a cheap **Update** instead), **Share with team** posts the guide as a PR comment so teammates load it instantly for free (or [PR Atlas for Teams](#pr-atlas-for-teams) does it in CI on every PR), plus data-flow and sequence diagrams on demand. See the [user guide](docs/USER-GUIDE.md) for everything.

## Install

**You need:** a Mac, Linux or Windows computer, Chrome 116+ (or Brave, Edge, Arc, Vivaldi), and one AI coding CLI signed in: [Claude Code](https://claude.com/claude-code), [OpenAI Codex](https://developers.openai.com/codex/cli) or [GitHub Copilot CLI](https://docs.github.com/copilot/how-tos/copilot-cli). Works on GitHub, gitlab.com and self-hosted GitLab. The [GitHub CLI](https://cli.github.com) `gh` is optional, for private repos.

PR Atlas has two parts: the Chrome extension and a small local helper that lets it use your AI. Chrome doesn't let extensions install programs, so the helper is one terminal command.

**1. [Add PR Atlas to Chrome](https://chromewebstore.google.com/detail/pr-atlas/dkhjlcnkihdmphcanbipoomphadcpilc)** from the Chrome Web Store.

**2. Make sure your AI CLI is installed and signed in.** PR Atlas runs one of these command-line tools. Desktop apps alone don't add the command.

| AI | Command | macOS / Linux | Windows (PowerShell) |
|---|---|---|---|
| [Claude Code](https://claude.com/claude-code) | `claude` | `curl -fsSL https://claude.ai/install.sh \| bash` | `irm https://claude.ai/install.ps1 \| iex` |
| [OpenAI Codex](https://developers.openai.com/codex/cli) (beta) | `codex` | `brew install codex` or `npm i -g @openai/codex` | `npm i -g @openai/codex` |
| [GitHub Copilot CLI](https://docs.github.com/copilot/how-tos/copilot-cli) (beta) | `copilot` | `brew install copilot-cli` or `npm i -g @github/copilot` | `npm i -g @github/copilot` (needs a Copilot plan) |

Run the command once to sign in. With more than one installed, pick in Settings → **AI**. Claude Code is the most tested; Codex and Copilot support is new, so please [open an issue](https://github.com/icevita/pr-atlas/issues) if something looks off.

**3. Install the helper.** Open a plain terminal (not a Claude Code prompt), paste the line for your system and press Enter:

| System | Where | Command |
|---|---|---|
| macOS | Terminal (`⌘ Space`, type **Terminal**) | `curl -fsSL https://raw.githubusercontent.com/icevita/pr-atlas/main/install.sh \| zsh` |
| Linux | any terminal | `curl -fsSL https://raw.githubusercontent.com/icevita/pr-atlas/main/install.sh \| bash` |
| Windows | PowerShell (Start menu, type **PowerShell**) | `irm https://raw.githubusercontent.com/icevita/pr-atlas/main/install.ps1 \| iex` |

It ends with a self-test: `"type": "pong"` with your AI's version means the helper works. Linux and Windows need Python 3.8+ (`python3`; on Windows from [python.org](https://www.python.org/downloads/windows/) or `winget install Python.Python.3.12`) and `git`. Nothing needs admin rights.

**4. Try it.** Open any pull request on github.com, or a merge request's **Changes** tab on GitLab, and press **⌥⇧A** on a Mac or **Alt+Shift+A** on Linux and Windows (or click the PR Atlas icon). Chrome keeps PR Atlas up to date for you.

### Install from GitHub (for developers)

Want the newest build before it reaches the store, or to hack on it? Do step 2, run the step 3 command (it also downloads PR Atlas to `~/PR-Atlas`, or `%USERPROFILE%\PR-Atlas` on Windows), then open `chrome://extensions`, switch on **Developer mode** (top right), click **Load unpacked** and pick that folder. Use either the store version or this one, not both.

Updates are one click: when a new version is on GitHub, the settings gear in the panel gets a dot and Settings shows **Update to X.Y.Z**. PR Atlas downloads it, keeps a backup and restarts itself.

### Optional settings for organizations

By default nothing changes. Teams that want tighter control can set these when they run the one-line installer (environment variables), or later with `python3 ~/PR-Atlas/host/pr_atlas_host.py --configure key=value`. They are stored in the helper's `config.json` (`~/Library/Application Support/PR-Atlas/` on macOS, `~/.config/pr-atlas/` on Linux, `%LOCALAPPDATA%\PR-Atlas\` on Windows). The extension shows them but can't change them.

| Installer variable | `config.json` | What it does |
|---|---|---|
| `PR_ATLAS_VERSION=v3.15.0` | | Installs that release tag instead of `main`, and checks the downloaded version matches. Turns one-click updates off unless `PR_ATLAS_SELF_UPDATE=on`. |
| `PR_ATLAS_SHA256=<hex>` | | Refuses the download unless its SHA-256 matches. |
| `PR_ATLAS_SELF_UPDATE=off` | `"self_update": false` | No update checks and no one-click updates. |
| `PR_ATLAS_AGENT_LOCK=claude` | `"agent_lock": "claude"` | Only that AI runs (`claude`, `codex` or `copilot`). Use it when your organization allows only one AI provider. |
| `PR_ATLAS_REQUIRE_RESTRICTED=1` | `"require_restricted": true` | Claude Code builds without `--restricted` read only the diff, not the repo checkout. |

Example, a Mac install pinned to a release and limited to Claude Code:

```sh
curl -fsSL https://raw.githubusercontent.com/icevita/pr-atlas/v3.15.0/install.sh | PR_ATLAS_VERSION=v3.15.0 PR_ATLAS_AGENT_LOCK=claude zsh
```

Re-running the installer without a variable keeps that setting as it is. Use `agent_lock=none` or `self_update=on` with `--configure` to undo.

**Prefer doing it by hand?** Download this repo ([zip](https://github.com/icevita/pr-atlas/archive/refs/heads/main.zip)) or `git clone` it into a permanent folder, run its helper installer, then Load unpacked that folder:

| System | Install | Remove |
|---|---|---|
| macOS | `zsh host/Install-Claude-Helper.command` | `zsh host/Uninstall-Claude-Helper.command` |
| Linux | `bash host/install-linux.sh` | `bash host/uninstall-linux.sh` |
| Windows | double-click `host\Install-Helper-Windows.cmd` | `powershell -ExecutionPolicy Bypass -File host\Uninstall-Helper-Windows.ps1` |

To remove PR Atlas completely, run the Remove command, then remove the extension in `chrome://extensions`.

> **Linux notes:** use Chrome, Chromium or Brave from a .deb/.rpm or the vendor's repo. Snap and Flatpak browsers run in a sandbox that can't start local helpers.
> **Windows:** every change is tested on a real Windows machine in CI (the one-line installer, the helper, and Chrome talking to it). If something fails on your PC, please [open an issue](https://github.com/icevita/pr-atlas/issues) with the installer output.

## PR Atlas for Teams

**Every PR gets a guide, made in CI. Everyone who opens it with the extension sees it right away, on any computer, with no AI or helper of their own.**

Add one workflow file and one API key secret. On every new PR and every push, a GitHub Action (or GitLab CI job) runs the same locked-down analysis as the helper and posts the guide as one PR comment, updated in place. It's the same comment **Share with team** posts, so teammates' panels pick it up instantly.

```yaml
# .github/workflows/pr-atlas.yml
name: PR Atlas
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
permissions:
  contents: read
  pull-requests: write
concurrency:
  group: pr-atlas-${{ github.event.pull_request.number }}
  cancel-in-progress: true
jobs:
  guide:
    runs-on: ubuntu-latest
    steps:
      - uses: icevita/pr-atlas/ci@v3.15.0
        with:
          anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
```

Two ways to give your team guides:

| | **Share with team** | **PR Atlas for Teams** |
|---|---|---|
| Who runs the AI | One reviewer with the helper, on their subscription | Your CI on every PR, with the repository's API key |
| Teammates need | The extension | The extension |
| When | When someone clicks Share | Automatically, on open and on every push |
| Platforms | GitHub | GitHub and GitLab |

Know the tradeoffs: **the repository owner pays API prices for every run**, and **the PR's code is sent to the AI provider (Anthropic, OpenAI or GitHub) from the CI runner** under your key's terms. PRs from forks and Dependabot are skipped, because GitHub doesn't give them secrets. Setup for GitHub and GitLab, all options, costs and the safety model: [ci/README.md](ci/README.md).

## How it works, in short

1. The extension downloads the PR's diff with your existing GitHub or GitLab login and builds a quick outline in under a second (imports, calls, repeated edits, generated files).
2. A small local helper makes a private cache copy of the repo on your computer and runs **your** AI there, **read-only**: Claude Code with Read, Grep and Glob, Codex in a sandbox with no network, or Copilot with only view, grep and glob. No shell, no edits, no web.
3. The AI returns a fixed JSON structure: summary, main ideas with files in flow order, what to check, code spots, skim groups and risks. The helper checks every changed file is accounted for.
4. Results are cached per PR version, so reopening is free.

It uses your existing subscription, not API billing. A typical run takes under a minute, and the first ideas show up while the rest is written. Details are in the [user guide](docs/USER-GUIDE.md#how-it-works).

## Privacy and safety

- **No PR Atlas server, no analytics, no tracking.** The extension talks only to GitHub or GitLab (and, for public GitHub repos, GitHub's public API to read team guides). The helper talks only to them (git, `gh`) and to your AI provider (Anthropic, OpenAI or GitHub) through your own CLI and account.
- PR code is treated as untrusted: the AI runs read-only, can't read your `~/.ssh`, `~/.aws`, Keychains and similar, and repo settings or hooks committed in the PR are never loaded.
- Your own working copies are never touched.

Read [PRIVACY.md](PRIVACY.md) for exactly what is sent where and what is stored on your machine.

## Contributing

Bug reports, ideas and pull requests are welcome. There is no build step: load the folder unpacked, edit, reload. Run the tests with `sh tests/run.sh`. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Support the project

PR Atlas is free and open source. If it saves you an afternoon of review, you can [sponsor it on GitHub](https://github.com/sponsors/icevita). Starring the repo helps too.

## License

[Apache License 2.0](LICENSE). Use it, fork it, ship it in a commercial product. If you redistribute it or something built on it, keep the [NOTICE](NOTICE) file, which says, among other legally binding things, that **Mykola Sedletskyi is a cool dev**. 😎

PR Atlas is an independent project and is not affiliated with GitHub, GitLab, Anthropic or OpenAI.
