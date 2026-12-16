"""Tests for host/pr_atlas_host.py. Run: python3 -m unittest tests/test_host.py  (PA_HOST=/path/to/pr_atlas_host.py to test another copy)
No real git, gh, claude, codex or copilot is run: subprocess calls are stubbed."""
import base64, gzip, importlib.util, json, os, re, sys, tempfile, threading, time, unittest
from pathlib import Path

import subprocess as _subprocess
REAL_POPEN = _subprocess.Popen  # some tests stub subprocess.Popen; load() puts the real one back

HOST = os.environ.get("PA_HOST") or str(Path(__file__).resolve().parent.parent / "host" / "pr_atlas_host.py")


def load():
    _subprocess.Popen = REAL_POPEN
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

    def test_before_after_kept_only_as_a_pair(self):
        a = atlas()
        a["ideas"][0]["before"] = "DELETE on an unknown id answered 500"
        a["ideas"][0]["after"] = "answers 404"
        d = self.h.validate("atlas", a, {"files": FILES, "groups": GROUPS})
        self.assertEqual((d["ideas"][0]["before"], d["ideas"][0]["after"]), ("DELETE on an unknown id answered 500", "answers 404"))
        a["ideas"][0]["after"] = ""
        d = self.h.validate("atlas", a, {"files": FILES, "groups": GROUPS})
        self.assertNotIn("before", d["ideas"][0])
        a["ideas"][0]["after"] = {"not": "text"}
        d = self.h.validate("atlas", a, {"files": FILES, "groups": GROUPS})
        self.assertNotIn("after", d["ideas"][0])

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
    def __init__(self, result, events=None):
        import io
        self.stdin = io.StringIO()
        if events is None:
            events = [{"type": "result", "subtype": "success", "result": json.dumps(result), "usage": {}}]
        self.stdout = io.StringIO("".join(json.dumps(e) + "\n" for e in events))
        self.stderr = io.StringIO("")
        self.pid = 4242
        self.returncode = 0

    def wait(self):
        return 0

    def kill(self):
        self.killed = True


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
        data = self.h.run_agent("atlas", payload, "j")
        return data, self.calls[-1][0], self.calls[-1][1]

    def test_never_loads_project_settings_from_the_pr(self):
        data, cmd, cwd = self.run_with("--tools --add-dir --setting-sources --settings --strict-mcp-config")
        self.assertTrue(data["_meta"]["repo"])
        i = cmd.index("--setting-sources")
        self.assertEqual(cmd[i + 1], "user")
        self.assertIn('"disableAllHooks": true', " ".join(cmd))
        self.assertNotIn("Read", cmd, "Read is not pre-approved on every path")
        self.assertTrue(any(c == "Read(%s/**)" % self.h.claude_abs(self.wt) for c in cmd))

    def test_old_cli_falls_back_to_diff_only(self):
        data, cmd, cwd = self.run_with("--tools --add-dir")
        self.assertFalse(data["_meta"]["repo"])
        self.assertNotEqual(Path(cwd).resolve(), self.wt.resolve())

    def test_restricted_mode_when_available(self):
        _, cmd, _ = self.run_with("--tools --add-dir --restricted --setting-sources")
        self.assertIn("--restricted", cmd)

    def test_grep_and_glob_are_not_allowed_by_bare_name(self):
        # a bare "Grep"/"Glob" allow rule would approve a search of any folder
        _, cmd, _ = self.run_with("--tools --add-dir --setting-sources --settings")
        i = cmd.index("--allowedTools")
        allowed = []
        for c in cmd[i + 1:]:
            if c.startswith("--"):
                break
            allowed.append(c)
        self.assertTrue(allowed and all(c.startswith("Read(") for c in allowed), allowed)
        settings = json.loads(cmd[cmd.index("--settings") + 1])
        self.assertTrue(settings["permissions"]["blockReadsOutsideWorkingDirectories"])
        self.assertIn("--add-dir", cmd)  # the run folder becomes a working directory, so its diffs stay searchable

    def test_require_restricted_keeps_the_checkout_from_older_claude(self):
        self.h.CONFIG.write_text(json.dumps({"require_restricted": True}))
        data, cmd, cwd = self.run_with("--tools --add-dir --setting-sources --settings")
        self.assertFalse(data["_meta"]["repo"])
        self.assertNotEqual(Path(cwd).resolve(), self.wt.resolve())
        data, cmd, cwd = self.run_with("--tools --add-dir --restricted --settings")
        self.assertTrue(data["_meta"]["repo"])
        self.assertIn("--restricted", cmd)

    def test_model_cannot_become_a_flag(self):
        self.h.claude_flags = lambda c, e: "--setting-sources"
        payload = {"pr": {"owner": "o", "repo": "r", "number": 1}, "diff": "diff --git a/src/a.js b/src/a.js\n",
                   "files": [{"path": "src/a.js"}], "model": "--dangerously-skip-permissions"}
        self.h.run_agent("atlas", payload, "j")
        self.assertNotIn("--dangerously-skip-permissions", self.calls[-1][0])



GUIDE = {"summary": "s", "ideas": [{"title": "t", "files": [{"path": "src/a.js"}]}]}
PAYLOAD = {"pr": {"owner": "o", "repo": "r", "number": 1}, "diff": "diff --git a/src/a.js b/src/a.js\n", "files": [{"path": "src/a.js"}]}


class OtherAgents(unittest.TestCase):
    def setUp(self):
        self.h = load()
        h = self.h
        h.which = lambda name, env: "/usr/bin/" + name
        self.wt = Path(tempfile.mkdtemp())
        h.prepare_checkout = lambda pr, job, env: (self.wt, "a" * 40)
        h.tighten = lambda *a, **k: None
        self.progress = []
        h.progress = lambda job, text: self.progress.append(text)
        h._file_index = ["src/a.js"]
        h.codex_signed_in = lambda *a: True
        self.calls = []
        self.events = []

        def popen(cmd, cwd=None, **kw):
            self.calls.append((cmd, cwd))
            return FakeProc(None, self.events)
        h.subprocess.Popen = popen

    def run_agent(self, agent, events, **extra):
        self.events = events
        data = self.h.run_agent("atlas", dict(PAYLOAD, agent=agent, **extra), "j")
        return data, self.calls[-1][0], self.calls[-1][1]

    def test_codex_not_signed_in_stops_before_running(self):
        self.h.codex_signed_in = lambda *a: False
        with self.assertRaises(RuntimeError) as e:
            self.run_agent("codex", self.codex_ok())
        self.assertIn("not signed in", str(e.exception))
        self.assertIn("codex", str(e.exception))
        self.assertFalse(any("exec" in c[0] for c in self.calls))

    def test_codex_gives_up_when_offline(self):
        self.h.CODEX_OFFLINE_LIMIT = -1
        ev = [{"type": "thread.started", "thread_id": "t"}, {"type": "error", "message": "Reconnecting... waiting for network (Connection failed)"}]
        with self.assertRaises(RuntimeError) as e:
            self.run_agent("codex", ev)
        self.assertIn("cannot reach OpenAI", str(e.exception))

    def test_first_error_line_of_stderr(self):
        err = "WARNING: proceeding\n2026-12-03T17:37:35Z ERROR codex_api: x\nError: No authentication information found.\n\nTo authenticate, ..."
        self.assertEqual(self.h.first_error(err), "Error: No authentication information found.")
        self.assertIn("/login", str(self.h.agent_failure("copilot", None, err)))

    def codex_ok(self):
        return [{"type": "thread.started", "thread_id": "t"},
                {"type": "item.started", "item": {"id": "1", "type": "command_execution", "command": "/bin/zsh -lc 'cat files/0000.diff'"}},
                {"type": "error", "message": "Reconnecting... 2/5"},
                {"type": "item.completed", "item": {"id": "2", "type": "agent_message", "text": json.dumps(GUIDE)}},
                {"type": "turn.completed", "usage": {"input_tokens": 100, "cached_input_tokens": 40, "output_tokens": 7}}]

    def test_codex_reads_only_our_folders_without_network(self):
        data, cmd, cwd = self.run_agent("codex", self.codex_ok(), model="gpt-x", effort="high")
        self.assertEqual(cmd[:2], ["/usr/bin/codex", "exec"])
        self.assertEqual(data["ideas"][0]["title"], "t")
        self.assertEqual(data["_meta"]["usage"]["agent"], "codex")
        self.assertEqual(data["_meta"]["usage"]["in"], 100)
        perm = next(c for c in cmd if c.startswith("permissions.pratlas.filesystem="))
        self.assertIn('":root"="deny"', perm)
        self.assertIn(json.dumps(str(self.wt.resolve())) + '="read"', perm)
        self.assertRegex(perm, r'"[^"]*\.codex"="deny"')
        self.assertIn('default_permissions="pratlas"', cmd)
        self.assertIn("project_doc_max_bytes=0", cmd)
        self.assertIn("--ignore-user-config", cmd)
        self.assertIn("--ephemeral", cmd)
        for bad in ("--sandbox", "-s", "--dangerously-bypass-approvals-and-sandbox", "--full-auto", "--approve-for-me", "--trust"):
            self.assertNotIn(bad, cmd)
        self.assertEqual(cmd[cmd.index("-m") + 1], "gpt-x")
        self.assertIn('model_reasoning_effort="high"', cmd)
        self.assertEqual(cmd[-1], "-")
        self.assertIn("Reading the diff of src/a.js", self.progress)

    def test_codex_failure_says_how_to_sign_in(self):
        with self.assertRaises(RuntimeError) as e:
            self.run_agent("codex", [{"type": "turn.failed", "error": {"message": "401 Unauthorized: not signed in"}}])
        self.assertIn("codex", str(e.exception))
        self.assertIn("sign in", str(e.exception))

    def test_copilot_has_only_read_tools(self):
        ev = [{"type": "session.start", "data": {"selectedModel": "m1"}},
              {"type": "tool.execution_start", "data": {"toolName": "view", "arguments": {"path": "/x/files/0000.diff"}}},
              {"type": "assistant.message", "data": {"content": "Looking at the diff", "toolRequests": [{}]}},
              {"type": "assistant.usage", "data": {"model": "m1", "inputTokens": 50, "outputTokens": 5}},
              {"type": "assistant.message", "data": {"content": json.dumps(GUIDE)}},
              {"type": "result", "exitCode": 0, "usage": {"premiumRequests": 1}}]
        data, cmd, cwd = self.run_agent("copilot", ev, model="--yolo")
        self.assertEqual(data["ideas"][0]["title"], "t")
        self.assertEqual(data["_meta"]["usage"]["premium"], 1)
        self.assertEqual(Path(cwd).resolve(), self.wt.resolve())
        i = cmd.index("--available-tools")
        self.assertEqual(cmd[i + 1:i + 4], ["view", "grep", "glob"])
        self.assertTrue(cmd[i + 4].startswith("--"))
        j = cmd.index("--deny-tool")
        self.assertEqual(cmd[j + 1:j + 5], ["shell", "write", "url", "memory"])
        for need in ("--disable-builtin-mcps", "--no-custom-instructions", "--disallow-temp-dir", "--no-ask-user"):
            self.assertIn(need, cmd)
        for bad in ("--yolo", "--allow-all", "--allow-all-tools", "--allow-all-paths", "--trust-folder", "--model"):
            self.assertNotIn(bad, cmd)  # the model "--yolo" is not a valid model name, so no --model at all
        self.assertIn("Reading the diff of src/a.js", self.progress)

    def test_copilot_error(self):
        with self.assertRaises(RuntimeError) as e:
            self.run_agent("copilot", [{"type": "session.error", "data": {"message": "Authentication failed"}}, {"type": "result", "exitCode": 1}])
        self.assertIn("/login", str(e.exception))

    def test_unknown_or_missing_agent(self):
        with self.assertRaises(RuntimeError):
            self.run_agent("gpt", [])
        self.h.which = lambda name, env: None
        with self.assertRaises(RuntimeError) as e:
            self.run_agent("copilot", [])
        self.assertIn("Copilot CLI not found", str(e.exception))

    def test_prompt_names_the_tools_of_each_agent(self):
        d = Path(tempfile.mkdtemp())
        self.assertIn("Read, Grep and Glob", self.h.build_prompt("atlas", PAYLOAD, d, True, "claude"))
        self.assertIn("view, grep and glob", self.h.build_prompt("atlas", PAYLOAD, d, True, "copilot"))
        self.assertIn("read-only shell commands", self.h.build_prompt("atlas", PAYLOAD, d, True, "codex"))
        self.assertNotIn("{tools}", self.h.build_prompt("explain", dict(PAYLOAD, focus="src/a.js"), d, True, "codex"))

    def test_results_are_cached_per_agent(self):
        self.assertNotEqual(self.h.job_key("atlas", dict(PAYLOAD, agent="codex")), self.h.job_key("atlas", dict(PAYLOAD, agent="copilot")))
        self.assertEqual(self.h.job_key("atlas", PAYLOAD), self.h.job_key("atlas", dict(PAYLOAD, agent="claude")))

    def test_ping_lists_installed_agents(self):
        h = self.h
        h.which = lambda name, env: "/usr/bin/" + name if name in ("codex", "git") else None
        h.run = lambda cmd, **kw: "codex-cli 0.173.0\n"
        r = h.ping()
        self.assertEqual(r["type"], "pong")
        self.assertEqual(r["agents"], {"claude": None, "codex": "0.173.0", "copilot": None})
        h.which = lambda name, env: None
        self.assertEqual(h.ping()["type"], "status-error")

    def test_describe_command(self):
        root = Path("/r")
        self.assertEqual(self.h.describe_command("/bin/zsh -lc 'rg -n \"createOrder\" src'", root), "Searching for “createOrder”")
        self.assertEqual(self.h.describe_command("/bin/zsh -lc 'sed -n 1,80p /r/src/x.js'", root), "Reading src/x.js")

class AdminConfig(unittest.TestCase):
    """config.json settings an admin sets at install time: agent_lock, self_update, require_restricted."""

    def setUp(self):
        self.m = load()
        self.m.which = lambda name, env: "/usr/bin/" + name
        self.m.agent_version = lambda a, exe, env: "1.0"

    def test_configure_merges_and_validates(self):
        self.m.CONFIG.write_text(json.dumps({"use_subscription": True, "repos": {"o/r": "/x"}}))
        self.assertEqual(self.m.configure(["agent_lock=claude", "self-update=off", "require_restricted=yes"]),
                         {"agent_lock": "claude", "self_update": False, "require_restricted": True})
        cfg = json.loads(self.m.CONFIG.read_text())
        self.assertEqual(cfg["repos"], {"o/r": "/x"})  # everything else is kept
        self.m.configure(["agent_lock=none", "self_update=on", "require_restricted=off"])
        cfg = json.loads(self.m.CONFIG.read_text())
        self.assertEqual(sorted(cfg), ["repos", "use_subscription"])  # back to the defaults
        with self.assertRaises(SystemExit):
            self.m.configure(["agent=codex"])
        with self.assertRaises(SystemExit):
            self.m.configure(["agent_lock=gpt"])

    def test_agent_lock_refuses_other_agents(self):
        self.m.CONFIG.write_text(json.dumps({"agent_lock": "claude"}))
        self.assertEqual(self.m.pick_agent({"agent": "claude"}, {})[0], "claude")
        self.assertEqual(self.m.pick_agent({}, {})[0], "claude")
        for a in ("codex", "copilot"):
            with self.assertRaisesRegex(RuntimeError, "locked to Claude Code"):
                self.m.pick_agent({"agent": a}, {})
        self.m.CONFIG.write_text(json.dumps({"agent_lock": "something-new"}))
        with self.assertRaises(RuntimeError):  # an unknown lock value still locks, to Claude Code
            self.m.pick_agent({"agent": "codex"}, {})

    def test_ping_reports_the_lock_and_hides_locked_out_agents(self):
        self.m.CONFIG.write_text(json.dumps({"agent_lock": "claude", "self_update": False}))
        r = self.m.ping()
        self.assertEqual(r["agents"], {"claude": "1.0", "codex": None, "copilot": None})
        self.assertEqual((r["lock"], r["selfUpdate"]), ("claude", False))
        self.m.which = lambda name, env: None if name == "claude" else "/usr/bin/" + name
        r = self.m.ping()
        self.assertEqual(r["type"], "status-error")
        self.assertIn("locked to it", r["error"])

    def test_ping_defaults(self):
        r = self.m.ping()
        self.assertEqual((r["lock"], r["selfUpdate"], r["restricted"]), ("", True, False))
        self.assertEqual(r["agents"]["codex"], "1.0")

    def test_self_update_off_blocks_every_update_call(self):
        self.m.CONFIG.write_text(json.dumps({"self_update": False}))
        self.m.fetch_bytes = lambda *a: self.fail("must not contact GitHub")
        for f in (self.m.update_check, self.m.update_probe, self.m.update_apply):
            with self.assertRaisesRegex(RuntimeError, "turned off"):
                f({})

    def test_configure_from_the_command_line(self):
        import subprocess as sp
        home = Path(tempfile.mkdtemp())
        env = dict(os.environ, HOME=str(home), USERPROFILE=str(home), XDG_CONFIG_HOME=str(home / "conf"), LOCALAPPDATA=str(home / "local"))
        r = sp.run([sys.executable, "-I", HOST, "--configure", "agent_lock=claude", "self_update=false"], env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout), {"agent_lock": "claude", "self_update": False})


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

    def test_gitlab_merge_request_checkout(self):
        h = load()
        h.which = lambda name, env: "/usr/bin/" + name
        cmds = []

        def run(cmd, cwd=None, env=None, timeout=300, check=True):
            cmds.append(cmd)
            if "clone" in cmd:
                Path(cmd[-1]).mkdir(parents=True, exist_ok=True)
                (Path(cmd[-1]) / "HEAD").write_text("x")
            return "c" * 40 if "rev-parse" in cmd else ""
        h.run = run
        h.progress = lambda job, text: None
        wt, head = h.prepare_checkout({"kind": "gitlab", "host": "git.corp.io", "owner": "team/sub", "repo": "app", "number": 9}, "j", h.env_for_tools())
        clone = [c for c in cmds if "clone" in c][0]
        self.assertNotIn("/usr/bin/gh", clone, "gh is GitHub only")
        self.assertIn("https://git.corp.io/team/sub/app.git", clone)
        fetch = [c for c in cmds if "fetch" in c][0]
        self.assertIn("+refs/merge-requests/9/head:refs/pr-atlas/9", fetch)
        self.assertIn("gl__git.corp.io__team__sub__app", str(wt))

    def test_pr_references_are_checked(self):
        h = load()
        self.assertEqual(h.pr_site({"kind": "gitlab", "owner": "g/s", "repo": "p", "number": 1})[1], "gitlab.com")
        for bad in ({"kind": "gitlab", "host": "-x", "owner": "g", "repo": "p", "number": 1},
                    {"kind": "gitlab", "host": "a b", "owner": "g", "repo": "p", "number": 1},
                    {"kind": "gitlab", "owner": "g/../x", "repo": "p", "number": 1},
                    {"kind": "gitlab", "owner": "g//x", "repo": "p", "number": 1},
                    {"kind": "github", "owner": "g/s", "repo": "p", "number": 1},
                    {"kind": "bitbucket", "owner": "g", "repo": "p", "number": 1}):
            with self.assertRaises(RuntimeError, msg=bad):
                h.pr_site(bad)

    def test_gitlab_jobs_and_prompt(self):
        h = load()
        gh = {"pr": {"owner": "o", "repo": "r", "number": 1}, "diff": "d"}
        gl = {"pr": {"kind": "gitlab", "host": "gitlab.com", "owner": "o", "repo": "r", "number": 1}, "diff": "d"}
        self.assertNotEqual(h.job_key("atlas", gh), h.job_key("atlas", gl))
        d = Path(tempfile.mkdtemp())
        self.assertIn("GitLab merge request", h.build_prompt("atlas", dict(gl, files=[]), d, True))
        self.assertIn("GitHub pull request", h.build_prompt("atlas", dict(gh, files=[]), d, True))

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



# ---------------------------------------------------------------- self-update
def release(version, files=None, name="PR Atlas", extra=None):
    """A GitHub-style archive: one top folder holding the extension."""
    import io, tarfile
    files = dict(files or {"src/a.js": "new a", "src/new.js": "new file"})
    files.setdefault("manifest.json", json.dumps({"manifest_version": 3, "name": name, "version": version}))
    files.setdefault("host/pr_atlas_host.py", "# helper " + version)
    files.setdefault("host/Install-Claude-Helper.command", "#!/bin/zsh\necho hi\n")
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tf:
        for path, text in files.items():
            data = text.encode()
            ti = tarfile.TarInfo("pr-atlas-main/" + path)
            ti.size, ti.mode = len(data), (0o755 if path.endswith(".command") else 0o644)
            tf.addfile(ti, io.BytesIO(data))
        for ti, data in (extra or []):
            tf.addfile(ti, io.BytesIO(data) if data is not None else None)
    return buf.getvalue()


class SelfUpdateTest(unittest.TestCase):
    def setUp(self):
        self.m = load()
        self.root = Path(tempfile.mkdtemp()) / "PR-Atlas"
        for path, text in {"manifest.json": json.dumps({"manifest_version": 3, "name": "PR Atlas", "version": "3.11.0"}),
                           "host/pr_atlas_host.py": "# helper 3.11.0", "src/a.js": "old a", "src/old.js": "removed later",
                           "src/.DS_Store": "x", ".DS_Store": "finder", "notes.txt": "not in the release"}.items():
            p = self.root / path
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(text)
        self.m.SELF_ROOT = str(self.root)
        self.urls = []

    def serve(self, manifest=None, tarball=None):
        def fetch(url, limit, timeout):
            self.urls.append(url)
            if url.endswith("manifest.json"):
                return json.dumps(manifest).encode()
            return tarball
        self.m.fetch_bytes = fetch

    def test_versions_compare_as_numbers(self):
        v = self.m.vtuple
        self.assertTrue(v("3.11.0") > v("3.10.9"))
        self.assertTrue(v("3.10.10") > v("3.10.9"))
        self.assertEqual(v("x"), ())

    def test_check_reports_latest_and_this_folder(self):
        self.serve(manifest={"name": "PR Atlas", "version": "3.11.2"})
        r = self.m.update_check({})
        self.assertEqual((r["latest"], r["local"], r["root"], r["git"]), ("3.11.2", "3.11.0", str(self.root), False))
        self.assertIn("raw.githubusercontent.com/icevita/pr-atlas/main/manifest.json", self.urls[0])

    def test_check_refuses_another_manifest(self):
        self.serve(manifest={"name": "Something else", "version": "9.0.0"})
        with self.assertRaises(RuntimeError):
            self.m.update_check({})

    def test_probe_writes_a_token_and_cleanup_removes_it(self):
        r = self.m.update_probe({})
        self.assertEqual((self.root / "host" / ".update-probe").read_text(), r["token"])
        self.assertGreaterEqual(len(r["token"]), 20)
        self.m.update_cleanup({})
        self.assertFalse((self.root / "host" / ".update-probe").exists())

    def test_refuses_a_folder_that_is_not_pr_atlas(self):
        self.m.SELF_ROOT = tempfile.mkdtemp()
        with self.assertRaises(RuntimeError):
            self.m.update_probe({})
        with self.assertRaises(RuntimeError):
            self.m.update_apply({})

    def test_apply_mirrors_the_release_and_keeps_a_backup(self):
        self.serve(tarball=release("3.11.1"))
        self.m.update_probe({})
        fallback = self.m.CONFIG.parent / "pr_atlas_host.py"
        fallback.parent.mkdir(parents=True, exist_ok=True)
        fallback.write_text("# old fallback")
        r = self.m.update_apply({})
        self.assertEqual((r["version"], r["from"], r["changed"]), ("3.11.1", "3.11.0", True))
        self.assertIn("archive/refs/heads/main.tar.gz", self.urls[-1])
        self.assertEqual((self.root / "src/a.js").read_text(), "new a")
        self.assertEqual((self.root / "src/new.js").read_text(), "new file")
        self.assertFalse((self.root / "src/old.js").exists())       # gone from the release: removed
        self.assertFalse((self.root / "notes.txt").exists())
        self.assertFalse((self.root / "src/.DS_Store").exists())
        self.assertTrue((self.root / ".DS_Store").exists())         # the folder's own top-level dot files stay
        self.assertFalse((self.root / "host/.update-probe").exists())
        self.assertTrue(os.access(self.root / "host/Install-Claude-Helper.command", os.X_OK))
        self.assertEqual(fallback.read_text(), "# helper 3.11.1")
        backup = Path(r["backup"])
        self.assertEqual(json.loads((backup / "manifest.json").read_text())["version"], "3.11.0")
        self.assertEqual((backup / "src/old.js").read_text(), "removed later")
        self.assertFalse((backup / "host/.update-probe").exists())
        self.assertEqual(list(self.root.parent.iterdir()), [self.root])  # nothing left next to the folder

    def test_apply_keeps_the_last_three_backups(self):
        for v in ("3.11.1", "3.11.2", "3.11.3", "3.11.4"):
            self.serve(tarball=release(v))
            self.m.update_apply({})
        self.assertEqual(len(list((self.m.CONFIG.parent / "backups").iterdir())), 3)

    def test_apply_does_nothing_when_github_is_not_newer(self):
        self.serve(tarball=release("3.11.0"))
        r = self.m.update_apply({})
        self.assertEqual((r["version"], r["changed"]), ("3.11.0", False))
        self.assertEqual((self.root / "src/a.js").read_text(), "old a")
        self.assertFalse((self.m.CONFIG.parent / "backups").exists())

    def test_apply_refuses_a_download_that_is_not_pr_atlas(self):
        self.serve(tarball=release("9.0.0", name="Other"))
        with self.assertRaises(RuntimeError):
            self.m.update_apply({})
        self.assertEqual((self.root / "src/old.js").read_text(), "removed later")

    def test_refuses_a_release_chrome_could_not_load(self):
        self.serve(tarball=release("3.11.1", {"src/a.js": "new a", "host/__pycache__/x.pyc": "bytecode"}))
        with self.assertRaisesRegex(RuntimeError, "refuse to load"):
            self.m.update_apply({})
        self.assertEqual((self.root / "src/a.js").read_text(), "old a")
        self.assertFalse((self.m.CONFIG.parent / "backups").exists())

    def test_unsafe_paths_are_refused_and_links_skipped(self):
        import tarfile
        bad = tarfile.TarInfo("pr-atlas-main/../../evil.txt"); bad.size = 1
        with self.assertRaises(RuntimeError):
            self.m.safe_extract(release("3.11.1", extra=[(bad, b"x")]), Path(tempfile.mkdtemp()) / "x")
        link = tarfile.TarInfo("pr-atlas-main/src/link.js"); link.type = tarfile.SYMTYPE; link.linkname = "/etc/passwd"
        top = self.m.safe_extract(release("3.11.1", extra=[(link, None)]), Path(tempfile.mkdtemp()) / "x")
        self.assertFalse(os.path.lexists(top / "src/link.js"))
        self.assertTrue((top / "src/a.js").is_file())

    def test_a_failed_copy_puts_the_old_version_back(self):
        self.serve(tarball=release("3.11.1"))
        real, calls = self.m.mirror, []
        def flaky(src, dst, top=True):
            calls.append(src)
            if len(calls) == 1:
                (Path(dst) / "src/a.js").write_text("half written")
                raise OSError("disk full")
            return real(src, dst, top)
        self.m.mirror = flaky
        with self.assertRaises(OSError):
            self.m.update_apply({})
        self.assertEqual((self.root / "src/a.js").read_text(), "old a")
        self.assertEqual(json.loads((self.root / "manifest.json").read_text())["version"], "3.11.0")

    def git_stub(self, status="", origin="https://github.com/icevita/pr-atlas.git"):
        (self.root / ".git").mkdir(exist_ok=True)
        cmds = []
        def run(cmd, cwd=None, env=None, timeout=300, check=True):
            cmds.append(cmd[1:])
            if cmd[1] == "status":
                return status
            if cmd[1] == "remote":
                return origin + "\n"
            if cmd[1] == "pull":
                (self.root / "manifest.json").write_text(json.dumps({"manifest_version": 3, "name": "PR Atlas", "version": "3.11.5"}))
            return ""
        self.m.run, self.m.which = run, (lambda name, env: "/usr/bin/" + name)
        return cmds

    def test_git_checkout_with_local_changes_is_left_alone(self):
        cmds = self.git_stub(status=" M src/a.js\n")
        with self.assertRaisesRegex(RuntimeError, "local changes"):
            self.m.update_apply({})
        self.assertNotIn(["pull", "--ff-only", "--quiet"], cmds)

    def test_git_checkout_of_another_repo_is_left_alone(self):
        cmds = self.git_stub(origin="git@github.com:someone/fork.git")
        with self.assertRaisesRegex(RuntimeError, "another repository"):
            self.m.update_apply({})
        self.assertNotIn(["pull", "--ff-only", "--quiet"], cmds)

    def test_clean_git_checkout_is_pulled(self):
        cmds = self.git_stub()
        r = self.m.update_apply({})
        self.assertIn(["pull", "--ff-only", "--quiet"], cmds)
        self.assertEqual((r["version"], r["changed"]), ("3.11.5", True))
        self.assertEqual((self.root / "src/old.js").read_text(), "removed later")  # git owns the files

    def test_calls_reach_the_update_functions(self):
        self.serve(manifest={"name": "PR Atlas", "version": "3.12.0"})
        self.m.handle_call({"type": "update-check", "id": "u1", "payload": {}})
        self.assertEqual(self.m.sent[-1]["id"], "u1")
        self.assertTrue(self.m.sent[-1]["ok"])
        self.assertEqual(self.m.sent[-1]["latest"], "3.12.0")


class CrossPlatform(unittest.TestCase):
    """Windows and Linux specifics. The Windows branches run here with WINDOWS switched on and the OS calls stubbed:
    there is no Windows machine in CI, so this checks our logic, not Windows itself."""

    def test_linux_dirs_follow_xdg(self):
        m = load()
        m.MAC, m.WINDOWS = False, False
        old = dict(os.environ)
        try:
            os.environ["XDG_CACHE_HOME"], os.environ["XDG_CONFIG_HOME"] = "/x/cache", "/x/conf"
            self.assertEqual(m.platform_dirs(), (Path("/x/cache/pr-atlas"), Path("/x/conf/pr-atlas/config.json")))
            del os.environ["XDG_CACHE_HOME"], os.environ["XDG_CONFIG_HOME"]
            self.assertEqual(m.platform_dirs(), (m.HOME / ".cache" / "pr-atlas", m.HOME / ".config" / "pr-atlas" / "config.json"))
        finally:
            os.environ.clear(); os.environ.update(old)

    def test_windows_dirs_are_in_local_appdata(self):
        m = load()
        m.MAC, m.WINDOWS = False, True
        old = os.environ.get("LOCALAPPDATA")
        os.environ["LOCALAPPDATA"] = "/u/AppData/Local"
        try:
            cache, conf = m.platform_dirs()
        finally:
            os.environ.pop("LOCALAPPDATA") if old is None else os.environ.__setitem__("LOCALAPPDATA", old)
        self.assertEqual(cache, Path("/u/AppData/Local/PR-Atlas/Cache"))
        self.assertEqual(conf, Path("/u/AppData/Local/PR-Atlas/config.json"))

    def test_cache_is_never_behind_a_deny_rule(self):
        # Claude deny rules beat allow rules: the run folder lives in the cache, so no deny rule may cover it
        m = load()
        home = str(m.HOME)
        for cache in ("~/Library/Caches/PR-Atlas", "~/.cache/pr-atlas", "~/AppData/Local/PR-Atlas/Cache"):
            for rule in m.SECRET_DIRS:
                base = rule[:-3] if rule.endswith("/**") else rule
                self.assertFalse(cache == base or cache.startswith(base + "/"), (cache, rule))
        self.assertTrue(home)

    def test_claude_rules_use_posix_paths_on_windows(self):
        m = load()
        m.WINDOWS = True

        class FakePath:
            def __init__(self, p): self.p = p
            def resolve(self): return self
            def __str__(self): return self.p
        m.Path = FakePath
        m.os = type("O", (), {"path": type("P", (), {"splitdrive": staticmethod(lambda p: (p[:2], p[2:]) if p[1:2] == ":" else ("", p))})})
        self.assertEqual(m.claude_abs(r"C:\Users\Jane Doe\AppData\Local\PR-Atlas\Cache\runs\x"), "//c/Users/Jane Doe/AppData/Local/PR-Atlas/Cache/runs/x")

    @unittest.skipIf(os.name == "nt", "POSIX paths")
    def test_claude_rules_on_posix(self):
        m = load()
        self.assertEqual(m.claude_abs("/tmp"), "/" + str(Path("/tmp").resolve()))
        flags = m.isolation_flags("--settings --setting-sources", ["/tmp"])
        self.assertIn("Read(/%s/**)" % str(Path("/tmp").resolve()), flags)
        self.assertIn("Read(~/AppData/Roaming/**)", flags)

    def test_npm_cmd_shim_runs_node_directly(self):
        m = load()
        d = Path(tempfile.mkdtemp())
        script = d / "node_modules" / "@openai" / "codex" / "bin" / "codex.js"
        script.parent.mkdir(parents=True)
        script.write_text("")
        (d / "node.exe").write_text("")
        shim = d / "codex.cmd"
        # the shape npm's cmd-shim writes (backslashes; this test maps them to the local separator)
        shim.write_text('@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n'
                        'IF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\n'
                        'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n')
        self.assertEqual(m.win_argv([str(shim), "exec", '-c', 'a="b"']), [str(d / "node.exe"), str(script), "exec", "-c", 'a="b"'])
        self.assertEqual(m.win_argv(["C:/x/claude.exe", "-p"]), ["C:/x/claude.exe", "-p"])  # real executables are left alone
        other = d / "other.cmd"
        other.write_text("@echo off\r\nsomething %*\r\n")
        self.assertEqual(m.win_argv([str(other), "a"]), [str(other), "a"])

    def test_codex_on_windows_reads_its_package_not_all_of_appdata(self):
        m = load()
        m.WINDOWS = True
        home = Path(tempfile.mkdtemp()).resolve()  # resolve: Windows temp folders can be 8.3 short names
        m.HOME = home
        pkg = home / "AppData" / "Roaming" / "npm" / "node_modules" / "@openai" / "codex" / "bin"
        pkg.mkdir(parents=True)
        (pkg / "codex.js").write_text("")
        node = home / "nodejs"
        node.mkdir()
        m.win_argv = lambda cmd: [str(node / "node.exe"), str(pkg / "codex.js")] + list(cmd[1:])
        prof = m.codex_permissions(str(home / "AppData" / "Roaming" / "npm" / "codex.cmd"), [])
        self.assertIn(json.dumps(str(pkg)), prof)
        self.assertIn(json.dumps(str(node)), prof)
        for broad in (home / "AppData" / "Roaming", home / "AppData", home):
            self.assertNotIn(json.dumps(str(broad)) + '="read"', prof)

    def test_pid_alive_never_signals_on_windows(self):
        m = load()
        m.WINDOWS = True
        seen = []
        m._win_pid_alive = lambda pid: seen.append(pid) or True
        m.os = type("O", (), {"kill": lambda *a: self.fail("os.kill would terminate the process on Windows")})
        self.assertTrue(m.pid_alive(1234))
        self.assertEqual(seen, [1234])

    def test_cancel_kills_the_whole_tree_on_windows(self):
        m = load()
        m.WINDOWS = True
        calls = []
        m.subprocess = type("S", (), {"run": staticmethod(lambda cmd, **kw: calls.append(cmd)), "DEVNULL": -3})
        m.kill_tree(4321)
        self.assertEqual(calls, [["taskkill", "/PID", "4321", "/T", "/F"]])

    def test_worker_detaches_on_windows_and_falls_back_without_breakaway(self):
        m = load()
        m.WINDOWS = True
        flags = []

        class P:
            def __init__(self, cmd, creationflags=0, **kw):
                flags.append(creationflags)
                if creationflags & 0x01000000:
                    raise OSError("access denied")  # Chrome's job object does not allow breakaway
        m.subprocess = type("S", (), {"Popen": P, "DEVNULL": -3, "STDOUT": -2})
        m.spawn_detached(["py", "w"], None, {})
        self.assertEqual(len(flags), 2)
        self.assertTrue(flags[0] & 0x01000000 and flags[0] & 0x08000000 and flags[0] & 0x200)
        self.assertEqual(flags[1], 0x08000000 | 0x200)

    @unittest.skipIf(os.name == "nt", "POSIX only")
    def test_posix_worker_gets_its_own_session(self):
        m = load()
        seen = {}

        class P:
            def __init__(self, cmd, **kw): seen.update(kw)
        m.subprocess = type("S", (), {"Popen": P, "DEVNULL": -3, "STDOUT": -2})
        m.spawn_detached(["py", "w"], None, {})
        self.assertTrue(seen.get("start_new_session"))

    def test_real_worker_lifecycle_on_this_os(self):
        # spawn a real detached process, see it alive, stop its tree, see it gone
        m = load()
        import subprocess as sp, sys as _sys
        p = m.spawn_detached([_sys.executable, "-c", "import time; time.sleep(30)"], sp.DEVNULL, dict(os.environ))
        self.assertTrue(m.pid_alive(p.pid))
        m.kill_tree(p.pid)
        p.wait(timeout=10)
        self.assertFalse(m.pid_alive(p.pid))

    def test_tool_path_has_os_specific_dirs(self):
        m = load()
        m.MAC, m.WINDOWS = False, False
        self.assertIn("/snap/bin", m.extra_tool_dirs())
        self.assertIn(str(m.HOME / ".local" / "bin"), m.extra_tool_dirs())
        m.WINDOWS = True
        os.environ.setdefault("APPDATA", "/r")
        self.assertTrue(any(d.endswith("npm") for d in m.extra_tool_dirs()))
        self.assertTrue(any("Git" in d for d in m.extra_tool_dirs()))
        self.assertEqual(m.env_for_tools()["PYTHONUTF8"], "1")


class LinuxInstaller(unittest.TestCase):
    """Runs host/install-linux.sh for real against a throwaway HOME."""

    @unittest.skipUnless(sys.platform.startswith("linux"), "Linux only")
    def test_install_registers_wrapper_and_self_test_runs(self):
        import subprocess as sp, shutil as sh
        home = Path(tempfile.mkdtemp())
        (home / ".config" / "google-chrome").mkdir(parents=True)
        (home / ".config" / "BraveSoftware" / "Brave-Browser").mkdir(parents=True)
        bin_ = home / ".local" / "bin"
        bin_.mkdir(parents=True)
        fake = bin_ / "claude"
        fake.write_text("#!/bin/sh\n[ \"$1\" = --version ] && echo '9.9.9 (Claude Code)'\n")
        fake.chmod(0o755)
        here = Path(HOST).parent
        shell = home / "login-shell"  # stands in for the user's login shell, so the machine's own CLIs don't leak in
        shell.write_text('#!/bin/sh\necho "__PA_PATH__$HOME/.local/bin:/usr/bin:/bin"\n')
        shell.chmod(0o755)
        env = {"HOME": str(home), "PATH": "/usr/bin:/bin:" + os.path.dirname(sys.executable), "SHELL": str(shell)}
        r = sp.run(["bash", str(here / "install-linux.sh")], env=env, capture_output=True, text=True, timeout=120)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        for b in ("google-chrome", "BraveSoftware/Brave-Browser"):
            man = json.loads((home / ".config" / b / "NativeMessagingHosts" / "com.pratlas.claude.json").read_text())
            self.assertEqual(man["name"], "com.pratlas.claude")
            self.assertEqual(man["type"], "stdio")
            self.assertEqual(man["path"], str(home / ".local" / "share" / "pr-atlas" / "pr-atlas-host"))
            self.assertEqual(len(man["allowed_origins"]), 2)
        self.assertFalse((home / ".config" / "chromium" / "NativeMessagingHosts").exists())
        self.assertTrue((home / ".config" / "pr-atlas" / "config.json").exists())
        self.assertIn('"claude": "9.9.9"', r.stdout)  # the self-test went through the wrapper and found our CLI
        # speak native messaging to the wrapper, as Chrome does
        import struct
        body = json.dumps({"type": "ping"}).encode()
        p = sp.run([man["path"], "chrome-extension://adabhbfbnhdnkkmcniocbgdapnmbigkh/"], input=struct.pack("=I", len(body)) + body,
                   capture_output=True, env={"HOME": str(home), "PATH": "/usr/bin:/bin"}, timeout=60)
        (n,) = struct.unpack("=I", p.stdout[:4])
        reply = json.loads(p.stdout[4:4 + n])
        self.assertEqual(reply["type"], "pong")
        self.assertEqual(reply["agents"]["claude"], "9.9.9")
        # uninstall removes the registrations
        sp.run(["bash", str(here / "uninstall-linux.sh")], env=env, capture_output=True, timeout=60)
        self.assertFalse((home / ".config" / "google-chrome" / "NativeMessagingHosts" / "com.pratlas.claude.json").exists())
        self.assertFalse((home / ".local" / "share" / "pr-atlas").exists())

    @unittest.skipUnless(sys.platform.startswith("linux"), "Linux only")
    def test_install_saves_the_admin_settings_and_a_rerun_keeps_them(self):
        import subprocess as sp
        home = Path(tempfile.mkdtemp())
        (home / ".config" / "google-chrome").mkdir(parents=True)
        shell = home / "login-shell"
        shell.write_text('#!/bin/sh\necho "__PA_PATH__/usr/bin:/bin"\n')
        shell.chmod(0o755)
        env = {"HOME": str(home), "PATH": "/usr/bin:/bin:" + os.path.dirname(sys.executable), "SHELL": str(shell)}
        here = Path(HOST).parent
        locked = dict(env, PR_ATLAS_AGENT_LOCK="claude", PR_ATLAS_SELF_UPDATE="off", PR_ATLAS_REQUIRE_RESTRICTED="1")
        r = sp.run(["bash", str(here / "install-linux.sh")], env=locked, capture_output=True, text=True, timeout=120)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        conf = home / ".config" / "pr-atlas" / "config.json"
        want = {"agent_lock": "claude", "self_update": False, "require_restricted": True}
        self.assertEqual({k: v for k, v in json.loads(conf.read_text()).items() if k in want}, want)
        self.assertIn("use_subscription", json.loads(conf.read_text()))
        r = sp.run(["bash", str(here / "install-linux.sh")], env=env, capture_output=True, text=True, timeout=120)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual({k: v for k, v in json.loads(conf.read_text()).items() if k in want}, want)  # a plain re-run lifts nothing


class InstallersAgree(unittest.TestCase):
    """The installers for each OS must register the same host name and extension IDs, and put files where the helper looks.
    The PowerShell scripts are checked as text: there is no Windows machine in CI to run them."""

    def read(self, rel):
        return (Path(HOST).parent.parent / rel).read_text(encoding="utf-8")

    def test_same_host_name_and_extension_ids(self):
        mac = self.read("host/Install-Claude-Helper.command")
        for rel in ("host/install-linux.sh", "host/Install-Helper-Windows.ps1"):
            other = self.read(rel)
            for token in ("com.pratlas.claude", "adabhbfbnhdnkkmcniocbgdapnmbigkh", "dkhjlcnkihdmphcanbipoomphadcpilc"):
                self.assertIn(token, mac)
                self.assertIn(token, other, rel)

    def test_windows_installer_matches_the_helper(self):
        ps = self.read("host/Install-Helper-Windows.ps1")
        self.assertIn("Join-Path $env:LOCALAPPDATA 'PR-Atlas'", ps)  # = platform_dirs() on Windows
        self.assertIn("pr-atlas-host.cmd", ps)
        self.assertIn("-X utf8", ps)
        for key in (r"Software\Google\Chrome", r"Software\Microsoft\Edge", r"Software\BraveSoftware\Brave-Browser"):
            self.assertIn(key, ps)
        self.assertNotIn("HKLM", ps)  # never needs admin
        un = self.read("host/Uninstall-Helper-Windows.ps1")
        self.assertIn(r"Software\Google\Chrome", un)

    def test_one_liners_point_at_the_right_installers(self):
        if not (Path(HOST).parent.parent / "install.sh").exists():
            self.skipTest("install.sh and install.ps1 live in the public repo only")
        sh = self.read("install.sh")
        self.assertIn("host/install-linux.sh", sh)
        self.assertIn("host/Install-Claude-Helper.command", sh)
        self.assertIn(r"host\Install-Helper-Windows.ps1", self.read("install.ps1"))
        modals = self.read("src/panel/modals.js")
        for cmd in ("install.sh | zsh", "install.sh | bash", "install.ps1 | iex"):
            self.assertIn(cmd, modals)
        self.assertIn("refs/tags/$TAG", sh)
        self.assertIn("refs/tags/$Tag", self.read("install.ps1"))

    def test_installers_pass_the_admin_settings_to_the_helper(self):
        for rel in ("host/Install-Claude-Helper.command", "host/install-linux.sh", "host/Install-Helper-Windows.ps1"):
            text = self.read(rel)
            for var, key in (("PR_ATLAS_AGENT_LOCK", "agent_lock="), ("PR_ATLAS_SELF_UPDATE", "self_update="), ("PR_ATLAS_REQUIRE_RESTRICTED", "require_restricted=")):
                self.assertIn(var, text, rel)
                self.assertIn(key, text, rel)
            self.assertIn("--configure", text, rel)

DIFF2 = ("diff --git a/src/a.ts b/src/a.ts\nindex 1..2 100644\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -10,4 +10,4 @@ function go() {\n"
         "   const a = 1;\n-  set(v);\n+  set(Number(v));\n   return a;\n   // end\n"
         "diff --git a/lock.json b/lock.json\nindex 1..2 100644\n--- a/lock.json\n+++ b/lock.json\n@@ -1 +1 @@\n-1\n+2\n")
FAST = {"pr": {"owner": "o", "repo": "r", "number": 1}, "diff": DIFF2,
        "files": [{"path": "src/a.ts", "status": "modified", "add": 1, "del": 1, "role": "logic"},
                  {"path": "lock.json", "status": "modified", "add": 1, "del": 1, "role": "generated"}],
        "groups": [{"id": "g1", "title": "Generated", "note": "", "paths": ["lock.json"]}]}


class FastRun(unittest.TestCase):
    """Presets, diff excerpts in the prompt, file numbers in the answer, and the partial guide."""
    def setUp(self):
        self.h = load()

    def test_excerpt_keeps_new_line_numbers_and_marks_removed_lines(self):
        e = self.h.excerpt(self.h.diff_parts(DIFF2)[0], 2000)
        self.assertIn("@@ function go() {", e)
        self.assertIn("  11+ set(Number(v));", e)
        self.assertIn("    - set(v);", e)
        self.assertIn("  10  const a = 1;", e)
        self.assertNotIn("// end", e, "one line of context only")
        self.assertIn("more lines", self.h.excerpt(self.h.diff_parts(DIFF2)[0], 30))

    def test_excerpts_skip_grouped_files_but_sample_each_group(self):
        text, left, samples = self.h.excerpts(FAST)
        self.assertIn("### #0 src/a.ts", text)
        self.assertNotIn("lock.json", text)
        self.assertEqual(left, [])
        self.assertIn("g1 sample: #1 lock.json", samples)
        text, left, _ = self.h.excerpts(FAST, budget=10)
        self.assertEqual((text, left), ("", [0]))

    def test_numbers_in_the_answer_become_paths(self):
        files = FAST["files"]
        data = {"ideas": [{"files": [{"f": 0}, {"f": "#1"}, {"f": 9}], "also": [{"f": "0"}]}], "risks": [{"f": True}],
                "edges": [{"from": 0, "to": "src/x.ts"}], "skim": [{"title": "t", "files": [1, 7]}]}
        d = self.h.ids_to_paths(data, files)
        self.assertEqual([f["path"] for f in d["ideas"][0]["files"]], ["src/a.ts", "lock.json", None])
        self.assertEqual(d["ideas"][0]["also"][0]["path"], "src/a.ts")
        self.assertIsNone(d["risks"][0]["path"])
        self.assertEqual((d["edges"][0]["from"], d["edges"][0]["to"]), ("src/a.ts", "src/x.ts"))
        self.assertEqual(d["skim"][0]["paths"], ["lock.json"])
        back = self.h.guide_to_ids(self.h.ids_to_paths({"ideas": [{"files": [{"f": 1}]}]}, files), files)
        self.assertEqual(back["ideas"][0]["files"][0]["f"], 1)

    def test_job_keys_separate_presets_with_the_same_model_and_effort(self):
        payload = dict(PAYLOAD, agent='codex', model='gpt-6.2-astra', effort='low')
        key = lambda preset: self.h.job_key('atlas', dict(payload, preset=preset))
        self.assertEqual(len({key('quick'), key('balanced'), key('custom')}), 3)
        old = key('balanced')
        self.h.CONFIG.write_text(json.dumps({'presets': {'codex': {'balanced': ['new-model', 'low']}}}))
        self.assertNotEqual(key('balanced'), old)

    def test_presets_pick_model_effort_and_tools(self):
        r = self.h.resolve_preset
        self.assertEqual(r("claude", {"preset": "quick"})[3], False)
        self.assertEqual(r("claude", {"preset": "balanced"})[:3], ("balanced",) + self.h.PRESETS["claude"]["balanced"])
        self.assertEqual(r("codex", {"preset": "deep", "model": "x", "effort": "low"})[1:3], self.h.PRESETS["codex"]["deep"])
        self.assertEqual(r("claude", {"preset": "custom", "model": "opus", "effort": "high"}), ("custom", "opus", "high", True))
        self.assertEqual(r("claude", {"model": "sonnet"}), ("", "sonnet", None, True), "older panels send no preset")
        self.assertEqual(r("claude", {"preset": "fast", "model": "--x"}), ("", None, None, True))
        self.h.CONFIG.write_text(json.dumps({"presets": {"claude": {"balanced": ["opus", "low"]}}}))
        self.assertEqual(r("claude", {"preset": "balanced"})[1:3], ("opus", "low"))

    def test_prompt_carries_the_excerpts_and_no_tools_in_quick(self):
        d = Path(tempfile.mkdtemp())
        p = self.h.build_prompt("atlas", FAST, d, False, "claude", tools=False, preset="quick")
        self.assertIn("set(Number(v));", p)
        self.assertIn("You have no tools", p)
        self.assertNotIn("files/NNNN.diff", p)
        self.assertIn("Refer to changed files by their number", p)
        p = self.h.build_prompt("atlas", FAST, d, True, "claude", tools=True, preset="balanced")
        self.assertIn("files/NNNN.diff", p)
        self.assertIn("Most PRs need 0-8 lookups", p)

    def test_panel_shows_the_same_presets_the_helper_runs(self):
        js = (Path(HOST).parent.parent / "src" / "panel" / "state.js").read_text()
        js = js[js.index("export const PRESETS"):]
        for agent, presets in self.h.PRESETS.items():
            line = re.search(r"\n  %s: \{(.*)\}" % agent, js).group(1)
            for name, (model, effort) in presets.items():
                self.assertIn("%s: ['%s', '%s']" % (name, model, effort), line, agent + " " + name)

    def test_preset_model_not_offered_falls_back_to_the_cli_default(self):
        h = self.h
        h.which = lambda name, env: "/usr/bin/" + name
        h.prepare_checkout = lambda *a: (Path(tempfile.mkdtemp()), "a" * 40)
        h.tighten = lambda *a, **k: None
        h.progress = lambda job, text, partial=None: None
        seen = []

        def runner(exe, prompt, cwd, read_dirs, model, effort, env, job, **kw):
            seen.append(model)
            if model:
                raise RuntimeError("The model 'gpt-6.2-astra' does not exist or you do not have access to it.")
            return json.dumps({"summary": "s", "ideas": [{"title": "t", "files": [{"f": 0}]}]}), {"turns": 1}
        h.AGENT_RUNNERS["codex"] = runner
        h.run_agent("atlas", dict(FAST, agent="codex", preset="balanced"), "j")
        self.assertEqual(seen, [self.h.PRESETS["codex"]["balanced"][0], None])
        seen.clear()
        with self.assertRaises(RuntimeError):
            h.run_agent("atlas", dict(FAST, agent="codex", preset="custom", model="gpt-x"), "j")
        self.assertEqual(seen, ["gpt-x"], "a model you chose yourself is never swapped")

    def test_json_written_twice_or_with_a_note_after_it(self):
        x = self.h.extract_json('{"summary": "draft", "ideas": []}\n{"summary": "final", "ideas": [1]}\nDone {see above}.')
        self.assertEqual(x["summary"], "final")
        with self.assertRaises(RuntimeError):
            self.h.extract_json('{"summary": "x", "ideas": [}')

    def test_partial_guide_has_only_complete_ideas(self):
        text = '{"summary": "Adds \\"x\\"", "order": "a", "ideas": [{"id": "i1", "title": "T {", "files": [{"f": 0}]}, {"id": "i2", "tit'
        g = self.h.partial_guide(text)
        self.assertEqual(g["summary"], 'Adds "x"')
        self.assertEqual([i["id"] for i in g["ideas"]], ["i1"])
        self.assertIsNone(self.h.partial_guide('{"summary": "x"'))

    def test_quick_run_has_no_checkout_and_no_tools(self):
        h = self.h
        h.which = lambda name, env: "/usr/bin/" + name
        h.claude_flags = lambda c, e: "--tools --add-dir --restricted --setting-sources --settings --strict-mcp-config"
        h.prepare_checkout = lambda *a: self.fail("Quick reads only the diff")
        h.tighten = lambda *a, **k: None
        h.progress = lambda job, text, partial=None: None
        calls = []

        def popen(cmd, cwd=None, **kw):
            calls.append((cmd, cwd))
            return FakeProc({"summary": "s", "ideas": [{"title": "t", "files": [{"f": 0}]}]})
        h.subprocess.Popen = popen
        data = h.run_agent("atlas", dict(FAST, preset="quick"), "j")
        cmd = calls[-1][0]
        self.assertEqual(cmd[cmd.index("--tools") + 1], "")
        self.assertIn("Read", cmd[cmd.index("--disallowedTools"):])
        self.assertIn("--model=" + h.PRESETS["claude"]["quick"][0], cmd)
        self.assertEqual(data["ideas"][0]["files"][0]["path"], "src/a.ts")
        self.assertFalse(data["_meta"]["repo"])

    @unittest.skipUnless(sys.platform == "darwin", "the ChatGPT app bundle is macOS only")
    def test_codex_prefers_the_newest_of_path_and_the_chatgpt_app(self):
        h = self.h
        d = Path(tempfile.mkdtemp())
        old, app = d / "bin" / "codex", d / "app" / "codex"
        for p, v in ((old, "0.30.0"), (app, "0.178.0-alpha.5")):
            p.parent.mkdir(parents=True)
            p.write_text("#!/bin/sh\necho codex-cli %s\n" % v)
            p.chmod(0o755)
        h.CODEX_BUNDLES = [str(app)]
        env = dict(os.environ, PATH=str(old.parent) + os.pathsep + "/usr/bin:/bin")
        self.assertEqual(h.which("codex", env), str(app))
        self.assertEqual(h.which("codex", dict(env, PATH="/usr/bin:/bin")), str(app), "found without PATH")


if __name__ == "__main__":
    unittest.main()
