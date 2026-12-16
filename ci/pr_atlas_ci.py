#!/usr/bin/env python3
"""PR Atlas for Teams: make the PR Atlas guide in CI and post it on the pull request / merge request.

Runs in a GitHub Actions job (see ci/action.yml) or a GitLab CI job (see ci/gitlab/pr-atlas.yml). It:
  * diffs the PR head against its base in the job's checkout,
  * builds the same outline the extension builds (node ci/payload.js, the extension's own analyzer),
  * runs Claude Code, Codex or Copilot CLI headless and read-only on the checkout, with the same prompt,
    sandbox flags and answer checks as the Mac helper (host/pr_atlas_host.py),
  * posts the guide as ONE comment in the "Share with team" format, updated in place on new commits.

Everyone who opens the PR with the extension gets the interactive guide from that comment, with no AI or
helper on their own computer. The repository's API key pays for the runs; the code is sent to the AI provider
from the CI runner.

Python 3.8+ standard library only. Environment (set by the action / template):
  PR_ATLAS_AGENT        claude | codex | copilot (default claude)
  PR_ATLAS_PRESET       quick | balanced | deep (default balanced; ignored when PR_ATLAS_MODEL or PR_ATLAS_EFFORT is set)
  PR_ATLAS_MODEL        optional model name;  PR_ATLAS_EFFORT  optional low|medium|high|xhigh|max
  PR_ATLAS_MIN_FILES    skip PRs with fewer changed files (default 5)
  PR_ATLAS_SKIP_DRAFTS  true|false (default true)
  PR_ATLAS_UPDATE       true|false: on new commits, update the previous guide instead of starting over (default true)
  PR_ATLAS_WORKSPACE    the checkout of the PR head (default: GITHUB_WORKSPACE / CI_PROJECT_DIR / cwd)
  PR_ATLAS_DRY_RUN      write the comment to PR_ATLAS_OUT (or stdout) instead of posting it
  GitHub: GITHUB_TOKEN (pull-requests: write), GITHUB_EVENT_PATH, GITHUB_REPOSITORY, GITHUB_API_URL
  GitLab: PR_ATLAS_GITLAB_TOKEN (project access token, Reporter, api scope), CI_* merge request variables
  AI keys: ANTHROPIC_API_KEY (or Bedrock / Vertex settings), CODEX_API_KEY / OPENAI_API_KEY, COPILOT_GITHUB_TOKEN
"""
import base64
import gzip
import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CI_MARK = "<!-- pr-atlas-ci:v1 -->"
GITHUB_LIMIT = 65000
GITLAB_LIMIT = 900000
SECRETISH = re.compile(r"TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|PRIVATE|_KEY$|^KEY|API_KEY|AUTH", re.I)
KEYS = {
    "claude": ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_OAUTH_TOKEN"),
    "codex": ("CODEX_API_KEY", "OPENAI_API_KEY"),
    "copilot": ("COPILOT_GITHUB_TOKEN",),
}


def say(*parts):
    print("[PR Atlas]", *parts, flush=True)


def notice(text):
    say(text)
    if os.environ.get("GITHUB_ACTIONS") == "true":
        print("::notice title=PR Atlas for Teams::" + text.replace("\n", " "), flush=True)


def flag(name, default):
    v = os.environ.get(name)
    return default if v is None or v.strip() == "" else v.strip().lower() in ("1", "true", "yes", "on")


def load_host():
    spec = importlib.util.spec_from_file_location("pr_atlas_host", str(ROOT / "host" / "pr_atlas_host.py"))
    h = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(h)
    tmp = Path(tempfile.mkdtemp(prefix="pr-atlas-ci-"))
    h.CACHE = tmp / "cache"
    h.LOG = h.CACHE / "host.log"
    h.CONFIG = tmp / "config.json"
    # CI pays with an API key from the repository's secrets: never strip it (the Mac helper prefers subscriptions)
    cfg = {"use_subscription": False, "tighten": flag("PR_ATLAS_TIGHTEN", True)}
    h.load_config = lambda: dict(cfg)
    base_env = h.env_for_tools

    def env_for_tools():
        # The AI reads code written by anyone who can open a PR. Give its process only its own key: never the
        # token that posts the comment, nor CI credentials, so a prompt injection has nothing else to leak.
        agent = (os.environ.get("PR_ATLAS_AGENT") or "claude").strip().lower()
        keep = set(KEYS.get(agent, ()))
        env = base_env()
        for k in list(env):
            if k not in keep and (SECRETISH.search(k) or k.startswith(("ACTIONS_", "CI_JOB_", "PR_ATLAS_GIT"))):
                env.pop(k, None)
        return env
    h.env_for_tools = env_for_tools
    # nor read the runner's own folders (step scripts, event payload, our state files)
    ws = os.environ.get("PR_ATLAS_WORKSPACE") or os.environ.get("GITHUB_WORKSPACE") or os.environ.get("CI_PROJECT_DIR")
    deny = [os.environ.get(k) for k in ("RUNNER_TEMP", "PR_ATLAS_STATE", "GITHUB_ACTION_PATH")] + [str(Path(tempfile.gettempdir()) / "pr-atlas-state")]
    deny += [str(Path(ws) / ".git")] if ws else []  # GitLab runners keep the job token in .git/config
    h.EXTRA_DENY = tuple(h.claude_abs(d) + "/**" for d in deny if d)
    last = {"t": None}

    def progress(job, text):
        if text and text != last["t"]:
            last["t"] = text
            say(text)
    h.progress = progress
    return h


# ---------------------------------------------------------------- HTTP
def api(method, url, token, body=None, auth="bearer", accept="application/json"):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Accept", accept)
    req.add_header("User-Agent", "pr-atlas-ci")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    if token:
        if auth == "gitlab":
            req.add_header("PRIVATE-TOKEN", token)
        else:
            req.add_header("Authorization", "Bearer " + token)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read().decode()
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")[:300]
        raise RuntimeError("%s %s answered %d: %s" % (method, url.split("?")[0], e.code, detail))
    return json.loads(raw) if raw.strip() and accept == "application/json" else raw


class GitHubSite:
    kind = "github"

    def __init__(self):
        ev = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
        pr = ev.get("pull_request") or {}
        if not pr:
            raise SystemExit(notice("Not a pull request event: nothing to do.") or 0)
        self.api = os.environ.get("GITHUB_API_URL", "https://api.github.com").rstrip("/")
        self.server = os.environ.get("GITHUB_SERVER_URL", "https://github.com").rstrip("/")
        self.repo_full = os.environ["GITHUB_REPOSITORY"]
        self.owner, self.repo = self.repo_full.split("/", 1)
        self.number = int(pr["number"])
        self.base, self.head = pr["base"]["sha"], pr["head"]["sha"]
        self.title, self.body, self.draft = pr.get("title") or "", pr.get("body") or "", bool(pr.get("draft"))
        self.fork = ((pr.get("head") or {}).get("repo") or {}).get("full_name") not in (None, self.repo_full)
        self.token = os.environ.get("PR_ATLAS_GITHUB_TOKEN") or os.environ.get("GITHUB_TOKEN") or ""
        self.url = "%s/%s/pull/%d" % (self.server, self.repo_full, self.number)
        self.limit = GITHUB_LIMIT

    def pr_info(self):
        return {"kind": "github", "host": "github.com", "owner": self.owner, "repo": self.repo, "number": self.number,
                "url": self.url, "title": self.title, "body": self.body}

    def comments(self):
        out = []
        for page in range(1, 31):
            batch = api("GET", "%s/repos/%s/issues/%d/comments?per_page=100&page=%d" % (self.api, self.repo_full, self.number, page), self.token) or []
            out += [{"id": c["id"], "body": c.get("body") or "", "login": (c.get("user") or {}).get("login"), "url": c.get("html_url")} for c in batch]
            if len(batch) < 100:
                break
        return out

    def me(self):
        """Who posts: github-actions[bot] with the job's GITHUB_TOKEN, the token's user with a personal token."""
        if not hasattr(self, "_me"):
            self._me = os.environ.get("PR_ATLAS_BOT_LOGIN") or ""
            if not self._me:
                try:
                    self._me = (api("GET", self.api + "/user", self.token) or {}).get("login") or ""
                except RuntimeError:
                    pass
            self._me = self._me or "github-actions[bot]"
        return self._me

    def ours(self, c):
        # only our own earlier comment is updated or read back: anyone can paste the marker into a comment
        return CI_MARK in c["body"] and c.get("login") == self.me()

    def post(self, body, existing):
        if existing:
            try:
                r = api("PATCH", "%s/repos/%s/issues/comments/%d" % (self.api, self.repo_full, existing["id"]), self.token, {"body": body})
                return r.get("html_url"), True
            except RuntimeError as e:
                say("Could not update the earlier comment (%s); posting a new one." % e)
        r = api("POST", "%s/repos/%s/issues/%d/comments" % (self.api, self.repo_full, self.number), self.token, {"body": body})
        return r.get("html_url"), False


class GitLabSite:
    kind = "gitlab"

    def __init__(self):
        e = os.environ
        self.api = e["CI_API_V4_URL"].rstrip("/")
        self.project_id = e["CI_PROJECT_ID"]
        self.project = e["CI_PROJECT_PATH"]
        self.host = urllib.parse.urlparse(e.get("CI_SERVER_URL", "https://gitlab.com")).netloc
        self.number = int(e["CI_MERGE_REQUEST_IID"])
        self.base = e.get("CI_MERGE_REQUEST_DIFF_BASE_SHA") or e.get("CI_MERGE_REQUEST_TARGET_BRANCH_SHA")
        self.head = e.get("CI_MERGE_REQUEST_SOURCE_BRANCH_SHA") or e["CI_COMMIT_SHA"]
        self.title = e.get("CI_MERGE_REQUEST_TITLE", "")
        self.body = e.get("CI_MERGE_REQUEST_DESCRIPTION", "")
        self.draft = self.title.lower().startswith(("draft:", "[draft]", "(draft)")) or e.get("CI_MERGE_REQUEST_DRAFT") == "true"
        self.fork = e.get("CI_MERGE_REQUEST_SOURCE_PROJECT_ID") not in (None, "", self.project_id)
        self.token = e.get("PR_ATLAS_GITLAB_TOKEN") or ""
        self.url = "%s/%s/-/merge_requests/%d" % (e.get("CI_SERVER_URL", "https://gitlab.com").rstrip("/"), self.project, self.number)
        self.limit = GITLAB_LIMIT
        self.me = None

    def pr_info(self):
        owner, _, repo = self.project.rpartition("/")
        return {"kind": "gitlab", "host": self.host, "owner": owner, "repo": repo, "number": self.number,
                "url": self.url, "title": self.title, "body": self.body}

    def _base(self):
        return "%s/projects/%s/merge_requests/%d" % (self.api, self.project_id, self.number)

    def comments(self):
        if not self.token:
            raise RuntimeError("Set the PR_ATLAS_GITLAB_TOKEN CI/CD variable (a project access token with the api scope, Reporter role).")
        if self.me is None:
            self.me = (api("GET", self.api + "/user", self.token, auth="gitlab") or {}).get("username")
        out = []
        for page in range(1, 31):
            batch = api("GET", self._base() + "/notes?per_page=100&sort=asc&page=%d" % page, self.token, auth="gitlab") or []
            out += [{"id": n["id"], "body": n.get("body") or "", "login": (n.get("author") or {}).get("username"),
                     "url": self.url + "#note_%s" % n["id"]} for n in batch if not n.get("system")]
            if len(batch) < 100:
                break
        return out

    def ours(self, c):
        return CI_MARK in c["body"] and c.get("login") == self.me

    def post(self, body, existing):
        if existing:
            try:
                api("PUT", self._base() + "/notes/%d" % existing["id"], self.token, {"body": body}, auth="gitlab")
                return existing["url"], True
            except RuntimeError as e:
                say("Could not update the earlier note (%s); posting a new one." % e)
        r = api("POST", self._base() + "/notes", self.token, {"body": body}, auth="gitlab")
        return self.url + "#note_%s" % r.get("id"), False


def detect():
    if os.environ.get("GITHUB_EVENT_PATH") and os.environ.get("GITHUB_REPOSITORY"):
        return GitHubSite()
    if os.environ.get("CI_MERGE_REQUEST_IID"):
        return GitLabSite()
    raise SystemExit("PR Atlas for Teams runs in a GitHub Actions pull_request job or a GitLab merge request pipeline.")


# ---------------------------------------------------------------- diff and outline
def git(ws, *args, check=True):
    p = subprocess.run(["git", "-C", str(ws)] + list(args), stdin=subprocess.DEVNULL, capture_output=True, text=True,
                       env=dict(os.environ, GIT_TERMINAL_PROMPT="0", GIT_LFS_SKIP_SMUDGE="1"))
    if check and p.returncode != 0:
        raise RuntimeError("git %s: %s" % (args[0], (p.stderr or p.stdout).strip()[-400:]))
    return p.stdout


def pr_diff(ws, base, head):
    """The PR as reviewers see it: head against the merge base with its base branch, like GitHub's and GitLab's .diff."""
    rng = "%s...%s" % (base, head)
    args = ["-c", "core.quotepath=false", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "-M", rng]
    try:
        return git(ws, *args)
    except RuntimeError:
        say("Fetching the base and head commits…")
        git(ws, "fetch", "--no-tags", "--quiet", "origin", base, head, check=False)
        git(ws, "fetch", "--no-tags", "--quiet", "--deepen=500", "origin", check=False)
        return git(ws, *args)


def outline(diff_text):
    with tempfile.NamedTemporaryFile("w", suffix=".diff", delete=False) as fh:
        fh.write(diff_text)
    try:
        p = subprocess.run(["node", str(HERE / "payload.js"), fh.name], capture_output=True, text=True, timeout=600)
    finally:
        os.unlink(fh.name)
    if p.returncode != 0:
        raise RuntimeError("Could not outline the diff: " + p.stderr.strip()[-400:])
    return json.loads(p.stdout)


def changes(old_fps, fps):
    changed = [p for p in fps if p in old_fps and old_fps[p] != fps[p]]
    added = [p for p in fps if p not in old_fps]
    removed = [p for p in old_fps if p not in fps]
    return changed, added, removed


# ---------------------------------------------------------------- main
def output(name, value):
    path = os.environ.get("GITHUB_OUTPUT")
    if path:
        with open(path, "a") as fh:
            fh.write("%s=%s\n" % (name, str(value).replace("\n", " ")))


def summary(lines):
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a") as fh:
            fh.write("\n".join(lines) + "\n")


def prepare(site):
    """Phase 1 (has the code host token, no AI): our earlier guide comment, if any."""
    try:
        mine = [c for c in site.comments() if site.ours(c)]
    except RuntimeError as e:
        if not flag("PR_ATLAS_DRY_RUN", False):
            raise
        say("Could not read the PR's comments (%s)." % e)
        mine = []
    return {"existing": mine[0] if mine else None}


def analyze(site, state, h):
    """Phase 2 (has the AI key, never the code host token): the guide comment to post, or why not."""
    agent = (os.environ.get("PR_ATLAS_AGENT") or "claude").strip().lower()
    if agent not in h.AGENTS:
        raise RuntimeError("Unknown agent %r: use claude, codex or copilot." % agent)
    skip = lambda why: (notice(why), {"action": "skip"})[1]
    for k in KEYS[agent]:  # secrets pasted with a trailing newline or spaces are rejected by the providers
        if os.environ.get(k) and os.environ[k] != os.environ[k].strip():
            os.environ[k] = os.environ[k].strip()
            say("Removed spaces or a newline around %s." % k)
    key = os.environ.get("ANTHROPIC_API_KEY") or ""
    if agent == "claude" and key:  # the key's kind and length (never the key) to help when the provider rejects it
        say("Using an Anthropic key of kind %s, %d characters." % (key.split("-")[2] if key.startswith("sk-ant-") and key.count("-") >= 3 else "unknown", len(key)))
    if agent == "claude" and (os.environ.get("ANTHROPIC_API_KEY") or "").startswith("sk-ant-oat"):
        # a subscription token pasted as the API key: Claude Code takes it under its own name
        os.environ["CLAUDE_CODE_OAUTH_TOKEN"] = os.environ.pop("ANTHROPIC_API_KEY")
        say("The key is a Claude subscription token (sk-ant-oat…): using it as CLAUDE_CODE_OAUTH_TOKEN.")
    if not any(os.environ.get(k) for k in KEYS[agent]):
        why = " Secrets are not passed to workflows from forks or Dependabot." if site.fork else ""
        return skip("No API key for %s, so no guide for this PR.%s Add it as a repository secret (see the PR Atlas for Teams docs)." % (h.AGENT_NAMES[agent], why))
    if site.draft and flag("PR_ATLAS_SKIP_DRAFTS", True):
        return skip("Draft PR: the guide is made when it is marked ready for review.")
    ws = Path(os.environ.get("PR_ATLAS_WORKSPACE") or os.environ.get("GITHUB_WORKSPACE") or os.environ.get("CI_PROJECT_DIR") or ".").resolve()
    head_now = git(ws, "rev-parse", "HEAD", check=False).strip()
    if head_now and head_now != site.head:
        say("Checking out the PR head %s (the job had %s)." % (site.head[:7], head_now[:7]))
        git(ws, "-c", "advice.detachedHead=false", "checkout", "--quiet", "--detach", site.head)

    diff = pr_diff(ws, site.base, site.head)
    if not diff.strip():
        return skip("The PR has no changes to analyze.")
    if len(diff) > 6_000_000:
        diff = diff[:6_000_000]
    o = outline(diff)
    nfiles = len(o["files"])
    try:
        min_files = int(os.environ.get("PR_ATLAS_MIN_FILES") or 5)
    except ValueError:
        raise RuntimeError("min-files must be a number.")
    if nfiles < min_files:
        return skip("%d changed file%s: below the %d-file minimum (min-files), no guide needed." % (nfiles, "" if nfiles == 1 else "s", min_files))

    existing, prev = state.get("existing"), None
    if existing:
        try:
            prev = h.read_body(existing["body"])
        except Exception as e:
            say("The earlier guide comment is unreadable (%s); starting over." % e)
    kind, extra = "atlas", {}
    if prev and prev.get("atlas"):
        changed, added, removed = changes(prev.get("fps") or {}, o["fps"])
        if prev.get("diffKey") == o["key"] or (prev.get("fps") and not (changed or added or removed)):
            notice("The guide on the PR is already for this version (%s)." % site.head[:7])
            return {"action": "skip", "url": existing.get("url") or ""}
        n = len(changed) + len(added) + len(removed)
        if flag("PR_ATLAS_UPDATE", True) and prev.get("fps") and n <= max(8, nfiles // 2):
            kind = "update"
            extra = {"prev": prev["atlas"], "prevKey": prev.get("diffKey"), "changed": changed, "added": added, "removed": removed}
            say("New commits changed %d file%s: updating the guide instead of starting over." % (n, "" if n == 1 else "s"))

    model = (os.environ.get("PR_ATLAS_MODEL") or "").strip() or None
    effort = (os.environ.get("PR_ATLAS_EFFORT") or "").strip() or None
    preset = (os.environ.get("PR_ATLAS_PRESET") or "").strip().lower()
    preset = "custom" if model or effort else preset if preset in h.PRESET_NAMES else "balanced"
    payload = {"pr": site.pr_info(), "diff": diff, "files": o["files"], "groups": o["groups"], "digest": o["digest"],
               "agent": agent, "model": model, "effort": effort, "preset": preset}
    payload.update(extra)
    h.prepare_checkout = lambda pr, job, env: (str(ws), site.head)  # the job's own checkout, already at the PR head
    say("%s is reading %d files (%s)…" % (h.AGENT_NAMES[agent], nfiles, "update" if kind == "update" else "new guide"))
    t0 = time.time()
    data = h.run_agent(kind, payload, None)
    secs = int(time.time() - t0)
    usage = (data.get("_meta") or {}).get("usage") or {}
    data["_meta"] = dict(data.get("_meta") or {}, seconds=secs, agent=agent, ci=True)
    ci = {"agent": h.AGENT_NAMES[agent], "model": usage.get("model") or model or "", "kind": kind}
    body = h.share_body({"atlas": data, "diffKey": o["key"], "fps": o["fps"], "files": o["files"], "groups": o["groups"]}, ci=ci, limit=site.limit)
    no_secrets(json.dumps(data, ensure_ascii=False) + body)
    cost = usage.get("usd")
    return {"action": "post", "body": body, "kind": kind, "secs": secs, "agent": h.AGENT_NAMES[agent],
            "cost": cost if isinstance(cost, (int, float)) else None, "head": site.head}


def no_secrets(text):
    """Last line of defence: a guide that quotes a secret of this process is never posted. Run in the AI phase
    (its key) and again in the post phase (the code host token, which the AI phase never had)."""
    for k, v in os.environ.items():
        if SECRETISH.search(k) and len(v or "") >= 12 and v in text:
            raise RuntimeError("The guide contained the value of %s, so it was not posted. The PR may contain a prompt injection." % k)


def publish(site, state, result):
    """Phase 3 (has the code host token, no AI): post or update the comment."""
    if result.get("action") != "post":
        output("comment-url", result.get("url") or "")
        return 0
    body = result["body"]
    if not body.startswith("<!-- pr-atlas:v1 -->") or CI_MARK not in body or len(body) > site.limit:
        raise RuntimeError("The guide comment is malformed; not posting it.")
    try:
        m = re.search(r"<!-- pr-atlas-data:v1\r?\n([A-Za-z0-9+/=\r\n]+?)\r?\n-->", body)
        decoded = gzip.decompress(base64.b64decode(re.sub(r"\s+", "", m.group(1)))).decode() if m else ""
    except Exception:
        raise RuntimeError("The guide comment is malformed; not posting it.")
    no_secrets(body + decoded)
    if flag("PR_ATLAS_DRY_RUN", False):
        out = os.environ.get("PR_ATLAS_OUT")
        if out:
            Path(out).write_text(body)
            say("Dry run: comment written to", out)
        else:
            print(body)
        return 0
    url, updated = site.post(body, state.get("existing"))
    say(("Updated the guide comment: " if updated else "Posted the guide: ") + str(url))
    output("comment-url", url or "")
    output("cost-usd", "" if result.get("cost") is None else result["cost"])
    cost = result.get("cost")
    if isinstance(cost, (int, float)):
        say("AI cost for this run: about $%.2f" % cost)
    summary(["### PR Atlas for Teams", "",
             "%s the guide for %s with %s in %ds%s." % ("Updated" if result.get("kind") == "update" else "Made", str(result.get("head"))[:7], result.get("agent"),
                                                      result.get("secs") or 0, (" · about $%.2f" % cost) if isinstance(cost, (int, float)) else ""),
             "", "[Open the comment](%s)" % url if url else ""])
    return 0


def guard_forks(site):
    """pull_request_target runs with secrets on code from forks: only when the repository opts in."""
    if os.environ.get("GITHUB_EVENT_NAME") == "pull_request_target" and site.fork and not flag("PR_ATLAS_ALLOW_FORKS", False):
        notice("This PR comes from a fork and the workflow uses pull_request_target, so its code would be read with your secrets. "
               "Skipping. Set allow-forks: true to allow it (read the safety notes first).")
        return False
    return True


def run(site=None, host=None):
    """All three phases in one process (GitLab, local runs, tests). The GitHub Action runs them as separate steps,
    so the process that runs the AI never holds the token that posts the comment."""
    h = host or load_host()
    site = site or detect()
    if not guard_forks(site):
        return 0
    state = prepare(site) if (site.token or not flag("PR_ATLAS_DRY_RUN", False)) else {"existing": None}
    return publish(site, state, analyze(site, state, h))


def main():
    phase = (os.environ.get("PR_ATLAS_PHASE") or "all").strip().lower()
    if phase == "all":
        return run()
    folder = Path(os.environ.get("PR_ATLAS_STATE") or os.environ.get("RUNNER_TEMP") or tempfile.gettempdir()) / "pr-atlas-state"
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    site = detect()
    if phase == "prepare":
        ok = guard_forks(site)
        (folder / "state.json").write_text(json.dumps(prepare(site) if ok else {"stop": True}))
        return 0
    state = json.loads((folder / "state.json").read_text())
    if state.get("stop"):
        return 0
    if phase == "analyze":
        (folder / "result.json").write_text(json.dumps(analyze(site, state, load_host())))
        return 0
    if phase == "post":
        return publish(site, state, json.loads((folder / "result.json").read_text()))
    raise RuntimeError("Unknown phase %r." % phase)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except RuntimeError as e:
        print("::error title=PR Atlas for Teams::" + str(e).replace("\n", " ") if os.environ.get("GITHUB_ACTIONS") == "true" else "[PR Atlas] " + str(e), flush=True)
        sys.exit(1)
