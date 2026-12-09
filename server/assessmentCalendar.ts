// The assessment calendar: the Google Calendar where assessments and
// parent-teacher conferences are booked. The app reads it through its secret
// iCal address, which the director pastes into the Center tab. The address is
// a credential (anyone with it can read every event), so it's stored
// encrypted with RADIUS_CREDENTIAL_KEY and never sent back to the browser.
//
// Each event is an assessment, a conference or something else (eventKind):
// the title says so, or a booking-form event's child is looked up among
// Radius' active students (an active student's is a conference; anyone
// else's, or no match, is an assessment). Any other event is "other", and
// drafts don't staff it. Only the kind and the event's title are kept; the booking's
// phone, email and other fields are never stored.

import ICAL from "ical.js";
import type { Env } from "./env";
import { decryptPassword, encryptPassword, sha256Hex } from "./crypto";
import { deleteItem, getItem, keys, nowSeconds, putItem, queryAll, updateItem } from "./db";
import { BadRequest } from "./http";
import { addDays, fromMinutes } from "./time";

/** "other": on the calendar but neither an assessment nor a conference, so not staffed. */
export type EventKind = "assessment" | "conference" | "other";
export const EVENT_KINDS: EventKind[] = ["assessment", "conference", "other"];
/** The kinds drafts staff. */
export const STAFFED_KINDS: EventKind[] = ["assessment", "conference"];

/** Minutes kept free before and after each event. */
export const EVENT_BUFFER_MINUTES = 15;

/** One occurrence of a calendar event, in center time. */
export interface CalendarEvent {
  uid: string;
  date: string;
  start: string; // 'HH:MM'
  minutes: number;
  title: string;
  description: string;
}

/** The calendar link as stored (keys.assessmentCalendar). */
interface CalendarItem {
  ciphertext: string;
  iv: string;
  linkedAt: number;
  lastReadAt: number | null;
}

/** The additional data the address is encrypted with, so the ciphertext can't be moved to another item. */
const AAD = "assessment-calendar";

const FETCH_TIMEOUT_MS = 15_000;
const MAX_BYTES = 10 * 1024 * 1024;
const CACHE_MS = 5 * 60_000;

/**
 * Only Google Calendar's secret iCal addresses, so the server can't be
 * pointed anywhere else: https://calendar.google.com/calendar/ical/<calendar>/private-<token>/basic.ics
 */
const ICAL_URL = /^https:\/\/calendar\.google\.com\/calendar\/ical\/[^/?#\s]+\/private-[A-Za-z0-9]+\/basic\.ics$/;

export class CalendarError extends Error {}

// --- Reading --------------------------------------------------------------

// The .ics text by address hash, for a few minutes: the Schedule tab and drafts read it on each load.
const cache = new Map<string, { at: number; text: string }>();

async function fetchIcs(url: string): Promise<string> {
  const id = await sha256Hex(url);
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.text;
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { Accept: "text/calendar" } });
  } catch (err) {
    throw new CalendarError(`The assessment calendar couldn't be reached (${err instanceof Error ? err.message : err}).`);
  }
  if (new URL(response.url || url).hostname !== "calendar.google.com") throw new CalendarError("The assessment calendar's address led somewhere other than Google Calendar.");
  if (!response.ok) {
    throw new CalendarError(
      response.status === 404 || response.status === 403
        ? "Google Calendar turned down the assessment calendar's address: it may have been reset. Paste the new secret address on the Center tab."
        : `Google Calendar answered HTTP ${response.status} for the assessment calendar.`,
    );
  }
  if (Number(response.headers.get("Content-Length") ?? 0) > MAX_BYTES) throw new CalendarError("The assessment calendar is too large to read.");
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > MAX_BYTES) throw new CalendarError("The assessment calendar is too large to read.");
  const text = new TextDecoder().decode(buffer);
  if (!text.trimStart().startsWith("BEGIN:VCALENDAR")) throw new CalendarError("The assessment calendar's address didn't return a calendar.");
  cache.set(id, { at: Date.now(), text });
  return text;
}

/** A date and time in center time, from an ICAL.Time. Floating times are taken as center time already. */
function localParts(t: InstanceType<typeof ICAL.Time>, timeZone: string): { date: string; minutes: number } {
  if (!t.zone || t.zone.tzid === "floating") {
    const date = `${String(t.year).padStart(4, "0")}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`;
    return { date, minutes: t.hour * 60 + t.minute };
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(t.toUnixTime() * 1000));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

/** A description as plain text: Google may send HTML (`<br>`, entities). */
export function plainText(description: string): string {
  return description
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

/**
 * The events on dates `range.start` to `range.end` (inclusive), in center
 * time. Repeating events are expanded with their exceptions and deleted
 * dates. All-day and cancelled events are left out. Pure: exported to check
 * on saved samples.
 */
export function parseCalendar(text: string, range: { start: string; end: string }, timeZone: string): CalendarEvent[] {
  let root: InstanceType<typeof ICAL.Component>;
  try {
    root = new ICAL.Component(ICAL.parse(text) as unknown[]);
  } catch (err) {
    throw new CalendarError(`The assessment calendar couldn't be read (${err instanceof Error ? err.message : err}).`);
  }
  for (const tz of root.getAllSubcomponents("vtimezone")) {
    const tzid = tz.getFirstPropertyValue("tzid");
    if (typeof tzid === "string" && !ICAL.TimezoneService.has(tzid)) ICAL.TimezoneService.register(tz);
  }
  const events = root.getAllSubcomponents("vevent").map((v) => new ICAL.Event(v));
  const masters = new Map<string, InstanceType<typeof ICAL.Event>>();
  for (const e of events) if (!e.isRecurrenceException()) masters.set(e.uid, e);
  const orphans: InstanceType<typeof ICAL.Event>[] = [];
  for (const e of events) {
    if (!e.isRecurrenceException()) continue;
    const master = masters.get(e.uid);
    if (master) master.relateException(e);
    else orphans.push(e);
  }

  const out: CalendarEvent[] = [];
  const add = (item: InstanceType<typeof ICAL.Event>, start: InstanceType<typeof ICAL.Time>, end: InstanceType<typeof ICAL.Time>) => {
    if (start.isDate) return; // all day
    if (String(item.component.getFirstPropertyValue("status") ?? "").toUpperCase() === "CANCELLED") return;
    const s = localParts(start, timeZone);
    if (s.date < range.start || s.date > range.end) return;
    const e = localParts(end, timeZone);
    // An event running past midnight is cut at the end of its day.
    const endMinutes = e.date > s.date ? 24 * 60 : e.minutes;
    const minutes = endMinutes - s.minutes;
    if (minutes <= 0) return;
    out.push({
      uid: item.uid,
      date: s.date,
      start: fromMinutes(s.minutes),
      minutes,
      title: (item.summary ?? "").trim(),
      description: plainText(item.description ?? ""),
    });
  };

  // Occurrences are expanded from each event's start, up to the day after the range.
  const stop = ICAL.Time.fromDateString(addDays(range.end, 2));
  for (const master of masters.values()) {
    if (!master.startDate) throw new CalendarError(`An event on the assessment calendar (${master.summary || master.uid}) has no start time.`);
    if (!master.isRecurring()) {
      add(master, master.startDate, master.endDate);
      continue;
    }
    const it = master.iterator();
    for (let n = 0, next = it.next(); next && n < 20_000; n++, next = it.next()) {
      if (next.compare(stop) > 0) break;
      const details = master.getOccurrenceDetails(next);
      add(details.item, details.startDate, details.endDate);
    }
  }
  for (const e of orphans) add(e, e.startDate, e.endDate);
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
}

// --- The stored link --------------------------------------------------------

const loadItem = () => getItem<CalendarItem>(keys.assessmentCalendar());

async function linkedUrl(env: Env, item: CalendarItem): Promise<string> {
  try {
    return await decryptPassword(env.RADIUS_CREDENTIAL_KEY, AAD, item.ciphertext, item.iv);
  } catch {
    throw new CalendarError("The assessment calendar's stored address can't be decrypted (the server's key changed). Paste it again on the Center tab.");
  }
}

/**
 * The calendar's events on `range` (inclusive dates), or null when no calendar
 * is linked. Throws CalendarError when it's linked but can't be read: a draft
 * that silently left out every assessment would look fine and be wrong.
 */
export async function readCalendarEvents(env: Env, range: { start: string; end: string }, timeZone: string): Promise<CalendarEvent[] | null> {
  const item = await loadItem();
  if (!item) return null;
  const events = parseCalendar(await fetchIcs(await linkedUrl(env, item)), range, timeZone);
  await updateItem(keys.assessmentCalendar(), { lastReadAt: nowSeconds() }, { mustExist: true }).catch(() => {});
  return events;
}

export interface CalendarStatus {
  linked: boolean;
  linkedAt: number | null;
  lastReadAt: number | null;
  /** Events in the next four weeks, cancelled ones left out; null when not linked or unreadable. */
  upcoming: number | null;
  /** Why the calendar couldn't be read, when it's linked. */
  error: string | null;
}

export async function calendarStatus(env: Env, today: string, timeZone: string): Promise<CalendarStatus> {
  const item = await loadItem();
  if (!item) return { linked: false, linkedAt: null, lastReadAt: null, upcoming: null, error: null };
  try {
    const events = await readCalendarEvents(env, { start: today, end: addDays(today, 27) }, timeZone);
    const upcoming = (events ?? []).filter((e) => !isNotComing(e)).length;
    return { linked: true, linkedAt: item.linkedAt, lastReadAt: nowSeconds(), upcoming, error: null };
  } catch (err) {
    if (!(err instanceof CalendarError)) throw err;
    return { linked: true, linkedAt: item.linkedAt, lastReadAt: item.lastReadAt, upcoming: null, error: err.message };
  }
}

/** Saves the address after reading it once, so a wrong paste is caught right away. */
export async function linkCalendar(env: Env, value: unknown, today: string, timeZone: string): Promise<void> {
  const url = typeof value === "string" ? value.trim() : "";
  if (!ICAL_URL.test(url)) {
    throw new BadRequest(
      "Paste the calendar's secret address in iCal format: it starts with https://calendar.google.com/calendar/ical/ and ends with /basic.ics.",
    );
  }
  try {
    parseCalendar(await fetchIcs(url), { start: today, end: today }, timeZone);
  } catch (err) {
    if (err instanceof CalendarError) throw new BadRequest(err.message);
    throw err;
  }
  const { ciphertext, iv } = await encryptPassword(env.RADIUS_CREDENTIAL_KEY, AAD, url);
  const now = nowSeconds();
  await putItem({ ...keys.assessmentCalendar(), ciphertext, iv, linkedAt: now, lastReadAt: now } satisfies CalendarItem & { pk: string; sk: string });
}

export async function unlinkCalendar(): Promise<void> {
  await deleteItem(keys.assessmentCalendar());
}

// --- Each event's kind ------------------------------------------------------

/** A cancelled booking: the booking form puts "[NOT COMING]" in the title. */
export const isNotComing = (e: Pick<CalendarEvent, "title">) => /\[\s*not coming\s*\]/i.test(e.title);

/** Lower case, no accents or punctuation, single spaces. */
export function normalizeName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The `key: value` lines of a booking form's description, keys in lower case. */
export function bookingFields(description: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of description.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][\w ]*?)\s*:\s*(.*)$/);
    if (m && !out.has(m[1]!.toLowerCase())) out.set(m[1]!.toLowerCase(), m[2]!.trim());
  }
  return out;
}

/**
 * Whether `child` (first and last name, in either order) names this student:
 * the student's name holds the child's first and last words. Middle names
 * on either side are ignored.
 */
export function namesMatch(child: string, student: string): boolean {
  const c = normalizeName(child).split(" ").filter(Boolean);
  if (c.length < 2) return false;
  const s = new Set(normalizeName(student).split(" ").filter(Boolean));
  return s.has(c[0]!) && s.has(c.at(-1)!);
}

export interface KindDecision {
  kind: EventKind;
  /** What to call the event in the draft: "Assessment: Jane Smith". Never phone or email. */
  label: string;
  /** Why the director may want to check it, or null. */
  warning: string | null;
  /** Radius' student ID for an active student's booking. */
  studentId: number | null;
}

/** True for an event the booking form made: its description has the form's fields. */
export const isBooking = (e: Pick<CalendarEvent, "title" | "description">) =>
  /appointment booked/i.test(e.title) || bookingFields(e.description).has("child_name");

/**
 * Each event's kind, in this order: the title says so ("Conference",
 * "Assessment"); a booking-form event's child is an active student
 * (conference) or anyone else (assessment); anything else is "other" and
 * isn't staffed (the director can change it on the Draft tab). `active` is Radius' active students. Pure.
 */
export function eventKind(e: CalendarEvent, active: { studentId: number; name: string | null }[]): KindDecision {
  const when = `${e.date} ${e.start}`;
  const named = e.title.split(/\s+-\s+/).slice(1).join(" - ").trim();
  if (/conference/i.test(e.title)) return { kind: "conference", label: `Conference${named ? `: ${named}` : ""}`, warning: null, studentId: null };
  if (/assessment/i.test(e.title)) return { kind: "assessment", label: `Assessment${named ? `: ${named}` : ""}`, warning: null, studentId: null };
  if (isBooking(e)) {
    const fields = bookingFields(e.description);
    const child = fields.get("child_name") ?? "";
    const center = fields.get("radid") ?? "";
    const other = center && center.toLowerCase() !== "aptos" ? ` It was booked for another center (${center}).` : "";
    if (!child) {
      return { kind: "assessment", label: "Booking", warning: `The booking on ${when} names no child, so it's planned as an assessment.${other}`, studentId: null };
    }
    const label = (kind: EventKind) => `${kind === "conference" ? "Conference" : "Assessment"}: ${child}`;
    const matches = active.filter((s) => s.name && namesMatch(child, s.name));
    // Only "active or not" matters, so several active students of that name are still a conference.
    if (matches.length > 0) {
      return { kind: "conference", label: label("conference"), warning: other ? `${label("conference")} on ${when}:${other}` : null, studentId: matches.length === 1 ? matches[0]!.studentId : null };
    }
    return { kind: "assessment", label: label("assessment"), warning: other ? `${label("assessment")} on ${when}:${other}` : null, studentId: null };
  }
  const title = e.title || "(no title)";
  return { kind: "other", label: title, warning: null, studentId: null };
}

// --- The director's corrections ---------------------------------------------

interface KindItem {
  kind: EventKind;
  updatedAt: number;
}

/** The director's kind for each event occurrence, by `${uid}#${date}`. */
export async function loadKindOverrides(): Promise<Map<string, EventKind>> {
  const items = await queryAll<KindItem>("CENTER", "EVENT_KIND#");
  return new Map(items.map((i) => [i.sk.slice("EVENT_KIND#".length), i.kind]));
}

/** Sets (or with null, clears) the director's kind for one occurrence. */
export async function saveKindOverride(uid: string, date: string, kind: EventKind | null): Promise<void> {
  if (kind === null) await deleteItem(keys.eventKind(uid, date));
  else await putItem({ ...keys.eventKind(uid, date), kind, updatedAt: nowSeconds() } satisfies KindItem & { pk: string; sk: string });
}
