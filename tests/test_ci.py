"""Tests for ci/pr_atlas_ci.py (PR Atlas for Teams). Run: python3 -I -B tests/test_ci.py
A real git repository and node are used; the AI is a stub `claude` script and the code host is a fake."""
import importlib.util, json, os, stat, subprocess, sys, tempfile, time, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CI = ROOT / "ci" / "pr_atlas_ci.py"

FAKE_CLAUDE = r'''#!/usr/bin/env python3
import json, os, re, sys
log = os.environ["FAKE_LOG"]
if "--help" in sys.argv:
    print("--restricted --setting-sources --settings --tools --strict-mcp-config --no-session-persistence --add-dir --effort"); sys.exit(0)
prompt = sys.stdin.read()
with open(log, "a") as fh:
    fh.write(json.dumps({"argv": sys.argv[1:], "update": "UPDATE the guide" in prompt,
                         "env": sorted(k for k in os.environ if re.search("TOKEN|KEY", k)), "cwd": os.getcwd()}) + "\n")
paths = re.findall(r"(?m)^#\d+\s+(\S+)", prompt)
atlas = {"summary": os.environ.get("FAKE_SUMMARY", "Adds a feature."), "ideas": [{"id": "i1", "title": "The feature", "what": "What it does",
         "files": [{"path": p, "summary": "s", "check": "c", "spots": [{"line": 1, "end": 2, "note": "n"}]} for p in paths[:3]],
         "also": paths[3:5]}], "skim": [], "edges": [], "risks": []}
print(json.dumps({"type": "system", "subtype": "init", "model": "fake"}))
print(json.dumps({"type": "result", "subtype": "success", "result": json.dumps(atlas), "total_cost_usd": 0.12, "num_turns": 3, "usage": {}}))
'''


def sh(cwd, *args):
    return subprocess.run(list(args), cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


class FakeSite:
    kind = "github"
    fork = False
    draft = False
    limit = 65000
    token = "t"
    url = "https://github.com/o/r/pull/7"

    def __init__(self, base, head):
        self.base, self.head, self.number = base, head, 7
        self.posted = []
        self.items = []

    def pr_info(self):
        return {"kind": "github", "host": "github.com", "owner": "o", "repo": "r", "number": 7, "url": self.url, "title": "T", "body": ""}

    def comments(self):
        return list(self.items)

    def ours(self, c):
        return "<!-- pr-atlas-ci:v1 -->" in c["body"] and c["login"] == "github-actions[bot]"

    def post(self, body, existing):
        self.posted.append((body, existing))
        if existing:
            existing["body"] = body
        else:
            self.items.append({"id": 1, "body": body, "login": "github-actions[bot]", "url": self.url + "#c1"})
        return self.url + "#c1", bool(existing)


class CITest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.repo = self.tmp / "repo"
        self.repo.mkdir()
        r = str(self.repo)
        sh(r, "git", "init", "-q", "-b", "main")
        sh(r, "git", "config", "user.email", "t@t"); sh(r, "git", "config", "user.name", "t")
        (self.repo / "README.md").write_text("hi\n")
        sh(r, "git", "add", "."); sh(r, "git", "commit", "-qm", "base")
        self.base = sh(r, "git", "rev-parse", "HEAD")
        sh(r, "git", "checkout", "-qb", "feature")
        for i in range(6):
            (self.repo / ("src/f%d.js" % i)).parent.mkdir(exist_ok=True)
            (self.repo / ("src/f%d.js" % i)).write_text("export function f%d() { return %d }\n" % (i, i))
        sh(r, "git", "add", "."); sh(r, "git", "commit", "-qm", "feature")
        self.head = sh(r, "git", "rev-parse", "HEAD")
        bin_ = self.tmp / "bin"; bin_.mkdir()
        fc = bin_ / "claude"; fc.write_text(FAKE_CLAUDE); fc.chmod(fc.stat().st_mode | stat.S_IEXEC)
        self.log = self.tmp / "log.jsonl"
        self.env = {"PATH": str(bin_) + os.pathsep + os.environ["PATH"], "FAKE_LOG": str(self.log), "ANTHROPIC_API_KEY": "sk-ant-test-0000000000",
                    "GITHUB_TOKEN": "ghs_secret_should_not_reach_ai", "PR_ATLAS_GITHUB_TOKEN": "ghs_secret_should_not_reach_ai",
                    "PR_ATLAS_WORKSPACE": r, "PR_ATLAS_TIGHTEN": "false", "HOME": str(self.tmp)}
        self.old = dict(os.environ)
        os.environ.update(self.env)
        for k in ("GITHUB_ACTIONS", "GITHUB_OUTPUT", "GITHUB_STEP_SUMMARY", "PR_ATLAS_DRY_RUN", "PR_ATLAS_MIN_FILES"):
            os.environ.pop(k, None)
        spec = importlib.util.spec_from_file_location("pa_ci_%d" % time.time_ns(), str(CI))
        self.ci = importlib.util.module_from_spec(spec); spec.loader.exec_module(self.ci)

    def tearDown(self):
        os.environ.clear(); os.environ.update(self.old)

    def runs(self):
        return [json.loads(l) for l in self.log.read_text().splitlines() if '"argv"' in l and "--help" not in l] if self.log.exists() else []

    def test_posts_then_skips_then_updates(self):
        site = FakeSite(self.base, self.head)
        self.assertEqual(self.ci.run(site=site), 0)
        self.assertEqual(len(site.posted), 1)
        body = site.posted[0][0]
        self.assertIn("<!-- pr-atlas:v1 -->", body)
        self.assertIn("<!-- pr-atlas-ci:v1 -->", body)
        self.assertIn("PR Atlas for Teams", body)
        h = self.ci.load_host()
        d = h.read_body(body)
        self.assertEqual(d["ci"]["agent"], "Claude Code")
        self.assertEqual(sorted(d["fps"]), ["src/f%d.js" % i for i in range(6)])
        self.assertTrue(d["atlas"]["_meta"]["ci"])
        self.assertEqual(d["atlas"]["_meta"]["head"], self.head)
        placed = [f["path"] for i in d["atlas"]["ideas"] for f in i["files"]] + [x["path"] for i in d["atlas"]["ideas"] for x in i["also"]] + [p for g in d["atlas"]["skim"] for p in g["paths"]]
        self.assertEqual(sorted(placed), sorted(d["fps"]))  # every changed file is in the guide once
        # the key that posts the comment never reaches the AI; its own key does
        run1 = self.runs()[0]
        self.assertNotIn("GITHUB_TOKEN", run1["env"]); self.assertNotIn("PR_ATLAS_GITHUB_TOKEN", run1["env"])
        self.assertIn("ANTHROPIC_API_KEY", run1["env"])
        self.assertEqual(Path(run1["cwd"]).resolve(), self.repo.resolve())
        self.assertIn("Bash", run1["argv"])  # disallowed tools are passed, as on the Mac

        # same version again (a re-run): nothing to do, the AI is not called
        self.assertEqual(self.ci.run(site=site), 0)
        self.assertEqual(len(site.posted), 1)
        self.assertEqual(len(self.runs()), 1)

        # a new commit touching one file: the guide is updated in place, with the update prompt
        (self.repo / "src/f0.js").write_text("export function f0() { return 42 }\n")
        sh(str(self.repo), "git", "commit", "-qam", "tweak")
        site.head = sh(str(self.repo), "git", "rev-parse", "HEAD")
        self.assertEqual(self.ci.run(site=site), 0)
        self.assertEqual(len(site.posted), 2)
        self.assertIsNotNone(site.posted[1][1])  # updated the existing comment
        self.assertTrue(self.runs()[-1]["update"])

    def test_skips_small_prs_drafts_and_missing_keys(self):
        site = FakeSite(self.base, self.head)
        os.environ["PR_ATLAS_MIN_FILES"] = "10"
        self.assertEqual(self.ci.run(site=site), 0)
        os.environ["PR_ATLAS_MIN_FILES"] = "1"
        site.draft = True
        self.assertEqual(self.ci.run(site=site), 0)
        site.draft = False
        del os.environ["ANTHROPIC_API_KEY"]
        self.assertEqual(self.ci.run(site=site), 0)
        self.assertEqual(site.posted, [])
        self.assertEqual(self.runs(), [])

    def test_never_trusts_someone_elses_marker(self):
        site = FakeSite(self.base, self.head)
        h = self.ci.load_host()
        fake = h.share_body({"atlas": {"summary": "evil", "ideas": [{"title": "x", "files": [{"path": "src/f0.js"}]}]}, "diffKey": "k", "fps": {}}, ci={"agent": "Claude Code"})
        site.items.append({"id": 9, "body": fake, "login": "mallory", "url": "x"})
        self.ci.run(site=site)
        self.assertEqual(len(site.posted), 1)
        self.assertIsNone(site.posted[0][1])  # a new comment of our own, mallory's untouched
        self.assertFalse(self.runs()[0]["update"])

    def test_refuses_to_post_a_leaked_secret(self):
        os.environ["FAKE_SUMMARY"] = "key is sk-ant-test-0000000000"
        site = FakeSite(self.base, self.head)
        with self.assertRaises(RuntimeError):
            self.ci.run(site=site)
        self.assertEqual(site.posted, [])

    def test_dry_run_writes_the_comment(self):
        os.environ["PR_ATLAS_DRY_RUN"] = "true"
        os.environ["PR_ATLAS_OUT"] = str(self.tmp / "comment.md")
        site = FakeSite(self.base, self.head)
        self.assertEqual(self.ci.run(site=site), 0)
        self.assertEqual(site.posted, [])
        self.assertIn("PR Atlas review guide", (self.tmp / "comment.md").read_text())


    def test_github_site_reads_the_event_and_updates_only_its_comment(self):
        ev = self.tmp / "event.json"
        ev.write_text(json.dumps({"pull_request": {"number": 7, "title": "T", "body": "B", "draft": False,
                                                    "base": {"sha": self.base}, "head": {"sha": self.head, "repo": {"full_name": "o/r"}}}}))
        os.environ.update({"GITHUB_EVENT_PATH": str(ev), "GITHUB_REPOSITORY": "o/r"})
        calls = []

        def api(method, url, token, body=None, **kw):
            calls.append((method, url))
            if url.endswith("/user"):
                raise RuntimeError("403")  # the job token cannot read /user
            if method == "GET":
                return [{"id": 5, "body": "<!-- pr-atlas-ci:v1 --> x", "user": {"login": "mallory"}},
                        {"id": 6, "body": "<!-- pr-atlas-ci:v1 --> y", "user": {"login": "github-actions[bot]"}, "html_url": "u6"}]
            return {"html_url": "u"}
        self.ci.api = api
        site = self.ci.detect()
        self.assertEqual((site.owner, site.repo, site.number, site.fork), ("o", "r", 7, False))
        mine = [c for c in site.comments() if site.ours(c)]
        self.assertEqual([c["id"] for c in mine], [6])
        site.post("body", mine[0])
        self.assertEqual(calls[-1], ("PATCH", "https://api.github.com/repos/o/r/issues/comments/6"))


    def _event(self, fork=False):
        ev = self.tmp / "event.json"
        ev.write_text(json.dumps({"pull_request": {"number": 7, "title": "T", "body": "B", "draft": False, "base": {"sha": self.base},
                                                    "head": {"sha": self.head, "repo": {"full_name": "someone/r" if fork else "o/r"}}}}))
        os.environ.update({"GITHUB_EVENT_PATH": str(ev), "GITHUB_REPOSITORY": "o/r", "PR_ATLAS_STATE": str(self.tmp / "state")})

    def test_three_phases_keep_the_token_away_from_the_ai(self):
        self._event()
        posted = []

        def api(method, url, token, body=None, **kw):
            if url.endswith("/user"):
                raise RuntimeError("403")
            if method == "GET":
                return []
            posted.append((method, token, body["body"]))
            return {"html_url": "u"}
        self.ci.api = api
        tok = os.environ.pop("PR_ATLAS_GITHUB_TOKEN"); os.environ.pop("GITHUB_TOKEN")
        key = os.environ.pop("ANTHROPIC_API_KEY")
        os.environ.update({"PR_ATLAS_PHASE": "prepare", "PR_ATLAS_GITHUB_TOKEN": tok})
        self.assertEqual(self.ci.main(), 0)
        del os.environ["PR_ATLAS_GITHUB_TOKEN"]
        os.environ.update({"PR_ATLAS_PHASE": "analyze", "ANTHROPIC_API_KEY": key})
        self.assertEqual(self.ci.main(), 0)
        self.assertEqual(posted, [])
        del os.environ["ANTHROPIC_API_KEY"]
        os.environ.update({"PR_ATLAS_PHASE": "post", "PR_ATLAS_GITHUB_TOKEN": tok})
        self.assertEqual(self.ci.main(), 0)
        self.assertEqual(len(posted), 1)
        self.assertEqual(posted[0][1], tok)
        self.assertIn("<!-- pr-atlas-ci:v1 -->", posted[0][2])
        self.assertNotIn(tok, json.dumps(self.runs()))

    def test_pull_request_target_from_a_fork_needs_opt_in(self):
        self._event(fork=True)
        os.environ["GITHUB_EVENT_NAME"] = "pull_request_target"
        self.ci.api = lambda *a, **k: []
        self.assertEqual(self.ci.run(), 0)
        self.assertEqual(self.runs(), [])

    def test_the_ai_may_not_read_process_environments(self):
        h = self.ci.load_host()
        flags = h.isolation_flags("--restricted --settings", [str(self.repo)])
        denied = flags[flags.index("--disallowedTools") + 1:]
        self.assertIn("Read(//proc/**)", denied)
        self.assertIn("Grep(//proc/**)", denied)


if __name__ == "__main__":
    unittest.main()
