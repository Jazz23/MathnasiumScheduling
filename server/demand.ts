// Demand per time block: students by level and delivery, and the instructors
// that takes at Radius' ratios. Booked demand counts appointments; expected
// demand (server/prediction.ts) adds weighted predictions. Pure: no network or
// database, so the scheduler can reuse it.

import type { Appointment, Grade, Level } from "./radiusData";
import { DEMAND_STATUSES, levelForGrade } from "./radiusData";
import { fromMinutes, toMinutes } from "./time";

export interface LevelCount {
  inCenter: number;
  online: number;
}

export interface DemandBlock {
  time: string; // block start, 'HH:MM'
  /** Students by level ID. */
  students: Record<number, LevelCount>;
  /** Students whose grade doesn't map to a level; not counted in instructors. Fractional for expected demand. */
  unknownLevel: number;
  /** Instructors needed for in-center students, summed over levels at the in-center ratios. */
  instructorsInCenter: number;
  /** Instructors needed for online students, at the online ratios. */
  instructorsOnline: number;
}

export interface DemandDay {
  date: string;
  blocks: DemandBlock[];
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
  for (const date of dates) {
    const blocks: DemandBlock[] = [];
    for (let t = from; t < to; t += blockMinutes) {
      blocks.push({ time: fromMinutes(t), students: {}, unknownLevel: 0, instructorsInCenter: 0, instructorsOnline: 0 });
    }
    days.set(date, blocks);
  }

  for (const a of items) {
    const blocks = days.get(a.date);
    if (!blocks || a.weight <= 0) continue;
    const level = a.grade == null ? undefined : levelForGrade(levels, a.grade);
    const start = toMinutes(a.start);
    const end = start + a.minutes;
    for (const block of blocks) {
      const b = toMinutes(block.time);
      if (b + blockMinutes <= start || b >= end) continue;
      if (!level) {
        block.unknownLevel += a.weight;
        continue;
      }
      const count = (block.students[level.id] ??= { inCenter: 0, online: 0 });
      if (a.online) {
        count.online += a.weight;
        block.instructorsOnline += a.weight / level.onlineRatio;
      } else {
        count.inCenter += a.weight;
        block.instructorsInCenter += a.weight / level.inCenterRatio;
      }
    }
  }

  return dates.map((date) => ({ date, blocks: days.get(date)! }));
}

/** Whether an appointment needs an instructor: scheduled, attended or drop-in, and not left over from an ended enrollment. */
export const isDemand = (a: Appointment) => DEMAND_STATUSES.has(a.status) && !a.leftover;

/** Appointments that need an instructor, each as one student. */
export function appointmentOccupancy(appointments: Appointment[]): Occupancy[] {
  return appointments
    .filter(isDemand)
    .map((a) => ({ date: a.date, start: a.start, minutes: a.minutes, online: a.online, grade: a.grade, weight: 1 }));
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
