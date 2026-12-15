// GET /api/demand?start=YYYY-MM-DD&days=7: booked demand per 15-minute block
// from Radius (feature 4), expected demand with predicted attendance next to
// it (feature 5), and the staff already on Sling's schedule. Radius is read
// with two requests (Center Settings for the levels and a token, then the
// appointments), plus the prediction's history (cached, server/predictionApi.ts)
// and the attendance report for past days in the requested range;
// Sling with two (session and calendar).

import type { Env } from "./env";
import { appointmentWindow, bookedDemand, demandFrom } from "./demand";
import { BadRequest, int, json, withAccount } from "./http";
import { defaultMinutes, expectedDemand, type ArrivalOptions, type WeekPrediction } from "./prediction";
import { flagLeftovers, forecastWeek, leftoverNote, readClosures, walkInDurations } from "./predictionApi";
import { fetchAppointments, fetchLevels, fetchVisits, isPrivateSession, type Visit, type Appointment } from "./radiusData";
import { loadRoster, SUPERVISOR_ROLES } from "./roster";
import { loadHours, loadPrograms, loadSettings } from "./setup";
import { openWindows } from "./closures";
import { fetchCalendar, timeOffOn, type SlingShift, type SlingTimeOff } from "./slingData";
import { addDays, fromMinutes, isDate, today, toMinutes, weekday } from "./time";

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

function attendanceRows(visits: Visit[], appointments: Appointment[], now?: number) {
  const matched = new Set<Appointment>();
  const rows = visits.map((v) => {
    const start = toMinutes(v.arrival);
    const inProgress = now !== undefined && (v.minutes === null || v.awaitingDeparture === true);
    const distance = (a: Appointment) => Math.abs(toMinutes(a.start) - start);
    const candidates = appointments
      .filter((a) => !matched.has(a) && a.date === v.date && a.studentId === v.studentId)
      .sort((a, b) => distance(a) - distance(b));
    // A check-in can reach the report before the appointment changes status.
    const recorded = candidates.find((a) => a.status === "Attended" || a.status === "Drop-In");
    const scheduled = now === undefined ? undefined : candidates.find((a) => {
      if (a.status !== "Scheduled" || a.ignored) return false;
      const booked = toMinutes(a.start);
      const duration = inProgress ? a.minutes : (v.minutes ?? a.minutes);
      return booked < start + duration && booked + a.minutes > start;
    });
    const match = recorded?.status === "Attended" ? recorded : scheduled ?? recorded;
    if (recorded) matched.add(recorded);
    if (match) matched.add(match);
    // Leave open walk-ins without a duration until we consult their history.
    const bookedMinutes = match && match.status !== "Drop-In" && match.minutes > 0 ? match.minutes : null;
    return {
      studentId: v.studentId,
      name: v.name ?? match?.name ?? null,
      grade: match?.grade ?? null,
      date: v.date,
      start: v.arrival,
      minutes: inProgress ? bookedMinutes : v.minutes,
      online: v.online,
      private: !!match && isPrivateSession(match.sessionType),
      sessionType: match?.sessionType ?? null,
      inProgress,
      upcoming: false,
    };
  });
  if (now !== undefined) {
    for (const a of appointments) {
      if (a.status !== "Scheduled" || a.ignored || matched.has(a) || toMinutes(a.start) < now) continue;
      rows.push({
        studentId: a.studentId, name: a.name, grade: a.grade, date: a.date,
        start: a.start, minutes: a.minutes, online: a.online, private: isPrivateSession(a.sessionType),
        sessionType: a.sessionType, inProgress: false, upcoming: true,
      });
    }
  }
  return rows;
}

// Refresh only today's Radius data while Actual is open, without reloading
// the week's forecasts, Sling shifts or draft.
async function liveAttendance(env: Env, accountId: number) {
  const center = await loadSettings(env);
  const date = today(center.timezone);
  const range = { start: date, end: date };
  const auth = await fetchLevels(env, accountId, center.radiusCenterId);
  const appointments = await fetchAppointments(env, accountId, center.radiusCenterId, range, auth);
  await flagLeftovers(env, accountId, center, appointments);
  const visits = await fetchVisits(env, accountId, center.radiusCenterId, range, auth, center.timezone);
  const time = new Date().toLocaleTimeString("en-GB", { timeZone: center.timezone, hour: "2-digit", minute: "2-digit" });
  const now = toMinutes(time);
  const rows = attendanceRows(visits, appointments, now);
  let usual = new Map<number, number>();
  if (rows.some((v) => v.inProgress && v.minutes === null)) {
    try {
      usual = await walkInDurations(env, accountId, center, auth, date);
    } catch (err) {
      console.error("Using grade defaults for walk-ins because history was unavailable", err);
    }
  }
  for (const v of rows) {
    if (!v.inProgress) continue;
    const duration = v.minutes ?? usual.get(v.studentId) ?? defaultMinutes(v.grade);
    v.minutes = Math.max(duration, now - toMinutes(v.start));
  }
  const [day] = demandFrom(
    rows.map((v) => ({ ...v, minutes: v.minutes ?? 1, weight: 1 })),
    auth.levels, [date], { from: "00:00", to: "24:00" }, BLOCK_MINUTES,
  );
  // Only the current column is a snapshot. A checkout earlier in this
  // quarter-hour and a booking later in it must both be absent.
  const present = rows.filter((v) => v.inProgress && v.start <= time);
  const [snapshot] = demandFrom(
    present.map((v) => ({ ...v, start: time, minutes: 1, weight: 1 })),
    auth.levels, [date], { from: time, to: fromMinutes(now + 1) }, 1,
  );
  const blocks = day!.blocks;
  const index = Math.floor(now / BLOCK_MINUTES);
  blocks[index] = { ...snapshot!.blocks[0]!, time: blocks[index]!.time };
  return { date, time, visits: rows, blocks };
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

  // Keep the attendance report separate from prediction history, which stops
  // before the forecast week and may not include any of the displayed dates.
  const centerToday = today(settings.timezone);
  const past = dates.filter((date) => date < centerToday);
  let attendanceError: string | null = null;
  let visits: Visit[] = [];
  if (past.length) {
    try {
      visits = await fetchVisits(env, accountId, settings.radiusCenterId, { start, end: past.at(-1)! }, { token, tokenPage }, settings.timezone);
    } catch (err) {
      attendanceError = err instanceof Error ? err.message : "Couldn't read Radius attendance.";
    }
  }
  const actual = attendanceRows(visits, appointments);
  const wasScheduled = (a: Appointment) => ["Scheduled", "Attended", "No show"].includes(a.status);
  const scheduled = appointments.filter((a) => a.date < centerToday && wasScheduled(a));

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
  for (const v of [...actual, ...scheduled]) {
    window = widen(window, v.start, fromMinutes(Math.min(1440, Math.ceil(toMinutes(v.start) + (v.minutes ?? 1)))));
  }
  window ??= { from: "12:00", to: "19:00" };
  window = {
    from: fromMinutes(Math.floor(toMinutes(window.from) / BLOCK_MINUTES) * BLOCK_MINUTES),
    to: fromMinutes(Math.ceil(toMinutes(window.to) / BLOCK_MINUTES) * BLOCK_MINUTES),
  };

  const scheduledDays = demandFrom(scheduled.map((a) => ({ ...a, weight: 1, private: isPrivateSession(a.sessionType) })), levels, past, window, BLOCK_MINUTES);
  // A missing departure gives us only the arrival block, never an assumed session length.
  const actualDays = demandFrom(actual.map((v) => ({ ...v, minutes: v.minutes ?? 1, weight: 1 })), levels, past, window, BLOCK_MINUTES);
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
    timezone: settings.timezone,
    centerToday,
    attendanceError,
    actual,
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
        wasScheduled: wasScheduled(a),
        sessionType: a.sessionType,
        online: a.online,
        private: isPrivateSession(a.sessionType),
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
          scheduled: scheduledDays[i]?.blocks[j],
          actual: actualDays[i]?.blocks[j],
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
    if (url.searchParams.get("live") === "1") return json(await liveAttendance(env, account.id));
    const start = url.searchParams.get("start");
    if (!isDate(start)) throw new BadRequest("start must be YYYY-MM-DD.");
    const days = int(url.searchParams.get("days") ?? 7, "days", 1, 14)!;
    return json(await demand(env, account.id, start, days));
  });
}
