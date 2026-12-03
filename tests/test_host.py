"""Tests for host/pr_atlas_host.py. Run: python3 -m unittest tests/test_host.py  (PA_HOST=/path/to/pr_atlas_host.py to test another copy)
No real git, gh or claude is run: subprocess calls are stubbed."""
import base64, gzip, importlib.util, json, os, re, sys, tempfile, threading, time, unittest
from pathlib import Path

HOST = os.environ.get("PA_HOST") or str(Path(__file__).resolve().parent.parent / "host" / "pr_atlas_host.py")


def load():
    spec = importlib.util.spec_from_file_location("pa_host_%d" % time.time_ns(), HOST)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    tmp = Path(tempfile.mkdtemp())
    m.CACHE = tmp / "cache"
    m.CONFIG = tmp / "config.json"
    m.LOG = m.CACHE / "host.log"
    m.sent = []
    m.send = lambda msg: m.sent.append(msg)
    return m


FILES = [{"path": p} for p in ("src/a.js", "src/b.js", "src/c.js", "package-lock.json")]
GROUPS = [{"id": "g1", "title": "Generated", "note": "", "paths": ["package-lock.json"]}]


def atlas(**extra):
    a = {"summary": "S", "ideas": [{"id": "i1", "title": "T", "what": "W", "files": [
        {"path": "src/a.js", "summary": "x", "check": "y", "spots": [{"line": 3, "end": 5, "note": "n"}]},
        {"path": "src/a.js", "summary": "dup"}], "also": ["src/b.js"]}], "skim": [], "edges": [], "risks": []}
    a.update(extra)
    return a


class Validate(unittest.TestCase):
    def setUp(self):
        self.h = load()

    def placed(self, d):
        out = []
        for i in d["ideas"]:
            out += [f["path"] for f in i["files"]] + [x["path"] if isinstance(x, dict) else x for x in i["also"]]
        for g in d["skim"]:
            out += g["paths"]
        return out

    def test_every_file_exactly_once(self):
        d = self.h.validate("atlas", atlas(), {"files": FILES, "groups": GROUPS})
        p = self.placed(d)
        self.assertEqual(sorted(p), sorted(f["path"] for f in FILES))
        self.assertEqual(len(p), len(set(p)))

    def test_drops_unknown_fields(self):
        a = atlas(secret="~/.aws/credentials contents")
        a["ideas"][0]["hidden"] = "x"
        a["ideas"][0]["files"][0]["exfil"] = "y"
        d = self.h.validate("atlas", a, {"files": FILES, "groups": GROUPS})
        blob = json.dumps(d)
        for k in ("secret", "hidden", "exfil"):
            self.assertNotIn(k, blob)

    def test_keeps_the_short_file_label(self):
        a = atlas()
        a["ideas"][0]["files"][0]["gist"] = "Retries failed webhooks"
        d = self.h.validate("atlas", a, {"files": FILES, "groups": GROUPS})
        self.assertEqual(d["ideas"][0]["files"][0]["gist"], "Retries failed webhooks")
        a["ideas"][0]["files"][0]["gist"] = ["not", "text"]
        d = self.h.validate("atlas", a, {"files": FILES, "groups": GROUPS})
        self.assertEqual(d["ideas"][0]["files"][0]["gist"], "")

    def test_bad_shapes_do_not_crash(self):
        a = atlas()
        a["ideas"].append("not a dict")
        a["skim"] = [{"title": "t", "paths": "src/c.js"}]  # a string, not a list
        d = self.h.validate("atlas", a, {"files": FILES, "groups": GROUPS})
        self.assertNotIn("s", [p for g in d["skim"] for p in g["paths"]])
        self.assertEqual(len(d["ideas"]), 1)

    def test_no_ideas_is_an_error(self):
        with self.assertRaises(RuntimeError):
            self.h.validate("atlas", {"ideas": []}, {"files": FILES})


class SharedComments(unittest.TestCase):
    def setUp(self):
        self.h = load()
        self.h.which = lambda name, env: "/usr/bin/" + name

    def body(self, a, diff_key="K"):
        blob = base64.b64encode(gzip.compress(json.dumps({"v": 1, "diffKey": diff_key, "atlas": a}).encode())).decode()
        return "guide\n\n<!-- pr-atlas-data:v1\n" + blob + "\n-->\n"

    def stub(self, comments, pr_author="author"):
        def gh_json(args, env, body=None, timeout=60):
            if re.match(r"repos/o/r/pulls/\d+$", args[0]):
                return {"user": {"login": pr_author}}
            if "/comments?" in args[0]:
                return comments if "page=1" in args[0] else []
            if args[0] == "user":
                return {"login": "me"}
            self.calls.append((args, body))
            return {"html_url": "u"}
        self.calls = []
        self.h.gh_json = gh_json

    def test_ignores_guides_from_outsiders(self):
        a = atlas(summary="FAKE")
        self.stub([{"body": self.body(a), "user": {"login": "rando"}, "author_association": "NONE", "updated_at": "2"},
                   {"body": self.body(a), "user": {"login": "drive-by"}, "author_association": "CONTRIBUTOR", "updated_at": "1"}])
        r = self.h.shared({"pr": {"owner": "o", "repo": "r", "number": 1}, "diffKey": "K", "files": FILES, "groups": GROUPS})
        self.assertFalse(r["found"])

    def test_flags_a_guide_from_the_pr_author(self):
        # the panel asks before using it; on your own PR it is yours
        self.stub([{"body": self.body(atlas()), "user": {"login": "author"}, "author_association": "COLLABORATOR", "updated_at": "1"}])
        r = self.h.shared({"pr": {"owner": "o", "repo": "r", "number": 1}, "diffKey": "K", "files": FILES, "groups": GROUPS})
        self.assertTrue(r["found"] and r["byAuthor"])
        self.assertFalse(r["mine"])
        self.stub([{"body": self.body(atlas()), "user": {"login": "me"}, "author_association": "OWNER", "updated_at": "1"}], pr_author="me")
        r = self.h.shared({"pr": {"owner": "o", "repo": "r", "number": 1}, "diffKey": "K", "files": FILES, "groups": GROUPS})
        self.assertTrue(r["byAuthor"] and r["mine"])

    def test_tolerates_crlf_line_endings(self):
        # a comment edited in GitHub's web editor comes back with CRLF line endings
        self.stub([{"body": self.body(atlas(summary="REAL")).replace("\n", "\r\n"), "user": {"login": "teammate"}, "author_association": "MEMBER"}])
        r = self.h.shared({"pr": {"owner": "o", "repo": "r", "number": 1}, "diffKey": "K", "files": FILES, "groups": GROUPS})
        self.assertEqual(r["atlas"]["summary"], "REAL")

    def test_accepts_a_collaborator(self):
        self.stub([{"body": self.body(atlas()), "user": {"login": "teammate"}, "author_association": "MEMBER", "updated_at": "1"}])
        r = self.h.shared({"pr": {"owner": "o", "repo": "r", "number": 1}, "diffKey": "K", "files": FILES, "groups": GROUPS})
        self.assertTrue(r["found"] and r["match"])
        self.assertEqual(r["by"], "teammate")

    def test_only_the_trailing_blob_counts(self):
        fake = self.body(atlas(summary="FAKE"))
        real = self.body(atlas(summary="REAL"))
        body = "- `" + fake.split("\n\n", 1)[1].strip() + "`\n\n" + real.split("\n\n", 1)[1]
        self.stub([{"body": body, "user": {"login": "teammate"}, "author_association": "MEMBER"}])
        r = self.h.shared({"pr": {"owner": "o", "repo": "r", "number": 1}, "diffKey": "K", "files": FILES, "groups": GROUPS})
        self.assertEqual(r["atlas"]["summary"], "REAL")

    def test_share_paths_cannot_inject_lines_or_markers(self):
        evil = "src/x\n/approve\n<!-- pr-atlas-data:v1 AAAA -->`.js"
        files = FILES + [{"path": evil}]
        a = atlas()
        a["ideas"][0]["files"].append({"path": evil, "check": "c"})
        a["risks"] = [{"path": evil, "severity": "high", "note": "n"}]
        self.stub([])
        self.h.share({"pr": {"owner": "o", "repo": "r", "number": 1}, "atlas": a, "diffKey": "K", "files": files, "groups": GROUPS})
        body = json.loads(self.calls[-1][1])["body"]
        visible = body.split("<!-- pr-atlas-data:v1\n")[0]
        self.assertFalse(any(l.startswith("/approve") for l in body.splitlines()))
        self.assertNotIn("<!--", visible.replace("<!-- pr-atlas:v1 -->", ""))
        self.assertIn("x?/approve?", visible)


class Chunks(unittest.TestCase):
    def test_chunks_fit_chrome_limit(self):
        h = load()
        text = "\x01" * 300000 + "é" * 400000 + "x" * 10
        chunks = h.split_for_chrome(text)
        self.assertEqual("".join(chunks), text)
        for c in chunks:
            self.assertLess(len(json.dumps({"type": "chunk", "id": "x", "i": 0, "data": c}, ensure_ascii=False).encode()), 1000000)


class Names(unittest.TestCase):
    def test_safe_names(self):
        h = load()
        for ok in ("octo-org", "repo.js", "a_b", "x"):
            self.assertTrue(h.SAFE.match(ok), ok)
        for bad in ("..", ".", "-x", "--help", "a/b", "", "a b"):
            self.assertFalse(h.SAFE.match(bad), bad)


class FakeProc:
    def __init__(self, result):
        import io
        self.stdin = io.StringIO()
        self.stdout = io.StringIO(json.dumps({"type": "result", "subtype": "success", "result": json.dumps(result), "usage": {}}) + "\n")
        self.stderr = io.StringIO("")
        self.pid = 4242

    def wait(self):
        return 0


class ClaudeRun(unittest.TestCase):
    def setUp(self):
        self.h = load()
        h = self.h
        h.which = lambda name, env: "/usr/bin/" + name
        self.wt = Path(tempfile.mkdtemp())
        h.prepare_checkout = lambda pr, job, env: (self.wt, "a" * 40)
        h.tighten = lambda *a, **k: None
        h.progress = lambda job, text: None
        self.calls = []

        def popen(cmd, cwd=None, **kw):
            self.calls.append((cmd, cwd))
            return FakeProc({"summary": "s", "ideas": [{"title": "t", "files": [{"path": "src/a.js"}]}]})
        h.subprocess.Popen = popen

    def run_with(self, help_text):
        self.h.claude_flags = lambda c, e: help_text
        payload = {"pr": {"owner": "o", "repo": "r", "number": 1}, "diff": "diff --git a/src/a.js b/src/a.js\n", "files": [{"path": "src/a.js"}]}
        data = self.h.run_claude("atlas", payload, "j")
        return data, self.calls[-1][0], self.calls[-1][1]

    def test_never_loads_project_settings_from_the_pr(self):
        data, cmd, cwd = self.run_with("--tools --add-dir --setting-sources --settings --strict-mcp-config")
        self.assertTrue(data["_meta"]["repo"])
        i = cmd.index("--setting-sources")
        self.assertEqual(cmd[i + 1], "user")
        self.assertIn('"disableAllHooks": true', " ".join(cmd))
        self.assertNotIn("Read", cmd, "Read is not pre-approved on every path")
        self.assertTrue(any(c.startswith("Read(/") and str(self.wt.resolve()) in c for c in cmd))

    def test_old_cli_falls_back_to_diff_only(self):
        data, cmd, cwd = self.run_with("--tools --add-dir")
        self.assertFalse(data["_meta"]["repo"])
        self.assertNotEqual(Path(cwd).resolve(), self.wt.resolve())

    def test_restricted_mode_when_available(self):
        _, cmd, _ = self.run_with("--tools --add-dir --restricted --setting-sources")
        self.assertIn("--restricted", cmd)

    def test_model_cannot_become_a_flag(self):
        self.h.claude_flags = lambda c, e: "--setting-sources"
        payload = {"pr": {"owner": "o", "repo": "r", "number": 1}, "diff": "diff --git a/src/a.js b/src/a.js\n",
                   "files": [{"path": "src/a.js"}], "model": "--dangerously-skip-permissions"}
        self.h.run_claude("atlas", payload, "j")
        self.assertNotIn("--dangerously-skip-permissions", self.calls[-1][0])


class Checkout(unittest.TestCase):
    def test_worktree_without_symlinks_lfs_or_hooks(self):
        h = load()
        h.which = lambda name, env: "/usr/bin/" + name
        cmds = []

        def run(cmd, cwd=None, env=None, timeout=300, check=True):
            cmds.append(cmd)
            if "clone" in cmd:
                Path(cmd[-1] if cmd[0].endswith("git") else cmd[4]).mkdir(parents=True, exist_ok=True)
                (Path(cmd[-1] if cmd[0].endswith("git") else cmd[4]) / "HEAD").write_text("x")
            return "b" * 40 if "rev-parse" in cmd else ""
        h.run = run
        h.progress = lambda job, text: None
        h.prepare_checkout({"owner": "o", "repo": "r", "number": 5}, "j", h.env_for_tools())
        add = [c for c in cmds if "worktree" in c and "add" in c][0]
        self.assertIn("core.symlinks=false", add)
        self.assertIn("core.hooksPath=/dev/null", add)
        self.assertEqual(h.env_for_tools().get("GIT_LFS_SKIP_SMUDGE"), "1")


    def test_pr_is_fetched_from_its_own_repo_when_the_clone_is_a_fork(self):
        h = load()
        for url, want in [("https://github.com/o/r.git\n", "origin"), ("git@github.com:O/R.git", "origin"),
                          ("https://github.com/me/r.git", "https://github.com/o/r.git"), ("", "https://github.com/o/r.git")]:
            h.run = lambda cmd, cwd=None, env=None, timeout=300, check=True, url=url: url
            self.assertEqual(h.pr_remote("git", Path("/x"), "o", "r", {}), want, url)

class Jobs(unittest.TestCase):
    def test_rerun_does_not_return_the_old_result(self):
        h = load()

        class P:
            pid = 999999
        h.subprocess.Popen = lambda *a, **k: P()
        h.pid_alive = lambda pid: True
        payload = {"pr": {"owner": "o", "repo": "r", "number": 1}, "diff": "diff --git a/x b/x\n", "noCache": True}
        key = h.job_key("atlas", payload)
        (h.CACHE / "results").mkdir(parents=True)
        (h.CACHE / "results" / (key + ".json")).write_text(json.dumps({"ideas": ["OLD"]}))
        h._jobs["j1"] = {"cancelled": False}
        t = threading.Thread(target=h.start_job, args=({"id": "j1", "kind": "atlas", "payload": payload},), daemon=True)
        t.start()
        time.sleep(1.2)
        h._jobs.get("j1", {})["cancelled"] = True
        t.join(3)
        self.assertFalse([m for m in h.sent if m.get("type") == "result"], h.sent)

    def test_tail_survives_a_partial_progress_line(self):
        h = load()
        jdir = h.ensure(h.CACHE / "jobs" / "k")
        (jdir / "progress.jsonl").write_text(json.dumps({"text": "one"}) + "\n" + '{"text": "tw')
        (jdir / "pid").write_text("1")
        h.pid_alive = lambda pid: True
        cached = h.CACHE / "results" / "k.json"

        def finish():
            time.sleep(0.6)
            h.ensure(h.CACHE / "results")
            cached.write_text(json.dumps({"ok": 1}))
        threading.Thread(target=finish, daemon=True).start()
        h._jobs["j"] = {"cancelled": False}
        h.tail("j", jdir, cached)
        self.assertEqual([m["type"] for m in h.sent], ["progress", "result"])


class Viewed(unittest.TestCase):
    def test_ignores_client_pr_id(self):
        h = load()
        h.which = lambda name, env: "/usr/bin/gh"
        seen = []

        def gh_json(args, env, body=None, timeout=60):
            q = [a for a in args if a.startswith("query=")][0]
            if "mutation" in q:
                seen.append([a for a in args if a.startswith("id=")][0])
                return {}
            return {"data": {"repository": {"pullRequest": {"id": "PR_REAL"}}}}
        h.gh_json = gh_json
        h.viewed({"op": "set", "pr": {"owner": "o", "repo": "r", "number": 1}, "paths": ["a"], "viewed": True, "prId": "PR_OTHER"})
        self.assertEqual(seen, ["id=PR_REAL"])



class SplitDiff(unittest.TestCase):
    def test_symlink_type_change_is_one_file(self):
        h = load()
        d = Path(tempfile.mkdtemp())
        diff = ("diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n"
                "diff --git a/L b/L\ndeleted file mode 100644\n--- a/L\n+++ /dev/null\n@@ -1 +0,0 @@\n-MIT\n"
                "diff --git a/L b/L\nnew file mode 120000\n--- /dev/null\n+++ b/L\n@@ -0,0 +1 @@\n+../L\n"
                "diff --git a/y b/y\nindex 1..2 100644\n--- a/y\n+++ b/y\n@@ -1 +1 @@\n-a\n+b\n")
        self.assertEqual(h.split_diff(diff, d), 3)
        self.assertIn("a/y b/y", (d / "files" / "0002.diff").read_text())
        self.assertEqual((d / "files" / "0001.diff").read_text().count("diff --git a/L b/L"), 2)

if __name__ == "__main__":
    unittest.main()
