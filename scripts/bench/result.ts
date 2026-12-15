// What a `bun run bench` run saves per week, the measures read from it, and
// the director's expectations (bench/expectations.json) checked against them.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { BenchWeek } from "../../server/bench";
import type { CostWeights } from "../../server/costs";
import type { CostKind, DraftShift, SolvedWeek } from "../../server/scheduler";

export interface BenchOptions {
  seconds: number;
  weights?: Partial<CostWeights>;
  sling?: "ignore" | "keep";
  /**
   * Priced a draft, every shift fixed, instead of drafting: the week's stored
   * draft (true), or the week's draft in that results folder.
   */
  rescore?: true | string;
}

/** The shifts a re-scoring run prices, or undefined when it drafts. */
export function rescoreShifts(week: BenchWeek, rescore: BenchOptions["rescore"]): DraftShift[] | undefined {
  if (!rescore) return undefined;
  if (rescore === true) {
    if (!week.ref) throw new Error(`${week.weekStart} has no stored draft to re-score.`);
    return week.ref.shifts;
  }
  const r = JSON.parse(readFileSync(join(rescore, `${week.weekStart}.json`), "utf8")) as BenchResult;
  return r.draft.shifts;
}

/** bench/results/<run>/<weekStart>.json */
export interface BenchResult {
  weekStart: string;
  /** "local", or "lambda:<stage>". */
  runner: string;
  options: BenchOptions;
  wallSeconds: number;
  draft: SolvedWeek;
}

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** A shift's length in hours (its break included). */
export const hoursOf = (s: Pick<DraftShift, "start" | "end">) => (minutes(s.end) - minutes(s.start)) / 60;

export interface Measures {
  status: string;
  solveSeconds: number;
  shifts: number;
  hours: number;
  /** Instructor-hours short of coverage (in center and online), all days. */
  shortHours: number;
  cost: number | null;
  parts: Partial<Record<CostKind, number>>;
  /** Hours by person, and by person and day. */
  byPerson: Map<string, number>;
  byPersonDay: Map<string, number>;
}

export function measure(r: BenchResult): Measures {
  const { draft } = r;
  const byPerson = new Map<string, number>();
  const byPersonDay = new Map<string, number>();
  for (const s of draft.shifts) {
    byPerson.set(s.name, (byPerson.get(s.name) ?? 0) + hoursOf(s));
    byPersonDay.set(`${s.name} ${s.date}`, (byPersonDay.get(`${s.name} ${s.date}`) ?? 0) + hoursOf(s));
  }
  return {
    status: draft.status,
    solveSeconds: draft.solveSeconds,
    shifts: draft.shifts.length,
    hours: draft.shifts.reduce((h, s) => h + hoursOf(s), 0),
    shortHours: shortHours(draft),
    cost: draft.cost?.total ?? null,
    parts: draft.cost?.parts ?? {},
    byPerson,
    byPersonDay,
  };
}

function shortHours(draft: SolvedWeek, date?: string): number {
  let blocks = 0;
  for (const day of draft.coverage) {
    if (date && day.date !== date) continue;
    for (const b of day.blocks) blocks += b.shortInCenter + b.shortOnline;
  }
  return blocks / 4;
}

/**
 * One expectation for a week. `min`, `max` and `is` bound the measured value;
 * `date`, `person`, `where` and `notOwner` narrow the shifts it counts.
 *
 * - hours: total length of the draft's shifts.
 * - shifts: how many shifts.
 * - starts: how many shifts start at `at` (HH:MM).
 * - short: instructor-hours short of coverage.
 * - cost: the objective's total, or one `kind` of it.
 */
export interface Expectation {
  check: "hours" | "shifts" | "starts" | "short" | "cost";
  date?: string;
  person?: string;
  where?: DraftShift["where"];
  notOwner?: boolean;
  at?: string;
  kind?: CostKind;
  min?: number;
  max?: number;
  is?: number;
  note?: string;
}

/** bench/expectations.json: expectations by week start. */
export type Expectations = Record<string, Expectation[]>;

export interface CheckResult {
  label: string;
  value: number;
  pass: boolean;
}

export function check(r: BenchResult, owners: Set<number>, e: Expectation): CheckResult {
  const shifts = r.draft.shifts.filter(
    (s) =>
      (!e.date || s.date === e.date) &&
      (!e.person || s.name === e.person) &&
      (!e.where || s.where === e.where) &&
      (!e.notOwner || !owners.has(s.slingUserId)),
  );
  let value: number;
  switch (e.check) {
    case "hours": value = shifts.reduce((h, s) => h + hoursOf(s), 0); break;
    case "shifts": value = shifts.length; break;
    case "starts": value = shifts.filter((s) => s.start === e.at).length; break;
    case "short": value = shortHours(r.draft, e.date); break;
    case "cost": value = (e.kind ? r.draft.cost?.parts[e.kind] : r.draft.cost?.total) ?? NaN; break;
  }
  value = +value.toFixed(2);
  const pass =
    !Number.isNaN(value) &&
    (e.min === undefined || value >= e.min - 1e-9) &&
    (e.max === undefined || value <= e.max + 1e-9) &&
    (e.is === undefined || Math.abs(value - e.is) < 1e-9);
  const bounds = [e.is !== undefined && `= ${e.is}`, e.min !== undefined && `>= ${e.min}`, e.max !== undefined && `<= ${e.max}`].filter(Boolean).join(", ");
  const scope = [e.date, e.person, e.where, e.notOwner && "not the owner", e.at && `at ${e.at}`, e.kind].filter(Boolean).join(", ");
  return { label: e.note ?? `${e.check}${scope ? ` (${scope})` : ""} ${bounds}`, value, pass };
}
