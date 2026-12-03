// Predicted attendance (feature 5). Pure: no network or database. The inputs
// are read by server/predictionApi.ts.
//
// From the visit history (Radius' Attendance Report) and the appointments
// over the same weeks, it learns for each student:
//   - for each weekday, the chance of an unbooked visit (a visit on a day the
//     student had no scheduled or attended appointment), when they usually
//     arrive and how long they stay, weighted toward recent weeks;
//   - how often they miss a booked appointment, and how their arrival and
//     length compare with what they booked.
// A week's prediction is then the booked appointments, each with the chance
// the student comes, plus the chance of each regular unbooked visit. Calendar
// effects scale the unbooked chances (0 for a closure), and sessions left
// this month cap or raise them. The director's overrides replace a student's
// learned weekdays, or stop them being predicted.

import { demandFrom, type DemandDay, type Occupancy } from "./demand";
import type { Appointment, Grade, Level, StudentSessions, Visit } from "./radiusData";
import { DEMAND_STATUSES } from "./radiusData";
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
}

export const DEFAULT_PREDICTION_SETTINGS: PredictionSettings = {
  historyWeeks: 16,
  halfLifeWeeks: 4,
  minChance: 0.1,
  inactiveWeeks: 4,
  adjustBooked: true,
  useInDrafts: true,
};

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
}

export interface StudentModel {
  studentId: number;
  name: string | null;
  grade: Grade | null;
  /** The last date the student had a visit or an appointment, before the cutoff. */
  lastSeen: string | null;
  patterns: WeekdayPattern[];
  /** Share of booked appointments missed, or null with too little history. */
  noShowRate: number | null;
  /** Minutes between booked start and arrival, usually; null with too little history. */
  arrivalOffset: number | null;
  /** Actual length over booked length, usually; null with too little history. */
  stayRatio: number | null;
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
}

export interface WeekPrediction {
  booked: BookedExpectation[];
  unbooked: PredictedVisit[];
}

/** Statuses that mean the student had a booking that day. */
const BOOKED = new Set(["Scheduled", "Attended"]);
/** Weight of an imagined day without a visit, so a few visits don't make a sure thing. */
const PRIOR = 0.5;
/** Matched visits needed before booked appointments are adjusted for the student. */
const MIN_MATCHES = 3;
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

/**
 * Learns every student's model from the history before `cutoff`: visits and
 * appointments from `historyWeeks` before it, up to the day before it.
 * Days with a calendar effect are left out, so they don't distort the usual
 * weeks.
 */
export function learn(
  history: { visits: Visit[]; appointments: Appointment[] },
  cutoff: string,
  settings: PredictionSettings,
  effects: CalendarEffect[],
): Map<number, StudentModel> {
  const start = addDays(cutoff, -7 * settings.historyWeeks);
  const inRange = (d: string) => d >= start && d < cutoff;
  const weight = (d: string) => 0.5 ** (daysBetween(cutoff, d) / 7 / settings.halfLifeWeeks);
  const usual = (d: string) => effectFactor(d, effects) === 1;

  const visits = history.visits.filter((v) => inRange(v.date));
  const appointments = history.appointments.filter((a) => inRange(a.date));

  // A day the center was open: anyone visited.
  const openDates = [...new Set(visits.map((v) => v.date))].filter(usual).sort();
  const bookedDay = new Set(appointments.filter((a) => BOOKED.has(a.status)).map((a) => `${a.studentId}|${a.date}`));

  interface Acc {
    name: string | null;
    nameDate: string;
    grade: Grade | null;
    gradeDate: string;
    first: string;
    last: string;
    lengths: { value: number; weight: number }[];
    unbooked: Map<string, Visit>; // by date, the first visit that day
  }
  const acc = new Map<number, Acc>();
  const get = (id: number, date: string): Acc => {
    let a = acc.get(id);
    if (!a) {
      a = { name: null, nameDate: "", grade: null, gradeDate: "", first: date, last: date, lengths: [], unbooked: new Map() };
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
    if (v.minutes !== null && v.minutes >= 15 && v.minutes <= 240) s.lengths.push({ value: v.minutes, weight: weight(v.date) });
    if (!usual(v.date) || bookedDay.has(`${v.studentId}|${v.date}`)) continue;
    const earlier = s.unbooked.get(v.date);
    if (!earlier || v.arrival < earlier.arrival) s.unbooked.set(v.date, v);
  }

  // Booked appointments against the visits on the same day: no-shows, arrival and length.
  const visitsByDay = new Map<string, Visit>();
  for (const v of visits) {
    const key = `${v.studentId}|${v.date}`;
    const earlier = visitsByDay.get(key);
    if (!earlier || v.arrival < earlier.arrival) visitsByDay.set(key, v);
  }
  const booked = new Map<number, { shows: number; misses: number; offsets: { value: number; weight: number }[]; ratios: { value: number; weight: number }[]; count: number }>();
  for (const a of appointments) {
    if (a.status !== "Attended" && a.status !== "No show") continue;
    const b = booked.get(a.studentId) ?? { shows: 0, misses: 0, offsets: [], ratios: [], count: 0 };
    booked.set(a.studentId, b);
    const w = weight(a.date);
    b.count++;
    if (a.status === "No show") {
      b.misses += w;
      continue;
    }
    b.shows += w;
    const v = visitsByDay.get(`${a.studentId}|${a.date}`);
    if (!v || a.minutes <= 0) continue;
    b.offsets.push({ value: toMinutes(v.arrival) - toMinutes(a.start), weight: w });
    if (v.minutes !== null && v.minutes >= 15) b.ratios.push({ value: v.minutes / a.minutes, weight: w });
  }

  const models = new Map<number, StudentModel>();
  for (const [studentId, s] of acc) {
    const typical = weightedMedian(s.lengths);
    const patterns: WeekdayPattern[] = [];
    if (s.unbooked.size > 0) {
      for (let wd = 0; wd < 7; wd++) {
        const came = [...s.unbooked.values()].filter((v) => weekday(v.date) === wd);
        if (came.length === 0) continue;
        const chances = openDates.filter((d) => weekday(d) === wd && d >= s.first && !bookedDay.has(`${studentId}|${d}`));
        const den = chances.reduce((sum, d) => sum + weight(d), 0);
        const num = came.reduce((sum, v) => sum + weight(v.date), 0);
        const arrival = weightedMedian(came.map((v) => ({ value: toMinutes(v.arrival), weight: weight(v.date) })))!;
        const online = came.reduce((sum, v) => sum + (v.online ? weight(v.date) : -weight(v.date)), 0) > 0;
        patterns.push({
          weekday: wd,
          chance: Math.min(MAX_CHANCE, num / (den + PRIOR)),
          start: fromMinutes(clamp(roundTo(arrival, 15), 0, 24 * 60 - 15)),
          minutes: roundTo(typical ?? defaultMinutes(s.grade), 15) || 60,
          online,
          visits: came.length,
          opportunities: Math.max(chances.length, came.length),
        });
      }
    }
    const b = booked.get(studentId);
    const enough = b && b.count >= MIN_MATCHES;
    models.set(studentId, {
      studentId,
      name: s.name,
      grade: s.grade,
      lastSeen: s.last,
      patterns,
      noShowRate: enough ? b.misses / (b.shows + b.misses + PRIOR) : null,
      arrivalOffset: enough && b.offsets.length >= MIN_MATCHES ? clamp(weightedMedian(b.offsets)!, -30, 60) : null,
      stayRatio: enough && b.ratios.length >= MIN_MATCHES ? clamp(weightedMedian(b.ratios)!, 0.5, 2) : null,
    });
  }
  return models;
}

export interface PredictInput {
  dates: string[];
  /** History ends the day before this. */
  cutoff: string;
  /** Today, center-local: decides "this month" for sessions left. */
  today: string;
  models: Map<number, StudentModel>;
  /** Appointments over `dates`, and to the end of this month if that's later (for sessions left). */
  appointments: Appointment[];
  effects: CalendarEffect[];
  overrides: Map<number, StudentOverride>;
  /** Active students' sessions left, or null when unknown (past weeks, or Radius failed). */
  sessions: StudentSessions[] | null;
  settings: PredictionSettings;
  /** Opening hours; empty means unknown (every day counts, and visits aren't cut at closing). */
  hours: { weekday: number; open: string; close: string }[];
  /**
   * For accuracy checks: predict as if it were the cutoff. Attended, no-show and late-cancelled
   * appointments count as scheduled, and drop-ins as not booked.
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
  const opens = (d: string) => input.hours.length === 0 || input.hours.some((h) => h.weekday === weekday(d));
  /** When the center opens and closes on a date, in minutes; null when unknown or closed. */
  const hoursOn = (d: string): { open: number; close: number } | null => {
    const today = input.hours.filter((h) => h.weekday === weekday(d));
    if (!today.length) return null;
    return { open: Math.min(...today.map((h) => toMinutes(h.open))), close: Math.max(...today.map((h) => toMinutes(h.close))) };
  };
  /** A visit cut to [from, to): its start and minutes, or null when nothing of it is left. */
  const within = (start: number, minutes: number, from: number, to: number) => {
    const s = Math.max(start, from);
    const e = Math.min(start + minutes, to);
    return e > s ? { start: fromMinutes(s), minutes: e - s } : null;
  };

  // Booked appointments. Ones left over from ended enrollments aren't demand.
  const booked: BookedExpectation[] = [];
  for (const a of input.appointments) {
    if (!inWeek.has(a.date) || a.leftover) continue;
    let status = a.status;
    if (input.asOfCutoff) {
      if (status === "Attended" || status === "No show" || status === "Late cancelled") status = "Scheduled";
      else if (status !== "Scheduled") continue;
    } else if (!DEMAND_STATUSES.has(status)) continue;
    const model = models.get(a.studentId);
    let { start, minutes } = a;
    let chance = 1;
    if (status === "Scheduled" && settings.adjustBooked && model) {
      if (model.noShowRate !== null) chance = 1 - model.noShowRate;
      if (model.arrivalOffset !== null) start = fromMinutes(clamp(roundTo(toMinutes(start) + model.arrivalOffset, 5), 0, 24 * 60 - 15));
      if (model.stayRatio !== null) minutes = Math.max(15, roundTo(minutes * model.stayRatio, 5));
      // An early or late arrival, or a longer stay, stays within opening hours (or the booking, where it's outside them).
      const h = hoursOn(a.date);
      if (h) {
        const cut = within(toMinutes(start), minutes, Math.min(h.open, toMinutes(a.start)), Math.max(h.close, toMinutes(a.start) + a.minutes));
        ({ start, minutes } = cut ?? a);
      }
    }
    booked.push({ studentId: a.studentId, name: model?.name ?? null, grade: a.grade ?? model?.grade ?? null, date: a.date, start, minutes, online: a.online, chance, status });
  }

  // Days a student already has an appointment, of any status: they're counted through it.
  const hasAppointment = new Set(
    input.appointments.filter((a) => !(input.asOfCutoff && a.status === "Drop-In")).map((a) => `${a.studentId}|${a.date}`),
  );
  const sessionsById = input.sessions ? new Map(input.sessions.map((s) => [s.studentId, s])) : null;
  const monthEnd = endOfMonth(today);
  const inactiveBefore = addDays(input.cutoff, -7 * settings.inactiveWeeks);

  const unbooked: PredictedVisit[] = [];
  const studentIds = new Set([...models.keys(), ...overrides.keys()]);
  for (const studentId of studentIds) {
    const model = models.get(studentId);
    const override = overrides.get(studentId);
    if (override?.stopped) continue;
    const fromOverride = !!override?.days;
    if (!fromOverride) {
      if (!model || model.patterns.length === 0) continue;
      if (!model.lastSeen || model.lastSeen < inactiveBefore) continue;
      if (sessionsById && !sessionsById.has(studentId)) continue; // not an active student
    }
    const patterns: WeekdayPattern[] = fromOverride
      ? override!.days!.map((d) => ({ ...d, visits: 0, opportunities: 0 }))
      : model!.patterns;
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

    for (const date of dates) {
      const p = byWeekday.get(weekday(date));
      if (!p || !opens(date) || hasAppointment.has(`${studentId}|${date}`)) continue;
      const thisMonth = date >= today && date <= monthEnd;
      const chance = Math.min(MAX_CHANCE, p.chance * effectFactor(date, effects) * (thisMonth ? sessionsFactor : 1));
      if (chance < settings.minChance) continue;
      // An unbooked visit is cut to opening hours; one wholly outside them isn't predicted.
      const h = hoursOn(date);
      const cut = h ? within(toMinutes(p.start), p.minutes, h.open, h.close) : { start: p.start, minutes: p.minutes };
      if (!cut) continue;
      const basis = fromOverride
        ? `set by you${override!.note ? `: ${override!.note}` : ""}`
        : `came ${p.visits} of the last ${p.opportunities} ${WEEKDAY_NAMES[p.weekday]} without booking`;
      unbooked.push({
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
      });
    }
  }
  unbooked.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || b.chance - a.chance);
  return { booked, unbooked };
}

/** Expected demand per block: booked appointments and unbooked visits, each weighted by its chance. */
export function expectedDemand(
  prediction: WeekPrediction,
  levels: Level[],
  dates: string[],
  window: { from: string; to: string },
  blockMinutes: number,
): { expected: DemandDay[]; unbooked: DemandDay[] } {
  const unbooked: Occupancy[] = prediction.unbooked.map((v) => ({ ...v, weight: v.chance }));
  const booked: Occupancy[] = prediction.booked.map((b) => ({ ...b, weight: b.chance }));
  return {
    expected: demandFrom([...booked, ...unbooked], levels, dates, window, blockMinutes),
    unbooked: demandFrom(unbooked, levels, dates, window, blockMinutes),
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
  /** Booked appointments alone, each counted as one. */
  booked: number;
  unbookedVisits: number;
  predictedUnbooked: number;
}

export interface AccuracyWeek {
  weekStart: string;
  days: AccuracyDay[];
  visits: number;
  predicted: number;
  booked: number;
  unbookedVisits: number;
  predictedUnbooked: number;
  /** Average difference per open 15-minute block between students expected and students there. */
  blockError: number;
  /** The same, counting booked appointments alone: what the prediction improves on. */
  bookedBlockError: number;
}

/** Students present per block of the day (minute of day -> count). */
function presence(items: { start: string; minutes: number; weight: number }[], blockMinutes: number): Map<number, number> {
  const out = new Map<number, number>();
  for (const it of items) {
    const start = toMinutes(it.start);
    const end = start + it.minutes;
    for (let b = Math.floor(start / blockMinutes) * blockMinutes; b < end; b += blockMinutes) out.set(b, (out.get(b) ?? 0) + it.weight);
  }
  return out;
}

/**
 * Predicts the week starting `weekStart` from the history before it (without
 * overrides or sessions left, which only describe today) and compares it with
 * the visits that week.
 */
export function checkWeek(
  weekStart: string,
  history: { visits: Visit[]; appointments: Appointment[] },
  settings: PredictionSettings,
  effects: CalendarEffect[],
  hours: { weekday: number; open: string; close: string }[],
  blockMinutes: number,
): AccuracyWeek {
  const dates = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const models = learn(history, weekStart, settings, effects);
  const prediction = predictWeek({
    dates,
    cutoff: weekStart,
    today: weekStart,
    models,
    appointments: history.appointments.filter((a) => a.date >= weekStart && a.date <= dates.at(-1)!),
    effects,
    overrides: new Map(),
    sessions: null,
    settings,
    hours,
    asOfCutoff: true,
  });
  const visits = history.visits.filter((v) => v.date >= weekStart && v.date <= dates.at(-1)!);
  const bookedDays = new Set(history.appointments.filter((a) => BOOKED.has(a.status)).map((a) => `${a.studentId}|${a.date}`));

  let absError = 0;
  let absBookedError = 0;
  let blocks = 0;
  const days: AccuracyDay[] = dates.map((date) => {
    const dayVisits = visits.filter((v) => v.date === date);
    const firstPerStudent = new Map<number, Visit>();
    for (const v of dayVisits) if (!firstPerStudent.has(v.studentId)) firstPerStudent.set(v.studentId, v);
    const booked = prediction.booked.filter((b) => b.date === date);
    const unbooked = prediction.unbooked.filter((u) => u.date === date);
    const bookedOnly = history.appointments.filter((a) => a.date === date && (a.status === "Scheduled" || a.status === "Attended" || a.status === "No show" || a.status === "Late cancelled"));

    const actual = presence(dayVisits.map((v) => ({ start: v.arrival, minutes: v.minutes ?? defaultMinutes(null), weight: 1 })), blockMinutes);
    const expected = presence([...booked.map((b) => ({ ...b, weight: b.chance })), ...unbooked.map((u) => ({ ...u, weight: u.chance }))], blockMinutes);
    const bookedPresence = presence(bookedOnly.map((a) => ({ start: a.start, minutes: a.minutes, weight: 1 })), blockMinutes);
    const open = new Set<number>();
    for (const h of hours.filter((h) => h.weekday === weekday(date))) {
      for (let t = Math.floor(toMinutes(h.open) / blockMinutes) * blockMinutes; t < toMinutes(h.close); t += blockMinutes) open.add(t);
    }
    if (hours.length === 0) for (const t of [...actual.keys(), ...expected.keys()]) open.add(t);
    for (const t of open) {
      absError += Math.abs((expected.get(t) ?? 0) - (actual.get(t) ?? 0));
      absBookedError += Math.abs((bookedPresence.get(t) ?? 0) - (actual.get(t) ?? 0));
      blocks++;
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
  };
}
