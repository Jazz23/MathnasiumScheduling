// Demand per time block: students by level and delivery, and the instructors
// that takes at Radius' ratios (a private session takes a whole instructor).
// Booked demand counts appointments; expected
// demand (server/prediction.ts) adds weighted predictions. Pure: no network or
// database, so the scheduler can reuse it.

import type { EventKind } from "./assessmentCalendar";
import type { Appointment, Grade, Level } from "./radiusData";
import { DEMAND_STATUSES, isPrivateSession, levelForGrade } from "./radiusData";
import { fromMinutes, toMinutes } from "./time";

export interface LevelCount {
  inCenter: number;
  online: number;
}

export interface DemandBlock {
  time: string; // block start, 'HH:MM'
  /** Students by level ID, private sessions included. */
  students: Record<number, LevelCount>;
  /**
   * Of those, the students in private sessions, by level ID. Each takes a
   * whole instructor rather than a ratio share. Missing in drafts saved
   * before privates were counted apart.
   */
  privates?: Record<number, LevelCount>;
  /** Students whose grade doesn't map to a level; not counted in instructors. Fractional for expected demand. */
  unknownLevel: number;
  /** Instructors needed for in-center students: summed over levels at the in-center ratios, plus one per private. */
  instructorsInCenter: number;
  /** Instructors needed for online students, at the online ratios, plus one per private. */
  instructorsOnline: number;
  /**
   * Expected demand only: the arrival margin (server/arrivals.ts), extra students by level ID,
   * staffed at the ratios like the rest, and the instructors it takes.
   */
  margin?: Record<number, LevelCount>;
  marginInCenter?: number;
  marginOnline?: number;
}

export interface DemandDay {
  date: string;
  blocks: DemandBlock[];
  /**
   * Visits expected that day by level ID, summed by weight, private sessions
   * left out: each visit has a write-up after it. Missing in drafts saved
   * before write-ups were counted.
   */
  visits?: Record<number, LevelCount>;
}

/**
 * A student expected in some blocks: an appointment (weight 1) or a
 * prediction (weight = the chance they're there). Counts and instructors
 * are summed by weight, so predicted demand is fractional.
 */
export interface Occupancy {
  date: string;
  start: string; // 'HH:MM'
  minutes: number;
  online: boolean;
  grade: Grade | null;
  weight: number;
  /** A private session: the student has an instructor to themselves. */
  private?: boolean;
  studentId?: number;
  name?: string | null;
}

/**
 * A private session to staff: one instructor, qualified for the student's
 * level, with this student alone for the whole session. `weight` is the
 * chance the student comes (1 for booked demand).
 */
export interface PrivateSession {
  studentId: number | null;
  name: string | null;
  date: string;
  start: string; // 'HH:MM'
  minutes: number;
  online: boolean;
  levelId: number;
  weight: number;
}

/**
 * An assessment or parent-teacher conference from the assessment calendar
 * (server/assessmentCalendar.ts), to staff with one person, qualified by the
 * Roster tab's "Runs assessments" or "Runs conferences", for the whole time.
 * It adds no students and no ratio demand.
 */
export interface StaffedEvent {
  /** The calendar event's iCal UID; with `date`, one occurrence. */
  uid: string;
  kind: EventKind;
  /** The kind the event's title or the Radius lookup gave, before the director's correction. */
  detectedKind: EventKind;
  /** "Assessment: Jane Smith": no phone, email or other booking fields. */
  title: string;
  date: string;
  /** The time the person is taken: the event with the buffer before and after, rounded out to whole blocks. */
  start: string; // 'HH:MM'
  minutes: number;
  /** The event's own times, for display. */
  eventStart: string;
  eventMinutes: number;
}

/** A calendar event as a StaffedEvent: `buffer` minutes before and after, rounded out to whole blocks. */
export function staffedEvent(
  e: { uid: string; date: string; start: string; minutes: number },
  kinds: { kind: EventKind; detectedKind: EventKind },
  title: string,
  buffer: number,
  blockMinutes: number,
): StaffedEvent {
  const from = Math.max(0, Math.floor((toMinutes(e.start) - buffer) / blockMinutes) * blockMinutes);
  const to = Math.min(24 * 60, Math.ceil((toMinutes(e.start) + e.minutes + buffer) / blockMinutes) * blockMinutes);
  return { uid: e.uid, ...kinds, title, date: e.date, start: fromMinutes(from), minutes: to - from, eventStart: e.start, eventMinutes: e.minutes };
}

/**
 * Counts students in each block of each date. Blocks run from `from` to `to`
 * ('HH:MM') every `blockMinutes`. A student occupies every block they overlap.
 */
export function demandFrom(
  items: Occupancy[],
  levels: Level[],
  dates: string[],
  window: { from: string; to: string },
  blockMinutes: number,
): DemandDay[] {
  const from = toMinutes(window.from);
  const to = toMinutes(window.to);
  const days = new Map<string, DemandBlock[]>();
  const visits = new Map<string, Record<number, LevelCount>>(dates.map((date) => [date, {}]));
  for (const date of dates) {
    const blocks: DemandBlock[] = [];
    for (let t = from; t < to; t += blockMinutes) {
      blocks.push({ time: fromMinutes(t), students: {}, privates: {}, unknownLevel: 0, instructorsInCenter: 0, instructorsOnline: 0 });
    }
    days.set(date, blocks);
  }

  for (const a of items) {
    const blocks = days.get(a.date);
    if (!blocks || a.weight <= 0) continue;
    const level = a.grade == null ? undefined : levelForGrade(levels, a.grade);
    const start = toMinutes(a.start);
    const end = start + a.minutes;
    if (level && !a.private && start < to && end > from) {
      const v = (visits.get(a.date)![level.id] ??= { inCenter: 0, online: 0 });
      if (a.online) v.online += a.weight;
      else v.inCenter += a.weight;
    }
    for (const block of blocks) {
      const b = toMinutes(block.time);
      if (b + blockMinutes <= start || b >= end) continue;
      if (!level) {
        block.unknownLevel += a.weight;
        continue;
      }
      const count = (block.students[level.id] ??= { inCenter: 0, online: 0 });
      const priv = a.private ? (block.privates![level.id] ??= { inCenter: 0, online: 0 }) : null;
      if (a.online) {
        count.online += a.weight;
        if (priv) priv.online += a.weight;
        block.instructorsOnline += a.private ? a.weight : a.weight / level.onlineRatio;
      } else {
        count.inCenter += a.weight;
        if (priv) priv.inCenter += a.weight;
        block.instructorsInCenter += a.private ? a.weight : a.weight / level.inCenterRatio;
      }
    }
  }

  return dates.map((date) => ({ date, blocks: days.get(date)!, visits: visits.get(date)! }));
}

/**
 * Students who arrive and leave in the same blocks: one day, place, level,
 * first and last block. The scheduler tracks who has them, so it can keep
 * each with one instructor (docs/PLAN.md, "One instructor per visit").
 * Counts only: no student IDs or names.
 */
export interface StayGroup {
  date: string;
  online: boolean;
  levelId: number;
  /** The first and last block the students are in ('HH:MM' block starts). */
  first: string;
  last: string;
  /** Students, summed by the chance each comes. */
  students: number;
}

/**
 * The stay groups among `items`, for blocks from `window.from` to
 * `window.to`. A student is in every block they overlap, as in demandFrom().
 * Privates (one instructor already has each) and students whose grade doesn't
 * map to a level are left out.
 */
export function stayGroups(
  items: Occupancy[],
  levels: Level[],
  dates: string[],
  window: { from: string; to: string },
  blockMinutes: number,
): StayGroup[] {
  const from = toMinutes(window.from);
  const to = toMinutes(window.to);
  const inWeek = new Set(dates);
  const groups = new Map<string, StayGroup>();
  for (const a of items) {
    if (!inWeek.has(a.date) || a.weight <= 0 || a.private || a.grade == null) continue;
    const level = levelForGrade(levels, a.grade);
    if (!level) continue;
    const start = Math.max(from, toMinutes(a.start));
    const end = Math.min(to, toMinutes(a.start) + a.minutes);
    if (end <= start) continue;
    // Blocks are counted from the window's start, as demandFrom() lays them out.
    const first = from + Math.floor((start - from) / blockMinutes) * blockMinutes;
    const last = from + (Math.ceil((end - from) / blockMinutes) - 1) * blockMinutes;
    const key = `${a.date}|${a.online}|${level.id}|${first}|${last}`;
    const g = groups.get(key);
    if (g) g.students += a.weight;
    else groups.set(key, { date: a.date, online: a.online, levelId: level.id, first: fromMinutes(first), last: fromMinutes(last), students: a.weight });
  }
  return [...groups.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.first.localeCompare(b.first) || a.last.localeCompare(b.last) || a.levelId - b.levelId || Number(a.online) - Number(b.online),
  );
}

/** Whether an appointment needs an instructor: scheduled, attended or drop-in, and not ignored by the director. */
export const isDemand = (a: Appointment) => DEMAND_STATUSES.has(a.status) && !a.ignored;

/** Appointments that need an instructor, each as one student. */
export function appointmentOccupancy(appointments: Appointment[]): Occupancy[] {
  return appointments.filter(isDemand).map((a) => ({
    date: a.date,
    start: a.start,
    minutes: a.minutes,
    online: a.online,
    grade: a.grade,
    weight: 1,
    private: isPrivateSession(a.sessionType),
    studentId: a.studentId,
    name: a.name,
  }));
}

/** The private sessions among `items` whose grade maps to a level, for the scheduler to staff one by one. */
export function privateSessions(items: Occupancy[], levels: Level[]): PrivateSession[] {
  return items.flatMap((a) => {
    const level = a.private && a.grade != null && a.weight > 0 ? levelForGrade(levels, a.grade) : undefined;
    if (!level) return [];
    return [{ studentId: a.studentId ?? null, name: a.name ?? null, date: a.date, start: a.start, minutes: a.minutes, online: a.online, levelId: level.id, weight: a.weight }];
  });
}

/** Booked demand: appointments that need an instructor, per block. */
export function bookedDemand(
  appointments: Appointment[],
  levels: Level[],
  dates: string[],
  window: { from: string; to: string },
  blockMinutes: number,
): DemandDay[] {
  return demandFrom(appointmentOccupancy(appointments), levels, dates, window, blockMinutes);
}

/**
 * The earliest start and latest end ('HH:MM') across appointments that need
 * an instructor, rounded out to whole blocks. Null if there are none.
 */
export function appointmentWindow(appointments: Appointment[], blockMinutes: number): { from: string; to: string } | null {
  let from = Infinity;
  let to = -Infinity;
  for (const a of appointments) {
    if (!isDemand(a)) continue;
    const start = toMinutes(a.start);
    from = Math.min(from, start);
    to = Math.max(to, start + a.minutes);
  }
  if (!Number.isFinite(from)) return null;
  return {
    from: fromMinutes(Math.floor(from / blockMinutes) * blockMinutes),
    to: fromMinutes(Math.ceil(to / blockMinutes) * blockMinutes),
  };
}
