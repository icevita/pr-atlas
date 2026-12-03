<p align="center">
  <img src="icons/128.png" width="80" alt="PR Atlas logo">
</p>

<h1 align="center">PR Atlas</h1>

<p align="center">
  <b>AI writes the code. You still have to understand it.</b><br>
  A Chrome extension that shows the main ideas of any GitHub pull request first, then the files to read in the order the code runs. Powered by <i>your own</i> local Claude Code.
</p>

<p align="center">
  <a href="https://icevita.github.io/pr-atlas/">Website</a> ·
  <a href="#install">Install</a> ·
  <a href="docs/USER-GUIDE.md">User guide</a> ·
  <a href="PRIVACY.md">Privacy</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <img src="docs/img/demo.gif" alt="Real run of PR Atlas on facebook/react #18000: main ideas, files in flow order, GitHub scrolling to each spot, full screen" width="900"><br>
  <i>A real run on <a href="https://github.com/facebook/react/pull/18000">facebook/react #18000</a> (24 files): 3 main ideas in about 80 seconds.</i>
</p>

## Why

AI made code cheap. Understanding it didn't get any cheaper.

Agents and copilots now produce pull requests faster than people can read them. Teams with high AI adoption see [154% bigger PRs and 91% longer reviews](https://www.faros.ai/blog/ai-productivity-paradox-report-2025), while a person can only review about [200 to 400 lines well in one sitting](https://smartbear.com/learn/code-review/best-practices-for-peer-code-review/). And GitHub still shows every PR as a flat list of files, A to Z, top to bottom. You open the first file, it makes no sense yet, and twenty minutes later you still don't know where the change starts.

PR Atlas reads the PR first and answers three questions:

1. **What is this PR really doing?** A short summary, split into 1 to 7 main ideas.
2. **Where do I start, and where do I go next?** For each idea, the files in the order the code runs, with the exact lines to look at and what to check.
3. **What can I skip?** Renames, repeated edits, generated files and lockfiles go into a short Skim list you can tick off in one click.

**For solo builders and vibe coders:** your agent just changed 80 files. See what it actually did in three ideas before you merge.
**For teams shipping to production:** reviewers start at the entry point instead of file one, and the guide can be shared on the PR so every reviewer gets it for free.

**It's not another AI reviewer bot.** It never comments, approves or decides for you. You still review in GitHub; PR Atlas just gets you to real understanding faster, so the person who clicks Approve knows what's in it.

## Highlights

| | |
|---|---|
| <img src="docs/img/panel-overview.png" width="300" alt="The plan: summary, risks, main ideas, skim groups"> | **The plan in one screen.** What the PR does, the one or two risks worth watching, how many files to read closely and how many to skim. One button (or `Space`) starts or continues. |
| <img src="docs/img/panel-idea.png" width="300" alt="One idea with its files in flow order"> | **One idea at a time.** Each file says what it does for this idea, what to check (copy it as a review comment), and which lines matter. Click a spot and GitHub's diff jumps there. |
| <img src="docs/img/panel-follow.png" width="300" alt="The panel follows the GitHub page"> | **It follows GitHub.** Scroll the diff and the panel keeps up. Ticking a file in PR Atlas ticks GitHub's own "Viewed" checkbox, and the other way round. |

<p align="center">
  <img src="docs/img/full-screen.png" alt="Full screen view with inline code and a map" width="900"><br>
  <i>Full screen: ideas on the left, every code spot inline in the middle, a map of what calls what on the right.</i>
</p>

More: progress saved per PR version, new commits never trigger a silent re-run (you get a cheap **Update** instead), **Share with team** posts the guide as a PR comment so teammates load it instantly for free, plus data-flow and sequence diagrams on demand. See the [user guide](docs/USER-GUIDE.md) for everything.

## Install

**Requirements:** Chrome 116+ (or Brave, Edge, Arc, Vivaldi) on **macOS**, and [Claude Code](https://claude.com/claude-code) installed and signed in (run `claude` once in Terminal). The [GitHub CLI](https://cli.github.com) `gh` is optional but recommended for private repos.

> **Two parts:** the Chrome extension, and a small **Mac helper** that connects it to your Claude Code. Chrome doesn't let extensions install apps, so the helper is always installed separately, once, with one Terminal command. A Chrome Web Store version is on the way; with it you'll add the extension in one click and still run the helper command once.

### Option A: one command (about 1 minute)

```bash
curl -fsSL https://raw.githubusercontent.com/icevita/pr-atlas/main/install.sh | zsh
```

This downloads PR Atlas to `~/PR-Atlas`, connects it to Claude Code, and opens `chrome://extensions`. Then:

1. Switch on **Developer mode** (top right).
2. Click **Load unpacked** and choose the `~/PR-Atlas` folder (press `⌘⇧G` in the file picker and paste `~/PR-Atlas`).

Run the same command again any time to update.

### Option B: by hand

1. Download this repo ([zip](https://github.com/icevita/pr-atlas/archive/refs/heads/main.zip)) or `git clone` it, and put the folder somewhere permanent.
2. In Terminal: `zsh /path/to/pr-atlas/Install.command` (or double-click `Install.command`; if macOS blocks it, right-click it and choose **Open**).
3. Open `chrome://extensions`, switch on **Developer mode**, click **Load unpacked** and pick the folder.

Then open any pull request on github.com and press **⌥⇧A** (or click the PR Atlas icon).

**Installed from the Chrome Web Store?** Just run the Option A command once for the Mac helper and skip the Load unpacked steps.

To remove the Claude connection, run `host/Uninstall-Claude-Helper.command`, then remove the extension in `chrome://extensions`.

> **Not on a Mac?** The extension itself works in any Chromium browser and shows a quick outline of the PR without AI. The Claude helper is macOS-only for now. Linux and Windows installers are a great first contribution.

## How it works, in short

1. The extension downloads the PR's diff with your existing GitHub login and builds a quick outline in under a second (imports, calls, repeated edits, generated files).
2. A small local helper makes a private cache copy of the repo on your Mac and runs **your** Claude Code there with **read-only** tools (Read, Grep, Glob; no shell, no edits, no web).
3. Claude returns a fixed JSON structure: summary, main ideas with files in flow order, what to check, code spots, skim groups and risks. The helper checks every changed file is accounted for.
4. Results are cached per PR version, so reopening is free.

It uses your Claude subscription, not API billing. A typical run takes 1 to 5 minutes. Details are in the [user guide](docs/USER-GUIDE.md#how-it-works).

## Privacy and safety

- **No PR Atlas server, no analytics, no tracking.** The extension talks only to github.com. The helper talks only to GitHub (git, `gh`) and to Anthropic through your own Claude Code.
- PR code is treated as untrusted: Claude runs read-only, can't read your `~/.ssh`, `~/.aws`, Keychains and similar, and repo settings or hooks committed in the PR are never loaded.
- Your own working copies are never touched.

Read [PRIVACY.md](PRIVACY.md) for exactly what is sent where and what is stored on your machine.

## Contributing

Bug reports, ideas and pull requests are welcome. There is no build step: load the folder unpacked, edit, reload. Run the tests with `sh tests/run.sh`. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Support the project

PR Atlas is free and open source. If it saves you an afternoon of review, you can [sponsor it on GitHub](https://github.com/sponsors/icevita). Starring the repo helps too.

## License

[Apache License 2.0](LICENSE). Use it, fork it, ship it in a commercial product. If you redistribute it or something built on it, keep the [NOTICE](NOTICE) file, which says, among other legally binding things, that **Mykola Sedletskyi is a cool dev**. 😎

PR Atlas is an independent project and is not affiliated with GitHub or Anthropic.
