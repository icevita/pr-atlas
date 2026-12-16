#!/usr/bin/env python3
"""Benchmark PR Atlas guide runs on pinned public pull requests, one run at a time.

    python3 tools/bench/bench.py --case kibana-182344 --config claude:sonnet:low --run
    python3 tools/bench/bench.py --case kibana-182344 --host-dir /path/to/older/pr-atlas --label before ...
    python3 tools/bench/bench.py --case kibana-182344            # score the saved results only, no AI calls

Each run drives the helper exactly as the panel does (same payload, same flags, same isolation), with the
helper taken from --host-dir (default: this checkout), so an older release can be measured on the same
revision. Raw CLI events are recorded to measure time to the first event, tool calls and tokens (cached
input separately). Results go to the PR Atlas cache, under benchmarks/<case>/<label>-<config>.json.

Subscription sign-in only: API key variables are removed from the environment of every run.
"""
import argparse
import importlib.util
import json
import os
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CODEX_APP = "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex"


def load_host(host_dir):
    spec = importlib.util.spec_from_file_location("pr_atlas_host_bench", str(Path(host_dir) / "host" / "pr_atlas_host.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def git(wt, *args):
    return subprocess.check_output(["git", "-C", str(wt), *args], text=True)


def payload_for(case, host_dir, wt, host):
    """The payload the panel would send: the static analysis of the diff, made by that version's analyzer."""
    diff = git(wt, "diff", "--no-ext-diff", "--no-textconv", case["base"], case["head"])
    js = """const A=require(%s), m=A.analyze({diff:require('fs').readFileSync(0,'utf8')}), t0=Date.now();
    const out = A.payloadFields ? A.payloadFields(m) : {digest:A.digest(m),files:m.files.map(({path,status,add,del,role})=>({path,status,add,del,role})),
      groups:m.groups.map(({id,title,note,paths})=>({id,title,note,paths}))};
    console.log(JSON.stringify(out));""" % json.dumps(str(Path(host_dir) / "src" / "analyzer.js"))
    t = time.monotonic()
    payload = json.loads(subprocess.check_output(["node", "-e", js], input=diff, text=True))
    local_ms = round((time.monotonic() - t) * 1000)
    paths = set(git(wt, "diff", "--name-only", case["base"], case["head"]).splitlines())
    if {f["path"] for f in payload["files"]} != paths:
        raise RuntimeError("Analyzer coverage mismatch")
    pr = case["pr"]
    payload.update(diff=diff, pr=dict(kind="github", host="github.com", owner=pr["owner"], repo=pr["repo"], number=pr["number"],
                                      title=case["title"], body=case.get("body", "")))
    return payload, paths, local_ms


def checkout(case, host):
    """The pinned head in PR Atlas's own private cache (the same place a real run uses)."""
    pr = case["pr"]
    slug = pr["owner"] + "__" + pr["repo"]
    wt = host.CACHE / "worktrees" / slug / case["head"][:12]
    if not (wt / ".git").exists():
        env = host.env_for_tools()
        wt2, head = host.prepare_checkout(dict(pr, kind="github"), None, env)
        if head != case["head"]:  # the PR moved on (or was squash merged): check out the pinned commit itself
            repo = host.CACHE / "repos" / slug
            safe = ["-c", "core.hooksPath=/dev/null", "-c", "core.symlinks=false", "-c", "filter.lfs.process=", "-c", "filter.lfs.smudge=", "-c", "filter.lfs.required=false"]
            subprocess.run(["git", *safe, "-C", str(repo), "fetch", "--quiet", "--filter=blob:none", "origin", case["head"]], check=True)
            subprocess.run(["git", *safe, "-C", str(repo), "worktree", "add", "--detach", "--quiet", str(wt), case["head"]], check=True)
        else:
            wt = wt2
    if git(wt, "rev-parse", "HEAD").strip() != case["head"]:
        raise RuntimeError("Unexpected checkout at " + str(wt))
    return wt


def run_one(case, host, payload, wt, agent, model, effort, preset=""):
    events, prog = [], []
    t0 = time.monotonic()
    orig_stream = host.stream_lines

    def stream_lines(cmd, cwd, env, stdin_text, timeout, on_event):
        for k in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "CODEX_API_KEY"):
            env.pop(k, None)  # subscription sign-in only

        def tee(ev):
            events.append((time.monotonic() - t0, ev))
            on_event(ev)
        return orig_stream(cmd, cwd, env, stdin_text, timeout, tee)

    host.stream_lines = stream_lines
    host.progress = lambda job, text, partial=None: prog.append((round(time.monotonic() - t0, 2), text))
    host.prepare_checkout = lambda *a: (wt, case["head"])
    if agent == "codex":
        real_which = host.which
        host.which = lambda name, env: CODEX_APP if name == "codex" else real_which(name, env)
    try:
        req = dict(payload, agent=agent, model=model, effort=effort)
        if preset:  # run the preset's code path (Quick: no tools, no checkout) with the model and effort under test
            host.PRESETS[agent][preset] = (model, effort)
            req["preset"] = preset
        data = host.run_agent("atlas", req, None)
    finally:
        host.stream_lines = orig_stream
    total = time.monotonic() - t0
    stats = event_stats(agent, events)
    first_partial = next((t for t, text in prog if text.startswith("Partial guide")), None)
    data["_bench"] = dict(seconds=round(total, 1), agent=agent, model=model, effort=effort, preset=preset, host=host.VERSION, progress=prog,
                          first_partial=first_partial, **stats)
    return data


def event_stats(agent, events):
    """Turns, tool calls, tokens and the first output of a run, from the raw CLI events."""
    s = {"tool_calls": 0, "first_event": None, "input": 0, "cached": 0, "cache_write": 0, "output": 0, "reasoning": 0, "turns": 0, "served": ""}
    for t, ev in events:
        typ = ev.get("type")
        if agent == "claude":
            if typ == "assistant":
                for b in (ev.get("message") or {}).get("content") or []:
                    if s["first_event"] is None:
                        s["first_event"] = round(t, 1)
                    if b.get("type") == "tool_use":
                        s["tool_calls"] += 1
            elif typ == "result":
                u = ev.get("usage") or {}
                s.update(input=int(u.get("input_tokens") or 0), cached=int(u.get("cache_read_input_tokens") or 0),
                         cache_write=int(u.get("cache_creation_input_tokens") or 0), output=int(u.get("output_tokens") or 0),
                         reasoning=int(((u.get("output_tokens_details") or {}).get("thinking_tokens")) or 0),
                         turns=ev.get("num_turns") or 0, served=", ".join((ev.get("modelUsage") or {}).keys()))
        elif agent == "codex":
            if typ in ("item.started", "item.completed") and s["first_event"] is None:
                s["first_event"] = round(t, 1)
            if typ == "item.started" and (ev.get("item") or {}).get("type") == "command_execution":
                s["tool_calls"] += 1
            if typ == "turn.completed":
                u = ev.get("usage") or {}
                cached = int(u.get("cached_input_tokens") or 0)
                s["input"] += int(u.get("input_tokens") or 0) - cached
                s["cached"] += cached
                s["output"] += int(u.get("output_tokens") or 0)
                s["reasoning"] += int(u.get("reasoning_output_tokens") or 0)
                s["turns"] += 1
    return s


def placement(data):
    close = {f["path"] for i in data["ideas"] for f in i["files"]}
    glance = {f["path"] for i in data["ideas"] for f in i.get("also", [])}
    skim = {p for g in data["skim"] for p in g["paths"]}
    return close, glance, skim


GENERIC_STEMS = {"index", "table", "components", "helpers", "utils", "types", "app", "constants", "footer", "string"}


def words(data, path):
    """What the guide says about one file: its own notes, its risks, and its idea when the idea names it."""
    out, name = [], path.split("/")[-1].lower()
    for i in data["ideas"]:
        mine = [f for f in i["files"] if f["path"] == path] + [a for a in i.get("also") or [] if a["path"] == path]
        for f in mine:
            out += [f.get("summary", ""), f.get("check", ""), f.get("gist", "")] + [s.get("note", "") for s in f.get("spots") or []]
        # idea text counts only when it names this file distinctly: "index" or "table" would credit other files
        stem = name.split(".")[0]
        if stem not in GENERIC_STEMS:
            idea = [i.get("what", ""), i.get("before", ""), i.get("after", "")] + list(i.get("points") or [])
            out += [t for t in idea if stem in t.lower()]
    out += [r.get("note", "") for r in data.get("risks") or [] if r["path"] == path]
    return "\n".join(out)


def score(case, data, paths):
    """Where the guide puts the files whose runtime behaviour changes (ground truth in the case), and which
    of the important behaviour changes it names. Text matching is a first pass; read the guide to confirm."""
    close, glance, skim = placement(data)
    gt = case.get("truth") or {}
    runtime = gt.get("runtime") or []
    where = lambda p: "close" if p in close else "glance" if p in glance else "skim" if p in skim else "missing"
    risky = {r["path"] for r in data.get("risks") or []}
    checks = []
    for c in gt.get("important") or []:
        p = next(x for x in paths if x.endswith(c["file"]))
        text = words(data, p).lower()
        named = any(k.lower() in text for k in c["keywords"])
        checks.append(dict(file=c["file"], where=where(p), risk=p in risky, named=named))
    rt = [where(p) for p in runtime]
    return dict(ideas=len(data["ideas"]), close=len(close), glance=len(glance), skim=len(skim),
                coverage="%d/%d" % (len(paths & (close | glance | skim)), len(paths)),
                runtime_seen="%d/%d" % (sum(1 for w in rt if w in ("close", "glance")), len(rt)) if rt else "",
                type_only_in_close=len([p for p in close if p in set(gt.get("type_only") or [])]),
                risks=len(data.get("risks") or []), checks=checks)


def table_row(label, data, sc):
    b = data.get("_bench") or {}
    meta = data.get("_meta") or {}
    u = meta.get("usage") or {}
    secs = b.get("seconds") or meta.get("seconds")
    imp = " ".join("%d:%s%s%s" % (k + 1, c["where"][0], "R" if c["risk"] else "", "+" if c["named"] else "")
                   for k, c in enumerate(sc["checks"]))
    named = sum(1 for c in sc["checks"] if c["named"] and c["where"] != "skim")
    return "| %s | %s | %s | %s | %s | %s | %s | %s | %s | %d/%d/%d | %s | %s | %s |" % (
        label, b.get("served") or b.get("model") or u.get("model"), b.get("effort") or "", secs, b.get("first_partial") or "",
        b.get("turns", u.get("turns")), b.get("tool_calls", ""),
        "%dk+%dk cached" % (round((b.get("input", 0) + b.get("cache_write", 0)) / 1000), round(b.get("cached", 0) / 1000)) if b else "%dk" % round((u.get("in") or 0) / 1000),
        "%dk" % round((b.get("output") or u.get("out") or 0) / 1000), sc["close"], sc["glance"], sc["skim"], sc["ideas"], sc["runtime_seen"],
        "%d/%d %s" % (named, len(sc["checks"]), imp))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--case", required=True)
    ap.add_argument("--config", action="append", default=[], help="agent:model:effort[:preset], e.g. claude:sonnet:low, claude:haiku:low:quick or codex:gpt-6-luna:")
    ap.add_argument("--host-dir", default=str(ROOT))
    ap.add_argument("--label", default="after")
    ap.add_argument("--run", action="store_true", help="run configs that have no saved result (uses your AI subscription)")
    a = ap.parse_args()
    cases = json.loads((HERE / "cases.json").read_text())
    case = cases[a.case]
    host = load_host(a.host_dir)
    out = host.CACHE / "benchmarks" / a.case
    out.mkdir(parents=True, exist_ok=True)
    wt = checkout(case, host)
    payload, paths, local_ms = payload_for(case, a.host_dir, wt, host)
    if len(paths) != case["files"]:
        raise RuntimeError("Unexpected diff: %d files" % len(paths))
    print("Case %s: %d files, local analysis %d ms (%s analyzer)" % (a.case, len(paths), local_ms, a.label))
    if a.run:
        for c in a.config:
            agent, model, effort, preset = (c.split(":") + ["", "", ""])[:4]
            dest = out / ("%s-%s.json" % (a.label, c.replace(":", "-").rstrip("-")))
            if dest.exists():
                continue
            print("Running", a.label, c, flush=True)
            data = run_one(case, host, payload, wt, agent, model, effort, preset)
            data["_bench"]["local_ms"] = local_ms
            dest.write_text(json.dumps(data, indent=1))
    for k, c in enumerate(case.get("truth", {}).get("important") or []):
        print("important %d: %s" % (k + 1, c["file"]))
    print("| run | model | effort | seconds | first partial | turns | tool calls | input | output | close/glance/skim | ideas | runtime files seen | important (c/g/s, R=risk, +=named) |")
    print("|---|---|---|---|---|---|---|---|---|---|---|---|---|")
    for name, f in case.get("saved", {}).items():
        p = host.CACHE / "results" / (f + ".json")
        if p.exists():
            d = json.loads(p.read_text())
            print(table_row(name, d, score(case, d, paths)))
    for p in sorted(out.glob("*.json")):
        d = json.loads(p.read_text())
        print(table_row(p.stem, d, score(case, d, paths)))


if __name__ == "__main__":
    main()
