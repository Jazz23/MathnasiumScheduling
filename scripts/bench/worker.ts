// One week of `bun run bench`, run on Node as Lambda runs it (bench.ts
// bundles this file and starts one per week). Solves with server/bench.ts and
// writes the result file.
//
//   node bench/.build/worker.mjs <week.json> <out.json> <options as JSON>

import { readFileSync, writeFileSync } from "node:fs";
import highsLoader from "highs";
import { benchSolve, type BenchJob, type BenchWeek } from "../../server/bench";
import type { Solver } from "../../server/scheduler";
import { rescoreShifts, type BenchOptions, type BenchResult } from "./result";

const [weekFile, outFile, optionsJson] = process.argv.slice(2);
const week = JSON.parse(readFileSync(weekFile!, "utf8")) as BenchWeek;
const options = JSON.parse(optionsJson!) as BenchOptions;
const job: BenchJob = {
  week,
  seconds: options.seconds,
  weights: options.weights,
  sling: options.sling,
  rescore: rescoreShifts(week, options.rescore),
};

const solver = (await highsLoader()) as Solver;
const t = performance.now();
const draft = benchSolve(job, solver);
const result: BenchResult = { weekStart: week.weekStart, runner: "local", options, wallSeconds: (performance.now() - t) / 1000, draft };
writeFileSync(outFile!, JSON.stringify(result));
