// /api/deck-updates: students whose deck needs updating. An instructor asks
// for one by ticking "Needs Primary (or Secondary) Deck update" in a session's
// Digital Workout Plan entry in Radius. The request is done once a deck is
// made for the student after it, or an assessment is added for the student
// that day or later (its pages stand in for a deck), or the director marks it
// done here. Requests are grouped by
// where the student is taught: the center, or their school program.
//
// Everything but the director's "done" marks is read from Radius, and nothing
// about students is stored but their Radius IDs and times: a mark keeps the
// time of the last request it covers. Radius has no list of every student's
// decks or of when assessments were added, only one per student, and blocks
// clients after about 30 requests in a few minutes. So what was read is kept
// too: the time of each student's latest deck, with the plan change it was
// read at (see fetchLastPlanUpdates()), read again only after the plan
// changes; and the date of their latest assessment added, read again after a
// few hours while a request is open. A load reads a few students; the page
// loads again until none are left to read.

import type { Env } from "./env";
import { deleteItem, keys, nowSeconds, putItem, queryAll } from "./db";
import { BadRequest, json, readBody, withAccount } from "./http";
import {
  fetchAssessmentsAdded,
  fetchDeckTimes,
  fetchDwpEntries,
  fetchLastPlanUpdates,
  fetchPartnershipStudents,
  fetchScheduledStarts,
  fetchStudentSchools,
  fetchToken,
  type DeckUpdateRequest,
} from "./radiusData";
import { loadPrograms, loadSettings, type SchoolProgram } from "./setup";
import { addDays, today } from "./time";

/** How far back requests are read. */
const LOOKBACK_DAYS = 60;
/** Radius blocks clients after about 30 requests in a few minutes: at most this many decks and assessment lists are read per load. */
const MAX_READS = 12;
const FACTS_MS = 5 * 60_000;
/** How often an open student's assessments are read again (a Refresh reads them after FACTS_MS). */
const ASSESSMENTS_MS = 3 * 60 * 60_000;

export interface DeckUpdateLocation {
  /** "center", "program:<id>", or "school:<name>" for a program student whose school matches no program. */
  key: string;
  name: string;
}

export interface DeckUpdateStudent {
  studentId: number;
  name: string | null;
  location: string;
  nextSession: string | null;
  /** The student's latest request. */
  latest: Omit<DeckUpdateRequest, "studentId" | "name" | "finalized">;
  /** The dates of the sessions flagged since the last deck, assessment or mark known (the latest included). */
  flagged: string[];
  /**
   * For an open request: the dates of later sessions whose finalized DWP entry
   * didn't ask for a deck update, though no deck or assessment was added.
   */
  laterNotNeeded: string[];
  /** How the latest request was done, or null while it's open. `at` is a center-local date or 'YYYY-MM-DDTHH:MM'. */
  done: { by: "deck" | "assessment" | "manual"; at: string } | null;
}

export interface DeckUpdates {
  since: string;
  locations: DeckUpdateLocation[];
  students: DeckUpdateStudent[];
  /** Students whose decks or assessments are still to be read: shown as open for now. Load again in a minute or so. */
  unchecked: number;
  notes: string[];
}

interface SeenItem {
  studentId: number;
  /** The plan change (fetchLastPlanUpdates()) as of which the decks were read; missing before they were. */
  planUpdate?: string;
  /** When the latest deck was made ('YYYY-MM-DDTHH:MM', center-local), or null for none. */
  lastDeck?: string | null;
  /** When the assessments were last read (ms since the epoch); missing before they were. */
  assessmentsReadAt?: number;
  /** The date the latest assessment was added (center-local), or null for none. */
  lastAssessment?: string | null;
}

interface DoneItem {
  studentId: number;
  /** The latest request time ('YYYY-MM-DDTHH:MM') the mark covers. */
  through: string;
  markedAt: number;
}

// ---------------------------------------------------------------------------
// Reading Radius, cached.

type Auth = { token: string; tokenPage: string };

interface Facts {
  auth: Auth;
  requests: DeckUpdateRequest[];
  planUpdates: Map<number, string>;
  schools: Map<number, string>;
  programStudents: Set<number>;
  starts: { studentId: number; at: string }[];
}

const factsCache = new Map<string, { at: number; value: Promise<Facts> }>();
const entriesCache = new Map<string, { at: number; value: Promise<DeckUpdateRequest[]> }>();

/** Every DWP entry from a date to today (a big read: only from the earliest open request on). */
function loadEntries(env: Env, accountId: number, centerId: number, range: { start: string; end: string }, auth: Auth, refresh: boolean) {
  const key = `${accountId}|${range.start}|${range.end}`;
  const hit = entriesCache.get(key);
  if (hit && !refresh && Date.now() - hit.at < FACTS_MS) return hit.value;
  entriesCache.clear();
  const value = fetchDwpEntries(env, accountId, centerId, range, auth, false);
  entriesCache.set(key, { at: Date.now(), value });
  value.catch(() => entriesCache.delete(key));
  return value;
}

function loadFacts(env: Env, accountId: number, centerId: number, timeZone: string, range: { start: string; end: string }, refresh: boolean): Promise<Facts> {
  const key = `${accountId}|${range.start}|${range.end}`;
  const hit = factsCache.get(key);
  if (hit && !refresh && Date.now() - hit.at < FACTS_MS) return hit.value;
  factsCache.clear();
  // One at a time: Radius blocks clients that fire requests together.
  const value = (async (): Promise<Facts> => {
    const auth = await fetchToken(env, accountId, centerId);
    const requests = await fetchDwpEntries(env, accountId, centerId, range, auth, true);
    const planUpdates = await fetchLastPlanUpdates(env, accountId, centerId, auth, timeZone);
    const programStudents = await fetchPartnershipStudents(env, accountId, centerId, range, auth);
    const schools = programStudents.size > 0 ? await fetchStudentSchools(env, accountId, centerId, auth) : new Map<number, string>();
    const starts = requests.length
      ? await fetchScheduledStarts(env, accountId, { start: range.end, end: addDays(range.end, 365) }, auth)
      : [];
    return { auth, requests, planUpdates, schools, programStudents, starts };
  })();
  factsCache.set(key, { at: Date.now(), value });
  value.catch(() => factsCache.delete(key));
  return value;
}

// ---------------------------------------------------------------------------
// Where a student is taught.

/** A school or program name without the words that differ between them ("Rio Del Mar Elementary" → "riodelmar"). */
const schoolKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/\b(elementary|middle|high|junior|jr|school|academy|charter|program|after|the)\b/g, "")
    .replace(/[^a-z]/g, "");

function programFor(school: string | undefined, programs: SchoolProgram[]): SchoolProgram | null {
  if (!school) return null;
  const s = schoolKey(school);
  if (!s) return null;
  return programs.find((p) => {
    const k = schoolKey(p.name);
    return k !== "" && (s.includes(k) || k.includes(s));
  }) ?? null;
}

// ---------------------------------------------------------------------------

async function deckUpdates(env: Env, accountId: number, refresh: boolean): Promise<DeckUpdates> {
  const [settings, programs] = await Promise.all([loadSettings(env), loadPrograms(env)]);
  const end = today(settings.timezone);
  const range = { start: addDays(end, -LOOKBACK_DAYS), end };
  const facts = await loadFacts(env, accountId, settings.radiusCenterId, settings.timezone, range, refresh);
  const marks = new Map((await queryAll<DoneItem>("CENTER", "DECK_DONE#")).map((m) => [m.studentId, m]));
  const seen = new Map((await queryAll<SeenItem>("CENTER", "DECK_SEEN#")).map((m) => [m.studentId, m]));

  const byStudent = new Map<number, DeckUpdateRequest[]>();
  for (const r of facts.requests) byStudent.set(r.studentId, [...(byStudent.get(r.studentId) ?? []), r]);

  const locations = new Map<string, string>([["center", "Center"]]);
  const students: DeckUpdateStudent[] = [];
  let reads = 0;
  let unchecked = 0;

  for (const [studentId, requests] of byStudent) {
    requests.sort((a, b) => a.at.localeCompare(b.at));
    const latest = requests.at(-1)!;
    const mark = marks.get(studentId);
    const planUpdate = facts.planUpdates.get(studentId);

    const stored: SeenItem = seen.get(studentId) ?? { studentId };
    const save = async (changes: Partial<SeenItem>) => {
      Object.assign(stored, changes);
      await putItem({ ...keys.deckSeen(studentId), ...stored });
    };

    let done: DeckUpdateStudent["done"] = null;
    if (mark && mark.through >= latest.at) done = { by: "manual", at: mark.through };

    // Decks. Making one changes the plan, so a plan unchanged since the request
    // means no deck since. A deck made in the minute the session ended counts.
    let lastDeck: string | null | undefined = stored.lastDeck;
    const deckKnown = stored.planUpdate === planUpdate || (lastDeck != null && lastDeck >= latest.at);
    if (!done && planUpdate && planUpdate >= latest.at && !deckKnown) {
      if (reads < MAX_READS) {
        reads++;
        lastDeck = (await fetchDeckTimes(env, accountId, studentId, facts.auth, settings.timezone)).sort().at(-1) ?? null;
        await save({ planUpdate, lastDeck });
      } else {
        unchecked++;
        lastDeck = undefined;
      }
    }
    if (!done && lastDeck && lastDeck >= latest.at) done = { by: "deck", at: lastDeck };

    // Assessments: their pages stand in for a deck. Radius gives the date one
    // was added but no time, so one added the day of the request counts.
    // Nothing shows which students have a new one, so an open student's are
    // read again every few hours (or on Refresh).
    let lastAssessment = stored.lastAssessment;
    if (!done && !(lastAssessment && lastAssessment >= latest.date)) {
      const age = Date.now() - (stored.assessmentsReadAt ?? 0);
      if (age >= (refresh ? FACTS_MS : ASSESSMENTS_MS)) {
        if (reads < MAX_READS) {
          reads++;
          lastAssessment = (await fetchAssessmentsAdded(env, accountId, studentId, facts.auth)).sort().at(-1) ?? null;
          await save({ assessmentsReadAt: Date.now(), lastAssessment });
        } else if (stored.assessmentsReadAt === undefined) unchecked++;
      }
    }
    if (!done && lastAssessment && lastAssessment >= latest.date) done = { by: "assessment", at: lastAssessment };

    // The sessions flagged since the last thing known to have answered a request.
    // Without a deck read, the plan's last change is the latest a deck can have been made.
    if (lastDeck === undefined && planUpdate && planUpdate < latest.at) lastDeck = planUpdate;
    const assessmentBefore = lastAssessment && lastAssessment < latest.date ? `${lastAssessment}T23:59` : null;
    const boundary = [mark?.through, done ? null : lastDeck, assessmentBefore].filter((t): t is string => !!t).sort().at(-1) ?? "";
    const flagged = [...new Set(requests.filter((r) => r.at > boundary).map((r) => r.date))];

    let location = "center";
    if (facts.programStudents.has(studentId)) {
      const school = facts.schools.get(studentId);
      const program = programFor(school, programs);
      if (program) {
        location = `program:${program.id}`;
        locations.set(location, program.name);
      } else {
        location = `school:${school ?? ""}`;
        locations.set(location, school ? `${school} (school program)` : "School program (school unknown)");
      }
    }

    const { studentId: _id, name, finalized: _f, ...rest } = latest;
    students.push({ studentId, name: requests.find((r) => r.name)?.name ?? name, location, nextSession: null, latest: rest, flagged, laterNotNeeded: [], done });
  }

  // Later sessions that didn't ask for a deck update while one is still open:
  // maybe the deck was updated some way the app can't see, maybe the box was
  // missed. Only finalized entries count: until then the box may be unfilled.
  const open = students.filter((s) => !s.done);
  if (open.length > 0) {
    const earliest = open.map((s) => s.latest.date).sort()[0]!;
    const entries = await loadEntries(env, accountId, settings.radiusCenterId, { start: earliest, end: range.end }, facts.auth, refresh);
    for (const s of open) {
      const later = entries.filter((e) => e.studentId === s.studentId && e.at > s.latest.at && e.finalized && !e.primary && !e.secondary);
      s.laterNotNeeded = [...new Set(later.map((e) => e.date))].sort();
    }
  }

  // Recheck the clock even on cache hits so a session that just started drops out.
  const time = new Date().toLocaleTimeString("en-GB", { timeZone: settings.timezone, hour: "2-digit", minute: "2-digit" });
  const now = `${today(settings.timezone)}T${time}`;
  const rows = new Map(students.map((s) => [s.studentId, s]));
  for (const { studentId, at } of facts.starts) {
    const student = rows.get(studentId);
    if (student && at > now && (!student.nextSession || at < student.nextSession)) student.nextSession = at;
  }
  students.sort((a, b) =>
    (a.nextSession ?? "9999").localeCompare(b.nextSession ?? "9999") || a.latest.at.localeCompare(b.latest.at)
  );
  const notes: string[] = [];
  if (facts.programStudents.size > 0 && [...locations.keys()].some((k) => k.startsWith("school:"))) {
    notes.push("Some school program students' schools in Radius don't match a program's name on the Center tab, so they're grouped by school.");
  }
  const ordered = [...locations].map(([key, name]) => ({ key, name }));
  return { since: range.start, locations: ordered, students, unchecked, notes };
}

export async function handleDeckUpdates(request: Request, env: Env, url: URL): Promise<Response | null> {
  const { pathname } = url;
  if (pathname !== "/api/deck-updates" && !pathname.startsWith("/api/deck-updates/")) return null;
  const method = request.method;
  return withAccount(request, env, async (account) => {
    // GET /api/deck-updates[?refresh=1]
    if (pathname === "/api/deck-updates" && method === "GET") {
      return json(await deckUpdates(env, account.id, url.searchParams.get("refresh") === "1"));
    }

    // PUT|DELETE /api/deck-updates/:studentId/done — { through }: mark the student's requests up to that time done, or undo it.
    const studentId = pathname.match(/^\/api\/deck-updates\/(\d+)\/done$/)?.[1];
    if (studentId && method === "PUT") {
      const { through } = await readBody(request);
      if (typeof through !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(through)) {
        throw new BadRequest("through must be a time as YYYY-MM-DDTHH:MM.");
      }
      const item: DoneItem = { studentId: Number(studentId), through, markedAt: nowSeconds() };
      await putItem({ ...keys.deckDone(Number(studentId)), ...item });
      return json({ ok: true });
    }
    if (studentId && method === "DELETE") {
      await deleteItem(keys.deckDone(Number(studentId)));
      return json({ ok: true });
    }

    return json({ error: "Not found" }, 404);
  });
}
