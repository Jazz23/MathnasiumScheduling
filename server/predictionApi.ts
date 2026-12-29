// /api/prediction/*: predicted attendance (feature 5). Reads the visit
// history, the appointments over the same weeks and the active students'
// sessions left from Radius when needed, and stores only what Radius doesn't
// have: the prediction settings, calendar effects and the director's
// overrides. server/prediction.ts does the predicting.
//
// Radius turns away bursts of requests, so the history is read for a fixed
// range ending yesterday, which serves every week from HISTORY_SLACK_WEEKS
// ago onwards, and reads are kept in memory for CACHE_MS. A Lambda instance
// that's been recycled reads again.

import type { Env } from "./env";
import { deleteItem, getItem, keys, nextId, nowSeconds, putItem, queryAll } from "./db";
import { BadRequest, int, json, num, readBody, str, withAccount } from "./http";
import type { DemandDay } from "./demand";
import {
  CHECK_LEAD_DAYS,
  DEFAULT_PREDICTION_SETTINGS,
  checkPlan,
  checkWeek,
  lastYearQuietDays,
  leadsFrom,
  learn,
  mergeAccuracy,
  predictWeek,
  quietDays,
  usualVisitMinutes,
  type AccuracyWeek,
  type CalibrationBin,
  type CalendarEffect,
  type HourError,
  type PlanCheck,
  type OverrideDay,
  type PredictionSettings,
  type StudentModel,
  type StudentOverride,
  type WeekPrediction,
} from "./prediction";
import {
  fetchAppointments,
  fetchClosures,
  fetchLevels,
  fetchStudentAccounts,
  fetchStudentSchools,
  fetchStudentSessions,
  fetchVisits,
  type Appointment,
  type StudentSessions,
  type Visit,
} from "./radiusData";
import { schoolDaysFor, type SchoolDayOf } from "./schoolCalendars";
import { loadHours, loadSettings, type CenterSettings, type Closure, type OpeningHours } from "./setup";
import { addDays, isDate, isTime, today as todayIn, weekday } from "./time";

const CACHE_MS = 15 * 60_000;
/** Past weeks this recent share the history read with the current week (and the accuracy check). */
const HISTORY_SLACK_WEEKS = 8;
const BLOCK_MINUTES = 15;

// ---------------------------------------------------------------------------
// Stored settings, calendar effects and overrides.

interface SettingsItem {
  settings: Partial<PredictionSettings>;
  updatedAt: number;
}

export async function loadPredictionSettings(): Promise<PredictionSettings> {
  return { ...DEFAULT_PREDICTION_SETTINGS, ...(await getItem<SettingsItem>(keys.predictionSettings()))?.settings };
}

async function saveSettings(body: Record<string, unknown>): Promise<void> {
  const settings: PredictionSettings = {
    historyWeeks: int(body.historyWeeks, "Weeks of history", 4, 52)!,
    halfLifeWeeks: num(body.halfLifeWeeks, "Half-life", 1, 26)!,
    minChance: num(body.minChance, "Lowest chance", 0, 0.9)!,
    inactiveWeeks: int(body.inactiveWeeks, "Weeks unseen", 1, 26)!,
    adjustBooked: body.adjustBooked === true,
    useInDrafts: body.useInDrafts === true,
    arrivalConfidence: num(body.arrivalConfidence, "Arrival confidence", 0, 0.99)!,
  };
  await putItem({ ...keys.predictionSettings(), settings, updatedAt: nowSeconds() } satisfies SettingsItem & { pk: string; sk: string });
}

export async function loadEffects(): Promise<CalendarEffect[]> {
  const items = await queryAll<CalendarEffect>("CENTER", "CALENDAR#");
  return items.map(({ id, start, end, label, factor }) => ({ id, start, end, label, factor })).sort((a, b) => a.start.localeCompare(b.start));
}

async function saveEffect(id: number | null, body: Record<string, unknown>): Promise<void> {
  const { start, end } = body;
  if (!isDate(start) || !isDate(end) || end < start) throw new BadRequest("Dates must be YYYY-MM-DD, the end on or after the start.");
  const effect: CalendarEffect = {
    id: id ?? (await nextId("calendar")),
    start,
    end,
    label: str(body.label, "Label", 100)!,
    factor: num(body.factor, "Attendance", 0, 3)!,
  };
  await putItem({ ...keys.calendarEffect(effect.id), ...effect });
}

export async function loadOverrides(): Promise<Map<number, StudentOverride>> {
  const items = await queryAll<StudentOverride>("CENTER", "STUDENT#");
  return new Map(items.map(({ studentId, stopped, days, note, updatedAt }) => [studentId, { studentId, stopped: !!stopped, days: days ?? null, note: note ?? "", updatedAt }]));
}

function overrideDays(value: unknown): OverrideDay[] | null {
  if (value === null || value === undefined) return null;
  if (!Array.isArray(value) || value.length > 14) throw new BadRequest("days must be a list.");
  return value.map((d: unknown) => {
    const r = (d ?? {}) as Record<string, unknown>;
    if (!isTime(r.start)) throw new BadRequest("Each day needs a start time (HH:MM).");
    return {
      weekday: int(r.weekday, "Weekday", 0, 6)!,
      start: r.start,
      minutes: int(r.minutes, "Minutes", 15, 240)!,
      chance: num(r.chance, "Chance", 0, 1)!,
      online: r.online === true,
    };
  });
}

async function saveOverride(studentId: number, body: Record<string, unknown>): Promise<void> {
  const o: StudentOverride = {
    studentId,
    stopped: body.stopped === true,
    days: overrideDays(body.days),
    note: typeof body.note === "string" ? body.note.trim().slice(0, 200) : "",
    updatedAt: nowSeconds(),
  };
  if (!o.stopped && !o.days) throw new BadRequest("Mark the student as stopped, or give the days they come.");
  await putItem({ ...keys.studentOverride(studentId), ...o });
}

// ---------------------------------------------------------------------------
// Reading Radius, cached.

const cache = new Map<string, { at: number; value: Promise<unknown> }>();

function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as Promise<T>;
  for (const [k, v] of cache) if (Date.now() - v.at >= CACHE_MS) cache.delete(k);
  const value = load();
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  return value;
}

type Auth = { token: string; tokenPage: string };
export interface History {
  visits: Visit[];
  appointments: Appointment[];
  start: string;
  end: string;
}

/**
 * Visits and appointments up to the day before `cutoff`, for `historyWeeks`
 * (and more: a recent cutoff gets the shared range ending yesterday).
 */
async function readHistory(env: Env, accountId: number, center: CenterSettings, auth: Auth, cutoff: string, historyWeeks: number): Promise<History> {
  const today = todayIn(center.timezone);
  // Two weeks more than the slack, so the accuracy check's earliest week is covered on any
  // weekday, from the Wednesday before it (CHECK_LEAD_DAYS).
  const slack = HISTORY_SLACK_WEEKS + 2;
  const recent = cutoff >= addDays(today, -7 * slack);
  const start = recent ? addDays(today, -7 * (historyWeeks + slack)) : addDays(cutoff, -7 * historyWeeks);
  const end = addDays(recent ? today : cutoff, -1);
  return cached(`history|${accountId}|${start}|${end}`, async () => {
    // One after the other: Radius dislikes bursts.
    const appointments = await fetchAppointments(env, accountId, center.radiusCenterId, { start, end }, auth);
    const visits = await fetchVisits(env, accountId, center.radiusCenterId, { start, end }, auth, center.timezone);
    return { visits, appointments, start, end };
  });
}

/** Reuse the forecast's cached history without running a new forecast. */
export async function walkInDurations(env: Env, accountId: number, center: CenterSettings, auth: Auth, date: string) {
  const settings = await loadPredictionSettings();
  const history = await readHistory(env, accountId, center, auth, date, settings.historyWeeks);
  return usualVisitMinutes(history.visits, date, settings);
}

/** How far ahead the Schedule tab's prediction suggests dates from last year. */
const LAST_YEAR_WEEKS = 8;

/** Visits around the same dates last year, for lastYearQuietDays(). */
const readLastYear = (env: Env, accountId: number, center: CenterSettings, auth: Auth, dates: string[]) => {
  const range = { start: addDays(dates[0]!, -364 - 28), end: addDays(dates.at(-1)!, -364 + 28) };
  return cached(`lastYear|${accountId}|${range.start}|${range.end}`, () => fetchVisits(env, accountId, center.radiusCenterId, range, auth, center.timezone));
};

export const readSessions = (env: Env, accountId: number, center: CenterSettings) =>
  cached(`sessions|${accountId}`, () => fetchStudentSessions(env, accountId, center.radiusCenterId));

/**
 * Students' Radius accounts, so siblings arrive together in the arrival margin. A failed read
 * only adds a note: everyone is then counted as arriving on their own.
 */
export async function readFamilies(env: Env, accountId: number, center: CenterSettings, auth: Auth, notes: string[]): Promise<Map<number, number> | null> {
  try {
    return await cached(`families|${accountId}`, () => fetchStudentAccounts(env, accountId, center.radiusCenterId, auth));
  } catch (err) {
    console.error("Reading students' accounts failed", err);
    notes.push(`Siblings couldn't be read from Radius, so the arrival margin counts each student as arriving on their own: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

/**
 * Students' school days off and minimum days, from their schools in Radius' School Report
 * (server/schoolCalendars.ts). A failed read only adds a note: no student then has school days.
 */
export async function readSchoolDays(env: Env, accountId: number, center: CenterSettings, auth: Auth, notes: string[]): Promise<SchoolDayOf | undefined> {
  try {
    return schoolDaysFor(await cached(`schools|${accountId}`, () => fetchStudentSchools(env, accountId, center.radiusCenterId, auth)));
  } catch (err) {
    console.error("Reading students' schools failed", err);
    notes.push(`Students' schools couldn't be read from Radius, so school days off aren't used: ${err instanceof Error ? err.message : err}`);
    return undefined;
  }
}

/**
 * The times blocked off in Radius over `dates`: the center is closed then. A failed read only
 * adds a note (the opening hours are used as they are), with a note for each closure found.
 */
export async function readClosures(env: Env, accountId: number, center: CenterSettings, dates: string[], notes: string[]): Promise<Closure[]> {
  try {
    // Not cached: one quick request, and a block just added in Radius should count at once.
    const closures = await fetchClosures(env, accountId, center.radiusCenterId, { start: dates[0]!, end: dates.at(-1)! });
    for (const c of closures) {
      notes.push(`Closed ${c.date}${c.start === null ? "" : ` ${c.start}–${c.end}`}: blocked off in Radius.`);
    }
    return closures;
  } catch (err) {
    console.error("Reading Radius' blocked dates failed", err);
    notes.push(`Radius' blocked dates couldn't be read, so times blocked off there aren't treated as closed: ${err instanceof Error ? err.message : err}`);
    return [];
  }
}

export async function loadIgnoredStudents(): Promise<Set<number>> {
  const items = await queryAll<{ studentId: number }>("CENTER", "IGNORED#");
  return new Set(items.map((i) => i.studentId));
}

export interface Leftovers {
  /** Scheduled appointments from today on for students not active in Radius. */
  count: number;
  /** Of those, the ones whose student the director marked to ignore. */
  ignored: number;
  /** Set when the check couldn't run. */
  note: string | null;
}

/**
 * Flags scheduled appointments, from today on, for students who aren't on
 * Radius' list of active students: likely left over from an ended enrollment
 * (Radius doesn't remove a student's future recurring appointments when it
 * ends), but not always, so they're still demand until the director marks the
 * student to ignore. A mark only applies while the student is inactive.
 * Changes the appointments in place.
 */
export async function flagLeftovers(env: Env, accountId: number, center: CenterSettings, appointments: Appointment[]): Promise<Leftovers> {
  // Appointments can come from the cache, flagged by an earlier call: start afresh.
  for (const a of appointments) a.leftover = a.ignored = false;
  const today = todayIn(center.timezone);
  const upcoming = appointments.filter((a) => a.status === "Scheduled" && a.date >= today);
  if (upcoming.length === 0) return { count: 0, ignored: 0, note: null };
  let active: StudentSessions[];
  try {
    active = await readSessions(env, accountId, center);
  } catch (err) {
    console.error("Reading active students failed", err);
    return { count: 0, ignored: 0, note: `Couldn't check for appointments of students not active in Radius: ${err instanceof Error ? err.message : err}` };
  }
  // An empty list is more likely a change on Radius' side than a center with no students.
  if (active.length === 0) return { count: 0, ignored: 0, note: "Radius listed no active students, so appointments of inactive students weren't checked for." };
  const ids = new Set(active.map((s) => s.studentId));
  const ignoredStudents = await loadIgnoredStudents();
  let count = 0;
  let ignored = 0;
  for (const a of upcoming) {
    if (ids.has(a.studentId)) continue;
    a.leftover = true;
    count++;
    if (ignoredStudents.has(a.studentId)) {
      a.ignored = true;
      ignored++;
    }
  }
  return { count, ignored, note: null };
}

/** What the leftovers mean for demand, or null when there are none. */
export function leftoverNote({ count, ignored }: Leftovers): string | null {
  if (count === 0) return null;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const counted = count - ignored;
  const parts = [`${plural(count, "scheduled appointment is", "scheduled appointments are")} for students not active in Radius, maybe left over from ended enrollments.`];
  if (counted > 0) parts.push(`${plural(counted, "is", "are")} still counted until marked to ignore.`);
  if (ignored > 0) parts.push(`${plural(ignored, "is", "are")} ignored.`);
  return parts.join(" ");
}

const readAppointments = (env: Env, accountId: number, centerId: number, range: { start: string; end: string }, auth: Auth) =>
  cached(`appointments|${accountId}|${range.start}|${range.end}`, () => fetchAppointments(env, accountId, centerId, range, auth));

const endOfMonth = (date: string) => addDays(addDays(date.slice(0, 7) + "-01", 32).slice(0, 7) + "-01", -1);

// ---------------------------------------------------------------------------
// A week's forecast, for the Schedule tab's demand, drafts and prediction panel.

export interface WeekForecast {
  prediction: WeekPrediction;
  models: Map<number, StudentModel>;
  overrides: Map<number, StudentOverride>;
  effects: CalendarEffect[];
  settings: PredictionSettings;
  /** The history learned from: `historyWeeks` up to the day before `cutoff`. */
  cutoff: string;
  historyStart: string;
  sessions: StudentSessions[] | null;
  /** Students' Radius accounts (siblings share one); null when not read. */
  families: Map<number, number> | null;
  notes: string[];
}

/**
 * Predicts the week of `dates` (consecutive). `weekAppointments` are the
 * appointments already read for those dates. History stops at the week's
 * start, or yesterday for a week already under way.
 */
export async function forecastWeek(
  env: Env,
  accountId: number,
  args: { dates: string[]; center: CenterSettings; hours: OpeningHours[]; closures: Closure[]; auth: Auth; weekAppointments: Appointment[] },
): Promise<WeekForecast> {
  const { dates, center, hours, closures, auth } = args;
  const [settings, effects, overrides] = await Promise.all([loadPredictionSettings(), loadEffects(), loadOverrides()]);
  const today = todayIn(center.timezone);
  const cutoff = dates[0]! < today ? dates[0]! : today;
  const history = await readHistory(env, accountId, center, auth, cutoff, settings.historyWeeks);
  const notes: string[] = [];

  // Sessions left only matter for this month's days from today on.
  const monthEnd = endOfMonth(today);
  const sessionsApply = dates.some((d) => d >= today && d <= monthEnd);
  let sessions: StudentSessions[] | null = null;
  let appointments = args.weekAppointments;
  if (sessionsApply) {
    try {
      sessions = await readSessions(env, accountId, center);
      const week = new Set(dates);
      const rest = await readAppointments(env, accountId, center.radiusCenterId, { start: today, end: monthEnd }, auth);
      appointments = [...appointments, ...rest.filter((a) => !week.has(a.date))];
    } catch (err) {
      console.error("Reading sessions left failed", err);
      sessions = null;
      notes.push(`Sessions left this month couldn't be read from Radius, so they aren't used: ${err instanceof Error ? err.message : err}`);
    }
  }

  const families = settings.arrivalConfidence > 0 ? await readFamilies(env, accountId, center, auth, notes) : null;
  const schoolDay = await readSchoolDays(env, accountId, center, auth, notes);
  // Each date is predicted as of the cutoff: past bookings made later than its lead count as none.
  const models = learn(history, cutoff, settings, effects, leadsFrom(dates, cutoff), {}, schoolDay);
  const prediction = predictWeek({
    dates,
    cutoff,
    today,
    models,
    appointments,
    effects,
    overrides,
    sessions,
    settings,
    hours,
    closures,
    schoolDay,
  });
  return { prediction, models, overrides, effects, settings, cutoff, historyStart: addDays(cutoff, -7 * settings.historyWeeks), sessions, families, notes };
}

/** The forecast for the Schedule tab's prediction panel: the week's students, and everyone with an override. */
async function weekView(env: Env, accountId: number, weekStart: string) {
  const center = await loadSettings(env);
  const hours = await loadHours(env);
  const dates = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const auth = await fetchLevels(env, accountId, center.radiusCenterId);
  const weekAppointments = await readAppointments(env, accountId, center.radiusCenterId, { start: weekStart, end: dates.at(-1)! }, auth);
  const leftovers = await flagLeftovers(env, accountId, center, weekAppointments);
  const closureNotes: string[] = [];
  const closures = await readClosures(env, accountId, center, dates, closureNotes);
  const f = await forecastWeek(env, accountId, { dates, center, hours, closures, auth, weekAppointments });
  for (const n of [leftovers.note, leftoverNote(leftovers), ...closureNotes]) if (n) f.notes.push(n);

  const ids = new Set([...f.prediction.unbooked.map((u) => u.studentId), ...f.overrides.keys()]);
  const sessionsById = new Map((f.sessions ?? []).map((s) => [s.studentId, s]));
  const students = [...ids].map((id) => {
    const m = f.models.get(id);
    const s = sessionsById.get(id);
    return {
      studentId: id,
      name: m?.name ?? s?.name ?? null,
      grade: m?.grade ?? null,
      lastSeen: m?.lastSeen ?? null,
      // A student predicted only through the weekly quota has no unbooked weekdays: their weekdays at all.
      patterns: m?.patterns.length ? m.patterns : (m?.allDays ?? []),
      missRate: m?.missRate ?? null,
      sessionsLeft: s ? { enrollment: s.enrollment, remaining: s.remaining } : null,
      override: f.overrides.get(id) ?? null,
    };
  });
  students.sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "") || a.studentId - b.studentId);

  const booked = f.prediction.booked;
  const adjusted = booked.filter((b) => b.chance < 1);
  const history = await readHistory(env, accountId, center, auth, f.cutoff, f.settings.historyWeeks);
  return {
    weekStart,
    settings: f.settings,
    effects: f.effects,
    cutoff: f.cutoff,
    historyStart: f.historyStart,
    sessionsKnown: f.sessions !== null,
    notes: f.notes,
    booked: { count: booked.length, expected: booked.reduce((s, b) => s + b.chance, 0), adjusted: adjusted.length },
    unbooked: f.prediction.unbooked,
    students,
    quietDays: quietDays(history.visits, f.historyStart, f.cutoff, f.effects),
    lastYear: await lastYearSuggestions(env, accountId, center, auth, weekStart, f.effects, f.notes),
  };
}

/** A week's forecast as `generate()` (server/draftApi.ts) builds it, unprocessed. */
async function rawForecast(env: Env, accountId: number, weekStart: string) {
  const center = await loadSettings(env);
  const hours = await loadHours(env);
  const dates = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const auth = await fetchLevels(env, accountId, center.radiusCenterId);
  const weekAppointments = await readAppointments(env, accountId, center.radiusCenterId, { start: weekStart, end: dates.at(-1)! }, auth);
  await flagLeftovers(env, accountId, center, weekAppointments);
  const closures = await readClosures(env, accountId, center, dates, []);
  const f = await forecastWeek(env, accountId, { dates, center, hours, closures, auth, weekAppointments });
  return {
    weekStart,
    cutoff: f.cutoff,
    levels: auth.levels,
    appointments: weekAppointments,
    prediction: f.prediction,
    families: f.families ? [...f.families] : null,
    arrivalConfidence: f.settings.arrivalConfidence,
  };
}

interface DraftDemand {
  input: string; // the draft's StoredInput as JSON (server/draftApi.ts)
  updatedAt: number;
}

/** The demand a saved draft was planned for, its opening hours and notes; null without a draft. */
async function draftDemand(weekStart: string) {
  const item = await getItem<DraftDemand>(keys.draft(weekStart));
  if (!item?.input) return null;
  const input = JSON.parse(item.input) as { demand: DemandDay[]; hours: OpeningHours[]; closures?: Closure[]; notes: string[] };
  return { ...input, updatedAt: item.updatedAt };
}

export interface PlanWeek extends PlanCheck {
  /** When the draft was last saved (generated or edited), in seconds. */
  savedAt: number;
  /** Whether the draft was planned for expected demand (booked plus predicted), or booked alone. */
  expected: boolean;
}

/** Last year's quiet days for the coming weeks from `weekStart`; a failed read only adds a note. */
async function lastYearSuggestions(env: Env, accountId: number, center: CenterSettings, auth: Auth, weekStart: string, effects: CalendarEffect[], notes: string[]) {
  const dates = Array.from({ length: 7 * LAST_YEAR_WEEKS }, (_, i) => addDays(weekStart, i));
  try {
    return lastYearQuietDays(await readLastYear(env, accountId, center, auth, dates), dates, effects);
  } catch (err) {
    console.error("Reading last year's visits failed", err);
    notes.push(`Last year's visits couldn't be read, so no dates are suggested from them: ${err instanceof Error ? err.message : err}`);
    return [];
  }
}

async function accuracy(
  env: Env,
  accountId: number,
  weeks: number,
): Promise<{ weeks: AccuracyWeek[]; byHour: HourError[]; calibration: CalibrationBin[]; plans: PlanWeek[]; settings: PredictionSettings; notes: string[] }> {
  const center = await loadSettings(env);
  const [hours, settings, effects] = await Promise.all([loadHours(env), loadPredictionSettings(), loadEffects()]);
  const today = todayIn(center.timezone);
  const thisSunday = addDays(today, -weekday(today));
  const starts = Array.from({ length: weeks }, (_, i) => addDays(thisSunday, -7 * (weeks - i)));
  const auth = await fetchLevels(env, accountId, center.radiusCenterId);
  // The shared range covers every week from HISTORY_SLACK_WEEKS ago.
  const history = await readHistory(env, accountId, center, auth, addDays(starts[0]!, -CHECK_LEAD_DAYS), settings.historyWeeks);
  const notes: string[] = [];
  const families = await readFamilies(env, accountId, center, auth, notes);
  const schoolDay = await readSchoolDays(env, accountId, center, auth, notes);
  const checked = starts.map((w) => checkWeek(w, history, settings, effects, hours, BLOCK_MINUTES, { families, schoolDay }));

  // Drafts run Monday to Sunday: the past weeks' drafts against who signed in.
  const thisMonday = addDays(today, -((weekday(today) + 6) % 7));
  const plans: PlanWeek[] = [];
  for (let i = weeks; i >= 1; i--) {
    const weekStart = addDays(thisMonday, -7 * i);
    if (weekStart < history.start) continue;
    const draft = await draftDemand(weekStart);
    if (!draft) continue;
    const end = addDays(weekStart, 6);
    const visits = history.visits.filter((v) => v.date >= weekStart && v.date <= end);
    plans.push({
      ...checkPlan(weekStart, draft.demand, visits, draft.hours, BLOCK_MINUTES, draft.closures),
      savedAt: draft.updatedAt,
      expected: draft.notes.some((n) => n.startsWith("Drafted for expected demand")),
    });
  }
  return { weeks: checked, ...mergeAccuracy(checked), plans, settings, notes };
}

/** Handles /api/prediction/*, or returns null for other paths. */
export async function handlePrediction(request: Request, env: Env, url: URL): Promise<Response | null> {
  const { pathname } = url;
  if (pathname !== "/api/prediction" && !pathname.startsWith("/api/prediction/")) return null;
  return withAccount(request, env, async (account) => {
    const { method } = request;

    // GET /api/prediction?start=YYYY-MM-DD — the week's predicted visits and the students behind them.
    if (pathname === "/api/prediction" && method === "GET") {
      const start = url.searchParams.get("start");
      if (!isDate(start)) throw new BadRequest("start must be YYYY-MM-DD.");
      return json(await weekView(env, account.id, start));
    }

    // GET /api/prediction/raw?start=YYYY-MM-DD — the week's forecast as drafts get it, with the
    // week's appointments, for re-working demand outside the app (e.g. measuring cuts at the
    // booked end, docs/PLAN.md). Reads only.
    if (pathname === "/api/prediction/raw" && method === "GET") {
      const start = url.searchParams.get("start");
      if (!isDate(start)) throw new BadRequest("start must be YYYY-MM-DD.");
      return json(await rawForecast(env, account.id, start));
    }

    // GET /api/prediction/accuracy?weeks=4 — past weeks predicted from the history before each.
    if (pathname === "/api/prediction/accuracy" && method === "GET") {
      const weeks = int(url.searchParams.get("weeks") ?? 4, "weeks", 1, HISTORY_SLACK_WEEKS)!;
      return json(await accuracy(env, account.id, weeks));
    }

    // PUT /api/prediction/settings
    if (pathname === "/api/prediction/settings" && method === "PUT") {
      await saveSettings(await readBody(request));
      return json({ settings: await loadPredictionSettings() });
    }

    // POST /api/prediction/calendar, PUT|DELETE /api/prediction/calendar/:id — { start, end, label, factor }
    if (pathname === "/api/prediction/calendar" && method === "POST") {
      await saveEffect(null, await readBody(request));
      return json({ effects: await loadEffects() }, 201);
    }
    const effectId = pathname.match(/^\/api\/prediction\/calendar\/(\d+)$/)?.[1];
    if (effectId && method === "PUT") {
      if (!(await getItem(keys.calendarEffect(Number(effectId))))) throw new BadRequest("No such date.");
      await saveEffect(Number(effectId), await readBody(request));
      return json({ effects: await loadEffects() });
    }
    if (effectId && method === "DELETE") {
      await deleteItem(keys.calendarEffect(Number(effectId)));
      return json({ effects: await loadEffects() });
    }

    // PUT|DELETE /api/prediction/overrides/:studentId — { stopped, days: [{ weekday, start, minutes, chance, online }] | null, note }
    const studentId = pathname.match(/^\/api\/prediction\/overrides\/(\d+)$/)?.[1];
    if (studentId && method === "PUT") {
      await saveOverride(Number(studentId), await readBody(request));
      return json({ ok: true });
    }
    if (studentId && method === "DELETE") {
      await deleteItem(keys.studentOverride(Number(studentId)));
      return json({ ok: true });
    }

    // PUT|DELETE /api/prediction/ignored/:studentId — ignore (or count again) the appointments of a student not active in Radius.
    const ignoredId = pathname.match(/^\/api\/prediction\/ignored\/(\d+)$/)?.[1];
    if (ignoredId && method === "PUT") {
      await putItem({ ...keys.ignoredStudent(Number(ignoredId)), studentId: Number(ignoredId), updatedAt: nowSeconds() });
      return json({ ok: true });
    }
    if (ignoredId && method === "DELETE") {
      await deleteItem(keys.ignoredStudent(Number(ignoredId)));
      return json({ ok: true });
    }

    return json({ error: "Not found" }, 404);
  });
}
