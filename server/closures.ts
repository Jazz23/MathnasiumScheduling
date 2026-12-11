// When the center and its school programs are closed beyond their weekly
// hours: periods blocked off in Radius, and the days a program doesn't run.
// Pure functions, shared by the scheduler, prediction and the API.

import { fromMinutes, toMinutes, weekday } from "./time";

export interface OpeningHours {
  weekday: number;
  open: string;
  close: string;
}

/**
 * A time the center is closed beyond its weekly hours: a period blocked off
 * in Radius (Scheduling → Center Availability → Blocked dates), read by
 * fetchClosures() in server/radiusData.ts. `start` and `end` are null for the
 * whole day.
 */
export interface Closure {
  date: string;
  start: string | null;
  end: string | null;
}

/** Dates a school program doesn't run (a school break or holiday), inclusive. */
export interface ProgramClosure {
  start: string;
  end: string;
  note: string | null;
}

/** Whether a program is closed on a date. Programs saved before closed days could be set have none. */
export const programClosedOn = (program: { closedDates?: ProgramClosure[] }, date: string) =>
  (program.closedDates ?? []).some((c) => date >= c.start && date <= c.end);

/**
 * When the center is open on a date: its weekday's opening hours less any
 * closures that day. Closures are missing in drafts saved before they were read.
 */
export function openWindows(hours: OpeningHours[], closures: Closure[] | undefined, date: string): { open: string; close: string }[] {
  let open = hours.filter((h) => h.weekday === weekday(date)).map((h) => ({ open: toMinutes(h.open), close: toMinutes(h.close) }));
  for (const c of (closures ?? []).filter((x) => x.date === date)) {
    if (c.start === null || c.end === null) return [];
    const from = toMinutes(c.start);
    const to = toMinutes(c.end);
    open = open.flatMap((w) => [
      ...(w.open < Math.min(w.close, from) ? [{ open: w.open, close: Math.min(w.close, from) }] : []),
      ...(Math.max(w.open, to) < w.close ? [{ open: Math.max(w.open, to), close: w.close }] : []),
    ]);
  }
  return open.map((w) => ({ open: fromMinutes(w.open), close: fromMinutes(w.close) }));
}

/** Whether a closure closes the center all day on a date (not just a weekday without hours). */
export const closedAllDay = (closures: Closure[] | undefined, date: string) =>
  (closures ?? []).some((c) => c.date === date && c.start === null);
