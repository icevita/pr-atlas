# Speed and quality benchmarks (16 Dec 2026)

Measured with `tools/bench/bench.py` and `tools/bench/codex_matrix.py` on a Mac Studio, one run at a time,
subscription sign-in only (Claude Code 2.1.337 on a Max plan; the Codex 0.178.0-alpha.5 that ships with the
ChatGPT app, signed in with ChatGPT). "Before" is 3.17.1 (`gh/main` 2792801); "after" is this branch.

Round 1 ran every configuration once. A review (by Codex) pointed out that one run is not enough, that the
keyword score is not proof of a correct explanation, that Deep had not been run with its own instructions,
and that GPT-6.3 Astra was not tested. Round 2 fixes all four: three runs per configuration on three PRs,
a hand-graded audit of the must-catch changes, Deep with its real instructions, and GPT-6.3 Astra.

## Cases

- **elastic/kibana#182344** (432 files, head `1c50003`): "Fix `useCallback` types for React 18". 398 files only
  change TypeScript types; 34 change what runs. The ground truth comes from compiling every file before and
  after with TypeScript (`tools/bench/ts_runtime_diff.js`) and comparing the emitted JavaScript, not from any
  model's output. 13 of the 34 are behaviour changes a reviewer must not miss (numeric coercion in
  `base_snooze_panel.tsx`, empty input becoming 0 in `color_ranges_item.tsx`, default sort in `field_table.tsx`,
  `valueAsNumber` in the EQL footer, `iNames.join(',')`, sort validation in two ML tables, and others listed in
  `cases.json`).
- **n8n-io/n8n#47722** (47 files, head `d8480cc`): "Add credential causes to the Won't execute filter", a
  backend + frontend business-logic change.
- **n8n-io/n8n#47588** (17 files, head `88e98b3`): "Decide the failure of an execution only from the execution
  row", a backend refactor.

## Recommended defaults (round 2)

| Preset | Claude Code | Codex |
|---|---|---|
| Quick (diff only, no checkout) | Sonnet · low | GPT-6.2 Astra · low |
| Balanced (default) | Sonnet · medium | **GPT-6.3 Astra · low** (was 6.2 Astra low in round 1) |
| Deep | Opus · medium | **GPT-6.3 Astra · medium** (was 6.2 Astra medium) |

- Claude Balanced stays Sonnet medium: three runs on each PR were fast and steady, and it was right on 10 to 12
  of the 13 must-catch changes by hand. Opus with the Deep instructions was the most accurate (13 of 13, and
  the only run that worked out that the dropped `query` in the search bar was already a no-op), at 2 to 4 times
  the time.
- Codex Balanced moves to GPT-6.3 Astra low. It is about twice as slow as 6.2 Astra low, but it never left a
  file unclassified, read 30 of 34 runtime changes every time (6.2: 25 or 26), and was right on 13 of 13 in the
  hand-graded run (6.2: 8, with 2 missed outright). Quality comes first; 6.2 Astra low stays as Quick.
- Codex Deep (6.3 Astra medium with the Deep instructions) was not measurably better than 6.3 Astra low in the
  one run it had. It is the preset for "think longer", not a proven upgrade.
- GPT-6.2 Sol medium was as slow as 6.3 Astra and less accurate. Haiku and Luna were left out in round 1.

## Round 2: speed, three runs each (seconds, min to max)

| Config | Kibana 432 files | n8n 47 files | n8n refactor 17 files | First idea (Claude) |
|---|---|---|---|---|
| Claude Quick: Sonnet · low, no tools | 22 / 29 / 32 | 28 / 30 / 27 | 15 (1 run) | 12 to 17 s on Kibana, 12 to 14 s on n8n |
| **Claude Balanced: Sonnet · medium** | 26 / 27 / 26 | 29 / 30 / 30 | 17 / 15 / 14 | 14 to 18 s on Kibana, 9 to 12 s on n8n |
| Claude Deep: Opus · medium, Deep instructions | 120 (1 run) | 70 (1 run) | 40 (1 run) | 90 / 48 / 31 s |
| Codex: GPT-6.2 Astra · low (Quick) | 52 to 61 | 55 to 63 | 32 to 35 | no partial output |
| Codex: GPT-6.2 Astra · medium | 62 to 67 | 69 to 74 | 34 to 36 | |
| **Codex Balanced: GPT-6.3 Astra · low** | 104 to 117 | 91 to 97 | 37 to 39 | |
| Codex: GPT-6.3 Astra · medium | 108 to 123 | 91 to 98 | 40 to 41 | |
| Codex Deep: GPT-6.3 Astra · medium, Deep instructions | 119 (1 run) | 96 (1 run) | | |
| Codex: GPT-6.2 Sol · medium | 111 to 117 | 90 to 93 | 36 to 43 | |

## Round 2: quality on Kibana

Automatic columns are per run (three runs). "Unclassified" is files the guide left out, which 3.17 showed
as "Usually safe to skim" and this branch now shows as "Files to check individually". The keyword score now
only credits text about the file itself (round 1 also credited idea text that mentioned a generic name such as
"index" or "table", which over-counted Codex 6.2 Astra by one).

| Config | Runtime files read (of 34) | Unclassified files | Must-catch, keyword (of 13) | Must-catch, graded by hand: right / vague / wrong / missed |
|---|---|---|---|---|
| Claude Sonnet · medium | 34, 34, 34 | 0, 0, 0 | 13, 13, 12 | run 1: 10 / 2 / 1 / 0 |
| Claude Sonnet · low, no tools | 24, 34, 34 | 14, 0, 0 | 10, 12, 13 | run 1: 9 / 1 / 2 / 1 |
| Claude Opus · medium, Deep | 34 | 0 | 13 | 13 / 0 / 0 / 0 |
| Claude Fable 5.2 (round 1, for reference) | 31 | 0 | 13 | 13 / 0 / 0 / 0 |
| Codex 6.2 Astra · low | 26, 25, 25 | 10, 8, 7 | 10, 10, 9 | run 2: 8 / 3 / 0 / 2 |
| Codex 6.2 Astra · medium | 24, 28, 25 | 10, 3, 6 | 8, 10, 9 | |
| Codex 6.3 Astra · low | 30, 30, 30 | 0, 0, 0 | 12, 11, 10 | run 2: 13 / 0 / 0 / 0 |
| Codex 6.3 Astra · medium | 30, 29, 30 | 0, 0, 0 | 10, 10, 11 | run 2: 13 / 0 / 0 / 0 (some terse) |
| Codex 6.2 Sol · medium | 28, 29, 26 | 1, 0, 3 | 13, 11, 11 | run 2: 10 / 3 / 0 / 0 |

Hand grading: "right" means the note states the behaviour change correctly (for example that a cleared snooze
field becomes 0 because `Number('')` is 0, or that the EQL callback still gets the string while local state
gets `NaN`). Wrong claims seen: Sonnet saying a cleared snooze field is "ignored" (2 of 4 Sonnet runs checked
get it right), some Sonnet runs and the round-1 Opus run saying the EQL footer sends `NaN` to `onOptionsChange` (it
sends the string). Several guides flag `timelineType` being dropped as a risk although the callee never reads it.

n8n has no compiled ground truth. All configurations cover its three layers (provider and SQL, per-cause counts,
callout UI); 6.3 Astra and Claude Balanced leave no file unclassified, while 6.2 Astra left up to 10. Spot-checked
claims (the `UNION ALL` helper throws on a shared parameter name; the folder branch skips per-cause counts;
credential slots without an id are not matched) hold in the code.

## Targets

| Target | Result |
|---|---|
| Local overview under 1 s | 55 to 180 ms |
| 50 files in 10 to 20 s | Claude: first idea at 9 to 12 s, full guide 29 to 30 s. Codex Balanced: 91 to 97 s. Not met for full guides. |
| 100 files in 20 to 40 s | Not measured on its own PR. |
| 432 files in 45 to 90 s | Claude Balanced 26 to 27 s (met). Codex Balanced 104 to 117 s (not met; 6.2 Astra low meets it at 52 to 61 s with less accuracy, which is why it is Quick). |

## Fixes from the review

- Quick and Balanced Codex used the same model and effort, and the cache key ignored the preset, so one could
  reuse the other's result. The key now includes the resolved preset (and a config override).
- Files a guide leaves out were shown under "Other changes: Usually safe to skim". They now get their own
  "Files to check individually" step, also for guides saved by older versions.
- The benchmark scorer no longer credits idea text that only mentions a generic file name.

## Limitations

- Deep has one run per PR; Claude Quick on the refactor has one run.
- Hand grading covers one run per configuration on Kibana.
- Codex prints nothing until it is done, so its runs show no partial guide; only Claude Code streams ideas.
- Type-only detection is for TypeScript; format-only detection covers JS and TS.
- The Copilot CLI presets were not benchmarked.

## Round 1: Kibana #182344 (432 files), one run each

Columns: total seconds; seconds until the first idea is on screen (Claude streams ideas; Codex has no
partial output); tool calls; tokens; files the guide asks to read closely / glance at / skim; how many of the
34 runtime-changing files are outside Skim; how many of the 13 must-catch behaviour changes the guide names
outside Skim.

| Run | Model · effort | Seconds | First idea | Tool calls | Input (+cached) | Output | Close/glance/skim | Ideas | Runtime files read | Must-catch named (old scorer) |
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

## Round 1: n8n #47722 (47 files), one run each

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

## Round 1 notes (Kibana)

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

