// GET /api/demand?start=YYYY-MM-DD&days=7: booked demand per 15-minute block
// from Radius (feature 4), expected demand with predicted attendance next to
// it (feature 5), and the staff already on Sling's schedule. Radius is read
// with two requests (Center Settings for the levels and a token, then the
// appointments), plus the prediction's history (cached, server/predictionApi.ts);
// Sling with two (session and calendar).

import type { Env } from "./env";
import { appointmentWindow, bookedDemand } from "./demand";
import { BadRequest, int, json, withAccount } from "./http";
import { expectedDemand, type ArrivalOptions, type WeekPrediction } from "./prediction";
import { flagLeftovers, forecastWeek, leftoverNote, readClosures } from "./predictionApi";
import { fetchAppointments, fetchLevels, type Appointment } from "./radiusData";
import { loadRoster, SUPERVISOR_ROLES } from "./roster";
import { loadHours, loadPrograms, loadSettings } from "./setup";
import { openWindows } from "./closures";
import { fetchCalendar, timeOffOn, type SlingShift, type SlingTimeOff } from "./slingData";
import { addDays, fromMinutes, isDate, toMinutes, weekday } from "./time";

const BLOCK_MINUTES = 15;

interface StaffCount {
  /** People on a shift at the center location. */
  onSite: number;
  supervisors: number;
  /** People on a shift at the remote location. */
  remote: number;
}

function widen(window: { from: string; to: string } | null, from: string, to: string) {
  if (!window) return { from, to };
  return { from: from < window.from ? from : window.from, to: to > window.to ? to : window.to };
}

async function demand(env: Env, accountId: number, start: string, days: number) {
  const settings = await loadSettings(env);
  const [hours, programs, roster] = await Promise.all([loadHours(env), loadPrograms(env), loadRoster(env)]);
  const dates = Array.from({ length: days }, (_, i) => addDays(start, i));
  const end = dates.at(-1)!;

  // Radius. Without it there's nothing to show, so its errors fail the request.
  const { levels, token, tokenPage } = await fetchLevels(env, accountId, settings.radiusCenterId);
  const appointments: Appointment[] = await fetchAppointments(env, accountId, settings.radiusCenterId, { start, end }, { token, tokenPage });
  const leftovers = await flagLeftovers(env, accountId, settings, appointments);
  // Times blocked off in Radius: closed. A failed read leaves the hours as they are, with a note.
  const closureNotes: string[] = [];
  const closures = await readClosures(env, accountId, settings, dates, closureNotes);

  // The prediction. Optional too: booked demand stands on its own.
  let prediction: WeekPrediction | null = null;
  let arrivals: ArrivalOptions | undefined;
  let predictionError: string | null = null;
  let predictionNotes: string[] = [];
  try {
    const f = await forecastWeek(env, accountId, { dates, center: settings, hours, closures, auth: { token, tokenPage }, weekAppointments: appointments });
    prediction = f.prediction;
    arrivals = { confidence: f.settings.arrivalConfidence, families: f.families };
    predictionNotes = [...f.notes, ...closureNotes];
  } catch (err) {
    console.error("Predicting attendance failed", err);
    predictionError = err instanceof Error ? err.message : "Couldn't predict attendance.";
    predictionNotes = closureNotes;
  }

  // Sling. Optional here: the demand still makes sense without it.
  let shifts: SlingShift[] = [];
  let timeOff: SlingTimeOff[] = [];
  let slingError: string | null = null;
  try {
    ({ shifts, timeOff } = await fetchCalendar(env, accountId, { start, end: addDays(end, 1) }, settings.timezone));
  } catch (err) {
    console.error("Reading Sling's calendar failed", err);
    slingError = err instanceof Error ? err.message : "Couldn't read Sling's calendar.";
  }

  // The rows to show: opening hours, appointments and center shifts.
  let window = appointmentWindow(appointments, BLOCK_MINUTES);
  for (const h of hours) if (dates.some((d) => weekday(d) === h.weekday)) window = widen(window, h.open, h.close);
  const centerShifts = shifts.filter((s) => s.locationId !== null && s.locationId === settings.slingCenterLocationId);
  for (const s of centerShifts) if (s.endDate === s.date) window = widen(window, s.start, s.end);
  for (const v of prediction?.unbooked ?? []) window = widen(window, v.start, fromMinutes(Math.min(24 * 60 - 1, toMinutes(v.start) + v.minutes)));
  window ??= { from: "12:00", to: "19:00" };
  window = {
    from: fromMinutes(Math.floor(toMinutes(window.from) / BLOCK_MINUTES) * BLOCK_MINUTES),
    to: fromMinutes(Math.ceil(toMinutes(window.to) / BLOCK_MINUTES) * BLOCK_MINUTES),
  };

  const demandDays = bookedDemand(appointments, levels, dates, window, BLOCK_MINUTES);
  const expected = prediction ? expectedDemand(prediction, levels, dates, window, BLOCK_MINUTES, arrivals) : null;
  const studentsIn = (b: { students: Record<number, { inCenter: number; online: number }>; unknownLevel: number }) =>
    Object.values(b.students).reduce((s, c) => s + c.inCenter + c.online, 0) + b.unknownLevel;

  const supervisors = new Set(roster.filter((e) => SUPERVISOR_ROLES.has(e.role)).map((e) => e.slingUserId));
  const names = new Map(roster.map((e) => [e.slingUserId, e.name]));
  const staffAt = (date: string, time: string): StaffCount => {
    const t = toMinutes(time);
    const count: StaffCount = { onSite: 0, supervisors: 0, remote: 0 };
    for (const s of shifts) {
      if (s.date !== date || s.userId === null) continue;
      const end = s.endDate === s.date ? toMinutes(s.end) : 24 * 60;
      if (toMinutes(s.start) > t || end <= t) continue;
      if (s.locationId === settings.slingCenterLocationId) {
        count.onSite++;
        if (supervisors.has(s.userId)) count.supervisors++;
      } else if (s.locationId !== null && s.locationId === settings.slingRemoteLocationId) count.remote++;
    }
    return count;
  };

  const locationNames = new Map<number, string>(programs.flatMap((p) => (p.slingLocationId ? [[p.slingLocationId, p.name]] : [])));
  if (settings.slingCenterLocationId) locationNames.set(settings.slingCenterLocationId, "Center");
  if (settings.slingRemoteLocationId) locationNames.set(settings.slingRemoteLocationId, "Remote");

  const counted = appointments.filter((a) => a.date >= start && a.date <= end);
  // Each booking's chance the student comes, by student and day.
  const bookedChance = new Map((prediction?.booked ?? []).map((b) => [`${b.studentId}|${b.date}`, b.chance]));
  const placeOf = (locationId: number | null) =>
    locationId === null
      ? { kind: "other" as const, programId: null }
      : locationId === settings.slingCenterLocationId
        ? { kind: "center" as const, programId: null }
        : locationId === settings.slingRemoteLocationId
          ? { kind: "remote" as const, programId: null }
          : (() => {
              const p = programs.find((x) => x.slingLocationId === locationId);
              return p ? { kind: "program" as const, programId: p.id } : { kind: "other" as const, programId: null };
            })();
  const byStatus: Record<string, number> = {};
  for (const a of counted) byStatus[a.status] = (byStatus[a.status] ?? 0) + 1;

  return {
    start,
    blockMinutes: BLOCK_MINUTES,
    window,
    levels,
    minStaffOnSite: settings.minStaffOnSite,
    minSupervisorsOnSite: settings.minSupervisorsOnSite,
    centerLocationMapped: settings.slingCenterLocationId !== null,
    slingError,
    appointmentsByStatus: byStatus,
    onlineAppointments: counted.filter((a) => a.online).length,
    unknownGrades: counted.filter((a) => a.grade === null).length,
    leftovers: { count: leftovers.count, ignored: leftovers.ignored, note: leftovers.note ?? leftoverNote(leftovers) },
    appointments: counted
      .map((a) => ({
        studentId: a.studentId,
        name: a.name,
        grade: a.grade,
        date: a.date,
        start: a.start,
        minutes: a.minutes,
        status: a.status,
        online: a.online,
        leftover: a.leftover,
        ignored: a.ignored,
        chance: a.ignored ? null : (bookedChance.get(`${a.studentId}|${a.date}`) ?? null),
      }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || (a.name ?? "").localeCompare(b.name ?? "")),
    hours: dates.map((date) => ({ date, open: openWindows(hours, closures, date) })),
    closures,
    prediction: {
      error: predictionError,
      notes: predictionNotes,
      bookedExpected: prediction?.booked.reduce((s, b) => s + b.chance, 0) ?? null,
      unbookedExpected: prediction?.unbooked.reduce((s, u) => s + u.chance, 0) ?? null,
    },
    predicted: (prediction?.unbooked ?? []).filter((u) => u.date >= start && u.date <= end),
    days: demandDays.map((d, i) => ({
      date: d.date,
      blocks: d.blocks.map((b, j) => {
        const e = expected?.expected[i]!.blocks[j]!;
        const u = expected?.unbooked[i]!.blocks[j]!;
        return {
          ...b,
          expected:
            e && u
              ? {
                  students: studentsIn(e),
                  unbooked: studentsIn(u),
                  instructorsInCenter: e.instructorsInCenter,
                  instructorsOnline: e.instructorsOnline,
                  marginInCenter: e.marginInCenter ?? 0,
                  marginOnline: e.marginOnline ?? 0,
                }
              : null,
          staff: slingError ? null : staffAt(d.date, b.time),
        };
      }),
    })),
    shifts: shifts
      .filter((s) => s.userId !== null)
      .map((s) => ({
        slingId: s.id,
        slingUserId: s.userId!,
        name: names.get(s.userId!) ?? `Sling user ${s.userId}`,
        date: s.date,
        start: s.start,
        // Past midnight is "24:00", as drafts write it.
        end: s.endDate === s.date ? s.end : "24:00",
        locationId: s.locationId,
        ...placeOf(s.locationId),
        where: (s.locationId && locationNames.get(s.locationId)) || "Other location",
        status: s.status,
        repeating: s.repeating,
      }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.name.localeCompare(b.name)),
    timeOff: timeOff.map((t) => ({
      slingUserId: t.userId,
      name: t.userId === null ? "Unknown" : (names.get(t.userId) ?? `Sling user ${t.userId}`),
      startDate: t.startDate,
      endDate: t.endDate,
      startTime: t.fullDay ? null : t.startTime,
      endTime: t.fullDay ? null : t.endTime,
      approved: t.approved,
      // The part on each day of the week, for the schedule's grids.
      days: dates.flatMap((date) => {
        const on = timeOffOn(t, date);
        return on && on.end > on.start ? [{ date, start: fromMinutes(on.start), end: fromMinutes(on.end), allDay: on.start === 0 && on.end === 24 * 60 }] : [];
      }),
    })),
  };
}

/** Handles GET /api/demand, or returns null for other paths. */
export async function handleDemand(request: Request, env: Env, url: URL): Promise<Response | null> {
  if (url.pathname !== "/api/demand") return null;
  if (request.method !== "GET") return new Response("Method Not Allowed", { status: 405 });
  return withAccount(request, env, async (account) => {
    const start = url.searchParams.get("start");
    if (!isDate(start)) throw new BadRequest("start must be YYYY-MM-DD.");
    const days = int(url.searchParams.get("days") ?? 7, "days", 1, 14)!;
    return json(await demand(env, account.id, start, days));
  });
}
