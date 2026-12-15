// The scheduler benchmark's solve (docs/EFFICIENCY.md): one stored week,
// solved as draftApi.ts would, outside the app. `bun run bench` runs it on
// Node here (scripts/bench/worker.ts), or on the staging stack's Bench Lambda
// (`bench` in server/lambda.ts) to time it on Lambda's own CPU. Nothing is
// read or written: the week's inputs come with the job.

import type { CostWeights } from "./costs";
import { solveWeek, type DraftShift, type SchedulerInput, type SolvedWeek, type Solver } from "./scheduler";

/** A week as `bun run fetch-week` saves it: the stored draft's inputs, its kept shifts, and the draft itself. */
export interface BenchWeek {
  weekStart: string;
  /** draftApi.ts' StoredInput: SchedulerInput without keep and draftNew, and with notes, slingShifts and slingMode. */
  input: Omit<SchedulerInput, "keep" | "draftNew"> & { slingShifts?: SchedulerInput["fixedShifts"] };
  /** The draft's locked and recurring shifts, fixed when generating again. */
  keep: DraftShift[];
  /** The stored draft, for comparing and re-pricing. Missing in weeks saved before fetch-week. */
  ref?: { shifts: DraftShift[] } & Partial<SolvedWeek>;
}

export interface BenchJob {
  week: BenchWeek;
  seconds: number;
  /** Over the week's own weights. */
  weights?: Partial<CostWeights>;
  /** What to do with the shifts already in Sling; as stored when not given. */
  sling?: "ignore" | "keep";
  /** Price these shifts (all fixed) instead of drafting: re-scores a draft under the job's weights. */
  rescore?: DraftShift[];
}

export function benchSolve({ week, seconds, weights, sling, rescore }: BenchJob, solver: Solver): SolvedWeek {
  const { input } = week;
  const fixedShifts = sling === "ignore" ? [] : sling === "keep" ? (input.slingShifts ?? input.fixedShifts) : input.fixedShifts;
  return solveWeek(
    {
      ...input,
      fixedShifts,
      weights: { ...input.weights, ...weights },
      keep: rescore ?? week.keep,
      draftNew: !rescore,
    },
    solver,
    { timeLimitSeconds: seconds },
  );
}
