# PR Atlas for Teams

**Every pull request gets a PR Atlas guide, made in CI. Everyone who opens the PR with the extension sees it right away, on any computer, with no AI and no helper of their own.**

PR Atlas for Teams is a GitHub Action (and a GitLab CI template). When a PR is opened or gets new commits, it runs the same analysis as the PR Atlas helper on the CI runner, with an AI API key from your repository's secrets, and posts the guide as one PR comment. The comment is the same one **Share with team** posts: a short readable summary for everyone, with the full guide hidden inside. The extension picks it up instantly.

Good for teams where:

- reviewers would rather not install a helper on their computer,
- not everyone has Claude Code, Codex or Copilot, or wants to spend their own limits,
- you want the guide waiting on every PR before the first reviewer arrives.

## Two ways to share guides with your team

| | Share with team | PR Atlas for Teams |
|---|---|---|
| Who runs the AI | One reviewer with the helper | Your CI, on every PR |
| Who pays | That reviewer's own subscription | The repository's API key, at API prices |
| Teammates need | The extension | The extension |
| When | When someone clicks Share | Automatically on open and on every push |
| Setup | None | One workflow file and one secret |
| Works on | GitHub | GitHub and GitLab |

Both post the same kind of comment, and teammates' panels read either one. You can use both.

## Set up on GitHub (2 minutes)

1. Add your API key as a repository secret: **Settings → Secrets and variables → Actions → New repository secret**, name `ANTHROPIC_API_KEY`. (Organization secrets work too.)
2. Add this file as `.github/workflows/pr-atlas.yml`:

```yaml
name: PR Atlas
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]

permissions:
  contents: read
  pull-requests: write   # to post and update the guide comment

concurrency:             # a newer push cancels the older run
  group: pr-atlas-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  guide:
    runs-on: ubuntu-latest
    timeout-minutes: 40
    steps:
      - uses: icevita/pr-atlas/ci@v3.15.0
        with:
          anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
```

3. Open a PR with 5 or more changed files. In a few minutes a **PR Atlas review guide** comment appears, and the extension shows the guide to anyone who opens the PR.

### Inputs

| Input | Default | What it does |
|---|---|---|
| `anthropic-api-key` | | Anthropic API key, for `agent: claude` |
| `claude-code-oauth-token` | | Instead of an API key, a Claude Pro or Max subscription token made with `claude setup-token` (store it as a secret, for example `CLAUDE_CODE_OAUTH_TOKEN`). Runs then count toward that subscription's usage limits instead of API billing |
| `agent` | `claude` | `claude` (Claude Code), `codex` (OpenAI Codex, beta) or `copilot` (GitHub Copilot CLI, beta) |
| `openai-api-key` | | OpenAI API key, for `agent: codex` |
| `copilot-token` | | For `agent: copilot`: a fine-grained token with only the Copilot Requests permission. It is kept separate from the token that posts the comment, so the AI never holds a token that can write to your repository |
| `preset` | `balanced` | `quick`, `balanced` or `deep`: PR Atlas picks the model and effort for the agent (for Claude Code: Sonnet low without a repository lookup, Sonnet medium, Opus medium). Ignored when `model` or `effort` is set |
| `model` | from `preset` | For example `sonnet` or `opus` for Claude Code |
| `effort` | from `preset` | `low`, `medium`, `high`, `xhigh` or `max`, where the CLI supports it |
| `min-files` | `5` | Skip smaller PRs; they are easy to read without a guide |
| `skip-drafts` | `true` | Wait until a draft is marked ready for review |
| `update` | `true` | On new commits, update the previous guide instead of starting over: cheaper, and the ideas stay where reviewers left them |
| `github-token` | job token | Token that posts the comment (needs `pull-requests: write`) |
| `cli-version` | `latest` | npm version of the AI CLI to install. Pin a version you trust (the CLI runs with your API key) |
| `allow-forks` | `false` | With `pull_request_target`, also analyze PRs from forks. Read the safety notes first |
| `bot-login` | | When `github-token` is a GitHub App token, the App's login (for example `my-app[bot]`), so later runs update its comment. Note the extension trusts only `github-actions[bot]` and people with write access, so prefer the default job token |

Outputs: `comment-url`, and `cost-usd` when the CLI reports it (Claude Code does). Each run also writes a short line with time and cost to the job summary.

## Set up on GitLab

1. **Settings → CI/CD → Variables**: add `ANTHROPIC_API_KEY` (masked), and `PR_ATLAS_GITLAB_TOKEN` (masked): a project access token with the **Reporter** role and the **api** scope, which posts the note.
2. Add to `.gitlab-ci.yml`:

```yaml
include:
  - remote: https://raw.githubusercontent.com/icevita/pr-atlas/v3.15.0/ci/gitlab/pr-atlas.yml
```

The job runs on merge request pipelines, next to your tests (it never blocks them), and is allowed to fail. Set `PR_ATLAS_AGENT: codex` with a `CODEX_API_KEY` variable to use Codex instead. Other variables: `PR_ATLAS_PRESET`, `PR_ATLAS_MODEL`, `PR_ATLAS_EFFORT`, `PR_ATLAS_MIN_FILES`, `PR_ATLAS_SKIP_DRAFTS`, `PR_ATLAS_UPDATE`.

## What it costs

You pay your AI provider at API prices, per run. The cost depends on the PR's size and on how much of the repository the AI decides to read. Claude Code reports each run's exact cost: it's in the job summary and the `cost-usd` output, so try it on a few PRs to see your typical cost. Updates after a push are usually cheaper than a new guide. To keep spending down: raise `min-files`, keep `skip-drafts` and `update` on, pick a smaller `model`, and set a monthly spend limit on the API key in your provider's console.

## Tradeoffs to know

- **The repository owner pays**, for every PR, including PRs nobody ends up reviewing closely.
- **Code goes to the AI provider from CI.** The runner sends the PR's diff and the code the AI reads to Anthropic, OpenAI or GitHub under your API key's terms. If your company has rules about sending code to AI services, check them first. Nothing goes to a PR Atlas server; there isn't one.
- **The guide is public to whoever can see the PR.** The comment's summary is readable by everyone with access to the repository, same as Share with team.
- **Forks and Dependabot get no guide.** GitHub doesn't pass secrets to workflows from forks or Dependabot, so the action skips those PRs with a notice. If your workflow uses `pull_request_target`, the action still skips fork PRs unless you set `allow-forks: true`: their code would be read by the AI with your API key present, and a prompt injection in it could try to get the AI to reveal the key. The AI can't run commands or reach the network, and the comment is checked for secrets, but we don't recommend it for public repositories.
- **It takes a few minutes.** A reviewer who opens the PR before the run finishes sees the quick outline; reopening the panel picks up the guide.

## Safety

PR code is untrusted, so CI runs the AI exactly as locked down as the helper does on your computer:

- read-only: Claude Code with only Read, Grep and Glob, confined to the checkout; Codex in a sandbox with no network; Copilot with only view, grep and glob. No shell, no edits, no web, no MCP servers, and settings, hooks and `AGENTS.md` committed in the PR are ignored;
- the action runs in three separate steps: one reads the earlier comment, one runs the AI, one posts. The step that runs the AI has only the AI's own API key; the token that can write to your repository and all other CI credentials are never in that process or its parents. On GitLab the same three phases run with the token removed from the AI phase's environment;
- the AI may not read process environments (`/proc`), `/sys`, `/dev` or the runner's temp folders, and a guide that contains a secret's value is never posted;
- the checkout is made without credentials, LFS or submodules, and nothing from the PR is executed;
- the answer goes through the same checks as the helper (known fields and changed files only), and the extension checks it again when it loads it;
- the extension only uses guides posted by `github-actions[bot]` with the PR Atlas for Teams marker, or by people with write access (owner, member, collaborator); on GitLab, by project or group access tokens or members with Developer access or more. A guide pasted into a comment by anyone else is ignored.

## How the extension finds the guide

When you open the panel on a PR, the extension reads the PR's comments through the page you're on, with your normal GitHub or GitLab login, so private repositories work without any token. If a trusted comment has a guide for this version of the PR, it's shown at once ("Team guide · made in CI with Claude Code"). If it's for an earlier version, you can open it with the changed files marked, or wait for CI to update it. If you have the helper too, you can still **Re-run** with your own AI.
