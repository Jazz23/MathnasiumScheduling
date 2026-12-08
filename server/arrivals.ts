// The arrival margin (built 2026-12-08): extra instructors per block so that,
// with each student's spread of arrival times and lengths of stay, a block is
// short of instructors with no more than 1 − `confidence` chance. Only the
// timing is uncertain here: each student counts by the chance they come, as
// in expected demand (decided 2026-12-08, "early arrivals only"), so the margin
// appears where arrivals are spread out, not in every busy block.
//
// Each predicted visit has a list of timings (how far from its usual or booked
// start the student arrives, and how long they stay compared with it), learned
// in server/prediction.ts. Siblings (students of one Radius account) on the
// same day arrive together: they share one timing. Students of different
// families are independent, so a block's load is a sum of independent pieces
// whose distribution is worked out exactly (on a grid of 1/100 instructor).
// The margin is the load the block stays under with `confidence`, less the
// load with every visit at its usual time. Pure: no network or database.

import { toMinutes } from "./time";

/** One way a visit can go: arrive `offset` minutes after the usual start (negative: earlier), and stay `ratio` × the usual length. */
export interface Timing {
  offset: number;
  ratio: number;
  /** Probability; a visit's timings sum to 1. */
  weight: number;
}

/** How a visit's timings place it, in minutes of the day. */
export interface Spread {
  /** The start and length the timings are relative to: the booking's, or the student's usual for unbooked visits. */
  start: number;
  minutes: number;
  /** A placement is cut to these (opening hours, widened to the booking when it's outside them). */
  from: number;
  to: number;
  /** A placement wholly outside from–to: the booking itself (booked visits), or not there (null). */
  outside: { start: number; minutes: number } | null;
  /** Key into the prediction's timings (server/prediction.ts). */
  timings: string;
}

/** A visit as expected demand places it, with its spread. */
export interface SpreadItem {
  studentId: number;
  date: string;
  /** Where expected demand places it ('HH:MM', minutes). */
  start: string;
  minutes: number;
  online: boolean;
  grade?: number | null;
  /** The chance the student comes: they count by it. */
  weight: number;
  spread: Spread | null;
}

/** A block's margin, in instructors (or whatever unit `share` gives), and how it splits by key (level). */
export interface MarginBlock {
  date: string;
  /** Block start, minutes of the day. */
  time: number;
  online: boolean;
  total: number;
  byKey: Map<number, number>;
}

const GRID = 100;

/** Where a timing puts a visit: [start, end) in minutes, or null when it isn't there. */
export function place(spread: Spread, t: Timing): [number, number] | null {
  const s = spread.start + t.offset;
  const m = Math.max(15, Math.round((spread.minutes * t.ratio) / 5) * 5);
  const cs = Math.max(s, spread.from);
  const ce = Math.min(s + m, spread.to);
  if (ce > cs) return [cs, ce];
  return spread.outside ? [spread.outside.start, spread.outside.start + spread.outside.minutes] : null;
}

/** Overlaps the block starting at `b`: counted whole, as demand counts students (server/demand.ts). */
const overlaps = (iv: [number, number] | null, b: number, blockMinutes: number) => iv !== null && iv[0] < b + blockMinutes && iv[1] > b;

/** The smallest x with P(X ≤ x) ≥ q, for a distribution on the grid. */
function quantile(dist: Map<number, number>, q: number): number {
  const keys = [...dist.keys()].sort((a, b) => a - b);
  let acc = 0;
  for (const k of keys) {
    acc += dist.get(k)!;
    if (acc >= q - 1e-9) return k / GRID;
  }
  return keys.length ? keys.at(-1)! / GRID : 0;
}

function convolve(a: Map<number, number>, b: Map<number, number>): Map<number, number> {
  const out = new Map<number, number>();
  for (const [x, p] of a) for (const [y, r] of b) out.set(x + y, (out.get(x + y) ?? 0) + p * r);
  return out;
}

/**
 * The margin per block for `items`. `share` gives what a student needs (an
 * instructor share, keyed by level), or null to leave them out (privates,
 * unknown grades). `families` maps students to their Radius account, so
 * siblings on a day share a timing; without it everyone is independent.
 */
export function arrivalMargin(
  items: SpreadItem[],
  timings: Record<string, Timing[]>,
  opts: {
    confidence: number;
    blockMinutes: number;
    families: Map<number, number> | null;
    share: (item: SpreadItem) => { key: number; share: number } | null;
  },
): MarginBlock[] {
  const { confidence, blockMinutes, families, share } = opts;
  if (confidence <= 0) return [];
  const out: MarginBlock[] = [];

  // A day and delivery at a time: families group within it.
  const pools = new Map<string, SpreadItem[]>();
  for (const it of items) {
    if (it.weight <= 0) continue;
    const k = `${it.date}|${it.online}`;
    const list = pools.get(k) ?? [];
    list.push(it);
    pools.set(k, list);
  }

  for (const list of pools.values()) {
    const { date, online } = list[0]!;
    // Groups: a family, or a student alone. Only groups with a spread vary.
    const groups = new Map<string, { item: SpreadItem; key: number; share: number }[]>();
    for (const it of list) {
      const s = share(it);
      if (!s) continue;
      const account = families?.get(it.studentId);
      const g = account !== undefined ? `a${account}` : `s${it.studentId}`;
      const members = groups.get(g) ?? [];
      members.push({ item: it, key: s.key, share: s.share });
      groups.set(g, members);
    }

    interface Scenario {
      p: number;
      /** Each member's placement. */
      at: ([number, number] | null)[];
    }
    const varying: { members: { item: SpreadItem; key: number; share: number }[]; usual: [number, number][]; scenarios: Scenario[] }[] = [];
    for (const members of groups.values()) {
      const spreads = members.filter((m) => m.item.spread && timings[m.item.spread.timings]?.length);
      if (spreads.length === 0) continue;
      const usual = members.map((m): [number, number] => [toMinutes(m.item.start), toMinutes(m.item.start) + m.item.minutes]);
      // The family's timings: each member's, mixed evenly. Everyone in it arrives by the same one.
      const scenarios: Scenario[] = [];
      for (const s of spreads) {
        for (const t of timings[s.item.spread!.timings]!) {
          scenarios.push({ p: t.weight / spreads.length, at: members.map((m, i) => (m.item.spread ? place(m.item.spread, t) : usual[i]!)) });
        }
      }
      varying.push({ members, usual, scenarios });
    }
    if (varying.length === 0) continue;

    // The blocks any placement touches.
    const blocks = new Set<number>();
    const addBlocks = (iv: [number, number] | null) => {
      if (!iv) return;
      for (let b = Math.floor(iv[0] / blockMinutes) * blockMinutes; b < iv[1]; b += blockMinutes) blocks.add(b);
    };
    for (const g of varying) {
      g.usual.forEach(addBlocks);
      for (const s of g.scenarios) s.at.forEach(addBlocks);
    }

    for (const b of [...blocks].sort((x, y) => x - y)) {
      let usualLoad = 0;
      let constant = 0;
      let dist = new Map<number, number>([[0, 1]]);
      const variance = new Map<number, number>();
      for (const g of varying) {
        // On the same grid as the scenarios, so a group that's where it usually is adds nothing.
        let usual = 0;
        g.members.forEach((m, i) => {
          if (overlaps(g.usual[i]!, b, blockMinutes)) usual += m.item.weight * m.share;
        });
        usualLoad += Math.round(usual * GRID) / GRID;
        // This group's load in the block, per scenario, and by key for the split.
        const values = new Map<number, number>();
        const byKey = new Map<number, { mean: number; sq: number }>();
        for (const s of g.scenarios) {
          let v = 0;
          const perKey = new Map<number, number>();
          g.members.forEach((m, i) => {
            if (!overlaps(s.at[i]!, b, blockMinutes)) return;
            const x = m.item.weight * m.share;
            v += x;
            perKey.set(m.key, (perKey.get(m.key) ?? 0) + x);
          });
          const cell = Math.round(v * GRID);
          values.set(cell, (values.get(cell) ?? 0) + s.p);
          for (const [k, x] of perKey) {
            const acc = byKey.get(k) ?? { mean: 0, sq: 0 };
            byKey.set(k, acc);
            acc.mean += s.p * x;
            acc.sq += s.p * x * x;
          }
        }
        if (values.size === 1) {
          constant += [...values.keys()][0]! / GRID;
          continue;
        }
        dist = convolve(dist, values);
        for (const [k, { mean, sq }] of byKey) variance.set(k, (variance.get(k) ?? 0) + Math.max(0, sq - mean * mean));
      }
      const margin = constant + quantile(dist, confidence) - usualLoad;
      if (margin <= 1e-6) continue;
      const totalVar = [...variance.values()].reduce((s, v) => s + v, 0);
      const byKey = new Map<number, number>();
      if (totalVar > 0) {
        for (const [k, v] of variance) if (v > 0) byKey.set(k, (margin * v) / totalVar);
      } else {
        // Every group was certain, yet placed elsewhere than usual: split by key evenly.
        const keys = new Set(varying.flatMap((g) => g.members.map((m) => m.key)));
        for (const k of keys) byKey.set(k, margin / keys.size);
      }
      out.push({ date, time: b, online, total: margin, byKey });
    }
  }
  return out;
}
