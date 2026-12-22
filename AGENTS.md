- Always Git Pull at the start of a new session.
- Use the in-app browser pane for browser work, including production schedule checks.
- Always assume that a user is already running a dev server, but you can check if necessary as this may not be the case.
- The project is React built with Vite, deployed to AWS (CloudFront, S3, Lambda, DynamoDB) with a TypeScript CDK app in `infra/`. The React app is in `src/`, the API and proxies in `server/`. Bun is the package manager and script runner.
- The current design and the decisions behind it are in docs/ARCHITECTURE.md. Read this before making any major changes or before grilling.
- Always use Context7 to fetch up todate documentation for any library you intend on using, such as bun itself.
- Whenever pinning a version of a library of any kind (postgres, etc), always search the internet for the latest stable release.
- After every change, run `bun run typecheck`.
- For changes to the scheduler or the costs, run `bun run bench` (120 seconds, Lambda's speed) on the stored weeks before saying the change is done, and show the table.
- Don't write new test files or click through the app in the browser unless asked.
- Ask before pushing: pushing to main deploys to prod.

Facts the code doesn't tell you:

- Lambda's CPU is about half as fast as a desktop's: 240 s there is about 120 s here. That's why `bun run bench` defaults to 120 seconds.
- A draft generated with "Work around them" keeps every shift already in Sling for the week fixed, including the app's own from an earlier draft, so the solver decides only the rest.
- A week's input is in `GET /api/drafts/:weekStart/download`, or `bun run fetch-week <weekStart>` (read-only, with your AWS credentials) saves it to `bench/weeks/`; `--file` reads a downloaded one.

Scheduler benchmark (`scripts/bench/`, `scripts/fetch-week.ts`):

- `bun run fetch-week <weekStart> [--stage staging]` saves a week's stored draft and inputs; `bun run fetch-week --file <draft-YYYY-MM-DD.json>` does the same from the Schedule tab's download, with no AWS credentials. Either way the kept shifts are rebuilt as generating again would keep them (`benchKeep()` in `server/draftApi.ts`): recurring shifts whole and with `givesWay`. `bench/` is gitignored: its files hold student counts, so never commit them.
- `bun run bench [weeks] [--seconds 120] [--weights key=value,...] [--sling ignore|keep] [--label name]` solves the stored weeks in parallel on Node, saves each draft to `bench/results/`, and prints shifts, hours, shortfall, cost by kind, and PASS/FAIL for `bench/expectations.json` (format in `bench/expectations.example.json` and `scripts/bench/result.ts`). Expectations are the director's: ask for them before a tuning task rather than writing your own.
- `bun run bench --diff <dir> <dir>` compares two runs. `--rescore` (the stored drafts) or `--rescore-run <dir>` prices drafts with every shift fixed, so drafts made under different weights compare under one set.
- Try a variant on two or three weeks, not one. When an estimate and a run disagree, the run wins.
- `bun run bench --lambda staging` solves on the staging stack's Bench Lambda at Lambda's own speed (use the default 240 seconds there), after `bun run deploy:staging`. Use it for changes where the time limit matters (the polish, the search, new costs) before pushing.
- Keep one-off tools in `scripts/` with a line here, not in `.claude/` or temp folders.
- `bun run predict-bench --fetch` saves the visit history and students' schools from Radius (as the local dev account) to `bench/prediction/`; `bun run predict-bench [--weeks A..B] [--skip dates] [--variant name:key=value,...] [--detail]` then checks past weeks' predictions under `ModelOptions` variants (`server/prediction.ts`) and prints error per block, leaning and Brier scores. Measure prediction changes with it on the whole period and on each half, and leave out the 2026 winter break weeks (from 2026-12-13).
- `bun --env-file=.env.local scripts/radius-get.ts <path> [form]` prints a Radius page or grid read as the local dev account, for finding endpoints (read-only; Radius blocks after about 30 requests in a few minutes).

Use Bun as the package manager and script runner.

- Use `bun install` instead of `npm install` or `yarn install` or `pnpm install`
- Use `bun run <script>` instead of `npm run <script>` or `yarn run <script>` or `pnpm run <script>`
- Use `bunx <package> <command>` instead of `npx <package> <command>`
- Type check with `bun run typecheck` (`tsc -b`).
- `server/` runs on Node.js in Lambda (and inside the Vite dev server), not Bun: don't use `Bun.*` APIs in `server/`.
- The paths CloudFront sends to the API Lambda (`infra/stack.ts`) must match `SERVER_PATHS` in `server/app.ts`.
