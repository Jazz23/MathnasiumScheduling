// The first solve of a draft (server/scheduler.ts): the shifts. Rather than
// one HiGHS solve of the week, which in busy weeks takes minutes to find a
// good draft, a large-neighborhood search over one persistent HiGHS model
// (chosen 2026-12-13, measured in docs/PLAN.md):
//   1. A first draft day by day (relax-and-fix): each day's yes/no's integer
//      in turn, the later days' relaxed and the earlier ones' fixed as found.
//   2. Again and again, part of the week solved with the rest fixed at the
//      best draft so far, keeping what improves: one day, or three people's
//      whole week, taking turns; once none of those improves, two days next
//      to each other, then three.
//   3. The whole week from the best draft, for the time left: it may prove
//      the draft is within 1% of the best possible.
// It got within 1% of the best draft known in 16 to 66 seconds on a desktop,
// where one solve took 67 to 296 seconds to.
//
// Costs are worked out here from the solution HiGHS returns, since what it
// reports sometimes isn't that solution's (seen on a solve started from a
// draft); then the part is solved again without presolve.

import type { Highs } from "highs";

/** The part of HiGHS' API the search uses. */
export type SearchSolver = Pick<Highs, "createModel" | "constants">;

/** Each yes/no's person and day (−1 for one about the whole week). */
export type Owners = ReadonlyMap<string, { person: number; day: number }>;

export interface SearchResult {
  /** Only the whole-week step can prove optimality to the requested gap. */
  Status: "Optimal" | "Time limit reached" | "Search complete";
  Columns: Record<string, { Primal: number }>;
}

/**
 * Time steps for a search of 60 seconds, tuned on a desktop, which is about
 * what Lambda's one slower CPU does in 120: they scale with the time given.
 */
const STEPS = { firstDay: 3, day: 4, people: 6, pair: 6, triple: 8 };
const TUNED_SECONDS = 60;
/** People freed together in a people neighborhood. */
const GROUP = 3;
/** Gap the parts are solved to, and the least relative gain that counts as a change. */
const PART_GAP = 1e-4;
const MIN_GAIN = 1e-4;
/** Gap the first draft's days are solved to. */
const FIRST_GAP = 1e-3;
/** Gap the whole week is solved to at the end. */
const FINISH_GAP = 0.01;
const SEED = 1;
/** Least time left for the switch-aware polish to be worth starting. */
const POLISH_MIN_SECONDS = 3;
/**
 * Share of the time kept for the polish (decided 2026-12-13): in busy weeks
 * the shift search was still improving at its deadline, so the polish got no
 * time and the costs only it weighs (heavy loads, switches, where breaks go)
 * never moved a shift. The polish searches the same parts on the full cost,
 * so the time still improves the draft.
 */
const POLISH_SHARE = 0.25;

const OPTIMAL = 7;
const FEASIBLE = 2;

interface Neighborhood {
  name: string;
  /** Whether the k-th binary is free. */
  free: (k: number) => boolean;
  cap: number;
}

/**
 * Searches for the shifts in `seconds`. `owners` gives each binary column's
 * person and day; every integer column in the LP must be in it.
 */
export function searchShifts(
  solver: SearchSolver,
  lp: string,
  owners: Owners,
  seconds: number,
  /** The polish's model, given the draft the search stalled at (which it may limit the polish by). */
  polishLp?: (draft: ReadonlyMap<string, number>) => string,
  previousWork?: ReadonlyMap<string, number>,
): SearchResult {
  const t0 = performance.now();
  const pace = seconds / TUNED_SECONDS;
  const caps = { day: STEPS.day * pace, people: STEPS.people * pace, pair: STEPS.pair * pace, triple: STEPS.triple * pace };
  const search = new Search(solver, lp, owners, polishLp ? seconds * (1 - POLISH_SHARE) : seconds);
  let proven = false;
  let best: Map<string, number>;
  try {
    if (!previousWork || !search.seed(previousWork)) search.firstDraft(STEPS.firstDay * pace);
    search.neighborhoods([["mix"], ["pair"], ["triple"]], caps);
    // With a polish model, the time left goes to it rather than to proving the gap.
    if (!polishLp) proven = search.finish();
    if (!search.best) throw new Error("The solver couldn't find a schedule.");
    best = search.values();
  } finally {
    search.dispose();
  }
  const left = seconds - (performance.now() - t0) / 1000;
  if (polishLp && left > POLISH_MIN_SECONDS) {
    // The switch-aware polish: once the shift search has stopped improving,
    // the same neighborhoods on the model with the switch layer and where
    // breaks go, from the best draft, keeping only what lowers the full cost.
    // It can't make the draft worse, and shifts can now move to keep students
    // with one instructor or leave two others at the center during a break.
    const polish = new Search(solver, polishLp(best), owners, left);
    try {
      if (polish.start(best)) {
        polish.neighborhoods([["mix"], ["pair"]], caps);
        best = polish.values();
      }
    } finally {
      polish.dispose();
    }
  }
  const Columns: Record<string, { Primal: number }> = {};
  for (const [name, v] of best) Columns[name] = { Primal: v };
  const timedOut = seconds - (performance.now() - t0) / 1000 < 0.3;
  return { Status: proven ? "Optimal" : timedOut ? "Time limit reached" : "Search complete", Columns };
}

/** Small seeded random numbers (mulberry32), so a week's search is repeatable. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Search {
  private model: ReturnType<SearchSolver["createModel"]>;
  private interrupt: SearchSolver["constants"]["callbackType"]["mipInterrupt"];
  private readonly deadline: number;
  names: string[] = [];
  private n: number;
  private lb: Float64Array;
  private ub: Float64Array;
  private cost: Float64Array;
  private offset: number;
  private rowLo: Float64Array;
  private rowUp: Float64Array;
  private rowStart: Int32Array;
  private rowIndex: Int32Array;
  private rowValue: Float64Array;
  /** Binary columns, ascending, with their day (−1 for the week) and person. */
  private bins: Int32Array;
  private binDay: Int32Array;
  private binPerson: Int32Array;
  private days: number[];
  private people: number[];
  best: Float64Array | null = null;
  private bestCost = Infinity;
  private rand = random(SEED);

  constructor(solver: SearchSolver, lp: string, owners: Owners, seconds: number) {
    this.deadline = performance.now() + seconds * 1000;
    this.model = solver.createModel({ format: "lp", data: lp });
    this.interrupt = solver.constants.callbackType.mipInterrupt;
    const m = this.model;
    m.options.set({ output_flag: false });
    const { numCols, numRows } = m.getDimensions();
    this.n = numCols;
    const cols = m.getCols({ kind: "range", from: 0, to: numCols - 1 });
    this.lb = Float64Array.from(cols.lower);
    this.ub = Float64Array.from(cols.upper);
    this.cost = Float64Array.from(cols.cost);
    this.offset = m.getObjectiveOffset();
    const rows = m.getRows({ kind: "range", from: 0, to: numRows - 1 });
    this.rowLo = Float64Array.from(rows.lower);
    this.rowUp = Float64Array.from(rows.upper);
    this.rowStart = Int32Array.from(rows.matrix.starts);
    this.rowIndex = Int32Array.from(rows.matrix.indices);
    this.rowValue = Float64Array.from(rows.matrix.values);
    const bins: number[] = [];
    const binDay: number[] = [];
    const binPerson: number[] = [];
    for (let j = 0; j < numCols; j++) {
      const name = m.getColName(j);
      this.names.push(name);
      if (m.getColIntegrality(j) === 0) continue;
      const owner = owners.get(name);
      if (!owner) throw new Error(`The search doesn't know whose ${name} is.`);
      bins.push(j);
      binDay.push(owner.day);
      binPerson.push(owner.person);
    }
    this.bins = Int32Array.from(bins);
    this.binDay = Int32Array.from(binDay);
    this.binPerson = Int32Array.from(binPerson);
    this.days = [...new Set(binDay.filter((d) => d >= 0))].sort((a, b) => a - b);
    this.people = [...new Set(binPerson)].sort((a, b) => a - b);
  }

  dispose() {
    this.model.dispose();
  }

  /** The best draft's values by column name. */
  values() {
    return new Map(this.names.map((name, j) => [name, this.best![j]!]));
  }

  /** The binaries as in another model's draft (by name), the rest solved: the best draft to start from. */
  start(from: Map<string, number>) {
    const x = new Float64Array(this.n);
    for (const j of this.bins) x[j] = from.get(this.names[j]!) ?? 0;
    this.setBins(x, () => false);
    const res = this.run(Math.min(30, this.left()), PART_GAP, null);
    return this.offer(res.x, res.cost);
  }

  // Only fix work blocks for the seed solve. Recompute breaks, assignments
  // and auxiliary decisions, then allow all work to move in neighborhoods.
  seed(work: ReadonlyMap<string, number>) {
    const x = new Float64Array(this.n);
    for (const j of this.bins) x[j] = work.get(this.names[j]!) ?? 0;
    this.setBins(x, (k) => !work.has(this.names[this.bins[k]!]!));
    const res = this.run(Math.min(4, this.left() / 10), FIRST_GAP, null);
    return this.offer(res.x, res.cost);
  }

  private left() {
    return (this.deadline - performance.now()) / 1000;
  }

  private costOf(x: Float64Array) {
    let s = this.offset;
    for (let j = 0; j < this.n; j++) s += this.cost[j]! * x[j]!;
    return s;
  }

  /** The worst row or bound x breaks, if any. */
  private violation(x: Float64Array) {
    let worst = 0;
    for (let r = 0; r < this.rowLo.length; r++) {
      let a = 0;
      for (let k = this.rowStart[r]!; k < this.rowStart[r + 1]!; k++) a += this.rowValue[k]! * x[this.rowIndex[k]!]!;
      worst = Math.max(worst, this.rowLo[r]! - a, a - this.rowUp[r]!);
    }
    for (let j = 0; j < this.n; j++) worst = Math.max(worst, this.lb[j]! - x[j]!, x[j]! - this.ub[j]!);
    return worst;
  }

  /** Free binaries keep their bounds, the others are fixed as in x (all free without x); relaxed ones are continuous. */
  private setBins(x: Float64Array | null, free: (k: number) => boolean, relax?: (k: number) => boolean) {
    const count = this.bins.length;
    if (!count) return;
    const lower = new Float64Array(count);
    const upper = new Float64Array(count);
    const types = new Int32Array(count);
    for (let k = 0; k < count; k++) {
      const j = this.bins[k]!;
      if (!x || free(k)) {
        lower[k] = this.lb[j]!;
        upper[k] = this.ub[j]!;
      } else {
        lower[k] = upper[k] = Math.min(this.ub[j]!, Math.max(this.lb[j]!, Math.round(x[j]!)));
      }
      types[k] = relax?.(k) ? 0 : 1;
    }
    this.model.changeColsBounds({ kind: "set", indices: this.bins }, lower, upper);
    this.model.changeColsIntegrality({ kind: "set", indices: this.bins }, types);
  }

  /** Solves the model as it stands; x is null when HiGHS has no solution that holds. */
  private run(timeLimit: number, gap: number, start: Float64Array | null, extra: { presolve?: "off" } = {}) {
    const m = this.model;
    m.zeroAllClocks();
    m.options.set({ time_limit: Math.max(0.05, timeLimit), mip_rel_gap: gap, presolve: "choose", ...extra });
    if (start) m.setSolution({ colValue: start });
    const stop = performance.now() + timeLimit * 1000;
    m.run({
      // time_limit alone has overrun on hard parts: stop at the deadline regardless.
      [this.interrupt]: (event) => {
        if (performance.now() > stop) event.interrupt();
      },
    });
    const status = m.getModelStatus();
    if (Number(m.info.get("primal_solution_status")) !== FEASIBLE) return { status, x: null, cost: Infinity, misreported: false };
    const x = Float64Array.from(m.getSolution().colValue);
    if (this.violation(x) > 1e-4) return { status, x: null, cost: Infinity, misreported: true };
    const cost = this.costOf(x);
    const misreported = Math.abs(m.getObjectiveValue() - cost) > 1e-6 * Math.max(1, Math.abs(cost));
    return { status, x, cost, misreported };
  }

  /** Takes x as the best draft if it's better. */
  private offer(x: Float64Array | null, cost: number) {
    if (!x || !(cost < this.bestCost - 1e-7)) return false;
    this.best = x;
    this.bestCost = cost;
    return true;
  }

  /** Relax-and-fix by day; if that finds nothing, the whole week for the time left. */
  firstDraft(stageSeconds: number) {
    const x = new Float64Array(this.n);
    const rank = new Map(this.days.map((d, s) => [d, s]));
    for (let s = 0; s < this.days.length && this.left() > 0.5; s++) {
      const last = s === this.days.length - 1;
      // The week's own binaries go with the last day.
      const r = (k: number) => (this.binDay[k]! < 0 ? this.days.length - 1 : rank.get(this.binDay[k]!)!);
      this.setBins(x, (k) => r(k) >= s, (k) => r(k) > s);
      const res = this.run(Math.min(stageSeconds, this.left()), FIRST_GAP, null);
      for (let k = 0; k < this.bins.length; k++) if (r(k) === s) x[this.bins[k]!] = res.x ? res.x[this.bins[k]!]! : 0;
      if (last) this.offer(res.x, res.cost);
    }
    if (!this.best && this.left() > 0.5) {
      // Each day fixed as found: the rest of the model for that draft.
      this.setBins(x, () => false);
      const res = this.run(Math.min(30, this.left()), PART_GAP, null);
      this.offer(res.x, res.cost);
    }
    if (!this.best && this.left() > 0.5) {
      this.setBins(null, () => true);
      const res = this.run(this.left(), FINISH_GAP, null);
      this.offer(res.x, res.cost);
    }
  }

  private list(kind: "day" | "people" | "pair" | "triple", cap: number): Neighborhood[] {
    const weekly = (k: number) => this.binDay[k]! < 0;
    if (kind === "day") return this.days.map((d) => ({ name: `d${d}`, cap, free: (k) => weekly(k) || this.binDay[k] === d }));
    if (kind === "pair" || kind === "triple") {
      // Days next to each other (Sunday next to Monday, as for days off),
      // counting only days with something to decide; each set once.
      const span = kind === "pair" ? 2 : 3;
      const out: Neighborhood[] = [];
      const seen = new Set<string>();
      for (let s = 0; s < 7; s++) {
        const set = new Set(Array.from({ length: span }, (_, k) => (s + k) % 7).filter((d) => this.days.includes(d)));
        const name = `d${[...set].sort().join("")}`;
        if (set.size < 2 || seen.has(name)) continue;
        seen.add(name);
        out.push({ name, cap, free: (k) => weekly(k) || set.has(this.binDay[k]!) });
      }
      return out;
    }
    // People: a random partition into groups of GROUP.
    const ps = [...this.people];
    for (let a = ps.length - 1; a > 0; a--) {
      const b = Math.floor(this.rand() * (a + 1));
      [ps[a], ps[b]] = [ps[b]!, ps[a]!];
    }
    const out: Neighborhood[] = [];
    for (let g = 0; g < ps.length; g += GROUP) {
      const set = new Set(ps.slice(g, g + GROUP));
      if (set.size < 2 && ps.length > 1) set.add(ps[(g + GROUP) % ps.length]!);
      out.push({ name: `p${[...set].sort((a, b) => a - b).join(".")}`, cap, free: (k) => weekly(k) || set.has(this.binPerson[k]!) });
    }
    return out;
  }

  /** One part solved, the rest fixed at the best draft, from it. */
  private part(nb: Neighborhood) {
    this.setBins(this.best, nb.free);
    const before = this.bestCost;
    let res = this.run(Math.min(nb.cap, this.left()), PART_GAP, this.best);
    if (res.misreported && this.left() > 0.5) {
      const again = this.run(Math.min(nb.cap, this.left()), PART_GAP, this.best, { presolve: "off" });
      if (again.cost < res.cost) res = again;
    }
    const better = this.offer(res.x, res.cost);
    return { gain: better ? before - this.bestCost : 0, optimal: res.status === OPTIMAL };
  }

  /**
   * Groups of neighborhood kinds in turn ("mix": days and people taking
   * turns). Within a group, passes until one changes nothing; a part is solved
   * again only once the best draft has changed since it was last solved.
   */
  neighborhoods(groups: ("mix" | "pair" | "triple")[][], caps: Record<"day" | "people" | "pair" | "triple", number>) {
    if (!this.best) return;
    let version = 0;
    const solvedAt = new Map<string, number>();
    for (const group of groups) {
      for (;;) {
        let changed = false;
        const nbs = group.flatMap((kind) => {
          if (kind !== "mix") return this.list(kind, caps[kind]);
          const days = this.list("day", caps.day);
          const people = this.list("people", caps.people);
          return Array.from({ length: Math.max(days.length, people.length) }, (_, k) => [days[k], people[k]]).flat().filter((nb): nb is Neighborhood => !!nb);
        });
        for (const nb of nbs) {
          if (solvedAt.get(nb.name) === version) continue;
          if (this.left() < 0.3) return;
          const { gain, optimal } = this.part(nb);
          if (gain > Math.max(1e-6, MIN_GAIN * Math.abs(this.bestCost))) {
            version++;
            changed = true;
          }
          // A part cut off by its time limit after a gain may have more to give: not marked.
          if (optimal || gain === 0) solvedAt.set(nb.name, version);
        }
        if (!changed) break;
      }
    }
  }

  /** The whole week from the best draft, for the time left. Whether it proved the gap. */
  finish() {
    if (this.left() < 1) return false;
    this.setBins(null, () => true);
    const res = this.run(this.left(), FINISH_GAP, this.best);
    this.offer(res.x, res.cost);
    return res.status === OPTIMAL && res.x !== null;
  }
}
