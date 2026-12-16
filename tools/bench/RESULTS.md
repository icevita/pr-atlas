# Speed and quality benchmarks (16 Dec 2026)

Measured with `tools/bench/bench.py` on a Mac Studio, one run at a time, subscription sign-in only
(Claude Code 2.1.337 on a Max plan; the Codex 0.178.0-alpha.5 that ships with the ChatGPT app, signed in with
ChatGPT). "Before" is 3.17.1 (`gh/main` 2792801); "after" is this branch. Every number is one run, so expect
some run-to-run spread (see Haiku below).

## Cases

- **elastic/kibana#182344** (432 files, head `1c50003`): "Fix `useCallback` types for React 18". 398 files only
  change TypeScript types; 34 change what runs. The ground truth comes from compiling every file before and
  after with TypeScript (`tools/bench/ts_runtime_diff.js`) and comparing the emitted JavaScript, not from any
  model's output. 13 of the 34 are behaviour changes a reviewer must not miss (numeric coercion in
  `base_snooze_panel.tsx`, empty input becoming 0 in `color_ranges_item.tsx`, default sort in `field_table.tsx`,
  `valueAsNumber` in the EQL footer, `iNames.join(',')`, sort validation in two ML tables, and others listed in
  `cases.json`).
- **n8n-io/n8n#47722** (47 files, head `d8480cc`): "Add credential causes to the Won't execute filter", a
  backend + frontend business-logic change. Judged by reading the diff and checking the guides' claims in the code.

## Kibana #182344 (432 files)

Columns: total seconds; seconds until the first idea is on screen (Claude streams ideas; Codex has no
partial output); tool calls; tokens; files the guide asks to read closely / glance at / skim; how many of the
34 runtime-changing files are outside Skim; how many of the 13 must-catch behaviour changes the guide names
outside Skim.

| Run | Model · effort | Seconds | First idea | Tool calls | Input (+cached) | Output | Close/glance/skim | Ideas | Runtime files read | Must-catch named |
|---|---|---|---|---|---|---|---|---|---|---|
| before, saved baseline | Fable 5.2 · default | 320 | | 83 turns | 827k | 38k | 28/19/385 | 6 | 27/34 | 12/13 |
| before, saved baseline | Fable 5.2 · default | 274 | | 50 turns | 386k | 33k | 18/25/389 | 3 | 20/34 | 8/13 |
| before | Haiku · low | 167 | | 22 | 64k+318k | 47k | 12/7/413 | 3 | 2/34 | 1/13 |
| before | Haiku · medium | 329 | | 38 | 87k+694k | 93k | 16/8/408 | 3 | 6/34 | 3/13 |
| before | Sonnet · low | 13 | | 3 | 11k+26k | 2k | 3/1/428 | 1 | 2/34 | 0/13 |
| before | Sonnet · medium | 36 | | 6 | 46k+77k | 5k | 10/12/410 | 2 | 5/34 | 0/13 |
| before | GPT-6 Luna · medium | 56 | | 2 | 18k+45k | 3k | 4/6/422 | 1 | 4/34 | 1/13 |
| before | GPT-6.2 Sol · low | 252 | | 28 | 28k+158k | 12k | 12/4/416 | 5 | 9/34 | 3/13 |
| before | GPT-6.2 Astra · low | 203 | | 5 | 21k+113k | 10k | 6/4/422 | 3 | 4/34 | 1/13 |
| **after, Quick** | Sonnet · low, no tools | **22** | 13 | 0 | 35k+1k | 3k | 13/19/400 | 2 | 24/34 | 10/13 |
| after | Sonnet · low | 28 | 19 | 0 | 35k+4k | 4k | 24/25/383 | 3 | 34/34 | 11/13 |
| **after, Balanced** | Sonnet · medium | **26** | 17 | 0 | 35k+4k | 4k | 18/31/383 | 2 | 34/34 | **13/13** |
| after | Opus · low | 19 | 14 | 0 | 35k+4k | 2k | 10/11/411 | 2 | 19/34 | 9/13 |
| **after, Deep** | Opus · medium | **74** | 57 | 9 | 43k+264k | 8k | 13/36/383 | 3 | 34/34 | 12/13 |
| after | Fable 5.2 · default | 72 | 28 | 6 | 44k+44k | 8k | 24/20/388 | 6 | 31/34 | 13/13 |
| after | Haiku · low | 12 | 10 | 0 | 35k+5k | 2k | 4/40/388 | 1 | 32/34 | 10/13 |
| after | Haiku · low, no tools | 92 | 83 | 0 | 36k+1k | 20k (17k thinking) | 20/8/404 | 5 | 25/34 | 8/13 |
| after | GPT-6 Luna · low, no tools | 56 | | 0 | 24k+8k | 3k | 14/9/409 | 4 | 17/34 | 5/13 |
| after | GPT-6 Luna · medium | 46 | | 1 | 26k+41k | 2k | 9/14/409 | 3 | 14/34 | 3/13 |
| after | GPT-6.2 Sol · low | 81 | | 1 | 27k+45k | 4k | 18/9/405 | 6 | 23/34 | 9/13 |
| **after, Codex Quick** | GPT-6.2 Astra · low, no tools | **52** | | 0 | 21k+13k | 2k | 12/11/409 | 5 | 21/34 | 8/13 |
| **after, Codex Balanced** | GPT-6.2 Astra · low | **49** | | 0 | 25k+10k | 2k | 13/13/406 | 5 | 25/34 | 10/13 |
| **after, Codex Deep** | GPT-6.2 Astra · medium | **73** | | 4 | 27k+80k | 3k | 12/19/401 | 5 | 27/34 | 11/13 |

Local work: the static analysis of the 432-file diff takes 70 to 140 ms, and the quick outline shows before
any AI starts. The digest sent to the AI went from 71 KB to 11 KB, and the whole prompt (digest + the
changed lines of the 34 files that need reading + one sample per group) is about 35k tokens.

## n8n #47722 (47 files)

| Run | Model · effort | Seconds | First idea | Tool calls | Input (+cached) | Output | Close/glance/skim | Ideas | Risks |
|---|---|---|---|---|---|---|---|---|---|
| before | Sonnet · medium | 46 | | 6 | 26k+42k | 7k | 14/24/9 | 3 | 3 |
| before | GPT-6.2 Astra · low | 79 | | 15 | 15k+53k | 4k | 13/20/14 | 3 | 1 |
| after, Quick | Sonnet · low, no tools | 28 | 14 | 0 | 67k+2k | 4k | 14/30/3 | 3 | 3 |
| **after, Balanced** | Sonnet · medium | **29** | **9** | 0 | 68k+4k | 4k | 15/24/8 | 4 | 2 |
| after, Deep | Opus · medium | 62 | 33 | 1 | 68k+76k | 7k | 15/29/3 | 4 | 0 |
| after, Codex Quick | GPT-6.2 Astra · low, no tools | 52 | | 0 | 45k+10k | 2k | 13/18/16 | 3 | 2 |
| **after, Codex Balanced** | GPT-6.2 Astra · low | **56** | | 0 | 46k+10k | 3k | 14/17/16 | 3 | 2 |
| after, Codex Deep | GPT-6.2 Astra · medium | 56 | | 0 | 46k+10k | 3k | 14/14/19 | 3 | 2 |

All n8n guides cover the same three layers (provider and SQL for the new causes, per-cause counts in the
list service, the callout UI) with the right files. Checked claims: the `UNION ALL` helper does throw on a
shared parameter name; the list service does skip per-cause counts on the folder branch (the code says the
list never asks for folders with this filter on, which the guides' "risk" leaves out); credential slots
without an id are not matched by the credential queries (the PR itself mentions this gap).

## What the guides got right and wrong (Kibana)

- Before: every fast configuration put almost all 34 runtime changes into Skim with the 398 type-only files.
  Sonnet saw 2 to 5 of them, Haiku 2 to 6; Codex 4 to 9. Only Fable found most of them, and took 4.5 to 5.5
  minutes.
- After: 383 of the 398 type-only files are recognised locally (0 false positives against the compiler) and
  grouped as "TypeScript types only", so the AI reads the 34 that matter plus 15 type-only files the detector
  leaves for it. Sonnet medium named all 13 must-catch changes, including the `+targetValue` empty-input case,
  `valueAsNumber` returning NaN, and the `field_table` default sort.
- Errors that remain: Sonnet and Codex both say clearing the snooze interval is "ignored" or "cannot be
  cleared". In fact `Number('')` is 0, so an empty field becomes 0 (the NaN guard only skips values `Number` cannot parse).
  Several guides flag `timelineType` being dropped from `createTimeline` as a risk; the callee never reads
  it, so that is a false alarm (they word it as a question). No guide invented files or lines; the helper
  rejects any line that is not in the diff.

## Recommended defaults

| Preset | Claude Code | Codex | Why |
|---|---|---|---|
| Quick | Sonnet · low, no tools, no checkout | GPT-6.2 Astra · low, no tools | Starts at once on a repo it has never cloned. Haiku was not chosen: on the same prompt it once spent 17k tokens thinking (92 s) and once wrote a single idea. Luna missed most behaviour changes. |
| Balanced (default) | Sonnet · medium | GPT-6.2 Astra · low | Best quality per second on both PRs. Sonnet medium was no slower than low here and named all 13 must-catch changes. Astra low beat Sol low and Luna on quality and speed. |
| Deep | Opus · medium | GPT-6.2 Astra · medium | Looks up callers in the repository (9 lookups on Kibana) and marks more risks. Fable at its default effort scored as well in 72 s, but is not on every plan; pick it under Custom. |

If a plan or CLI version does not offer a preset's model, the helper says so and runs the CLI's default model
once instead (a model chosen under Custom is never swapped).

## Targets

| Target | Result |
|---|---|
| Local overview under 1 s | 70 to 140 ms on 432 files |
| 50 files in 10 to 20 s | Claude: first idea after 9 s, full guide 29 s (Quick 28 s). Codex: 52 to 56 s. Not met for the full guide: the prompt carries every changed line of all 47 files (68k tokens), and writing the guide takes the rest. |
| 100 files in 20 to 40 s | Not measured on its own PR; the 47-file and 432-file runs bracket it at about 26 to 30 s for Claude. |
| 432 files in 45 to 90 s | Claude Balanced 26 s, Deep 74 s; Codex Balanced 49 s, Deep 73 s. Met. |

## Limitations

- One run per configuration. Run-to-run spread is real (Haiku no tools: 92 s with 17k thinking tokens).
- Codex prints nothing until it is done, so its runs show no partial guide; only Claude Code streams ideas.
- Type-only detection is for TypeScript (`.ts`, `.tsx`, `.mts`, `.cts`); format-only detection covers JS and TS.
  Other languages still go to the AI with their full excerpts.
- The excerpt budget is 120k characters (about 30k tokens). On PRs with more changed lines than that, the
  most important files get excerpts and the rest are read from the per-file diffs as before.
- The Copilot CLI presets were not benchmarked (no Copilot plan here); they only set its effort.
