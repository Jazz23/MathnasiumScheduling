// Predicted attendance (feature 5). Pure: no network or database. The inputs
// are read by server/predictionApi.ts.
//
// From the visit history (Radius' Attendance Report) and the appointments
// over the same weeks, it learns for each student:
//   - for each weekday, the chance of an unbooked visit (a visit on a day the
//     student had no scheduled or attended appointment), when they usually
//     arrive and how long they stay, weighted toward recent weeks;
//   - how often they miss a booked appointment (no-shows and late
//     cancellations), and how their arrival and length compare with what
//     they booked.
// A week's prediction is then the booked appointments, each with the chance
// the student comes, plus the chance of each regular unbooked visit. Calendar
// effects scale the unbooked chances (0 for a closure), and sessions left
// this month cap or raise them. The director's overrides replace a student's
// learned weekdays, or stop them being predicted. Days with far fewer visits
// than usual for their weekday (unmarked holidays) are left out of learning,
// and so is each student's own school days off (server/schoolCalendars.ts),
// on which they're expected less. A student booked this week with no visits
// yet is expected on its other days at the rate new students come.
//
// Everything is learned as of each weekday's lead (decided 2026-12-10): how
// many days ahead its date is predicted. A past booking counts only if it was
// made that far ahead, so a visit booked later is learned as an unbooked
// visit, and a booking cancelled later as a miss: the schedule is made before
// those bookings and cancellations happen.

import { arrivalMargin, type Spread, type SpreadItem, type Timing } from "./arrivals";
import { demandFrom, privateSessions, stayGroups, type DemandDay, type Occupancy, type PrivateSession, type StayGroup } from "./demand";
import type { Appointment, Grade, Level, StudentSessions, Visit } from "./radiusData";
import { DEMAND_STATUSES, isPrivateSession, levelForGrade } from "./radiusData";
import { closedAllDay, openWindows, type Closure, type OpeningHours } from "./closures";
import type { SchoolDayOf } from "./schoolCalendars";
import { addDays, fromMinutes, toMinutes, weekday } from "./time";

export interface PredictionSettings {
  /** Weeks of history to learn from. */
  historyWeeks: number;
  /** A week this many weeks old counts half as much as last week. */
  halfLifeWeeks: number;
  /** Unbooked visits less likely than this aren't predicted. */
  minChance: number;
  /** A student not seen (visit or appointment) for this many weeks isn't predicted. */
  inactiveWeeks: number;
  /** Adjust booked appointments for no-shows and for how long the student usually stays. */
  adjustBooked: boolean;
  /** Generate drafts from expected demand instead of booked demand. */
  useInDrafts: boolean;
  /**
   * Staff each block so it's short because of arrival times with no more than 1 − this chance
   * (server/arrivals.ts); 0 is off.
   */
  arrivalConfidence: number;
}

export const DEFAULT_PREDICTION_SETTINGS: PredictionSettings = {
  historyWeeks: 16,
  halfLifeWeeks: 4,
  minChance: 0.1,
  inactiveWeeks: 4,
  adjustBooked: true,
  useInDrafts: true,
  arrivalConfidence: 0.9,
};

/**
 * How the model is built, for trying variants against past weeks (`bun run predict-bench`). The
 * defaults are what the app uses. Not settings: the director never sees them.
 */
export interface ModelOptions {
  /**
   * Pickup (decided 2026-12-21): scale each coming day's learned unbooked visits to how many
   * usually come on top of the bookings known that far ahead, from a line fitted over past days
   * of the weekday (unbooked visits against students with a known booking). "off" leaves each
   * student's chance as learned.
   */
  pickup: "off" | "fit";
  /**
   * Limits on a day's pickup factor. Only up, and by at most 1.3 (decided 2026-12-21): over the 14
   * weeks to 2026-12-19, error per block was 1.389 without pickup, 1.399 with limits of 0.5–2
   * (as many expected as came, but too many in ordinary weeks), 1.362 with 1–1.3, and 1.36–1.37
   * for anything from 0.7–1.2 to 1–1.4.
   */
  pickupMin: number;
  pickupMax: number;
  /** Imagined open days without a visit in each weekday's chance (PRIOR_DAYS). */
  priorDays: number;
  /** How far a student's unbooked visits can go past their usual days a week (WEEKLY_ROOM). */
  weeklyRoom: number;
  /** Appointments' worth of the center's miss rate in each student's (MISS_PULL). */
  missPull: number;
  /**
   * A student's unbooked visits in a week. "quota" (decided 2026-12-21): on each weekday still
   * free, how often they come on it at all (booked or not), scaled down to fit their usual days a
   * week (less the share of their usual weekdays closed that week) less the week's bookings; for
   * every recent student, so one who always books, but late, is expected before they book. "cap":
   * each weekday's chance of an unbooked visit, scaled down to fit `weeklyRoom` times their usual
   * days a week less the week's bookings, for students who have come unbooked.
   */
  weekly: "cap" | "quota";
  /**
   * School calendars (server/schoolCalendars.ts): "learn" leaves a student's school days off out
   * of their usual weeks and scales their unbooked visits on one by how often students came on
   * their school's days off before (`schoolOffPrior` until a few have been seen). "off" ignores them.
   */
  school: "off" | "learn";
  /** A school day off's factor before any are seen, and what few seen ones are pulled toward. */
  schoolOffPrior: number;
  /** Move unbooked arrivals on school days off and minimum days by how much earlier students came on them. */
  schoolArrivals: boolean;
  /**
   * New students (decided 2026-12-22): "booked" expects a student with no visits yet who has a
   * booking this week on the week's other open days, at the rate students come in their first
   * four weeks less the bookings, at the weekday's usual arrival. "off" expects only their bookings.
   */
  newStudents: "off" | "booked";
}

/** Days of a weekday needed to learn its pickup. */
const PICKUP_MIN_DAYS = 4;
/** Expected visits' worth of `schoolOffPrior` in the school day off factor. */
const SCHOOL_PULL = 10;
/** Arrivals on school days off and minimum days needed before their shift is used. */
const SCHOOL_MIN_ARRIVALS = 8;
/** Open days of new students' first four weeks needed before new students are expected. */
const NEW_MIN_DAYS = 20;

/** Dates the director marked: holidays, closures, seasons. `factor` scales unbooked visits (0 = closed). */
export interface CalendarEffect {
  id: number;
  start: string;
  end: string;
  label: string;
  factor: number;
}

export interface OverrideDay {
  weekday: number;
  start: string;
  minutes: number;
  chance: number;
  online: boolean;
}

/** The director's correction for one student. */
export interface StudentOverride {
  studentId: number;
  /** Has stopped coming: never predicted. */
  stopped: boolean;
  /** Replaces the learned weekdays when set. */
  days: OverrideDay[] | null;
  note: string;
  updatedAt: number;
}

export interface WeekdayPattern {
  weekday: number;
  chance: number;
  start: string;
  minutes: number;
  online: boolean;
  /** Unweighted counts behind the chance: unbooked visits, and open days without a booking. */
  visits: number;
  opportunities: number;
  /** Days ahead the chance was learned for: a booking made later counted as no booking. */
  lead: number;
}

export interface StudentModel {
  studentId: number;
  name: string | null;
  grade: Grade | null;
  /** The last date the student had a visit or an appointment, before the cutoff. */
  lastSeen: string | null;
  patterns: WeekdayPattern[];
  /**
   * Share of booked appointments missed (no-shows, late cancellations, and cancellations made
   * after the lead's day), pulled toward the center's.
   */
  missRate: number;
  /** Minutes between booked start and arrival, usually; null with too little history. */
  arrivalOffset: number | null;
  /** Actual length over booked length, usually; null with too little history. */
  stayRatio: number | null;
  /** Days a week with a visit (booked or not), usually; null when unknown. */
  perWeek: number | null;
  /** How the student arrives and stays against their bookings, blended with the center's. */
  bookedTimings: Timing[];
  /** By weekday, how they arrive and stay against their usual unbooked visit, blended with the center's. */
  unbookedTimings: Record<number, Timing[]>;
  /** By weekday, how often they come at all (any visit), for a weekly quota (ModelOptions.weekly). */
  allDays?: WeekdayPattern[];
  /** Their first visit in the history; null for a student with appointments but no visits. */
  firstVisit: string | null;
}

/** A booked appointment with the chance the student comes. */
export interface BookedExpectation {
  studentId: number;
  name: string | null;
  grade: Grade | null;
  date: string;
  /** Adjusted for the student's usual arrival and length when `adjustBooked` is on. */
  start: string;
  minutes: number;
  online: boolean;
  chance: number;
  status: string;
  /** A private session: the student has an instructor to themselves. */
  private: boolean;
  /** Its spread of arrival times and lengths, for the arrival margin; null for privates and past visits. */
  spread: Spread | null;
}

/** A visit the student hasn't booked but probably makes. */
export interface PredictedVisit {
  studentId: number;
  name: string | null;
  grade: Grade | null;
  date: string;
  start: string;
  minutes: number;
  online: boolean;
  chance: number;
  source: "learned" | "override";
  /** Why, in words: "came 6 of the last 9 Tuesdays without booking". */
  basis: string;
  /** Its spread of arrival times and lengths, for the arrival margin. */
  spread: Spread | null;
}

export interface WeekPrediction {
  booked: BookedExpectation[];
  unbooked: PredictedVisit[];
  /** By date, the factor the day's learned unbooked visits were scaled by (ModelOptions.pickup). */
  pickup?: Record<string, number>;
  /** The timings the spreads name. */
  timings: Record<string, Timing[]>;
}

/**
 * A late cancellation: "Late cancelled", or "Late canceled, exception made". When a week is
 * predicted, these are still scheduled, so they count as misses.
 */
export const isLateCancel = (status: string) => /^late cancel/i.test(status);
/** A cancellation in good time ("Cancelled"): a miss when made after the schedule was. */
const isEarlyCancel = (status: string) => /^cancel/i.test(status);

/**
 * Whether an appointment was a booking on the day `asOf` began: booked before it (or with no
 * booked date) and not yet cancelled. A cancelled one counts only when it was last changed on
 * `asOf` or later (taken as when it was cancelled). A Drop-In is a visit, never a booking.
 */
export function knownAsOf(a: Appointment, asOf: string): boolean {
  if (a.status === "Drop-In") return false;
  if (a.bookedOn !== null && a.bookedOn >= asOf) return false;
  if (isEarlyCancel(a.status)) return a.modifiedOn !== null && a.modifiedOn >= asOf;
  return true;
}

/** Each weekday's lead: days from `asOf` to its date (0 for a date already past). */
export function leadsFrom(dates: string[], asOf: string): Record<number, number> {
  const leads: Record<number, number> = {};
  for (const d of dates) leads[weekday(d)] = Math.max(0, Math.round(daysBetween(d, asOf)));
  return leads;
}
/** A day with fewer students than this share of its weekday's usual number is a quiet day. */
const QUIET_SHARE = 0.5;
/** Days of a weekday needed before its usual number is trusted. */
const QUIET_MIN_DAYS = 4;
/**
 * Weight of imagined open days without a visit, so a few visits don't make a sure thing. 2, not 0.5
 * (decided 2026-12-05): with 0.5, unbooked visits predicted at 10–30% came true about 5% of the
 * time, and 1.5 times as many were expected as came; with 2, about as many as came. 1, not 2
 * (decided 2026-12-11): since bookings count as known only as of the lead, about 4 in 10 visits
 * are unbooked (most of them booked in the last few days), and with 2, 271 were expected over
 * 12 weeks to 2026-12-05 while 342 came; with 1, 365 and 360, and error per block 1.48 to 1.38.
 */
const PRIOR_DAYS = 1;
/**
 * How far a student's unbooked visits can go past their usual days a week, less the week's
 * bookings. 1.5, not 1 (decided 2026-12-11): at 1 the cap cut visits that came, and error per
 * block was 1.39 with it at 1.5 against 1.38 with no cap at all, which would drop its guard.
 */
const WEEKLY_ROOM = 1.5;
/**
 * A student's miss rate is pulled toward the center's, as this many appointments' worth, and a
 * student with no booked history gets the center's (decided 2026-12-05: students without miss
 * history were counted as sure to come, and 85% did).
 */
const MISS_PULL = 3;

export const DEFAULT_MODEL_OPTIONS: ModelOptions = {
  pickup: "fit",
  pickupMin: 1,
  pickupMax: 1.3,
  priorDays: PRIOR_DAYS,
  weeklyRoom: WEEKLY_ROOM,
  missPull: MISS_PULL,
  weekly: "quota",
  school: "learn",
  schoolOffPrior: 0.5,
  schoolArrivals: false,
  newStudents: "booked",
};
/** Matched visits needed before booked appointments are adjusted for the student. */
const MIN_MATCHES = 3;
/** A student's own timings count against the center's as if the center's were this many visits. */
const TIMING_PULL = 3;
/** Arrivals further than this from the booking or the usual time (minutes) count as this far. */
const ARRIVAL_LIMIT = 60;
const MAX_CHANCE = 0.98;
const WEEKDAY_NAMES = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

const daysBetween = (later: string, earlier: string) => (Date.parse(later) - Date.parse(earlier)) / 86_400_000;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** The product of the factors of the calendar effects on `date` (1 if none). */
export function effectFactor(date: string, effects: CalendarEffect[]): number {
  let f = 1;
  for (const e of effects) if (date >= e.start && date <= e.end) f *= e.factor;
  return f;
}

/** The usual length of a visit by grade, when the student has no history: 90 minutes for high school. */
export const defaultMinutes = (grade: Grade | null) => (grade !== null && grade >= 9 ? 90 : 60);

function weightedMedian(values: { value: number; weight: number }[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a.value - b.value);
  const half = sorted.reduce((s, v) => s + v.weight, 0) / 2;
  let acc = 0;
  for (const v of sorted) {
    acc += v.weight;
    if (acc >= half) return v.value;
  }
  return sorted.at(-1)!.value;
}

const roundTo = (minutes: number, step: number) => Math.round(minutes / step) * step;

/** Typical completed visit length, shared by predictions and live walk-ins. */
export function usualVisitMinutes(visits: Visit[], cutoff: string, settings: PredictionSettings) {
  const start = addDays(cutoff, -7 * settings.historyWeeks);
  const lengths = new Map<number, { value: number; weight: number }[]>();
  for (const v of visits) {
    if (v.date < start || v.date >= cutoff || v.minutes === null || v.minutes < 15 || v.minutes > 240) continue;
    const samples = lengths.get(v.studentId) ?? [];
    const weight = 0.5 ** (daysBetween(cutoff, v.date) / 7 / settings.halfLifeWeeks);
    samples.push({ value: v.minutes, weight });
    lengths.set(v.studentId, samples);
  }
  const result = new Map<number, number>();
  for (const [id, samples] of lengths) result.set(id, roundTo(weightedMedian(samples)!, 15));
  return result;
}

/** An arrival against the booking or the usual time (minutes later), and the length against it. */
interface Observation {
  offset: number;
  ratio: number;
  weight: number;
}

/** Timings from weighted observations: offsets to 5 minutes and lengths to a quarter, summing to 1. */
function toTimings(obs: Observation[]): Timing[] {
  const cells = new Map<string, Timing>();
  let total = 0;
  for (const o of obs) {
    if (o.weight <= 0) continue;
    const offset = roundTo(clamp(o.offset, -ARRIVAL_LIMIT, ARRIVAL_LIMIT), 5);
    const ratio = Math.round(clamp(o.ratio, 0.5, 2) * 4) / 4;
    const key = `${offset}|${ratio}`;
    const cell = cells.get(key) ?? { offset, ratio, weight: 0 };
    cell.weight += o.weight;
    cells.set(key, cell);
    total += o.weight;
  }
  if (total <= 0) return [{ offset: 0, ratio: 1, weight: 1 }];
  return [...cells.values()].map((c) => ({ ...c, weight: c.weight / total }));
}

/** A student's observations, with the center's timings counting as TIMING_PULL more: few visits can't show a 1-in-10 habit. */
const blendTimings = (own: Observation[], center: Timing[]) => toTimings([...own, ...center.map((t) => ({ ...t, weight: t.weight * TIMING_PULL }))]);

/** A day with far fewer students than usual for its weekday: likely a holiday no one marked. */
export interface QuietDay {
  date: string;
  /** Students who came. */
  students: number;
  /** The weekday's median, over the days around it. */
  usual: number;
}

/**
 * Days in [start, end) with visits but fewer than half the students usual
 * for their weekday (the median over the range), leaving out days the
 * director already marked. Days with no visits aren't open days, so they
 * aren't listed.
 */
export function quietDays(visits: Visit[], start: string, end: string, effects: CalendarEffect[]): QuietDay[] {
  const students = new Map<string, Set<number>>();
  for (const v of visits) {
    if (v.date < start || v.date >= end || effectFactor(v.date, effects) !== 1) continue;
    let set = students.get(v.date);
    if (!set) students.set(v.date, (set = new Set()));
    set.add(v.studentId);
  }
  const out: QuietDay[] = [];
  for (let wd = 0; wd < 7; wd++) {
    const days = [...students].filter(([d]) => weekday(d) === wd).map(([date, set]) => ({ date, students: set.size }));
    if (days.length < QUIET_MIN_DAYS) continue;
    const counts = days.map((d) => d.students).sort((a, b) => a - b);
    const usual = counts[Math.floor(counts.length / 2)]!;
    for (const d of days) if (d.students < QUIET_SHARE * usual) out.push({ ...d, usual });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** A coming date whose same weekday last year (364 days earlier) had far fewer students than usual. */
export interface LastYearDay {
  date: string;
  lastYear: string;
  /** Students last year that day, and the median of the same weekday in the 4 weeks either side. */
  students: number;
  usual: number;
}

/**
 * Coming dates that may be holidays: last year's same weekday had fewer than half the usual
 * students (decided 2026-12-05, from a backtest: these were Labor Day and Thanksgiving). Holidays
 * tied to a week of the month can be a week off (Labor Day 2025 was Sept 1, 364 days later is
 * Aug 31, Labor Day 2026 was Sept 7), so they're suggestions for the director, not applied.
 * Dates already marked aren't listed.
 */
export function lastYearQuietDays(visits: Visit[], dates: string[], effects: CalendarEffect[]): LastYearDay[] {
  const students = new Map<string, Set<number>>();
  for (const v of visits) {
    let set = students.get(v.date);
    if (!set) students.set(v.date, (set = new Set()));
    set.add(v.studentId);
  }
  const count = (d: string) => students.get(d)?.size ?? 0;
  const out: LastYearDay[] = [];
  for (const date of dates) {
    if (effectFactor(date, effects) !== 1) continue;
    const lastYear = addDays(date, -364);
    const around = [-28, -21, -14, -7, 7, 14, 21, 28].map((k) => count(addDays(lastYear, k))).filter((n) => n > 0).sort((a, b) => a - b);
    if (around.length < QUIET_MIN_DAYS) continue;
    const usual = around[around.length >> 1]!;
    if (count(lastYear) < QUIET_SHARE * usual) out.push({ date, lastYear, students: count(lastYear), usual });
  }
  return out;
}

/**
 * Learns every student's model from the history before `cutoff`: visits and
 * appointments from `historyWeeks` before it, up to the day before it.
 * Days with a calendar effect, and quiet days (see quietDays()), are left out
 * of unbooked visits, so they don't distort the usual weeks. `leads` gives
 * each weekday's lead (leadsFrom(); 0 when missing): a past date of that
 * weekday counts only the bookings known that many days before it.
 */
export function learn(
  history: { visits: Visit[]; appointments: Appointment[] },
  cutoff: string,
  settings: PredictionSettings,
  effects: CalendarEffect[],
  leads: Record<number, number> = {},
  options: Partial<ModelOptions> = {},
  schoolDay?: SchoolDayOf,
): Models {
  const opts: ModelOptions = { ...DEFAULT_MODEL_OPTIONS, ...options };
  /** A school day off for the student: not one of their usual days. */
  const ownOff = (id: number, d: string) => opts.school !== "off" && schoolDay?.(id, d)?.kind === "off";
  const leadOf = (d: string) => leads[weekday(d)] ?? 0;
  const known = (a: Appointment) => knownAsOf(a, addDays(a.date, -leadOf(a.date)));
  const start = addDays(cutoff, -7 * settings.historyWeeks);
  const inRange = (d: string) => d >= start && d < cutoff;
  const weight = (d: string) => 0.5 ** (daysBetween(cutoff, d) / 7 / settings.halfLifeWeeks);
  const visits = history.visits.filter((v) => inRange(v.date));
  const appointments = history.appointments.filter((a) => inRange(a.date));
  const quiet = new Set(quietDays(visits, start, cutoff, effects).map((q) => q.date));
  const usual = (d: string) => effectFactor(d, effects) === 1 && !quiet.has(d);

  // A day the center was open: anyone visited.
  const openDates = [...new Set(visits.map((v) => v.date))].filter(usual).sort();
  // Days the student had a booking as of the lead: a visit on any other day is an unbooked one.
  const bookedDay = new Set(appointments.filter(known).map((a) => `${a.studentId}|${a.date}`));

  interface Acc {
    name: string | null;
    nameDate: string;
    grade: Grade | null;
    gradeDate: string;
    first: string;
    last: string;
    unbooked: Map<string, Visit>; // by date, the first visit that day
  }
  const acc = new Map<number, Acc>();
  const get = (id: number, date: string): Acc => {
    let a = acc.get(id);
    if (!a) {
      a = { name: null, nameDate: "", grade: null, gradeDate: "", first: date, last: date, unbooked: new Map() };
      acc.set(id, a);
    }
    if (date < a.first) a.first = date;
    if (date > a.last) a.last = date;
    return a;
  };

  for (const a of appointments) {
    if (a.status === "Cancelled") continue;
    const s = get(a.studentId, a.date);
    if (a.grade !== null && a.date >= s.gradeDate) {
      s.grade = a.grade;
      s.gradeDate = a.date;
    }
  }
  for (const v of visits) {
    const s = get(v.studentId, v.date);
    if (v.name && v.date >= s.nameDate) {
      s.name = v.name;
      s.nameDate = v.date;
    }
    if (!usual(v.date) || ownOff(v.studentId, v.date) || bookedDay.has(`${v.studentId}|${v.date}`)) continue;
    const earlier = s.unbooked.get(v.date);
    if (!earlier || v.arrival < earlier.arrival) s.unbooked.set(v.date, v);
  }

  // Booked appointments against the visits on the same day: misses (no-shows, late cancellations
  // and cancellations after the lead's day, of bookings known then), arrival and length (of any
  // attended booking: how a student keeps a booking doesn't depend on when it was made).
  const visitsByDay = new Map<string, Visit>();
  for (const v of visits) {
    const key = `${v.studentId}|${v.date}`;
    const earlier = visitsByDay.get(key);
    if (!earlier || v.arrival < earlier.arrival) visitsByDay.set(key, v);
  }
  const booked = new Map<
    number,
    {
      shows: number;
      misses: number;
      offsets: { value: number; weight: number }[];
      ratios: { value: number; weight: number }[];
      /** Arrival and length together, for the spread; ratio null when the visit has no length. */
      pairs: { offset: number; ratio: number | null; weight: number }[];
      count: number;
    }
  >();
  for (const a of appointments) {
    const isKnown = known(a);
    const missed = isKnown && (a.status === "No show" || isLateCancel(a.status) || isEarlyCancel(a.status));
    if (a.status !== "Attended" && !missed) continue;
    const b = booked.get(a.studentId) ?? { shows: 0, misses: 0, offsets: [], ratios: [], pairs: [], count: 0 };
    booked.set(a.studentId, b);
    const w = weight(a.date);
    b.count++;
    if (missed) {
      b.misses += w;
      continue;
    }
    if (isKnown) b.shows += w;
    const v = visitsByDay.get(`${a.studentId}|${a.date}`);
    if (!v || a.minutes <= 0) continue;
    const offset = toMinutes(v.arrival) - toMinutes(a.start);
    const ratio = v.minutes !== null && v.minutes >= 15 ? v.minutes / a.minutes : null;
    b.offsets.push({ value: offset, weight: w });
    if (ratio !== null) b.ratios.push({ value: ratio, weight: w });
    b.pairs.push({ offset, ratio, weight: w });
  }

  let centerShows = 0;
  let centerMisses = 0;
  for (const b of booked.values()) {
    centerShows += b.shows;
    centerMisses += b.misses;
  }
  const centerMiss = centerShows + centerMisses > 0 ? centerMisses / (centerShows + centerMisses) : 0;

  const models: Models = new Map();
  models.centerMiss = centerMiss;
  models.options = opts;
  if (opts.pickup === "fit") {
    // Each past open day: students with a booking known as of the lead (k), and students who came
    // without one (u).
    const byDay = new Map<string, { k: number; u: number }>();
    for (const d of openDates) byDay.set(d, { k: 0, u: 0 });
    for (const key of bookedDay) {
      const day = byDay.get(key.slice(key.indexOf("|") + 1));
      if (day) day.k++;
    }
    const cameDay = new Set(visits.map((v) => `${v.studentId}|${v.date}`));
    for (const key of cameDay) {
      const day = byDay.get(key.slice(key.indexOf("|") + 1));
      if (day && !bookedDay.has(key)) day.u++;
    }
    const byWeekday: PickupModel["byWeekday"] = {};
    for (let wd = 0; wd < 7; wd++) {
      const days = [...byDay].filter(([d]) => weekday(d) === wd).map(([d, v]) => ({ ...v, w: weight(d) }));
      if (days.length < PICKUP_MIN_DAYS) continue;
      const sw = days.reduce((s, d) => s + d.w, 0);
      const mean = (f: (d: (typeof days)[number]) => number) => days.reduce((s, d) => s + d.w * f(d), 0) / sw;
      const kx = mean((d) => d.k);
      const uy = mean((d) => d.u);
      const vk = mean((d) => (d.k - kx) ** 2);
      const slope = vk > 0 ? clamp(mean((d) => (d.k - kx) * (d.u - uy)) / vk, -1, 0) : 0;
      byWeekday[wd] = { a: uy - slope * kx, b: slope, days: days.length };
    }
    models.pickup = { min: opts.pickupMin, max: opts.pickupMax, byWeekday };
  }
  models.centerBooked = toTimings([...booked.values()].flatMap((b) => b.pairs.map((p) => ({ ...p, ratio: p.ratio ?? 1 }))));
  // Unbooked arrivals and lengths against the student's usual ones for that weekday, blended once the center's are known.
  const unbookedObs = new Map<number, Map<number, Observation[]>>();
  const durations = usualVisitMinutes(visits, cutoff, settings);
  for (const [studentId, s] of acc) {
    const patterns: WeekdayPattern[] = [];
    if (s.unbooked.size > 0) {
      for (let wd = 0; wd < 7; wd++) {
        const came = [...s.unbooked.values()].filter((v) => weekday(v.date) === wd);
        if (came.length === 0) continue;
        const chances = openDates.filter((d) => weekday(d) === wd && d >= s.first && !ownOff(studentId, d) && !bookedDay.has(`${studentId}|${d}`));
        const den = chances.reduce((sum, d) => sum + weight(d), 0);
        const num = came.reduce((sum, v) => sum + weight(v.date), 0);
        const arrival = weightedMedian(came.map((v) => ({ value: toMinutes(v.arrival), weight: weight(v.date) })))!;
        const online = came.reduce((sum, v) => sum + (v.online ? weight(v.date) : -weight(v.date)), 0) > 0;
        const start = clamp(roundTo(arrival, 15), 0, 24 * 60 - 15);
        const minutes = durations.get(studentId) ?? defaultMinutes(s.grade);
        const obs = unbookedObs.get(studentId) ?? new Map<number, Observation[]>();
        unbookedObs.set(studentId, obs);
        obs.set(
          wd,
          came.map((v) => ({
            offset: toMinutes(v.arrival) - start,
            ratio: v.minutes !== null && v.minutes >= 15 ? v.minutes / minutes : 1,
            weight: weight(v.date),
          })),
        );
        patterns.push({
          weekday: wd,
          chance: Math.min(MAX_CHANCE, num / (den + opts.priorDays)),
          start: fromMinutes(start),
          minutes,
          online,
          visits: came.length,
          opportunities: Math.max(chances.length, came.length),
          lead: leads[wd] ?? 0,
        });
      }
    }
    const b = booked.get(studentId);
    const enough = b && b.count >= MIN_MATCHES;
    const missRate = b ? (b.misses + opts.missPull * centerMiss) / (b.shows + b.misses + opts.missPull) : centerMiss;
    // Days a week with a visit (booked or not), weighted toward recent weeks, over the weeks since the student first appeared.
    const visitDays = new Set(visits.filter((v) => v.studentId === studentId).map((v) => v.date));
    const firstVisit = visitDays.size ? [...visitDays].reduce((a, b) => (a < b ? a : b)) : null;
    const weeksKnown = Math.max(1, daysBetween(cutoff, s.first) / 7);
    let weighted = 0;
    let span = 0;
    for (let w = 0; w < Math.min(weeksKnown, settings.historyWeeks); w++) {
      const ww = 0.5 ** (w / settings.halfLifeWeeks);
      span += ww;
      for (let d = 1; d <= 7; d++) if (visitDays.has(addDays(cutoff, -7 * w - d))) weighted += ww;
    }
    const stayRatio = enough && b.ratios.length >= MIN_MATCHES ? clamp(weightedMedian(b.ratios)!, 0.5, 2) : null;
    let allDays: WeekdayPattern[] | undefined;
    if (opts.weekly === "quota") {
      allDays = [];
      const mineAll = visits.filter((v) => v.studentId === studentId && usual(v.date) && !ownOff(studentId, v.date));
      for (let wd = 0; wd < 7; wd++) {
        const firsts = new Map<string, Visit>();
        for (const v of mineAll) if (weekday(v.date) === wd && (!firsts.has(v.date) || v.arrival < firsts.get(v.date)!.arrival)) firsts.set(v.date, v);
        if (firsts.size === 0) continue;
        const came = [...firsts.values()];
        const chances = openDates.filter((d) => weekday(d) === wd && d >= s.first && !ownOff(studentId, d));
        const den = chances.reduce((sum, d) => sum + weight(d), 0);
        const num = came.reduce((sum, v) => sum + weight(v.date), 0);
        const arrival = weightedMedian(came.map((v) => ({ value: toMinutes(v.arrival), weight: weight(v.date) })))!;
        allDays.push({
          weekday: wd,
          chance: Math.min(MAX_CHANCE, num / (den + opts.priorDays)),
          start: fromMinutes(clamp(roundTo(arrival, 15), 0, 24 * 60 - 15)),
          minutes: durations.get(studentId) ?? defaultMinutes(s.grade),
          online: came.reduce((sum, v) => sum + (v.online ? weight(v.date) : -weight(v.date)), 0) > 0,
          visits: came.length,
          opportunities: Math.max(chances.length, came.length),
          lead: leads[wd] ?? 0,
        });
      }
    }
    models.set(studentId, {
      studentId,
      name: s.name,
      grade: s.grade,
      lastSeen: s.last,
      patterns,
      missRate,
      arrivalOffset: enough && b.offsets.length >= MIN_MATCHES ? clamp(weightedMedian(b.offsets)!, -30, 60) : null,
      stayRatio,
      perWeek: span > 0 ? weighted / span : null,
      bookedTimings: blendTimings(b?.pairs.map((p) => ({ ...p, ratio: p.ratio ?? stayRatio ?? 1 })) ?? [], models.centerBooked),
      unbookedTimings: {},
      allDays,
      firstVisit,
    });
  }

  if (opts.school !== "off" && schoolDay) models.school = learnSchool(models, openDates, visitsByDay, weight, schoolDay, opts);
  if (opts.newStudents !== "off") models.newStudent = learnNewStudents(models, visits, openDates, start, cutoff, weight);

  const centerUnbooked = toTimings([...unbookedObs.values()].flatMap((m) => [...m.values()].flat()));
  models.centerUnbooked = centerUnbooked;
  for (const [studentId, byWeekday] of unbookedObs) {
    const model = models.get(studentId)!;
    for (const [wd, obs] of byWeekday) model.unbookedTimings[wd] = blendTimings(obs, centerUnbooked);
  }

  return models;
}

/** How many unbooked visits a weekday usually has on top of its known bookings (ModelOptions.pickup). */
export interface PickupModel {
  min: number;
  max: number;
  /**
   * By weekday: unbooked visits ≈ a + b × students with a known booking, fitted over the past
   * days of that weekday (weighted toward recent weeks), with b between −1 and 0.
   */
  byWeekday: Record<number, { a: number; b: number; days: number }>;
}

/** How students came on their school's days off and minimum days (ModelOptions.school). */
export interface SchoolModel {
  /** Unbooked visits on a school day off are scaled by this. */
  offFactor: number;
  /** Visits seen on school days off, and expected there on the student's usual chances. */
  came: number;
  expected: number;
  /** Minutes arrivals move on school days off and minimum days (negative: earlier); 0 with too few seen. */
  shift: number;
  arrivals: number;
}

/**
 * The school day off factor: visits on students' own school days off against their chances on
 * those weekdays (any visit, as the weekly quota learns them), pulled toward the prior; and the
 * arrival shift on those days and minimum days against the student's usual arrival.
 */
function learnSchool(
  models: Models,
  openDates: string[],
  visitsByDay: Map<string, Visit>,
  weight: (d: string) => number,
  schoolDay: SchoolDayOf,
  opts: ModelOptions,
): SchoolModel {
  let came = 0;
  let expected = 0;
  const shifts: { value: number; weight: number }[] = [];
  for (const [id, m] of models) {
    if (!m.firstVisit) continue;
    const byWeekday = new Map((m.allDays ?? m.patterns).map((p) => [p.weekday, p]));
    for (const d of openDates) {
      if (d < m.firstVisit) continue;
      const day = schoolDay(id, d);
      if (!day) continue;
      const p = byWeekday.get(weekday(d));
      const v = visitsByDay.get(`${id}|${d}`);
      if (day.kind === "off" && m.allDays) {
        expected += weight(d) * (p?.chance ?? 0);
        if (v) came += weight(d);
      }
      if (v && p) shifts.push({ value: toMinutes(v.arrival) - toMinutes(p.start), weight: weight(d) });
    }
  }
  return {
    offFactor: clamp((came + SCHOOL_PULL * opts.schoolOffPrior) / (expected + SCHOOL_PULL), 0, 1.5),
    came,
    expected,
    shift: shifts.length >= SCHOOL_MIN_ARRIVALS ? clamp(roundTo(weightedMedian(shifts)!, 15), -120, 60) : 0,
    arrivals: shifts.length,
  };
}

/** How often new students come in their first weeks, and when students usually arrive (ModelOptions.newStudents). */
export interface NewStudentModel {
  /** Visit days over open days in new students' first four weeks, not counting their first visit. */
  rate: number;
  days: number;
  /** By weekday, the usual first arrival of a visit. */
  startByWeekday: Record<number, string>;
}

/**
 * New students' visits in their first four weeks: students whose first visit is at least four
 * weeks into the history (so it is their first), over the open days after it.
 */
function learnNewStudents(models: Models, visits: Visit[], openDates: string[], start: string, cutoff: string, weight: (d: string) => number): NewStudentModel | undefined {
  const came = new Set(visits.map((v) => `${v.studentId}|${v.date}`));
  let num = 0;
  let den = 0;
  let days = 0;
  for (const [id, m] of models) {
    if (!m.firstVisit || m.firstVisit < addDays(start, 28)) continue;
    const end = addDays(m.firstVisit, 28);
    for (const d of openDates) {
      if (d <= m.firstVisit || d >= end || d >= cutoff) continue;
      days++;
      den += weight(d);
      if (came.has(`${id}|${d}`)) num += weight(d);
    }
  }
  if (days < NEW_MIN_DAYS || den <= 0) return undefined;
  const startByWeekday: Record<number, string> = {};
  for (let wd = 0; wd < 7; wd++) {
    const firsts = new Map<string, Visit>();
    for (const v of visits) {
      if (weekday(v.date) !== wd) continue;
      const key = `${v.studentId}|${v.date}`;
      if (!firsts.has(key) || v.arrival < firsts.get(key)!.arrival) firsts.set(key, v);
    }
    const arrival = weightedMedian([...firsts.values()].map((v) => ({ value: toMinutes(v.arrival), weight: weight(v.date) })));
    if (arrival !== null) startByWeekday[wd] = fromMinutes(clamp(roundTo(arrival, 15), 0, 24 * 60 - 15));
  }
  return { rate: num / den, days, startByWeekday };
}

/** Every student's model, and the center's miss rate for students with no booked history. */
export type Models = Map<number, StudentModel> & {
  centerMiss?: number;
  school?: SchoolModel;
  newStudent?: NewStudentModel;
  /** The options it was learned with, for predictWeek(). */
  options?: ModelOptions;
  pickup?: PickupModel;
  /** The center's timings: booked visits against their bookings, unbooked ones against the student's usual. */
  centerBooked?: Timing[];
  centerUnbooked?: Timing[];
};

export interface PredictInput {
  dates: string[];
  /** History ends the day before this. */
  cutoff: string;
  /** Today, center-local: decides "this month" for sessions left. */
  today: string;
  models: Models;
  /** Appointments over `dates`, and to the end of this month if that's later (for sessions left). */
  appointments: Appointment[];
  effects: CalendarEffect[];
  overrides: Map<number, StudentOverride>;
  /** Active students' sessions left, or null when unknown (past weeks, or Radius failed). */
  sessions: StudentSessions[] | null;
  settings: PredictionSettings;
  /** Opening hours; empty means unknown (every day counts, and visits aren't cut at closing). */
  hours: { weekday: number; open: string; close: string }[];
  /** Times Radius has blocked off: the center is closed then, so no unbooked visits are predicted. */
  closures?: Closure[];
  /** Students' school days off and minimum days (ModelOptions.school). */
  schoolDay?: SchoolDayOf;
  /**
   * For accuracy checks: predict as if it were the cutoff. Appointments booked by then (and not
   * cancelled before it) count as scheduled, whatever happened to them; drop-ins and later
   * bookings as not booked.
   */
  asOfCutoff?: boolean;
}

const endOfMonth = (date: string) => {
  const d = new Date(date.slice(0, 7) + "-01T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
};

/** Predicts a week: booked appointments with the chance each student comes, and likely unbooked visits. */
export function predictWeek(input: PredictInput): WeekPrediction {
  const { dates, models, settings, effects, overrides, today } = input;
  const inWeek = new Set(dates);
  /** When the center is open on a date, in minutes: its hours less Radius' blocked times. */
  const windowsOn = (d: string) =>
    openWindows(input.hours as OpeningHours[], input.closures, d).map((w) => ({ open: toMinutes(w.open), close: toMinutes(w.close) }));
  const opens = (d: string) => (input.hours.length === 0 ? !closedAllDay(input.closures, d) : windowsOn(d).length > 0);
  /** When the center opens and closes on a date, in minutes; null when unknown or closed. */
  const hoursOn = (d: string): { open: number; close: number } | null => {
    const today = windowsOn(d);
    if (!today.length) return null;
    return { open: Math.min(...today.map((h) => h.open)), close: Math.max(...today.map((h) => h.close)) };
  };
  /** A visit cut to [from, to): its start and minutes, or null when nothing of it is left. */
  const within = (start: number, minutes: number, from: number, to: number) => {
    const s = Math.max(start, from);
    const e = Math.min(start + minutes, to);
    return e > s ? { start: fromMinutes(s), minutes: e - s } : null;
  };
  /** A visit cut to the open window it overlaps most (around a blocked hour, say), or null when it's outside them all. */
  const cutToOpen = (date: string, start: number, minutes: number) => {
    let best: { start: string; minutes: number } | null = null;
    for (const w of windowsOn(date)) {
      const cut = within(start, minutes, w.open, w.close);
      if (cut && (!best || cut.minutes > best.minutes)) best = cut;
    }
    return best;
  };

  // Each visit's spread of arrival times and lengths (server/arrivals.ts), cut to opening hours:
  // shifts start no earlier than opening and end no later than closing (decided 2026-12-08), so
  // no margin is asked for outside them. A placement wholly outside them stays where it was put.
  const timings: Record<string, Timing[]> = {};
  const spreadOf = (date: string, base: { start: string; minutes: number }, placed: { start: string; minutes: number }, key: string, t: Timing[] | undefined): Spread | null => {
    if (!t?.length) return null;
    timings[key] ??= t;
    const h = hoursOn(date);
    return {
      start: toMinutes(base.start),
      minutes: base.minutes,
      from: h?.open ?? 0,
      to: h?.close ?? 24 * 60,
      outside: { start: toMinutes(placed.start), minutes: placed.minutes },
      timings: key,
    };
  };

  // Booked appointments. Ones the director ignored (students not active in Radius) aren't demand.
  const booked: BookedExpectation[] = [];
  for (const a of input.appointments) {
    if (!inWeek.has(a.date) || a.ignored) continue;
    let status = a.status;
    if (input.asOfCutoff) {
      if (!knownAsOf(a, input.cutoff)) continue;
      status = "Scheduled";
    } else if (!DEMAND_STATUSES.has(status)) continue;
    const model = models.get(a.studentId);
    let { start, minutes } = a;
    let chance = 1;
    if (status === "Scheduled" && settings.adjustBooked && !model && models.centerMiss !== undefined) chance = 1 - models.centerMiss;
    if (status === "Scheduled" && settings.adjustBooked && model) {
      chance = 1 - model.missRate;
      if (model.arrivalOffset !== null) start = fromMinutes(clamp(roundTo(toMinutes(start) + model.arrivalOffset, 5), 0, 24 * 60 - 15));
      if (model.stayRatio !== null) minutes = Math.max(15, roundTo(minutes * model.stayRatio, 5));
      // An early or late arrival, or a longer stay, stays within opening hours (or the booking, where it's outside them).
      const h = hoursOn(a.date);
      if (h) {
        const cut = within(toMinutes(start), minutes, Math.min(h.open, toMinutes(a.start)), Math.max(h.close, toMinutes(a.start) + a.minutes));
        ({ start, minutes } = cut ?? a);
      }
    }
    const isPrivate = isPrivateSession(a.sessionType);
    // Only visits still to come vary: a private's instructor is there for the whole session anyway.
    const spread =
      status === "Scheduled" && !isPrivate
        ? model
          ? spreadOf(a.date, a, { start, minutes }, `b${a.studentId}`, model.bookedTimings)
          : spreadOf(a.date, a, { start, minutes }, "center-booked", models.centerBooked)
        : null;
    booked.push({ studentId: a.studentId, name: model?.name ?? null, grade: a.grade ?? model?.grade ?? null, date: a.date, start, minutes, online: a.online, chance, status, private: isPrivate, spread });
  }

  // Days a student already has an appointment, of any status: they're counted through it. As of
  // the cutoff, only appointments booked by then (a cancelled one too, as it would have been seen).
  const hasAppointment = new Set(
    input.appointments
      .filter((a) => !input.asOfCutoff || (a.status !== "Drop-In" && (a.bookedOn === null || a.bookedOn < input.cutoff)))
      .map((a) => `${a.studentId}|${a.date}`),
  );
  const sessionsById = input.sessions ? new Map(input.sessions.map((s) => [s.studentId, s])) : null;
  const monthEnd = endOfMonth(today);
  const inactiveBefore = addDays(input.cutoff, -7 * settings.inactiveWeeks);

  const unbooked: PredictedVisit[] = [];
  /** By date, learned unbooked chance taken away by school days off: the pickup's target loses its share. */
  const schoolLost = new Map<string, number>();
  const weekly = models.options?.weekly ?? "cap";
  const studentIds = new Set([...models.keys(), ...overrides.keys()]);
  for (const studentId of studentIds) {
    const model = models.get(studentId);
    const override = overrides.get(studentId);
    if (override?.stopped) continue;
    const fromOverride = !!override?.days;
    const quota = !fromOverride && weekly === "quota" && !!model?.allDays?.length && model.perWeek !== null;
    if (!fromOverride) {
      if (!model || (model.patterns.length === 0 && !quota)) continue;
      if (!model.lastSeen || model.lastSeen < inactiveBefore) continue;
      if (sessionsById && !sessionsById.has(studentId)) continue; // not an active student
    }
    const bookedThisWeek = booked.filter((b) => b.studentId === studentId).reduce((sum, b) => sum + b.chance, 0);
    let patterns: WeekdayPattern[];
    if (fromOverride) patterns = override!.days!.map((d) => ({ ...d, visits: 0, opportunities: 0, lead: 0 }));
    else if (quota) {
      // The week's quota over the weekdays still free: their usual days a week, less the share of
      // their usual weekdays closed this week (or scaled by calendar effects), less the bookings.
      const all = model!.allDays!;
      const dateOf = (wd: number) => dates.find((d) => weekday(d) === wd);
      const total = all.reduce((s, p) => s + p.chance, 0);
      const open = all.reduce((s, p) => {
        const d = dateOf(p.weekday);
        return s + (d && opens(d) ? p.chance * effectFactor(d, effects) : 0);
      }, 0);
      const free = all.filter((p) => {
        const d = dateOf(p.weekday);
        return d && opens(d) && !hasAppointment.has(`${studentId}|${d}`);
      });
      const left = Math.max(0, (total > 0 ? (model!.perWeek! * open) / total : 0) - bookedThisWeek);
      const sum = free.reduce((s, p) => s + p.chance, 0);
      patterns = free.map((p) => ({ ...p, chance: sum <= 0 ? 0 : p.chance * Math.min(1, left / sum) }));
    } else patterns = model!.patterns;
    const byWeekday = new Map(patterns.map((p) => [p.weekday, p]));

    // Sessions left this month: cap the expected visits at what's left, or raise them a little
    // (monthly memberships, up to 1.5×) when many are left.
    let sessionsFactor = 1;
    const s = sessionsById?.get(studentId);
    if (s && s.remaining !== null) {
      const bookedLeft = input.appointments.filter((a) => a.studentId === studentId && a.status === "Scheduled" && a.date >= today && a.date <= monthEnd).length;
      const available = s.remaining - bookedLeft;
      let expected = 0;
      for (let d = today; d <= monthEnd; d = addDays(d, 1)) {
        const p = byWeekday.get(weekday(d));
        if (p && opens(d) && !hasAppointment.has(`${studentId}|${d}`)) expected += p.chance * effectFactor(d, effects);
      }
      if (available <= 0) sessionsFactor = 0;
      else if (expected > 0) sessionsFactor = /month/i.test(s.enrollment ?? "") ? clamp(available / expected, 0, 1.5) : Math.min(1, available / expected);
    }

    const mine: PredictedVisit[] = [];
    for (const date of dates) {
      const p = byWeekday.get(weekday(date));
      if (!p || !opens(date) || hasAppointment.has(`${studentId}|${date}`)) continue;
      const thisMonth = date >= today && date <= monthEnd;
      let chance = Math.min(MAX_CHANCE, p.chance * effectFactor(date, effects) * (thisMonth ? sessionsFactor : 1));
      // The student's school day off or minimum day: fewer visits, and maybe earlier.
      const sd = !fromOverride && models.school ? input.schoolDay?.(studentId, date) : null;
      let start = toMinutes(p.start);
      let note = "";
      if (sd?.kind === "off") {
        const before = chance;
        chance *= models.school!.offFactor;
        schoolLost.set(date, (schoolLost.get(date) ?? 0) + before - chance);
        note = `; ×${models.school!.offFactor.toFixed(2)} for their school's ${sd.label}`;
      }
      if (sd && models.options?.schoolArrivals && models.school!.shift !== 0) {
        start = clamp(start + models.school!.shift, 0, 24 * 60 - 15);
        if (!note) note = `; ${sd.label} at their school`;
        note += `, ${Math.abs(models.school!.shift)} minutes ${models.school!.shift < 0 ? "earlier" : "later"}`;
      }
      if (chance < settings.minChance) continue;
      // An unbooked visit is cut to opening hours; one wholly outside them isn't predicted.
      const h = hoursOn(date);
      const cut = h ? cutToOpen(date, start, p.minutes) : { start: fromMinutes(start), minutes: p.minutes };
      if (!cut) continue;
      const basis = (fromOverride
        ? `set by you${override!.note ? `: ${override!.note}` : ""}`
        : quota
          ? `came ${p.visits} of the last ${p.opportunities} ${WEEKDAY_NAMES[p.weekday]} (booked or not), about ${model!.perWeek!.toFixed(1)} days a week`
          : `came ${p.visits} of the last ${p.opportunities} ${WEEKDAY_NAMES[p.weekday]} without ${p.lead > 0 ? `a booking ${p.lead} day${p.lead === 1 ? "" : "s"} ahead` : "booking"}`) + note;
      // The director's days have no history of their own: the center's spread.
      const own = fromOverride ? undefined : model?.unbookedTimings[p.weekday];
      const spread = own
        ? spreadOf(date, p, cut, `u${studentId}|${p.weekday}`, own)
        : spreadOf(date, p, cut, "center-unbooked", models.centerUnbooked);
      mine.push({
        studentId,
        name: model?.name ?? null,
        grade: model?.grade ?? null,
        date,
        start: cut.start,
        minutes: cut.minutes,
        online: p.online,
        chance,
        source: fromOverride ? "override" : "learned",
        basis,
        spread,
      });
    }
    // No more unbooked visits than WEEKLY_ROOM times the student's usual days a week, less the
    // week's bookings (decided 2026-12-05): only a booking on the same day stopped an unbooked
    // visit, so a student who comes twice a week and booked twice was still expected on their
    // walk-in days.
    if (!fromOverride && !quota && model?.perWeek != null && mine.length > 0) {
      const expected = mine.reduce((sum, v) => sum + v.chance, 0);
      const room = Math.max(0, (models.options?.weeklyRoom ?? WEEKLY_ROOM) * model.perWeek - bookedThisWeek);
      if (expected > room) for (const v of mine) v.chance *= room / expected;
    }
    unbooked.push(...mine.filter((v) => v.chance >= settings.minChance));
  }
  // New students: booked this week with no visits yet, at new students' rate on the week's other
  // open days, less their bookings.
  if (models.newStudent && models.options && models.options.newStudents !== "off") {
    const ns = models.newStudent;
    const candidates = new Set(booked.map((b) => b.studentId));
    for (const studentId of candidates) {
      const model = models.get(studentId);
      const override = overrides.get(studentId);
      if (model?.firstVisit || override?.stopped || override?.days) continue;
      if (sessionsById && !sessionsById.has(studentId)) continue;
      const open = dates.filter((d) => opens(d) && ns.startByWeekday[weekday(d)] && effectFactor(d, effects) > 0);
      const free = open.filter((d) => !hasAppointment.has(`${studentId}|${d}`));
      if (!free.length) continue;
      const bookedHere = booked.filter((b) => b.studentId === studentId).reduce((s, b) => s + b.chance, 0);
      const each = Math.min(ns.rate, Math.max(0, ns.rate * open.length - bookedHere) / free.length);
      const grade = model?.grade ?? booked.find((b) => b.studentId === studentId)?.grade ?? null;
      for (const date of free) {
        const chance = Math.min(MAX_CHANCE, each * effectFactor(date, effects));
        if (chance < settings.minChance) continue;
        const p = { start: ns.startByWeekday[weekday(date)]!, minutes: defaultMinutes(grade) };
        const h = hoursOn(date);
        const cut = h ? cutToOpen(date, toMinutes(p.start), p.minutes) : p;
        if (!cut) continue;
        unbooked.push({
          studentId,
          name: model?.name ?? sessionsById?.get(studentId)?.name ?? null,
          grade,
          date,
          start: cut.start,
          minutes: cut.minutes,
          online: false,
          chance,
          source: "learned",
          basis: `new: students come on about ${Math.round(ns.rate * 100)}% of open days in their first four weeks`,
          spread: spreadOf(date, p, cut, "center-unbooked", models.centerUnbooked),
        });
      }
    }
  }

  // Pickup: each coming day's learned unbooked visits scaled to how many usually come on top of
  // the bookings known now (ModelOptions.pickup).
  let pickup: Record<string, number> | undefined;
  if (models.pickup) {
    pickup = {};
    const pm = models.pickup;
    for (const date of dates) {
      const day = pm.byWeekday[weekday(date)];
      if (!day || date < input.cutoff || !opens(date)) continue;
      const k = new Set(booked.filter((b) => b.date === date).map((b) => b.studentId)).size;
      let target = Math.max(0, (day.a + day.b * k) * effectFactor(date, effects));
      const learned = unbooked.filter((u) => u.date === date && u.source === "learned");
      const fixed = unbooked.filter((u) => u.date === date && u.source !== "learned").reduce((s, u) => s + u.chance, 0);
      const sum = learned.reduce((s, u) => s + u.chance, 0);
      if (sum <= 0) continue;
      // School days off take their share of the day's usual unbooked visits with them.
      const lost = schoolLost.get(date) ?? 0;
      if (lost > 0) target *= sum / (sum + lost);
      const factor = clamp(Math.max(0, target - fixed) / sum, pm.min, pm.max);
      for (const u of learned) {
        u.chance = Math.min(MAX_CHANCE, u.chance * factor);
        if (factor > 1.005) u.basis += `; ×${factor.toFixed(2)} for the day's bookings still to come`;
      }
      pickup[date] = factor;
    }
    const kept = unbooked.filter((u) => u.chance >= settings.minChance);
    unbooked.length = 0;
    unbooked.push(...kept);
  }
  unbooked.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || b.chance - a.chance);

  return { booked, unbooked, timings, pickup };
}

/** The arrival margin's inputs: how sure to be, and students' Radius accounts (siblings arrive together). */
export interface ArrivalOptions {
  confidence: number;
  families: Map<number, number> | null;
}

/**
 * Expected demand per block: booked appointments and unbooked visits, each
 * weighted by its chance, and the booked private sessions. An unbooked visit
 * is never a private: a private is booked, for its instructor. With
 * `arrivals`, each block also gets the arrival margin (server/arrivals.ts),
 * split by level and given in students at the level's ratio. `stays` are the
 * same visits as stay groups (server/demand.ts), for keeping students with
 * one instructor.
 */
export function expectedDemand(
  prediction: WeekPrediction,
  levels: Level[],
  dates: string[],
  window: { from: string; to: string },
  blockMinutes: number,
  arrivals?: ArrivalOptions,
): { expected: DemandDay[]; unbooked: DemandDay[]; privates: PrivateSession[]; stays: StayGroup[] } {
  const unbooked: Occupancy[] = prediction.unbooked.map((v) => ({ ...v, weight: v.chance }));
  const booked: Occupancy[] = prediction.booked.map((b) => ({ ...b, weight: b.chance }));
  const expected = demandFrom([...booked, ...unbooked], levels, dates, window, blockMinutes);
  if (arrivals && arrivals.confidence > 0) {
    const items: SpreadItem[] = [
      ...prediction.booked.filter((b) => !b.private).map((b) => ({ ...b, weight: b.chance })),
      ...prediction.unbooked.map((u) => ({ ...u, weight: u.chance })),
    ];
    const levelOf = (it: SpreadItem) => (it.grade == null ? undefined : levelForGrade(levels, it.grade));
    const margins = arrivalMargin(items, prediction.timings, {
      confidence: arrivals.confidence,
      blockMinutes,
      families: arrivals.families,
      share: (it) => {
        const level = levelOf(it);
        return level ? { key: level.id, share: 1 / (it.online ? level.onlineRatio : level.inCenterRatio) } : null;
      },
    });
    const levelById = new Map(levels.map((l) => [l.id, l]));
    for (const m of margins) {
      const block = expected.find((d) => d.date === m.date)?.blocks.find((b) => toMinutes(b.time) === m.time);
      if (!block) continue;
      block.margin ??= {};
      if (m.online) block.marginOnline = (block.marginOnline ?? 0) + m.total;
      else block.marginInCenter = (block.marginInCenter ?? 0) + m.total;
      for (const [id, instructors] of m.byKey) {
        const level = levelById.get(id)!;
        const c = (block.margin[id] ??= { inCenter: 0, online: 0 });
        if (m.online) c.online += instructors * level.onlineRatio;
        else c.inCenter += instructors * level.inCenterRatio;
      }
    }
  }
  return {
    expected,
    unbooked: demandFrom(unbooked, levels, dates, window, blockMinutes),
    privates: privateSessions(booked, levels),
    stays: stayGroups([...booked, ...unbooked], levels, dates, window, blockMinutes),
  };
}

// ---------------------------------------------------------------------------
// Accuracy: predict past weeks from the history before each, and compare with
// who actually came.

export interface AccuracyDay {
  date: string;
  /** Visits that happened. */
  visits: number;
  /** Expected visits: booked appointments by their chance, plus predicted unbooked visits. */
  predicted: number;
  /** Bookings known as of the check's day (CHECK_LEAD_DAYS before the week), each counted as one. */
  booked: number;
  unbookedVisits: number;
  predictedUnbooked: number;
}

/** Blocks of one hour of the day: absolute and signed (expected − there) differences, summed. */
export interface HourError {
  /** The hour, 0–23. */
  hour: number;
  blocks: number;
  absError: number;
  /** Positive: more expected than came (overstaffing); negative: fewer (understaffing). */
  bias: number;
}

/** Predictions with a chance in [from, to), and how many came. */
export interface CalibrationBin {
  kind: "booked" | "unbooked";
  from: number;
  to: number;
  count: number;
  /** The sum of the chances: how many were expected to come. */
  expected: number;
  came: number;
}

export interface AccuracyWeek {
  weekStart: string;
  days: AccuracyDay[];
  visits: number;
  predicted: number;
  booked: number;
  unbookedVisits: number;
  predictedUnbooked: number;
  /**
   * Average difference per open 15-minute block between students expected and students there, each
   * student counted by the share of the block they're there for.
   */
  blockError: number;
  /** The same, counting booked appointments alone: what the prediction improves on. */
  bookedBlockError: number;
  /** Average of (expected − there) per open block: positive is too many, negative too few. */
  blockBias: number;
  bookedBlockBias: number;
  byHour: HourError[];
  calibration: CalibrationBin[];
  arrivals: ArrivalCheck;
  /**
   * Brier scores, summed: booked appointments by (chance − came)², and unbooked student-days by
   * the same over the predicted ones plus 1 for each unbooked visit nobody predicted. Lower is better.
   */
  brier: { booked: number; bookedCount: number; unbooked: number; unbookedCount: number };
}

/**
 * The arrival margin against arrival times alone: the predicted students who came, each counted
 * whole, at their usual times and with the margin, against when they were there. Blocks are the
 * open ones with any of those students, usually or in fact.
 */
export interface ArrivalCheck {
  confidence: number;
  blocks: number;
  /** Blocks with more of them there than at their usual times. */
  shortUsual: number;
  /** Blocks with more of them there than the usual times plus the margin: about 1 − confidence of blocks, or fewer, when it works. */
  shortMargin: number;
  /** The margin, in student-hours. */
  marginHours: number;
}

const CALIBRATION_EDGES = [0, 0.1, 0.2, 0.3, 0.5, 0.7, 0.9, 1.0001];

function calibrationBins(): CalibrationBin[] {
  const bins: CalibrationBin[] = [];
  for (const kind of ["booked", "unbooked"] as const) {
    for (let i = 0; i + 1 < CALIBRATION_EDGES.length; i++) {
      bins.push({ kind, from: CALIBRATION_EDGES[i]!, to: Math.min(1, CALIBRATION_EDGES[i + 1]!), count: 0, expected: 0, came: 0 });
    }
  }
  return bins;
}

function addToBin(bins: CalibrationBin[], kind: CalibrationBin["kind"], chance: number, came: boolean) {
  const bin = bins.find((b) => b.kind === kind && chance >= b.from && (chance < b.to || b.to === 1));
  if (!bin) return;
  bin.count++;
  bin.expected += chance;
  if (came) bin.came++;
}

/**
 * Students present per block of the day (minute of day -> count). With `partial`, a student counts
 * by the share of the block they're there for (decided 2026-12-04, for checkWeek()): counted whole,
 * an arrival at 3:05 instead of 3:00 adds a whole student to the last block, so small differences
 * in arrival looked like too few students expected.
 */
function presence(items: { start: string; minutes: number; weight: number }[], blockMinutes: number, partial: boolean): Map<number, number> {
  const out = new Map<number, number>();
  for (const it of items) {
    const start = toMinutes(it.start);
    const end = start + it.minutes;
    for (let b = Math.floor(start / blockMinutes) * blockMinutes; b < end; b += blockMinutes) {
      const share = partial ? (Math.min(end, b + blockMinutes) - Math.max(start, b)) / blockMinutes : 1;
      out.set(b, (out.get(b) ?? 0) + it.weight * share);
    }
  }
  return out;
}

/** Students there per block, from the visits of one day. */
const visitPresence = (visits: Visit[], blockMinutes: number, partial: boolean) =>
  presence(visits.map((v) => ({ start: v.arrival, minutes: v.minutes ?? defaultMinutes(null), weight: 1 })), blockMinutes, partial);

/** The open blocks of a date: from opening hours, or every block anything happened in when they're unknown. */
function openBlocks(
  date: string,
  hours: { weekday: number; open: string; close: string }[],
  blockMinutes: number,
  seen: Iterable<number>,
  closures?: Closure[],
): Set<number> {
  const open = new Set<number>();
  for (const h of openWindows(hours as OpeningHours[], closures, date)) {
    for (let t = Math.floor(toMinutes(h.open) / blockMinutes) * blockMinutes; t < toMinutes(h.close); t += blockMinutes) open.add(t);
  }
  if (hours.length === 0) for (const t of seen) open.add(t);
  return open;
}

/** Adds one block's difference to its hour. */
function addToHour(byHour: Map<number, HourError>, block: number, diff: number) {
  const hour = Math.floor(block / 60);
  const h = byHour.get(hour) ?? { hour, blocks: 0, absError: 0, bias: 0 };
  byHour.set(hour, h);
  h.blocks++;
  h.absError += Math.abs(diff);
  h.bias += diff;
}

/**
 * Days before a checked week's first day (a Sunday) that it's predicted as of: the Wednesday
 * before, when drafts are made (docs/PLAN.md feature 9), 5 days before the Monday.
 */
export const CHECK_LEAD_DAYS = 4;

/**
 * Predicts the week starting `weekStart` as a draft would: as of CHECK_LEAD_DAYS
 * before it, from the history and the bookings known then (without overrides
 * or sessions left, which only describe today), and compares it with the
 * visits that week. Bookings made later count as not booked, and bookings
 * cancelled later as scheduled (decided 2026-12-10: with final statuses, every
 * late booking counted as known).
 */
export function checkWeek(
  weekStart: string,
  history: { visits: Visit[]; appointments: Appointment[] },
  settings: PredictionSettings,
  effects: CalendarEffect[],
  hours: { weekday: number; open: string; close: string }[],
  blockMinutes: number,
  extra: {
    families?: Map<number, number> | null;
    closures?: Closure[];
    model?: Partial<ModelOptions>;
    schoolDay?: SchoolDayOf;
  } = {},
): AccuracyWeek {
  const { families = null, closures, schoolDay } = extra;
  const dates = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const asOf = addDays(weekStart, -CHECK_LEAD_DAYS);
  const models = learn(history, asOf, settings, effects, leadsFrom(dates, asOf), extra.model, schoolDay);
  const known = (a: Appointment) => knownAsOf(a, asOf);
  const prediction = predictWeek({
    dates,
    cutoff: asOf,
    today: asOf,
    models,
    appointments: history.appointments.filter((a) => a.date >= weekStart && a.date <= dates.at(-1)!),
    effects,
    overrides: new Map(),
    sessions: null,
    settings,
    hours,
    closures,
    asOfCutoff: true,
    schoolDay,
  });
  const visits = history.visits.filter((v) => v.date >= weekStart && v.date <= dates.at(-1)!);
  const bookedDays = new Set(history.appointments.filter(known).map((a) => `${a.studentId}|${a.date}`));
  const cameOn = new Set(visits.map((v) => `${v.studentId}|${v.date}`));
  const calibration = calibrationBins();
  for (const b of prediction.booked) addToBin(calibration, "booked", b.chance, cameOn.has(`${b.studentId}|${b.date}`));
  for (const u of prediction.unbooked) addToBin(calibration, "unbooked", u.chance, cameOn.has(`${u.studentId}|${u.date}`));
  // Brier scores: each prediction's (chance − came)², and each unbooked visit nobody predicted as 1.
  const brier = { booked: 0, bookedCount: 0, unbooked: 0, unbookedCount: 0 };
  for (const b of prediction.booked) {
    brier.booked += (b.chance - (cameOn.has(`${b.studentId}|${b.date}`) ? 1 : 0)) ** 2;
    brier.bookedCount++;
  }
  const predictedUnbooked = new Set(prediction.unbooked.map((u) => `${u.studentId}|${u.date}`));
  for (const u of prediction.unbooked) {
    brier.unbooked += (u.chance - (cameOn.has(`${u.studentId}|${u.date}`) ? 1 : 0)) ** 2;
    brier.unbookedCount++;
  }
  for (const key of cameOn) {
    if (bookedDays.has(key) || predictedUnbooked.has(key)) continue;
    brier.unbooked += 1;
    brier.unbookedCount++;
  }

  const confidence = settings.arrivalConfidence > 0 ? settings.arrivalConfidence : DEFAULT_PREDICTION_SETTINGS.arrivalConfidence;
  const arrivals: ArrivalCheck = { confidence, blocks: 0, shortUsual: 0, shortMargin: 0, marginHours: 0 };

  let absError = 0;
  let absBookedError = 0;
  let bias = 0;
  let bookedBias = 0;
  let blocks = 0;
  const byHour = new Map<number, HourError>();
  const days: AccuracyDay[] = dates.map((date) => {
    const dayVisits = visits.filter((v) => v.date === date);
    const firstPerStudent = new Map<number, Visit>();
    for (const v of dayVisits) if (!firstPerStudent.has(v.studentId)) firstPerStudent.set(v.studentId, v);
    const booked = prediction.booked.filter((b) => b.date === date);
    const unbooked = prediction.unbooked.filter((u) => u.date === date);
    // The bookings known as of the check's day, each counted as one: what a draft from bookings alone saw.
    const bookedOnly = history.appointments.filter((a) => a.date === date && known(a));

    const actual = visitPresence(dayVisits, blockMinutes, true);
    const expected = presence([...booked.map((b) => ({ ...b, weight: b.chance })), ...unbooked.map((u) => ({ ...u, weight: u.chance }))], blockMinutes, true);
    const bookedPresence = presence(bookedOnly.map((a) => ({ start: a.start, minutes: a.minutes, weight: 1 })), blockMinutes, true);
    for (const t of openBlocks(date, hours, blockMinutes, [...actual.keys(), ...expected.keys()], closures)) {
      const diff = (expected.get(t) ?? 0) - (actual.get(t) ?? 0);
      const bookedDiff = (bookedPresence.get(t) ?? 0) - (actual.get(t) ?? 0);
      absError += Math.abs(diff);
      absBookedError += Math.abs(bookedDiff);
      bias += diff;
      bookedBias += bookedDiff;
      addToHour(byHour, t, diff);
      blocks++;
    }

    // Arrival times alone: who came, as if certain to.
    const came: SpreadItem[] = [];
    const seen = new Set<number>();
    for (const it of [...booked, ...unbooked]) {
      if (!it.spread || seen.has(it.studentId) || !firstPerStudent.has(it.studentId)) continue;
      seen.add(it.studentId);
      came.push({ ...it, weight: 1 });
    }
    const margin = new Map<number, number>();
    for (const m of arrivalMargin(came, prediction.timings, { confidence, blockMinutes, families, share: () => ({ key: 0, share: 1 }) })) {
      margin.set(m.time, (margin.get(m.time) ?? 0) + m.total);
    }
    const usualThere = presence(came, blockMinutes, false);
    const cameThere = visitPresence(dayVisits.filter((v) => seen.has(v.studentId)), blockMinutes, false);
    for (const t of openBlocks(date, hours, blockMinutes, [...usualThere.keys(), ...cameThere.keys()], closures)) {
      const usual = usualThere.get(t) ?? 0;
      const there = cameThere.get(t) ?? 0;
      if (usual === 0 && there === 0) continue;
      const extra = margin.get(t) ?? 0;
      arrivals.blocks++;
      if (there > usual + 1e-6) arrivals.shortUsual++;
      if (there > usual + extra + 1e-6) arrivals.shortMargin++;
      arrivals.marginHours += (extra * blockMinutes) / 60;
    }

    return {
      date,
      visits: firstPerStudent.size,
      predicted: booked.reduce((s, b) => s + b.chance, 0) + unbooked.reduce((s, u) => s + u.chance, 0),
      booked: bookedOnly.length,
      unbookedVisits: [...firstPerStudent.keys()].filter((id) => !bookedDays.has(`${id}|${date}`)).length,
      predictedUnbooked: unbooked.reduce((s, u) => s + u.chance, 0),
    };
  });

  const sum = (k: keyof Omit<AccuracyDay, "date">) => days.reduce((s, d) => s + d[k], 0);
  return {
    weekStart,
    days,
    visits: sum("visits"),
    predicted: sum("predicted"),
    booked: sum("booked"),
    unbookedVisits: sum("unbookedVisits"),
    predictedUnbooked: sum("predictedUnbooked"),
    blockError: blocks ? absError / blocks : 0,
    bookedBlockError: blocks ? absBookedError / blocks : 0,
    blockBias: blocks ? bias / blocks : 0,
    bookedBlockBias: blocks ? bookedBias / blocks : 0,
    byHour: [...byHour.values()].sort((a, b) => a.hour - b.hour),
    calibration,
    arrivals,
    brier,
  };
}

/** Error by hour and calibration over several checked weeks. */
export function mergeAccuracy(weeks: Pick<AccuracyWeek, "byHour" | "calibration">[]): { byHour: HourError[]; calibration: CalibrationBin[] } {
  const byHour = new Map<number, HourError>();
  const calibration = calibrationBins();
  for (const w of weeks) {
    for (const h of w.byHour) {
      const m = byHour.get(h.hour) ?? { hour: h.hour, blocks: 0, absError: 0, bias: 0 };
      byHour.set(h.hour, m);
      m.blocks += h.blocks;
      m.absError += h.absError;
      m.bias += h.bias;
    }
    for (const b of w.calibration) {
      const m = calibration.find((c) => c.kind === b.kind && c.from === b.from)!;
      m.count += b.count;
      m.expected += b.expected;
      m.came += b.came;
    }
  }
  return { byHour: [...byHour.values()].sort((a, b) => a.hour - b.hour), calibration };
}

/** How a saved draft's demand compared with who signed in that week. */
export interface PlanCheck {
  weekStart: string;
  /** Students planned for, summed over each day's blocks with students, divided by blocks per hour: student-hours. */
  plannedHours: number;
  actualHours: number;
  blockError: number;
  blockBias: number;
  byHour: HourError[];
  /** Open blocks with more students signed in than planned for, the arrival margin included. */
  shortBlocks: number;
  blocks: number;
}

/**
 * Compares the demand a draft was planned for (students per block, as saved
 * when it was generated) with the students who signed in. Unlike
 * checkWeek(), nothing that happened after the draft is known to it: the
 * honest measure of what was staffed.
 */
export function checkPlan(
  weekStart: string,
  demand: DemandDay[],
  visits: Visit[],
  hours: { weekday: number; open: string; close: string }[],
  blockMinutes: number,
  closures?: Closure[],
): PlanCheck {
  let absError = 0;
  let bias = 0;
  let blocks = 0;
  let planned = 0;
  let actualSum = 0;
  let short = 0;
  const byHour = new Map<number, HourError>();
  for (const day of demand) {
    const plan = new Map<number, number>();
    const withMargin = new Map<number, number>();
    for (const b of day.blocks) {
      const n = Object.values(b.students).reduce((s, c) => s + c.inCenter + c.online, 0) + b.unknownLevel;
      plan.set(toMinutes(b.time), n);
      withMargin.set(toMinutes(b.time), n + Object.values(b.margin ?? {}).reduce((s, c) => s + c.inCenter + c.online, 0));
      planned += n;
    }
    // Counted whole, like the draft's demand (server/demand.ts): anyone there during a block needs an instructor in it.
    const actual = visitPresence(visits.filter((v) => v.date === day.date), blockMinutes, false);
    for (const n of actual.values()) actualSum += n;
    for (const t of openBlocks(day.date, hours, blockMinutes, [...actual.keys(), ...plan.keys()], closures)) {
      const diff = (plan.get(t) ?? 0) - (actual.get(t) ?? 0);
      absError += Math.abs(diff);
      bias += diff;
      addToHour(byHour, t, diff);
      blocks++;
      if ((actual.get(t) ?? 0) > (withMargin.get(t) ?? 0) + 1e-6) short++;
    }
  }
  return {
    weekStart,
    plannedHours: (planned * blockMinutes) / 60,
    actualHours: (actualSum * blockMinutes) / 60,
    blockError: blocks ? absError / blocks : 0,
    blockBias: blocks ? bias / blocks : 0,
    byHour: [...byHour.values()].sort((a, b) => a.hour - b.hour),
    shortBlocks: short,
    blocks,
  };
}
