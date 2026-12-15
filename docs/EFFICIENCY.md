# Plan: working on the app more efficiently

> Planned 2026-12-15, from the load-cost session of 2026-12-13 to 15 (settling in and waves, see
> `docs/ARCHITECTURE.md`) and `reports/Maximizing AI coding efficiency.md`. Built 2026-12-15 except 8
> (the director's to do, see below); the stored weeks and expectations are still to be made.
> Changes are in order of expected effect; once one is built, mark it here and record how it works
> in `docs/ARCHITECTURE.md` or `AGENTS.md`.

## Why

The report's best-supported finding is that coding agents do best with a check they can run that
comes back pass or fail, and that most failed sessions end with the agent saying it was done when it
hadn't checked. The time lost in the load-cost session fits that:

- **No benchmark in the repo.** One was built in a temporary scratchpad, bundled by hand (esbuild,
  `highs.wasm`, a `createRequire` banner) and rebuilt as the session went on. It saved only Monday's
  shifts, so a 31st shift could be counted but not found.
- **The benchmark didn't match the server.** Runs were 240 s on a desktop. Lambda's single slower CPU
  gets about as far in 240 s as a desktop does in 120 (the `STEPS` comment in `server/shiftSearch.ts`
  already says so). The wave rule passed the desktop runs, was pushed, and failed only when the
  director made a prod draft by hand.
- **Getting a week's data was slow.** Each week's input was gzipped and base64-encoded in the browser
  pane and copied through the conversation (about 16 KB each way), after a Radius sign-in, and after
  earlier attempts (a local receiver, `window.open`, an iframe) failed. A receiver had already been
  written once before, in `.claude/october/`.
- **Single runs and hand arithmetic.** Two predictions worked out by hand (arrivals at 1.5, idle time
  at 4:1) said 1:00 would split and it didn't. "Compare total costs" couldn't be answered because each
  run's total used different weights.
- **The requirement arrived in pieces.** First an even 2/2 then 3/3 split, then costs of 15 and 30
  that added 5.25 hours, then "3:1 isn't heavy, 4:1 slightly". The report finds models do about 39%
  worse when a requirement is spread over several messages.

## Changes

| # | Change | Done when | Status |
| --- | --- | --- | --- |
| 1 | `bun run bench`: stored weeks in parallel, with pass/fail expectations | One command runs two or more weeks and prints a table and PASS/FAIL | Built: `scripts/bench/`, usage in `AGENTS.md` |
| 2 | Benchmark at Lambda's speed: 120 s on a desktop by default | Default in `bun run bench`, noted in `AGENTS.md` | Built |
| 3 | `bun run fetch-week <weekStart>`: a week's input to a local file, read-only | Works without the browser; files not committed | Built: `scripts/fetch-week.ts`; needs AWS credentials on the machine |
| 4 | `AGENTS.md` says which checks to run when, and the facts an agent can't infer | Wording below in `AGENTS.md` | Done |
| 5 | Check scheduler changes on staging before prod | A way to solve a fetched week on the staging Lambda | Built: `bun run bench --lambda staging`, after `bun run deploy:staging` |
| 6 | The benchmark breaks cost down by kind and can re-score a draft under fixed weights | Labor, idle, load, switches and the rest per run; any two drafts comparable | Built: `Draft.cost`, `--rescore`, `--rescore-run`, `--diff` |
| 7 | A short contents list at the top of `docs/ARCHITECTURE.md` and `docs/PLAN.md` | Each section reachable from the top | Done |
| 8 | Turn off plugins and connectors this project doesn't use | Unity skills, Expo and the like off for this project | The director's: see 8 below |
| 9 | One-off tools kept in `scripts/`, not `.claude/` or temp folders | `.claude/october/` sorted into `scripts/` or deleted | Done: superseded by 1 and 3, archived in `bench/october-2026/` |
| 10 | `.gitattributes` for line endings | No LF/CRLF warnings on commit | Done |

### 1 to 3. Benchmark and fetch commands

- **`bun run fetch-week <weekStart> [--stage prod|staging]`** reads a week's stored draft and its input
  from DynamoDB with the director's AWS credentials (us-east-2), never writing. It saves
  `{ input, keep, ref }` to a gitignored folder (e.g. `bench/weeks/`), where `keep` is the draft's
  locked and recurring shifts. These files hold aggregated student counts, and the app doesn't store
  student data (`docs/ARCHITECTURE.md`), so they stay out of git.
- **`bun run bench [weeks] [--seconds 120] [--weights k=v] [--sling ignore|keep] [--out dir]`** runs
  `solveWeek` from `server/scheduler.ts` on Node, as Lambda does, one child process per week. It saves
  every shift, hours per person and day, the shift count, the final cost and the warnings. It prints a
  comparison table and can diff two result folders.
- **Expectations** (e.g. `bench/expectations.json`): per week, checks such as "on 2026-12-14 two
  instructors other than the owner start at 13:00" and "total hours ≤ 79". The director states these
  before a tuning task starts, and the bench reports PASS or FAIL for each.
- **Speed:** 120 s on a desktop is the default, because that's what Lambda reaches in 240. Runs at the
  same limit on an idle machine have come out identical, so differences between variants are real;
  still, try each variant on two or three weeks, not one.

### 4. AGENTS.md

Replace "Do not test code unless explicitly asked to do so." The rule keeps agents from writing their
own test files and clicking through the app, which the report agrees is weak checking (94% of tasks
solved with human-written tests against 70% with the agent's own). But it also turns off the check
before "done", so the first real check of the wave rule was a prod draft. Proposed wording:

```
- After every change, run `bun run typecheck`.
- For changes to the scheduler or the costs, run `bun run bench` (120 seconds, Lambda's speed) on the
  stored weeks before saying the change is done, and show the table.
- Don't write new test files or click through the app in the browser unless asked.
- Ask before pushing: pushing to main deploys to prod.
```

Add facts an agent can't find by reading the code:

- Lambda's CPU is about half as fast as a desktop's: 240 s there is about 120 s here.
- A draft generated with "Work around them" keeps every shift already in Sling for the week fixed,
  including the app's own from an earlier draft, so the solver decides only the rest.
- A week's input is in `GET /api/drafts/:weekStart/download` (or `bun run fetch-week`).

And make "Use the Codex browser pane" name no particular agent ("the in-app browser pane").

### 5. Staging check

`bun run deploy:staging` already deploys a separate stack with its own table. Solving a fetched week
there tests on Lambda's own CPU without replacing the saved draft on prod: either invoke the
draft-generation Lambda with a stored input, or copy a week into the staging table and generate it
there. Only for changes where the time limit matters (the polish, the search, new costs).

### 6. Cost breakdown

Per run, the objective split by kind (labor, idle, load, switches, breaks, hours, preferences), and a
mode that solves with every shift fixed so any draft can be priced under one set of weights. It would
have shown why the 4:1 variant kept the stagger, instead of a guess.

### 7 to 10. Smaller changes

- **Contents lists.** `docs/ARCHITECTURE.md` (about 1,100 lines) and `docs/PLAN.md` (about 1,550)
  are read before major changes. A contents list at the top lets an agent read only the section it
  needs. The report finds decisions help an agent and tours of the code don't, so keep the decisions.
- **Plugins.** A session here loads about 25 Unity skills, Expo, security scanning, desktop control and
  other browser tools. Each costs tokens every turn, and the report measures accuracy rising when
  tools are trimmed. None of them is set in this repository, so the director turns them off: the
  Unity skills are user-wide in `~/.claude/skills/` (move them into the Unity project's own
  `.claude/skills/`), and Expo, GitHub, Claude Docs and the other connectors are toggled per
  project in the app's connector settings.
- **Scripts.** `.claude/october/` (a receiver and a comparison script) and `spikes/` hold tools that got
  rebuilt instead of reused. Keep what's still useful in `scripts/` with a line in `AGENTS.md`.
  Done: the receiver and re-solver are replaced by `fetch-week` and `bench`; the folder, with its
  October inputs converted to week files, is in the gitignored `bench/october-2026/`. Those weeks
  don't bench as they are: their staff availability starts after them (the re-solver backdated it).
  `spikes/` stays as the record of the solver spikes.
- **Line endings.** Every commit warns that LF will become CRLF. A `.gitattributes` with
  `* text=auto eol=lf` ends it.

## Ways of working

These need no code:

- **State the whole requirement first.** For a tuning task: which week and block, the split wanted,
  the most extra hours allowed, and which ratios count as heavy. Write them as bench expectations.
- **One task per session.** The load-cost session ran from tuning through a build, a prod fault and
  this review, and lost details when it was compacted. Start a fresh session per task and keep the
  experiment log in a file (bench results, or a section here).
- **Measure, don't predict.** When an estimate and a run disagree, the run wins; when two runs
  disagree, run more weeks.
- **Lower effort for routine turns** such as waiting on runs and reporting results.

## Not planned

- **Agent-written test suites.** Expectations stay the director's.
- **Plan mode or spec documents for every change.** The report finds the same accuracy at about twice
  the cost; plans like this one are for work that spans sessions.
