// Typed reads of Radius data the app needs, and the two writes of the
// Mastery Checks and Attendance tabs (at the end). Radius has no public API:
// these are the requests Radius' own pages make (see "Radius endpoints found
// so far" in docs/PLAN.md). Responses are checked, and anything unexpected
// throws instead of being guessed at.
//
// Radius blocks clients that send many requests quickly (about 30 in a few
// minutes), so callers should make few requests and never fire them in
// parallel.

import type { Env } from "./env";
import { radiusFetch } from "./radius";
import type { Closure } from "./closures";
import { addDays, instantOf, toMinutes } from "./time";

export class RadiusDataError extends Error {}

/** A grade as a number in natural order: Pre K = -1, K = 0, then 1–12. College counts as 12. */
export type Grade = number;

/** A Radius level (a "grade range" in Radius' settings). */
export interface Level {
  id: number;
  name: string;
  firstGrade: Grade;
  lastGrade: Grade;
  inCenterRatio: number;
  onlineRatio: number;
}

export type AppointmentStatus = "Scheduled" | "Attended" | "Drop-In" | "Cancelled" | "Late cancelled" | "No show";

export interface Appointment {
  studentId: number;
  /** Center-local date and start time: 'YYYY-MM-DD', 'HH:MM'. */
  date: string;
  start: string;
  minutes: number;
  status: string;
  online: boolean;
  /** null when Radius gives a grade this app doesn't recognize. */
  grade: Grade | null;
  /** Radius' session type: Standard, HighSchool, Private, Great Foundations, or a membership name. */
  sessionType: string;
  /** The student's name, when Radius sends one. */
  name: string | null;
  /** Center-local date it was booked ('YYYY-MM-DD'), or null when Radius gives none. */
  bookedOn: string | null;
  /**
   * Center-local date it was last changed, or null. For a cancelled appointment, taken as when it
   * was cancelled (Radius gives no cancellation date of its own).
   */
  modifiedOn: string | null;
  /**
   * A scheduled appointment, from today on, for a student who isn't active in
   * Radius: maybe left over from an ended enrollment (Radius doesn't remove a
   * student's future recurring appointments when it ends), maybe not. Still
   * demand unless `ignored`. Set by flagLeftovers() in server/predictionApi.ts;
   * false as read.
   */
  leftover: boolean;
  /** A leftover whose student the director marked to ignore: not demand. Set by flagLeftovers(). */
  ignored: boolean;
}

/**
 * Radius' session type for appointments at a school program ("After School
 * Program"). Those students are taught at the school, never at the center,
 * so their appointments aren't center demand.
 */
const SCHOOL_PROGRAM = /after\s*school\s*program/i;

/**
 * Whether a Radius session type is a private session: one instructor with
 * that one student for the whole session, teaching nobody else.
 */
export const isPrivateSession = (sessionType: string) => /\bprivate\b/i.test(sessionType);

/** Statuses that mean a student needs (or needed) an instructor. */
export const DEMAND_STATUSES = new Set(["Scheduled", "Attended", "Drop-In"]);

// Radius numbers Pre K and K after 12 in its settings.
function radiusSettingGrade(n: number): Grade {
  if (n === 13) return -1;
  if (n === 14) return 0;
  return n;
}

/** Parses an appointment's Grade string ("Pre K", "K", "1"–"12", "College"). */
export function parseGrade(value: string): Grade | null {
  const v = value.trim().toLowerCase();
  if (v === "pre k" || v === "prek" || v === "pre-k") return -1;
  if (v === "k") return 0;
  if (v === "college") return 12;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? n : null;
}

/** The level a grade belongs to, if any. */
export function levelForGrade(levels: Level[], grade: Grade): Level | undefined {
  return levels.find((l) => grade >= l.firstGrade && grade <= l.lastGrade);
}

// "11/30/2026" -> "2026-11-30"
function parseUsDate(value: string): string {
  const m = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) throw new RadiusDataError(`Unexpected date from Radius: ${value}`);
  return `${m[3]}-${m[1]!.padStart(2, "0")}-${m[2]!.padStart(2, "0")}`;
}

// "1:30 PM" -> "13:30"
function parseUsTime(value: string): string {
  const m = value.match(/^(\d{1,2}):(\d{2})\s*([AP]M)$/i);
  if (!m) throw new RadiusDataError(`Unexpected time from Radius: ${value}`);
  let hour = Number(m[1]) % 12;
  if (m[3]!.toUpperCase() === "PM") hour += 12;
  return `${String(hour).padStart(2, "0")}:${m[2]}`;
}

const VERIFICATION_TOKEN = /name="__RequestVerificationToken"[^>]*value="([^"]+)"/i;

/** GETs a Radius page as HTML. */
async function getPage(env: Env, accountId: number, path: string): Promise<string> {
  const response = await radiusFetch(env, accountId, path);
  if (!response.ok) throw new RadiusDataError(`Radius ${path} answered HTTP ${response.status}`);
  return response.text();
}

function verificationToken(html: string): string {
  const token = html.match(VERIFICATION_TOKEN)?.[1];
  if (!token) throw new RadiusDataError("No anti-forgery token on the Radius page");
  return token;
}

/**
 * POSTs a Kendo grid read, which needs the page's anti-forgery token. If
 * Radius answers with something other than JSON (its 500 page, after its
 * session was renewed and the token went stale), gets a new token and tries
 * once more.
 */
async function postGrid<T>(
  env: Env,
  accountId: number,
  path: string,
  fields: Record<string, string>,
  token: string,
  tokenPage: string,
): Promise<{ Data: T[]; Total: number }> {
  for (let attempt = 0; ; attempt++) {
    const body = new URLSearchParams({ __RequestVerificationToken: token, ...fields });
    const response = await radiusFetch(env, accountId, path, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: body.toString(),
    });
    const isJson = (response.headers.get("Content-Type") ?? "").includes("json");
    if (response.ok && isJson) {
      const data = (await response.json()) as { Data?: unknown; Total?: unknown; Errors?: unknown };
      if (!Array.isArray(data.Data) || typeof data.Total !== "number") {
        throw new RadiusDataError(`Unexpected response from Radius ${path}`);
      }
      if (data.Errors) throw new RadiusDataError(`Radius ${path} reported errors: ${JSON.stringify(data.Errors)}`);
      return { Data: data.Data as T[], Total: data.Total };
    }
    if (attempt > 0) throw new RadiusDataError(`Radius ${path} answered HTTP ${response.status}`);
    token = verificationToken(await getPage(env, accountId, tokenPage));
  }
}

interface RawLevel {
  MembershipGradeRangeId: number;
  Name: string;
  StartingGrade: number;
  EndingGrade: number;
  InCenterRatio: number;
  OnlineRatio: number;
}

/**
 * Reads the center's levels and ratios from Center Settings, where Radius
 * embeds them in the page as `radius.utilities.levels.push({...})` calls.
 * Also returns the page's anti-forgery token, so a following POST doesn't
 * need another page load.
 */
export async function fetchLevels(
  env: Env,
  accountId: number,
  centerId: number,
): Promise<{ levels: Level[]; token: string; tokenPage: string }> {
  const tokenPage = `/Membership/CenterSettings/${centerId}`;
  const html = await getPage(env, accountId, tokenPage);
  const levels: Level[] = [];
  for (const m of html.matchAll(/radius\.utilities\.levels\.push\((\{.*?\})\);/g)) {
    const raw = JSON.parse(m[1]!) as RawLevel;
    if (typeof raw.InCenterRatio !== "number" || typeof raw.StartingGrade !== "number") {
      throw new RadiusDataError("Unexpected level in Radius' Center Settings");
    }
    levels.push({
      id: raw.MembershipGradeRangeId,
      name: raw.Name,
      firstGrade: radiusSettingGrade(raw.StartingGrade),
      lastGrade: radiusSettingGrade(raw.EndingGrade),
      inCenterRatio: raw.InCenterRatio,
      onlineRatio: raw.OnlineRatio,
    });
  }
  if (levels.length === 0) throw new RadiusDataError("No levels found in Radius' Center Settings");
  levels.sort((a, b) => a.firstGrade - b.firstGrade);
  return { levels, token: verificationToken(html), tokenPage };
}

interface RawAppointment {
  StudentId: number;
  AppointmentDateString: string;
  AppointmentTimeString: string;
  SessionDuration: string;
  SessionStatus: string;
  DeliveryMethod: string;
  Grade: string | null;
  SessionType: string;
  /** Center-local, like AppointmentDateString. */
  BookedOnDateString?: string | null;
  LastModifiedString?: string | null;
}

/** A US date ('11/30/2026') as 'YYYY-MM-DD', or null when missing or unreadable. */
const optionalUsDate = (value: string | null | undefined) => (value && /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(value.trim()) ? parseUsDate(value.trim()) : null);

/**
 * Radius ignores `page` here and always answers with the first page, so a
 * range is read in one request this large (decided 2026-12-04: with 1000, a
 * history of about 4,000 appointments came back as the first 1,000 four
 * times). A week is about 150 appointments, a year about 6,000.
 */
const PAGE_SIZE = 50_000;

async function appointmentRows(
  env: Env,
  accountId: number,
  range: { start: string; end: string },
  auth: { token: string; tokenPage: string },
) {
  const { Data, Total } = await postGrid<RawAppointment>(
    env,
    accountId,
    "/AppointmentManagement/GetAppointments",
    {
      sort: "",
      page: "1",
      pageSize: String(PAGE_SIZE),
      group: "",
      filter: "",
      startDate: range.start,
      endDate: range.end,
      appointmentDateType: "0", // by appointment date
      isSearchAction: "true",
    },
    auth.token,
    auth.tokenPage,
  );
  if (Data.length < Total) throw new RadiusDataError(`Radius sent ${Data.length} of ${Total} appointments for ${range.start} – ${range.end}`);
  return Data;
}

/** Booked starts for deck updates, including school sessions excluded from center demand. */
export async function fetchScheduledStarts(
  env: Env,
  accountId: number,
  range: { start: string; end: string },
  auth: { token: string; tokenPage: string },
) {
  const rows = await appointmentRows(env, accountId, range, auth);
  return rows.filter((r) => r.SessionStatus === "Scheduled").map((r) => ({
    studentId: r.StudentId,
    at: `${parseUsDate(r.AppointmentDateString)}T${parseUsTime(r.AppointmentTimeString)}`,
  }));
}

/**
 * Reads appointments from Appointment Management for a range of dates
 * (inclusive, 'YYYY-MM-DD'), all statuses, in one request. Drop-ins of
 * students with a school partnership are left out: Radius records a program
 * student's check-in at their school program as a center drop-in, under their
 * usual session type. Their booked appointments still count.
 */
export async function fetchAppointments(
  env: Env,
  accountId: number,
  centerId: number,
  range: { start: string; end: string },
  auth: { token: string; tokenPage: string },
): Promise<Appointment[]> {
  const Data = await appointmentRows(env, accountId, range, auth);
  const out: Appointment[] = [];
  for (const raw of Data) {
    if (typeof raw.SessionType === "string" && SCHOOL_PROGRAM.test(raw.SessionType)) continue;
    const minutes = Number(raw.SessionDuration);
    if (typeof raw.StudentId !== "number" || !Number.isFinite(minutes)) {
      throw new RadiusDataError("Unexpected appointment from Radius");
    }
    out.push({
      studentId: raw.StudentId,
      date: parseUsDate(raw.AppointmentDateString),
      start: parseUsTime(raw.AppointmentTimeString),
      minutes,
      status: raw.SessionStatus,
      online: raw.DeliveryMethod !== "In-Center",
      grade: raw.Grade == null ? null : parseGrade(raw.Grade),
      sessionType: raw.SessionType,
      name: studentName(raw as unknown as Row),
      bookedOn: optionalUsDate(raw.BookedOnDateString),
      modifiedOn: optionalUsDate(raw.LastModifiedString),
      leftover: false,
      ignored: false,
    });
  }
  const merged = mergeNoShowDropIns(out);
  const dropInDates = merged.filter((a) => a.status === "Drop-In").map((a) => a.date).sort();
  if (dropInDates.length === 0) return merged;
  const program = await fetchPartnershipStudents(env, accountId, centerId, { start: dropInDates[0]!, end: dropInDates.at(-1)! }, auth);
  return merged.filter((a) => !(a.status === "Drop-In" && program.has(a.studentId)));
}

/**
 * Radius sometimes records a kept appointment as a "No show" plus a "Drop-In"
 * for the same student on the same day (the no-show marked before the student
 * came in late, say). Each such pair is one attended session: the no-show
 * becomes "Attended", keeping its booking's time and length, and the drop-in
 * is dropped. Several on one day pair up in order of start time.
 */
function mergeNoShowDropIns(appointments: Appointment[]): Appointment[] {
  const byStart = (a: Appointment, b: Appointment) => a.start.localeCompare(b.start);
  const noShows = new Map<string, Appointment[]>();
  for (const a of appointments) {
    if (a.status !== "No show") continue;
    const key = `${a.studentId}|${a.date}`;
    noShows.set(key, [...(noShows.get(key) ?? []), a]);
  }
  if (noShows.size === 0) return appointments;
  for (const list of noShows.values()) list.sort(byStart);

  const attended = new Set<Appointment>();
  const merged = new Set<Appointment>();
  for (const d of appointments.filter((a) => a.status === "Drop-In").sort(byStart)) {
    const n = noShows.get(`${d.studentId}|${d.date}`)?.shift();
    if (!n) continue;
    attended.add(n);
    merged.add(d);
  }
  return appointments.filter((a) => !merged.has(a)).map((a) => (attended.has(a) ? { ...a, status: "Attended" } : a));
}

// ---------------------------------------------------------------------------
// Visit history and sessions left (feature 5, predicted attendance).
//
// The Attendance Report and the attendance list weren't captured field by
// field, so their rows are read by trying the likely field names, and a row
// without the fields prediction needs throws with the names it did have.

/** One sign-in at the center or online, from the Student Attendance Report. */
export interface Visit {
  studentId: number;
  name: string | null;
  /** Center-local date and arrival time: 'YYYY-MM-DD', 'HH:MM'. */
  date: string;
  arrival: string;
  /** Null when the visit has no departure yet (or no length). */
  minutes: number | null;
  /** Some open visits report elapsed minutes before a departure is recorded. */
  awaitingDeparture?: boolean;
  online: boolean;
}

/** An active student's sessions left on their main enrollment, from the attendance list. */
export interface StudentSessions {
  studentId: number;
  name: string | null;
  /** The main enrollment, such as "Monthly Sessions" or "Sessions Package". */
  enrollment: string | null;
  /** Sessions left, or null when the enrollment has no count. */
  remaining: number | null;
}

type Row = Record<string, unknown>;

function field(row: Row, names: string[]): unknown {
  for (const n of names) if (row[n] !== undefined && row[n] !== null && row[n] !== "") return row[n];
  return undefined;
}

function missing(what: string, row: Row): RadiusDataError {
  return new RadiusDataError(`Radius' ${what} has no field the app recognizes. Fields received: ${Object.keys(row).join(", ")}`);
}

/** The center-local date and time of an instant, in `timeZone`. */
function localParts(ms: number, timeZone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

/**
 * Reads a date, a time or both from one of Radius' formats: `/Date(ms)/`,
 * `11/20/2026`, `11/20/2026 3:45:00 PM`, `3:45 PM`, or ISO (`2026-11-20T15:45:00`).
 */
export function parseRadiusDateTime(value: unknown, timeZone: string, dateField = false): { date: string | null; time: string | null } {
  if (typeof value !== "string") return { date: null, time: null };
  const v = value.trim();
  const ms = v.match(/^\/Date\((-?\d+)([+-]\d{4})?\)\/$/);
  if (ms) {
    const n = Number(ms[1]);
    // A date field comes as midnight UTC: that's the calendar day itself,
    // which the center's time zone would move to the evening before.
    if (dateField && n % 86_400_000 === 0 && !ms[2]) return { date: new Date(n).toISOString().slice(0, 10), time: null };
    return localParts(n, timeZone);
  }
  const iso = v.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (iso) return { date: iso[1]!, time: iso[2] ? `${iso[2]}:${iso[3]}` : null };
  const us = v.match(/^(\d{1,2}\/\d{1,2}\/\d{4})(?:\s+(\d{1,2}:\d{2})(?::\d{2})?\s*([AP]M))?$/i);
  if (us) return { date: parseUsDate(us[1]!), time: us[2] ? parseUsTime(`${us[2]} ${us[3]}`) : null };
  const time = v.match(/^(\d{1,2}:\d{2})(?::\d{2})?\s*([AP]M)$/i);
  if (time) return { date: null, time: parseUsTime(`${time[1]} ${time[2]}`) };
  const time24 = v.match(/^(\d{2}):(\d{2})(?::\d{2})?$/);
  if (time24) return { date: null, time: `${time24[1]}:${time24[2]}` };
  return { date: null, time: null };
}

function studentName(row: Row): string | null {
  const whole = field(row, ["StudentName", "StudentFullName", "FullName", "Student", "Name"]);
  if (typeof whole === "string") return whole.trim();
  const first = field(row, ["StudentFirstName", "FirstName"]);
  const last = field(row, ["StudentLastName", "LastName"]);
  const name = [first, last].filter((p) => typeof p === "string").join(" ").trim();
  return name || null;
}

function studentIdOf(row: Row): number | null {
  const id = Number(field(row, ["StudentId", "StudentID", "studentId", "StudentKey"]));
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** "MM/dd/yyyy 12:00:00 AM", the format the Attendance Report's filters use. */
const reportDate = (date: string) => `${date.slice(5, 7)}/${date.slice(8, 10)}/${date.slice(0, 4)} 12:00:00 AM`;

/**
 * Reads every row of the Student Attendance Report for a range of dates,
 * page by page. Its end date may or may not be inclusive in Radius, so a day
 * more is asked for: callers filter rows by date if it matters.
 * `schoolPartnership`: "0" students without a school partnership, "1" with one, "2" all.
 */
async function readAttendanceReport(
  env: Env,
  accountId: number,
  centerId: number,
  range: { start: string; end: string },
  auth: { token: string; tokenPage: string },
  schoolPartnership: "0" | "1" | "2",
): Promise<Row[]> {
  const out: Row[] = [];
  const dayAfter = new Date(range.end + "T00:00:00Z");
  dayAfter.setUTCDate(dayAfter.getUTCDate() + 1);
  for (let page = 1; ; page++) {
    const { Data, Total } = await postGrid<Row>(
      env,
      accountId,
      "/StudentAttendanceReport/StudentAttendanceReport_Read",
      {
        sort: "",
        page: String(page),
        pageSize: String(5000),
        group: "",
        filter: "",
        start: reportDate(range.start),
        end: reportDate(dayAfter.toISOString().slice(0, 10)),
        centerId: String(centerId),
        schoolPartnership, // 0 = no school partnership, 1 = has one, 2 = all
        membershipTypeList: "",
        selectStudent: "",
        delivery: "",
        ctrIds: "",
      },
      auth.token,
      auth.tokenPage,
    );
    out.push(...Data);
    if (out.length >= Total || Data.length === 0) return out;
  }
}

/**
 * The students with a school partnership who signed in during a range of
 * dates: program students, whose check-ins at their school program Radius
 * records as center drop-ins.
 */
export async function fetchPartnershipStudents(
  env: Env,
  accountId: number,
  centerId: number,
  range: { start: string; end: string },
  auth: { token: string; tokenPage: string },
): Promise<Set<number>> {
  const rows = await readAttendanceReport(env, accountId, centerId, range, auth, "1");
  const ids = new Set<number>();
  for (const row of rows) {
    const id = studentIdOf(row);
    if (id === null) throw missing("attendance report (student ID)", row);
    ids.add(id);
  }
  return ids;
}

/**
 * Reads visits from the Student Attendance Report for a range of dates
 * (inclusive, 'YYYY-MM-DD'), of students without a school partnership unless
 * told otherwise: program sessions happen at the school, not the center.
 */
export async function fetchVisits(
  env: Env,
  accountId: number,
  centerId: number,
  range: { start: string; end: string },
  auth: { token: string; tokenPage: string },
  timeZone: string,
  schoolPartnership: "0" | "2" = "0",
): Promise<Visit[]> {
  const out: Visit[] = [];
  for (const row of await readAttendanceReport(env, accountId, centerId, range, auth, schoolPartnership)) {
    const studentId = studentIdOf(row);
    if (studentId === null) throw missing("attendance report (student ID)", row);
    const arrivalRaw = parseRadiusDateTime(field(row, ["ArrivalTime", "ArrivalDateTime", "Arrival", "ArrivalTimeString", "CheckInTime", "TimeIn"]), timeZone);
    const dateRaw = parseRadiusDateTime(field(row, ["AttendanceDate", "AttendanceDateString", "Date", "DateString", "VisitDate", "CheckInDate"]), timeZone, true);
    const date = dateRaw.date ?? arrivalRaw.date;
    const arrival = arrivalRaw.time;
    if (!date) throw missing("attendance report (date)", row);
    if (!arrival) throw missing("attendance report (arrival time)", row);
    const departureFields = ["DepartureTime", "DepartureDateTime", "Departure", "DepartureTimeString", "CheckOutTime", "TimeOut"];
    const departureValue = field(row, departureFields);
    let minutes: number | null = Number(field(row, ["DurationInMinutes", "Duration", "Minutes"]));
    if (!Number.isFinite(minutes) || minutes <= 0) {
      const departure = parseRadiusDateTime(departureValue, timeZone).time;
      const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
      minutes = departure && toMin(departure) > toMin(arrival) ? toMin(departure) - toMin(arrival) : null;
    }
    const delivery = String(field(row, ["DeliveryText", "Delivery", "DeliveryMethod"]) ?? "");
    if (date < range.start || date > range.end) continue;
    out.push({
      studentId,
      name: studentName(row),
      date,
      arrival,
      minutes,
      awaitingDeparture: departureValue === undefined && departureFields.some((key) => key in row),
      online: /@home|online|hybrid/i.test(delivery),
    });
  }
  return out;
}

/**
 * Reads every active student's sessions left from the attendance list
 * (`/Attendance/StudentAttendances_Read`), a GET.
 */
export async function fetchStudentSessions(env: Env, accountId: number, centerId: number): Promise<StudentSessions[]> {
  const path = `/Attendance/StudentAttendances_Read?centerId=${centerId}`;
  const response = await radiusFetch(env, accountId, path, { headers: { "X-Requested-With": "XMLHttpRequest" } });
  const isJson = (response.headers.get("Content-Type") ?? "").includes("json");
  if (!response.ok || !isJson) throw new RadiusDataError(`Radius ${path} answered HTTP ${response.status}`);
  const data = (await response.json()) as unknown;
  const rows = Array.isArray(data) ? data : (data as { Data?: unknown })?.Data;
  if (!Array.isArray(rows)) throw new RadiusDataError("Unexpected response from Radius' attendance list");
  return (rows as Row[]).map((row) => {
    const studentId = studentIdOf(row);
    if (studentId === null) throw missing("attendance list (student ID)", row);
    const count = field(row, ["PrimaryCount"]);
    const remaining = count === undefined ? null : Number(count);
    const enrollment = field(row, ["PrimaryTypeName"]);
    return {
      studentId,
      name: studentName(row),
      enrollment: typeof enrollment === "string" ? enrollment : null,
      remaining: remaining !== null && Number.isFinite(remaining) ? remaining : null,
    };
  });
}

interface RawBlockedPeriod {
  BlockedDates: string;
  BlockedHourRange: string;
}

/**
 * The center's blocked periods from Center Availability's "Blocked dates"
 * (`/CenterAvailability/GetBlockedDates`, a GET), one closure per date, for
 * dates within `range` (inclusive). A row's date is one day ("12/24/2026")
 * or, for a range blocked at once, its first and last day; its hours are
 * "Whole day" or "3:00 PM – 4:00 PM". Radius lists the blocks still to come.
 */
export async function fetchClosures(env: Env, accountId: number, centerId: number, range: { start: string; end: string }): Promise<Closure[]> {
  const path = `/CenterAvailability/GetBlockedDates?centerId=${centerId}&isVirtual=false&page=1&pageSize=1000`;
  const response = await radiusFetch(env, accountId, path, { headers: { "X-Requested-With": "XMLHttpRequest" } });
  const isJson = (response.headers.get("Content-Type") ?? "").includes("json");
  if (!response.ok || !isJson) throw new RadiusDataError(`Radius ${path} answered HTTP ${response.status}`);
  const data = (await response.json()) as { Data?: unknown };
  if (!Array.isArray(data.Data)) throw new RadiusDataError("Unexpected response from Radius' blocked dates");
  const out: Closure[] = [];
  for (const raw of data.Data as RawBlockedPeriod[]) {
    const days = [...String(raw.BlockedDates ?? "").matchAll(/\d{1,2}\/\d{1,2}\/\d{4}/g)].map((m) => parseUsDate(m[0]));
    if (days.length === 0) throw new RadiusDataError(`Unexpected blocked date from Radius: ${raw.BlockedDates}`);
    const hours = String(raw.BlockedHourRange ?? "").trim();
    let start: string | null = null;
    let end: string | null = null;
    if (!/whole\s*day|all\s*day|entire\s*day/i.test(hours)) {
      const times = [...hours.matchAll(/\d{1,2}:\d{2}\s*[AP]M/gi)].map((m) => parseUsTime(m[0]));
      if (times.length !== 2) throw new RadiusDataError(`Unexpected blocked hours from Radius: ${hours}`);
      [start, end] = times as [string, string];
      if (end === "00:00") end = "24:00"; // to midnight
      if (start >= end) throw new RadiusDataError(`Unexpected blocked hours from Radius: ${hours}`);
    }
    // Two dates are a range; more are listed one by one.
    const dates: string[] = [];
    if (days.length === 2) for (let d = days[0]!; d <= days[1]!; d = addDays(d, 1)) dates.push(d);
    else dates.push(...days);
    for (const date of dates) if (date >= range.start && date <= range.end) out.push({ date, start, end });
  }
  return out;
}

/**
 * Every student's Radius account (the family: siblings share one), from the
 * Student Report (`/StudentReport/StudentReport_Read`), active and inactive
 * students alike. One request.
 */
export async function fetchStudentAccounts(
  env: Env,
  accountId: number,
  centerId: number,
  auth: { token: string; tokenPage: string },
): Promise<Map<number, number>> {
  const { Data, Total } = await postGrid<Row>(
    env,
    accountId,
    "/StudentReport/StudentReport_Read",
    { sort: "", page: "1", pageSize: "10000", group: "", filter: "", centerId: String(centerId) },
    auth.token,
    auth.tokenPage,
  );
  if (Data.length < Total) throw new RadiusDataError(`Radius sent ${Data.length} of ${Total} students in the Student Report`);
  const out = new Map<number, number>();
  for (const row of Data) {
    const studentId = studentIdOf(row);
    if (studentId === null) throw missing("Student Report (student ID)", row);
    const account = Number(field(row, ["AccountId"]));
    if (Number.isInteger(account) && account > 0) out.set(studentId, account);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Deck updates (server/deckUpdates.ts).

/** "Finalized on 12/09/2026\n 3:48 PM" (or any text with a US date and time) as 'YYYY-MM-DDTHH:MM', or null. */
function usDateTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const m = value.match(/(\d{1,2}\/\d{1,2}\/\d{4})\s+(\d{1,2}:\d{2})\s*([AP]M)/i);
  return m ? `${parseUsDate(m[1]!)}T${parseUsTime(`${m[2]} ${m[3]}`)}` : null;
}

/** A `/Date(ms)/` instant as center-local 'YYYY-MM-DDTHH:MM', or null. */
function instant(value: unknown, timeZone: string): string | null {
  const ms = typeof value === "string" ? value.match(/^\/Date\((-?\d+)\)\/$/)?.[1] : undefined;
  if (!ms) return null;
  const { date, time } = localParts(Number(ms), timeZone);
  return `${date}T${time}`;
}

/** A page's anti-forgery token, for the grid reads below. */
export async function fetchToken(env: Env, accountId: number, centerId: number): Promise<{ token: string; tokenPage: string }> {
  const tokenPage = `/Membership/CenterSettings/${centerId}`;
  return { token: verificationToken(await getPage(env, accountId, tokenPage)), tokenPage };
}

/** A Digital Workout Plan entry with "Needs Primary (or Secondary) Deck update" ticked. */
export interface DeckUpdateRequest {
  entryId: number;
  studentId: number;
  name: string | null;
  /** The session's date, center-local. */
  date: string;
  /**
   * When the request was made, center-local 'YYYY-MM-DDTHH:MM': when the
   * session ended (the student signed out), else when the entry was
   * finalized, else when the session started, else the end of its day. A deck
   * made after the session ends answers it, even before the entry is
   * finalized (seen 2026-12-15: a deck made at 5:43 PM, the entry finalized
   * at 5:44 PM, for a session that ended at 4:16 PM); one made during the
   * session doesn't.
   */
  at: string;
  primary: boolean;
  secondary: boolean;
  /** Whether the entry is finalized: until then its boxes may not be filled in yet. */
  finalized: boolean;
}

/**
 * DWP entries for a range of session dates (inclusive), from the Digital
 * Workout Plan report (`/DigitalWorkoutPlan/ReportData_Read`): with
 * `onlyDeckUpdates`, those flagged as needing a deck update
 * (`NeedsDeckUpd=true`, a few a day); otherwise all of them (about 17 a day,
 * some 6 KB each).
 */
export async function fetchDwpEntries(
  env: Env,
  accountId: number,
  centerId: number,
  range: { start: string; end: string },
  auth: { token: string; tokenPage: string },
  onlyDeckUpdates: boolean,
): Promise<DeckUpdateRequest[]> {
  const usDate = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)} 00:00:00`;
  const rows: Row[] = [];
  for (let page = 1; ; page++) {
    const { Data, Total } = await postGrid<Row>(
      env,
      accountId,
      "/DigitalWorkoutPlan/ReportData_Read",
      {
        sort: "",
        page: String(page),
        pageSize: "1000",
        group: "",
        filter: "",
        FromDate: usDate(range.start),
        ToDate: usDate(addDays(range.end, 1)),
        CenterIds: String(centerId),
        VirtualCenterIds: "",
        Delivery: "",
        StudentId: "",
        InstructorId: "",
        HadSchoolWork: "false",
        WorkedOnAssessment: "false",
        MasteredCheck: "false",
        ReceivedStars: "false",
        HadSessionNotes: "false",
        CompletedCheck: "false",
        RedeemedCards: "false",
        NeedsDeckUpd: String(onlyDeckUpdates),
        NotesToCenterDirector: "false",
        AttendanceStatus: "",
        FinalizedStatus: "",
      },
      auth.token,
      auth.tokenPage,
    );
    rows.push(...Data);
    if (rows.length >= Total || Data.length === 0) break;
  }
  const out: DeckUpdateRequest[] = [];
  for (const row of rows) {
    const primary = row.Deck1NeedsUpdate === true;
    const secondary = row.Deck2NeedsUpdate === true;
    if (onlyDeckUpdates && !primary && !secondary) continue;
    const studentId = studentIdOf(row);
    const entryId = Number(row.EntryId);
    const date = optionalUsDate(String(row.AttendanceDateStr ?? ""));
    if (studentId === null || !Number.isInteger(entryId) || !date) throw missing("Digital Workout Plan report", row);
    if (date < range.start || date > range.end) continue;
    const timeOf = (v: unknown) => usDateTime(`${row.AttendanceDateStr} ${v ?? ""}`);
    const at = timeOf(row.SessionEndTimeExport) ?? usDateTime(row.FinalizedDateString) ?? timeOf(row.SessionStartTimeExport) ?? `${date}T23:59`;
    const finalized = /finalized on/i.test(String(row.FinalizedDateString ?? ""));
    out.push({ entryId, studentId, name: studentName(row), date, at, primary, secondary, finalized });
  }
  return out;
}

/**
 * The dates assessments were added for a student (`StuAssessCreatedDateString`),
 * taken or not, from the Assessments list on their Student page
 * (`/Student/AssessmentList_Read/<id>`). Radius gives a date, no time. One
 * request per student: the Assessment Report lists only assessments taken,
 * by the date taken, and the Student Report's `LastAssessment` is the latest
 * taken too.
 */
export async function fetchAssessmentsAdded(
  env: Env,
  accountId: number,
  studentId: number,
  auth: { token: string; tokenPage: string },
): Promise<string[]> {
  const { Data } = await postGrid<Row>(
    env,
    accountId,
    `/Student/AssessmentList_Read/${studentId}`,
    { sort: "", page: "1", pageSize: "1000", group: "", filter: "" },
    auth.token,
    auth.tokenPage,
  );
  const out: string[] = [];
  for (const row of Data) {
    const date = optionalUsDate(String(row.StuAssessCreatedDateString ?? ""));
    if (date) out.push(date);
  }
  return out;
}

/**
 * When each student's learning plan last changed ('YYYY-MM-DDTHH:MM',
 * center-local), from the Student Report's `LastLPUpdate`. Making a deck
 * changes it (checked 2026-12-17: three students' last decks matched it to
 * the second), but so do other changes to the plan, so a student whose
 * plan hasn't changed since a time has no deck since then, and one whose
 * plan has may or may not.
 */
export async function fetchLastPlanUpdates(
  env: Env,
  accountId: number,
  centerId: number,
  auth: { token: string; tokenPage: string },
  timeZone: string,
): Promise<Map<number, string>> {
  const { Data, Total } = await postGrid<Row>(
    env,
    accountId,
    "/StudentReport/StudentReport_Read",
    { sort: "", page: "1", pageSize: "10000", group: "", filter: "", centerId: String(centerId) },
    auth.token,
    auth.tokenPage,
  );
  if (Data.length < Total) throw new RadiusDataError(`Radius sent ${Data.length} of ${Total} students in the Student Report`);
  const out = new Map<number, string>();
  for (const row of Data) {
    const studentId = studentIdOf(row);
    if (studentId === null) throw missing("Student Report (student ID)", row);
    const at = instant(row.LastLPUpdate, timeZone);
    if (at) out.set(studentId, at);
  }
  return out;
}

/** Each student's school, by name, from the School Report (`/SchoolReport/SchoolReport_Read`). */
export async function fetchStudentSchools(
  env: Env,
  accountId: number,
  centerId: number,
  auth: { token: string; tokenPage: string },
): Promise<Map<number, string>> {
  const { Data, Total } = await postGrid<Row>(
    env,
    accountId,
    "/SchoolReport/SchoolReport_Read",
    { sort: "", page: "1", pageSize: "10000", group: "", filter: "", schoolID: "", centerId: String(centerId), enrollmentOption: "", ctrIds: "" },
    auth.token,
    auth.tokenPage,
  );
  if (Data.length < Total) throw new RadiusDataError(`Radius sent ${Data.length} of ${Total} rows of the School Report`);
  const out = new Map<number, string>();
  for (const row of Data) {
    const studentId = studentIdOf(row);
    const school = typeof row.SchoolName === "string" ? row.SchoolName.trim() : "";
    if (studentId !== null && school) out.set(studentId, school);
  }
  return out;
}

/**
 * When each of a student's decks was made ('YYYY-MM-DDTHH:MM', center-local),
 * from the Decks list on their Student page (`/LearningPlan/LearningPlanDeck_Read`).
 * One request per student.
 */
export async function fetchDeckTimes(
  env: Env,
  accountId: number,
  studentId: number,
  auth: { token: string; tokenPage: string },
  timeZone: string,
): Promise<string[]> {
  const { Data } = await postGrid<Row>(
    env,
    accountId,
    `/LearningPlan/LearningPlanDeck_Read?Parent=3&ParentId=${studentId}`,
    { sort: "", page: "1", pageSize: "1000", group: "", filter: "" },
    auth.token,
    auth.tokenPage,
  );
  return Data.map((row) => {
    const at = instant(row.CreatedDate, timeZone);
    if (!at) throw missing("Decks list (created date)", row);
    return at;
  });
}

// ---------------------------------------------------------------------------
// Mastery checks and attendance (server/paperCheck.ts).

/**
 * Every student of the center, active or not, from the Student Report
 * (`/StudentReport/StudentReport_Read`). It doesn't say reliably who is
 * active: fetchStudentSessions() lists those.
 */
export async function fetchAllStudents(
  env: Env,
  accountId: number,
  centerId: number,
  auth: { token: string; tokenPage: string },
): Promise<{ studentId: number; name: string }[]> {
  const { Data, Total } = await postGrid<Row>(
    env,
    accountId,
    "/StudentReport/StudentReport_Read",
    { sort: "", page: "1", pageSize: "10000", group: "", filter: "", centerId: String(centerId) },
    auth.token,
    auth.tokenPage,
  );
  if (Data.length < Total) throw new RadiusDataError(`Radius sent ${Data.length} of ${Total} students in the Student Report`);
  return Data.flatMap((row) => {
    const studentId = studentIdOf(row);
    if (studentId === null) throw missing("Student Report (student ID)", row);
    const name = studentName(row);
    return name ? [{ studentId, name }] : [];
  });
}

/** A PK in one of a student's learning plans. */
export interface PlanItem {
  assignmentId: number;
  /** "PK-3052-00". */
  code: string;
  title: string;
  plan: string;
  /** Whether its learning plan is active. */
  active: boolean;
  /** 'YYYY-MM-DD', or null while it isn't completed. */
  completedOn: string | null;
  mastered: boolean;
  /** Whether Radius lets it be marked as mastered. */
  canMaster: boolean;
}

/**
 * The PKs in all of a student's learning plans, active or not
 * (`/LearningPlan/Assignments_ReadV2`), without deleted items and those Radius
 * calls unmastered, which it no longer lets anyone change.
 */
export async function fetchPlanItems(
  env: Env,
  accountId: number,
  studentId: number,
  auth: { token: string; tokenPage: string },
): Promise<PlanItem[]> {
  const { Data, Total } = await postGrid<Row>(
    env,
    accountId,
    "/LearningPlan/Assignments_ReadV2",
    {
      sort: "", group: "", filter: "",
      studentid: String(studentId), lpid: "", showinactive: "true", ShowPrinted: "true",
      visibilityFilter: "", typeOption: "", Start: "", End: "", centerId: "", ctrIds: "",
    },
    auth.token,
    auth.tokenPage,
  );
  if (Data.length < Total) throw new RadiusDataError(`Radius sent ${Data.length} of ${Total} learning plan items`);
  return Data.flatMap((row): PlanItem[] => {
    const assignmentId = Number(row.AssignmentId);
    if (!Number.isInteger(assignmentId) || assignmentId <= 0 || studentIdOf(row) !== studentId) throw missing("learning plan (assignment or student ID)", row);
    if (row.Deleted === true || row.Unmastered === true || typeof row.Barcode !== "string" || !row.Barcode.trim()) return [];
    const code = row.Barcode.trim();
    const description = typeof row.Description === "string" ? row.Description.trim() : "";
    const completed = typeof row.Date_CompletedString === "string" ? row.Date_CompletedString.trim() : "";
    return [{
      assignmentId,
      code,
      title: description.startsWith(code) ? description.slice(code.length).trim() : description,
      plan: typeof row.LpName === "string" ? row.LpName : "",
      active: row.Active === true,
      completedOn: completed ? parseUsDate(completed) : null,
      mastered: row.IsMastered === true,
      canMaster: row.MasteryEligible === true,
    }];
  });
}

/**
 * POSTs JSON the way Radius' pages do, with the anti-forgery token as a header.
 * Never tried again on a failure: some of these change records, and Radius may
 * have done it before failing. (radiusFetch() repeats a request only when Radius
 * sent it to the login page, so it wasn't done.)
 */
async function postJson(env: Env, accountId: number, path: string, body: unknown, token: string): Promise<unknown> {
  const response = await radiusFetch(env, accountId, path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Requested-With": "XMLHttpRequest",
      __RequestVerificationToken: token,
    },
    body: JSON.stringify(body),
  });
  const isJson = (response.headers.get("Content-Type") ?? "").includes("json");
  if (!response.ok || !isJson) throw new RadiusDataError(`Radius ${path} answered HTTP ${response.status}`);
  return response.json();
}

/** Changes Radius: marks a learning plan item as mastered, as ticking its Mastered box does. */
export async function markMastered(env: Env, accountId: number, studentId: number, assignmentId: number, token: string): Promise<void> {
  const answer = (await postJson(
    env,
    accountId,
    "/LearningPlan/MasterAssignment",
    // uid is the page's own row ID, only sent back.
    { assignmentId, masterCheck: true, uid: crypto.randomUUID(), studentId },
    token,
  )) as { Message?: unknown; IsMastered?: unknown } | null;
  if (answer?.Message !== "OK" || answer.IsMastered !== true) {
    throw new RadiusDataError(`Radius didn't mark it as mastered${typeof answer?.Message === "string" && answer.Message !== "OK" ? `: ${answer.Message}` : "."}`);
  }
}

/** One line of a student's attendance list: a visit, or a booking they missed or cancelled. */
export interface AttendanceEntry {
  /** Null when there was no visit. */
  id: number | null;
  /** Center-local 'YYYY-MM-DD' and 'HH:MM'. */
  date: string;
  arrival: string | null;
  departure: string | null;
  minutes: number | null;
  /** Attended, Drop-In, No show, Cancelled… */
  status: string;
  delivery: string;
  enrollment: string | null;
  /** The booked time, as Radius writes it: "2:00 PM - 3:00 PM". */
  booked: string | null;
}

/**
 * A page of a student's attendance, newest first, from the Student page's
 * Attendance list (`/Attendance/Attendances_Read`). Pages start at 1.
 */
export async function fetchAttendanceHistory(
  env: Env,
  accountId: number,
  studentId: number,
  page: { number: number; size: number },
  auth: { token: string; tokenPage: string },
): Promise<{ entries: AttendanceEntry[]; total: number }> {
  const { Data, Total } = await postGrid<Row>(
    env,
    accountId,
    `/Attendance/Attendances_Read?StudentId=${studentId}`,
    // Not ArrivalTime: missed bookings have none.
    { sort: "AttendanceDate-desc", page: String(page.number), pageSize: String(page.size), group: "", filter: "" },
    auth.token,
    auth.tokenPage,
  );
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
  const entries = Data.map((row): AttendanceEntry => {
    const date = text(row.AttendanceDateString);
    if (!date || studentIdOf(row) !== studentId) throw missing("attendance list (date or student ID)", row);
    const arrival = text(row.ArrivalTimeString);
    const departure = text(row.DepartureTimeString);
    return {
      id: Number(row.AttendanceID) || null,
      date: parseUsDate(date),
      arrival: arrival && parseUsTime(arrival),
      departure: departure && parseUsTime(departure),
      minutes: typeof row.Duration === "number" ? Math.round(row.Duration) : null,
      status: text(row.Status) ?? "",
      delivery: text(row.Delivery) ?? "In-Center",
      enrollment: text(row.EnrollmentDescription),
      booked: text(row.ScheduleTime),
    };
  });
  return { entries, total: Total };
}

/** An enrollment an attendance can go on. */
export interface EligibleEnrollment {
  id: number;
  /** With its dates: "Monthly Sessions (9/1/2026-Recurring)". */
  name: string;
  type: number;
}

/** The enrollments Radius offers when adding an attendance for a student. */
export async function fetchEligibleEnrollments(env: Env, accountId: number, studentId: number): Promise<EligibleEnrollment[]> {
  const path = `/Attendance/GetEligibleEnrollments?studentId=${studentId}`;
  const response = await radiusFetch(env, accountId, path, { headers: { "X-Requested-With": "XMLHttpRequest" } });
  const isJson = (response.headers.get("Content-Type") ?? "").includes("json");
  if (!response.ok || !isJson) throw new RadiusDataError(`Radius ${path} answered HTTP ${response.status}`);
  const data = (await response.json()) as unknown;
  if (!Array.isArray(data)) throw new RadiusDataError("Unexpected response from Radius' eligible enrollments");
  return (data as Row[]).map((row) => {
    const id = Number(row.EnrollmentId);
    const type = Number(row.EnrollmentType);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(type) || typeof row.EnrollmentName !== "string") throw missing("eligible enrollments", row);
    return { id, name: row.EnrollmentName, type };
  });
}

const MONTHLY_SESSIONS = 2;

/**
 * Changes Radius: adds a past attendance, with the same requests in the same
 * order as the Student page's Add Attendance. Returns null when it's added, or
 * why it wasn't, in words for the person. Throws when it can't tell.
 */
export async function addAttendance(
  env: Env,
  accountId: number,
  studentId: number,
  enrollment: EligibleEnrollment,
  session: { date: string; start: string; end: string },
  token: string,
  timeZone: string,
): Promise<string | null> {
  const attendanceDate = instantOf(session.date, "00:00", timeZone).toISOString();
  const question = { enrollmentId: enrollment.id, attendanceDate };

  if (enrollment.type === MONTHLY_SESSIONS) {
    const count = (await postJson(env, accountId, "/Student/CheckSessionCountForMonth", question, token)) as Row | null;
    if (count?.Status !== "Success") throw new RadiusDataError("Radius couldn't check the sessions left that month. Nothing was added.");
    if (count.Message === "ShowMessage") return "The student has no sessions left that month. If it should count as an extra session, add it in Radius.";
    if (count.Message === "ShowError") return "The student has no sessions left that month, and Radius doesn't allow an extra one.";
    if (count.Message !== "Proceed") throw new RadiusDataError("Unexpected answer from Radius about the sessions left that month. Nothing was added.");
  }

  const delivery = (await postJson(env, accountId, "/Enrollment/GetDeliveryMethod", question, token)) as Row | null;
  if (delivery?.Status !== "Success") throw new RadiusDataError("Radius couldn't check the enrollment's delivery method. Nothing was added.");

  let answer: unknown;
  try {
    answer = await postJson(
      env,
      accountId,
      "/Attendance/CreateAttendanceStudentDetails",
      {
        studentId,
        attendanceDate,
        arrivalTime: instantOf(session.date, session.start, timeZone).toISOString(),
        departureTime: instantOf(session.date, session.end, timeZone).toISOString(),
        duration: toMinutes(session.end) - toMinutes(session.start),
        enrollmentId: enrollment.id,
        SupplementalAttendanceId: null,
        // The paper is the center's, so the session was there: 1 is in-center.
        HybridDeliveryOption: delivery.DeliveryMethod === "Hybrid" ? 1 : null,
      },
      token,
    );
  } catch (err) {
    console.error("Adding an attendance failed", err);
    throw new RadiusDataError("Radius didn't confirm the attendance, but may have added it. Look at the student in Radius before trying again.");
  }
  const refusal = Array.isArray(answer) ? (answer[0] as Row | undefined)?.Message : undefined;
  return refusal ? `Radius didn't add it: ${String(refusal)}` : null;
}
