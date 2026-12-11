// /api/setup/*: center setup (feature 1). Settings, opening hours and school
// programs, stored in DynamoDB, plus the Sling locations and positions to map them to.

import type { Env } from "./env";
import { deleteItem, getItem, isConditionFailure, keys, nextId, nowSeconds, putItem, queryAll } from "./db";
import { BadRequest, bool, int, json, num, readBody, str, windows, withAccount } from "./http";
import { fetchUsersAndGroups } from "./slingData";
import { calendarStatus, linkCalendar, unlinkCalendar } from "./assessmentCalendar";
import { isDate, today } from "./time";
import type { OpeningHours, ProgramClosure } from "./closures";

export interface CenterSettings {
  radiusCenterId: number;
  timezone: string;
  minStaffOnSite: number;
  minSupervisorsOnSite: number;
  /**
   * The hard line for in-center students: more students per instructor than
   * this (or than the level's Radius ratio, if looser) is badly short; short
   * of the Radius ratio but within this is less bad. 0 for a single tier.
   */
  maxStudentsPerInstructor: number;
  minShiftMinutes: number;
  /** The shortest a center shift can be even with a school program next to it. */
  minCenterMinutes: number;
  maxShiftMinutes: number;
  maxShiftsPerDay: number;
  setupMinutes: number;
  cleanupMinutes: number;
  breakAfterMinutes: number;
  breakMinutes: number;
  homeTravelMinutes: number;
  /** The least time worked in person on a day per minute of driving there and back (0 for no rule). */
  minWorkTravelRatio: number;
  /** Minutes of write-up each tutor does after each visit they teach (0 for none). */
  writeUpMinutes: number;
  publishLeadDays: number;
  generateWeekday: number;
  /** How hard drafts spread hours evenly across the team: 0 off, 1 light, 2 strong. */
  hourBalance: number;
  /** How hard drafts keep people on last week's days and times: 0 off, 1 light, 2 strong. */
  weekConsistency: number;
  slingCenterLocationId: number | null;
  slingRemoteLocationId: number | null;
}

export type { Closure, OpeningHours, ProgramClosure } from "./closures";

export interface SchoolProgram {
  id: number;
  name: string;
  slingLocationId: number | null;
  instructorsNeeded: number;
  travelMinutes: number;
  active: boolean;
  sessions: { weekday: number; start: string; end: string }[];
  /** Dates it's closed. Missing in programs and drafts saved before closed days could be set. */
  closedDates?: ProgramClosure[];
}

// Used until the director saves the settings.
export const DEFAULT_SETTINGS: CenterSettings = {
  radiusCenterId: 3600,
  timezone: "America/Los_Angeles",
  // Presence rules: people at the center whenever it's open (on a break
  // counts, remote doesn't), and how many of them must be supervisors.
  minStaffOnSite: 2,
  minSupervisorsOnSite: 1,
  // Short of a level's Radius ratio (3:1 for high school, say) but within 4:1 is the lesser shortfall.
  maxStudentsPerInstructor: 4,
  minShiftMinutes: 120,
  minCenterMinutes: 60,
  maxShiftMinutes: 480,
  maxShiftsPerDay: 1,
  setupMinutes: 0, // before the first appointment
  cleanupMinutes: 0, // after the last one
  // A paid break of breakMinutes for shifts of breakAfterMinutes or more.
  breakAfterMinutes: 240,
  breakMinutes: 10,
  homeTravelMinutes: 0, // between home and the center on the same day
  // Drafts aim for at least this much work per minute of each person's commute that day.
  minWorkTravelRatio: 3,
  // Each visit's write-up, done by its tutor during a light load or before they leave.
  writeUpMinutes: 3.5,
  // Employees get the schedule this many days ahead; the draft is generated on generateWeekday.
  publishLeadDays: 3,
  generateWeekday: 3,
  // Spread hours so everyone gets a similar share of their preferred hours.
  hourBalance: 1,
  // Keep people on the days and times they worked last week.
  weekConsistency: 1,
  slingCenterLocationId: null,
  slingRemoteLocationId: null,
};

// Each field, with how it's checked on save.
const SETTINGS_FIELDS: [keyof CenterSettings, (v: unknown) => number | string | null][] = [
  ["radiusCenterId", (v) => int(v, "Radius center ID", 1, 10_000_000)],
  ["timezone", (v) => timeZone(v)],
  ["minStaffOnSite", (v) => int(v, "People on site", 0, 20)],
  ["minSupervisorsOnSite", (v) => int(v, "Supervisors on site", 0, 20)],
  ["maxStudentsPerInstructor", (v) => num(v ?? DEFAULT_SETTINGS.maxStudentsPerInstructor, "Most students per instructor", 0, 20)],
  ["minShiftMinutes", (v) => int(v, "Shortest shift", 15, 720)],
  ["minCenterMinutes", (v) => int(v, "Shortest center shift next to a program", 15, 720)],
  ["maxShiftMinutes", (v) => int(v, "Longest shift", 15, 960)],
  ["maxShiftsPerDay", (v) => int(v, "Shifts per day", 1, 4)],
  ["setupMinutes", (v) => int(v, "Setup time", 0, 120)],
  ["cleanupMinutes", (v) => int(v, "Cleanup time", 0, 120)],
  ["breakAfterMinutes", (v) => int(v, "Break after", 0, 960)],
  ["breakMinutes", (v) => int(v, "Break length", 0, 60)],
  ["homeTravelMinutes", (v) => int(v, "Home travel time", 0, 120)],
  ["minWorkTravelRatio", (v) => num(v ?? DEFAULT_SETTINGS.minWorkTravelRatio, "Work time per travel time", 0, 20)],
  ["writeUpMinutes", (v) => num(v ?? DEFAULT_SETTINGS.writeUpMinutes, "Write-up per visit", 0, 30)],
  ["publishLeadDays", (v) => int(v, "Days ahead", 0, 28)],
  ["generateWeekday", (v) => int(v, "Generate on", 0, 6)],
  ["hourBalance", (v) => int(v, "Balance hours", 0, 2)],
  ["weekConsistency", (v) => int(v, "Consistency with last week", 0, 2)],
  ["slingCenterLocationId", (v) => int(v, "Center location", 1, Number.MAX_SAFE_INTEGER, true)],
  ["slingRemoteLocationId", (v) => int(v, "Remote location", 1, Number.MAX_SAFE_INTEGER, true)],
];

/** The settings item (keys.settings): settings and opening hours. A weekday without hours is closed. */
interface SettingsItem {
  settings: Partial<CenterSettings>;
  hours: OpeningHours[];
  updatedAt: number;
}

/** A school program as stored (keys.program). */
type ProgramItem = Omit<SchoolProgram, "active"> & { active: boolean; createdAt: number; updatedAt: number };

function timeZone(value: unknown): string {
  const zone = str(value, "Time zone", 64)!;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
  } catch {
    throw new BadRequest("Time zone must be an IANA name such as America/Los_Angeles.");
  }
  return zone;
}

const loadSettingsItem = () => getItem<SettingsItem>(keys.settings());

export async function loadSettings(_env: Env): Promise<CenterSettings> {
  return { ...DEFAULT_SETTINGS, ...(await loadSettingsItem())?.settings };
}

export async function loadHours(_env: Env): Promise<OpeningHours[]> {
  const hours = (await loadSettingsItem())?.hours ?? [];
  return [...hours].sort((a, b) => a.weekday - b.weekday || a.open.localeCompare(b.open));
}

const bySession = (a: { weekday: number; start: string }, b: { weekday: number; start: string }) =>
  a.weekday - b.weekday || a.start.localeCompare(b.start);

export async function loadPrograms(_env: Env): Promise<SchoolProgram[]> {
  const items = await queryAll<ProgramItem>("CENTER", "PROGRAM#");
  return items
    .map((p) => ({
      id: p.id,
      name: p.name,
      slingLocationId: p.slingLocationId ?? null,
      instructorsNeeded: p.instructorsNeeded,
      travelMinutes: p.travelMinutes,
      active: !!p.active,
      sessions: [...(p.sessions ?? [])].sort(bySession),
      closedDates: [...(p.closedDates ?? [])].sort((a, b) => a.start.localeCompare(b.start)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function saveCenter(body: Record<string, unknown>): Promise<void> {
  const input = body.settings as Record<string, unknown> | undefined;
  if (typeof input !== "object" || input === null) throw new BadRequest("settings is required.");
  const settings = Object.fromEntries(SETTINGS_FIELDS.map(([key, check]) => [key, check(input[key])])) as unknown as CenterSettings;
  if (settings.minShiftMinutes > settings.maxShiftMinutes) throw new BadRequest("The shortest shift can't be longer than the longest.");
  const hours = windows(body.hours, "Opening hours").map((h) => ({ weekday: h.weekday, open: h.start, close: h.end }));
  await putItem({ ...keys.settings(), settings, hours, updatedAt: nowSeconds() } satisfies SettingsItem & { pk: string; sk: string });
}

function programValues(body: Record<string, unknown>) {
  return {
    name: str(body.name, "Name", 100)!,
    slingLocationId: int(body.slingLocationId, "Sling location", 1, Number.MAX_SAFE_INTEGER, true),
    instructorsNeeded: int(body.instructorsNeeded, "Instructors needed", 1, 20)!,
    travelMinutes: int(body.travelMinutes, "Travel time", 0, 180)!,
    active: !!bool(body.active ?? true),
    sessions: windows(body.sessions, "Sessions"),
    closedDates: programClosures(body.closedDates ?? []),
  };
}

/** A program's closed days: [{ start, end, note }], dates inclusive. */
function programClosures(value: unknown): ProgramClosure[] {
  if (!Array.isArray(value)) throw new BadRequest("Closed days must be a list.");
  if (value.length > 200) throw new BadRequest("Closed days has too many entries.");
  return value
    .map((c: unknown) => {
      const { start, end, note } = (c ?? {}) as Record<string, unknown>;
      if (!isDate(start) || !isDate(end) || start > end) {
        throw new BadRequest("Closed days: each entry needs a first day on or before its last day (YYYY-MM-DD).");
      }
      return { start, end, note: str(note || null, "Closed days: note", 100, true) };
    })
    .sort((a, b) => a.start.localeCompare(b.start));
}

async function saveProgram(id: number | null, body: Record<string, unknown>): Promise<number> {
  const p = programValues(body);
  const now = nowSeconds();
  if (id === null) {
    const newId = await nextId("program");
    await putItem({ ...keys.program(newId), id: newId, ...p, createdAt: now, updatedAt: now } satisfies ProgramItem & { pk: string; sk: string });
    return newId;
  }
  const existing = await getItem<ProgramItem>(keys.program(id));
  if (!existing) throw new BadRequest("No such program.");
  try {
    await putItem(
      { ...keys.program(id), id, ...p, createdAt: existing.createdAt, updatedAt: now } satisfies ProgramItem & { pk: string; sk: string },
      { expression: "attribute_exists(pk)" },
    );
  } catch (err) {
    if (isConditionFailure(err)) throw new BadRequest("No such program.");
    throw err;
  }
  return id;
}

async function setupView(env: Env) {
  const [settings, hours, programs] = await Promise.all([loadSettings(env), loadHours(env), loadPrograms(env)]);
  return { settings, hours, programs };
}

/** Handles /api/setup/* routes, or returns null for other paths. */
export async function handleSetup(request: Request, env: Env, pathname: string): Promise<Response | null> {
  if (!pathname.startsWith("/api/setup")) return null;
  return withAccount(request, env, async (account) => {
    const { method } = request;

    // GET /api/setup — settings, hours and programs.
    if (pathname === "/api/setup" && method === "GET") return json(await setupView(env));

    // PUT /api/setup/center — { settings, hours: [{ weekday, start, end }] }
    if (pathname === "/api/setup/center" && method === "PUT") {
      await saveCenter(await readBody(request));
      return json(await setupView(env));
    }

    // The assessment calendar (server/assessmentCalendar.ts). The address is never sent back.
    // GET: its status. PUT { url }: links it after reading it once. DELETE: unlinks it.
    if (pathname === "/api/setup/assessment-calendar") {
      const { timezone } = await loadSettings(env);
      const day = today(timezone);
      if (method === "PUT") await linkCalendar(env, (await readBody(request)).url, day, timezone);
      else if (method === "DELETE") await unlinkCalendar();
      else if (method !== "GET") return json({ error: "Not found" }, 404);
      return json(await calendarStatus(env, day, timezone));
    }

    // GET /api/setup/sling-groups — Sling's locations and positions, for mapping.
    if (pathname === "/api/setup/sling-groups" && method === "GET") {
      const { groups } = await fetchUsersAndGroups(env, account.id);
      const pick = (type: string) =>
        groups.filter((g) => g.type === type && !g.archived).map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
      return json({ locations: pick("location"), positions: pick("position") });
    }

    // POST /api/setup/programs, PUT|DELETE /api/setup/programs/:id
    if (pathname === "/api/setup/programs" && method === "POST") {
      await saveProgram(null, await readBody(request));
      return json(await setupView(env), 201);
    }
    const programId = pathname.match(/^\/api\/setup\/programs\/(\d+)$/)?.[1];
    if (programId && method === "PUT") {
      await saveProgram(Number(programId), await readBody(request));
      return json(await setupView(env));
    }
    // People's first-choice programs drop a deleted one when they're read (loadRoster).
    if (programId && method === "DELETE") {
      await deleteItem(keys.program(Number(programId)));
      return json(await setupView(env));
    }

    return json({ error: "Not found" }, 404);
  });
}
