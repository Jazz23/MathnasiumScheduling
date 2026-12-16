// /api/drafts/*: a week's draft schedule (features 6 and 7). Generating reads
// Radius (levels and appointments, and the history for predicted attendance
// when that's on) and Sling (existing shifts and time off),
// solves with HiGHS (server/scheduler.ts) and stores the draft together with
// those inputs. Editing sends the whole list of shifts back; it's checked
// against the stored inputs, with nothing new drafted, so an edit doesn't read
// Radius or Sling again. Generating again keeps the locked shifts.
//
// For consistency across weeks, generating also reads the week before: its
// Sling shifts (in the same Sling request) and its stored draft, whose shifts
// may not have been sent to Sling.
//
// Sending a draft to Sling (POST .../publish, server/publish.ts) creates,
// updates and deletes the app's own shifts there. Generating again leaves
// those out of the week's fixed Sling shifts: they're the draft's, and the
// new draft replaces them when it's sent.
//
// Recurring shifts (on the Roster tab) are a hard rule: generating places
// each one as a fixed shift, unless the person has approved time off then,
// a shift already in Sling or a locked shift overlapping it, or the director
// changed or removed it in this week's draft. Those edits are remembered with
// the draft (`overriddenRecurring`), so generating again doesn't bring the
// shift back. A center shift marked to give way to programs is placed the same
// way, but the solver may shorten it for a program session (server/scheduler.ts).
//
// Assessments and parent-teacher conferences come from the assessment calendar
// (server/assessmentCalendar.ts), read for the week when generating. Each is
// staffed by one person with the roster's checkbox for its kind; other events
// on the calendar are listed but not staffed. The director
// can correct an event's kind (PUT .../events): that's remembered by the
// event and date, and the draft is checked again with its shifts unchanged.
//
// Generating runs in the background (runDraftGeneration, its own Lambda in
// production, invoked asynchronously), as reading Radius and Sling and then
// solving for up to SOLVE_SECONDS takes longer than CloudFront waits for a
// request (60 seconds). POST .../generate starts it and returns at once; the
// week's job (`DRAFT_JOB#<weekStart>`) says it's running, and GET
// /api/drafts/:weekStart reports it until it's done or failed. One job runs
// per week at a time; a job that's gone past JOB_STALE_MS without finishing
// (its Lambda timed out or crashed) counts as failed.

import highsLoader from "highs";
import type { Env } from "./env";
import { appointmentOccupancy, bookedDemand, privateSessions, staffedEvent, stayGroups, type StaffedEvent } from "./demand";
import {
  CalendarError,
  EVENT_BUFFER_MINUTES,
  EVENT_KINDS,
  STAFFED_KINDS,
  eventKind,
  isBooking,
  isNotComing,
  loadKindOverrides,
  readCalendarEvents,
  saveKindOverride,
  type EventKind,
} from "./assessmentCalendar";
import { getItem, isConditionFailure, keys, nowSeconds, putItem, queryAll, updateItem } from "./db";
import { BadRequest, json, readBody, withAccount } from "./http";
import { fetchAppointments, fetchLevels, fetchStudentSessions } from "./radiusData";
import { expectedDemand } from "./prediction";
import { flagLeftovers, forecastWeek, leftoverNote, loadPredictionSettings, readClosures } from "./predictionApi";
import { loadPublished, ownSlingIds, publishWeek, type PublishState } from "./publish";
import { loadRoster, type Employee } from "./roster";
import { BLOCK, existingShifts, SLING_MODES, solveWeek, timeOffOn, type Draft, type SlingMode, type DraftShift, type PastShift, type SchedulerInput, type Solver } from "./scheduler";
import { loadHours, loadPrograms, loadSettings, type Closure, type SchoolProgram } from "./setup";
import { closedAllDay, programClosedOn } from "./closures";
import { loadActiveCosts } from "./costs";
import { fetchCalendar, type SlingShift, type SlingTimeOff } from "./slingData";
import { addDays, isDate, isTime, toMinutes, weekday } from "./time";

// Generating gets 240 seconds (raised from 120 on 2026-12-13, so busy weeks
// have time for both the shift search and the polish's quarter): its Lambda
// times out at 10 minutes, and reading Sling can take 3 of them. Checking runs
// during a request, which CloudFront gives up on after 60 seconds, so it stays
// short.
const SOLVE_SECONDS = 240;
const CHECK_SECONDS = 20;

/** Longer than the DraftGeneration Lambda's timeout (infra/stack.ts). */
const JOB_STALE_MS = 11 * 60_000;
const JOB_TTL_SECONDS = 7 * 24 * 60 * 60;

/** What a background draft generation is given. */
export interface DraftJob {
  accountId: number;
  weekStart: string;
  jobId: string;
  slingMode: SlingMode;
}

/** The week's latest draft generation, stored at keys.draftJob. Times in milliseconds. */
interface DraftJobItem {
  jobId: string;
  state: "running" | "done" | "failed";
  startedAt: number;
  finishedAt?: number;
  message?: string;
}

/** What GET /api/drafts/:weekStart says about the week's latest generation. */
export interface GenerationState {
  state: "running" | "done" | "failed";
  startedAt: number;
  finishedAt: number | null;
  message: string | null;
}

async function loadJob(weekStart: string): Promise<GenerationState | null> {
  const item = await getItem<DraftJobItem>(keys.draftJob(weekStart));
  return item ? jobState(item) : null;
}

/** The weeks whose draft is generating now, oldest first, for a page opened (or reloaded) meanwhile. */
async function runningJobs(): Promise<({ weekStart: string } & GenerationState)[]> {
  const items = await queryAll<DraftJobItem>(keys.draftJob("").pk, keys.draftJob("").sk);
  return items
    .map((item) => ({ weekStart: item.sk.slice(keys.draftJob("").sk.length), ...jobState(item) }))
    .filter((job) => job.state === "running")
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart));
}

function jobState(item: DraftJobItem): GenerationState {
  if (item.state === "running" && Date.now() - item.startedAt > JOB_STALE_MS) {
    return { state: "failed", startedAt: item.startedAt, finishedAt: null, message: "Generating stopped without finishing. Try again." };
  }
  return { state: item.state, startedAt: item.startedAt, finishedAt: item.finishedAt ?? null, message: item.message ?? null };
}

/** Marks the job finished, if it's still the week's latest. */
async function finishJob(weekStart: string, jobId: string, state: "done" | "failed", message?: string): Promise<void> {
  await updateItem(
    keys.draftJob(weekStart),
    { state, finishedAt: Date.now(), message },
    { condition: { expression: "jobId = :id", values: { ":id": jobId } } },
  ).catch((err) => {
    if (!isConditionFailure(err)) throw err;
  });
}

/** Starts generating the week's draft in the background, unless it's already running. */
async function startGeneration(env: Env, accountId: number, weekStart: string, slingMode: SlingMode): Promise<GenerationState> {
  const startedAt = Date.now();
  const jobId = crypto.randomUUID();
  try {
    await putItem(
      { ...keys.draftJob(weekStart), jobId, state: "running", startedAt, ttl: nowSeconds() + JOB_TTL_SECONDS } satisfies DraftJobItem & Record<string, unknown>,
      {
        expression: "attribute_not_exists(pk) OR #state <> :running OR startedAt < :stale",
        names: { "#state": "state" },
        values: { ":running": "running", ":stale": startedAt - JOB_STALE_MS },
      },
    );
  } catch (err) {
    if (!isConditionFailure(err)) throw err;
    // Already running: report that one.
    const running = await loadJob(weekStart);
    if (running) return running;
    throw err;
  }
  try {
    await env.startDraftGeneration({ accountId, weekStart, jobId, slingMode });
  } catch (err) {
    await finishJob(weekStart, jobId, "failed", "Couldn't start generating.");
    throw err;
  }
  return { state: "running", startedAt, finishedAt: null, message: null };
}

/**
 * Generates a week's draft (in the background), saves it if this is still
 * the week's latest job, and records how it went.
 */
export async function runDraftGeneration(env: Env, job: DraftJob): Promise<void> {
  try {
    const result = await generate(env, job.accountId, job.weekStart, job.slingMode);
    const current = await getItem<DraftJobItem>(keys.draftJob(job.weekStart));
    if (current?.jobId !== job.jobId) return; // superseded
    await saveDraft(job.weekStart, result);
    await finishJob(job.weekStart, job.jobId, "done");
  } catch (err) {
    if (!(err instanceof BadRequest)) console.error(`Draft generation for ${job.weekStart} failed`, err);
    await finishJob(job.weekStart, job.jobId, "failed", err instanceof Error ? err.message : "Something went wrong.");
  }
}

// The solver's WebAssembly is loaded once per Lambda instance. highs finds
// highs.wasm next to its own module: in node_modules in dev, and next to the
// bundle in Lambda (copied there by infra/stack.ts).
let solver: Promise<Solver> | undefined;
const loadSolver = () => (solver ??= highsLoader() as Promise<Solver>);

/**
 * The week's inputs as read when the draft was generated, without `keep` and
 * `draftNew`. `fixedShifts` are the Sling shifts the solver works around: the
 * week's hand-made Sling shifts (`slingShifts`) with the "around" mode, none
 * otherwise. Drafts from before the mode existed have neither field, and
 * worked around them.
 */
type StoredInput = Omit<SchedulerInput, "keep" | "draftNew"> & { notes: string[]; slingShifts?: SlingShift[]; slingMode?: SlingMode };

/** The draft's list of shifts already in Sling, and what it did with them. */
const slingSide = (input: StoredInput) => ({
  existing: existingShifts({ ...input, fixedShifts: input.slingShifts ?? input.fixedShifts }),
  slingMode: input.slingMode ?? "around",
}) satisfies Pick<Draft, "existing" | "slingMode">;

interface DraftItem {
  draft: string; // Draft as JSON
  input: string; // StoredInput as JSON
  /** Recurring shifts the director changed or removed in this draft, as occurrence keys. */
  overriddenRecurring?: string[];
  updatedAt: number;
}

export interface StoredDraft {
  draft: Draft;
  input: StoredInput;
  overriddenRecurring: string[];
}

/**
 * What generating a week again keeps fixed, from its stored draft: the locked
 * shifts, and the recurring shifts as the roster had them (whole, and with
 * `givesWay`, where the draft may have shortened them). For the scheduler
 * benchmark (scripts/fetch-week.ts).
 */
export function benchKeep({ draft, input, overriddenRecurring }: StoredDraft): DraftShift[] {
  const locked = draft.shifts.filter((s) => s.locked);
  const recurring = recurringShifts(input.employees, input.dates, {
    sling: input.fixedShifts,
    timeOff: input.timeOff,
    locked,
    overridden: new Set(overriddenRecurring),
    closures: input.closures ?? [],
    programs: input.programs,
  });
  return [...locked, ...recurring.shifts];
}

/** One week's occurrence of a recurring shift. */
const occurrence = (recurringId: string, date: string) => `${recurringId}@${date}`;

async function loadDraftItem(weekStart: string): Promise<StoredDraft | null> {
  const item = await getItem<DraftItem>(keys.draft(weekStart));
  // Drafts from before editing existed have no stored inputs; they count as none.
  if (!item?.input) return null;
  const draft = JSON.parse(item.draft) as Draft;
  const input = JSON.parse(item.input) as StoredInput;
  // Drafts from before recurring shifts existed have none.
  for (const s of draft.shifts) s.recurringId ??= null;
  // Drafts from before Sling's shifts were shown next to them don't list them.
  if (!draft.existing || !draft.slingMode) Object.assign(draft, slingSide(input));
  return { draft, input, overriddenRecurring: item.overriddenRecurring ?? [] };
}

async function saveDraft(weekStart: string, { draft, input, overriddenRecurring }: StoredDraft): Promise<void> {
  await putItem({
    ...keys.draft(weekStart),
    draft: JSON.stringify(draft),
    input: JSON.stringify(input),
    overriddenRecurring,
    updatedAt: nowSeconds(),
  } satisfies DraftItem & { pk: string; sk: string });
}

async function solve(input: StoredInput, keep: DraftShift[], draftNew: boolean): Promise<Draft> {
  const solved = solveWeek({ ...input, keep, draftNew }, await loadSolver(), { timeLimitSeconds: draftNew ? SOLVE_SECONDS : CHECK_SECONDS });
  const draft: Draft = { ...solved, ...slingSide(input) };
  draft.warnings.push(...input.notes);
  return draft;
}

async function generate(env: Env, accountId: number, weekStart: string, slingMode: SlingMode): Promise<StoredDraft> {
  const settings = await loadSettings(env);
  const lastMonday = addDays(weekStart, -7);
  const [hours, programs, employees, previous, lastWeekDraft, costs] = await Promise.all([
    loadHours(env),
    loadPrograms(env),
    loadRoster(env),
    loadDraftItem(weekStart),
    loadDraftItem(lastMonday),
    loadActiveCosts(),
  ]);
  const dates = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const end = dates.at(-1)!;

  // Radius, then Sling, one after the other (Radius dislikes bursts of requests).
  const { levels, token, tokenPage } = await fetchLevels(env, accountId, settings.radiusCenterId);
  const appointments = await fetchAppointments(env, accountId, settings.radiusCenterId, { start: weekStart, end }, { token, tokenPage });
  const calendarEvents = await weekEvents(env, accountId, settings, { start: weekStart, end }, employees);
  const leftovers = await flagLeftovers(env, accountId, settings, appointments);
  const closureNotes: string[] = [];
  const closures = await readClosures(env, accountId, settings, dates, closureNotes);
  // From four weeks back: what people usually work, for hours given up to time off.
  const calendar = await fetchCalendar(env, accountId, { start: addDays(weekStart, -28), end: addDays(end, 1) }, settings.timezone);
  // The app's own shifts from sending an earlier draft aren't fixed: this draft replaces them.
  // Ones the director published or changed in Sling are theirs, so they are.
  const ours = await ownSlingIds(weekStart, calendar.shifts);
  const shifts = calendar.shifts.filter((s) => s.date >= weekStart && !ours.has(s.id));
  const timeOff = calendar.timeOff.filter((t) => t.endDate >= weekStart);
  const history = pastShifts(calendar.shifts.filter((s) => s.date < weekStart), lastWeekDraft?.draft.shifts ?? []);
  const lastWeek = history.filter((s) => s.date >= lastMonday);

  // Expected demand (booked plus predicted) when the prediction settings say so, else booked.
  // A failed prediction falls back to booked demand rather than failing the draft.
  const notes: string[] = [];
  for (const n of [leftovers.note, leftoverNote(leftovers)]) if (n) notes.push(n);
  notes.push(...calendarEvents.notes, ...closureNotes);
  const day = { from: "00:00", to: "24:00" };
  let demandDays = bookedDemand(appointments, levels, dates, day, BLOCK);
  let privates = privateSessions(appointmentOccupancy(appointments), levels).filter((p) => dates.includes(p.date));
  let stays = stayGroups(appointmentOccupancy(appointments), levels, dates, day, BLOCK);
  if ((await loadPredictionSettings()).useInDrafts) {
    try {
      const f = await forecastWeek(env, accountId, { dates, center: settings, hours, closures, auth: { token, tokenPage }, weekAppointments: appointments });
      const arrivals = { confidence: f.settings.arrivalConfidence, families: f.families };
      ({ expected: demandDays, privates, stays } = expectedDemand(f.prediction, levels, dates, day, BLOCK, arrivals));
      const unbooked = f.prediction.unbooked.reduce((s, u) => s + u.chance, 0);
      notes.push(
        `Drafted for expected demand: booked appointments by the chance each student comes, plus about ${unbooked.toFixed(1)} predicted unbooked visits (see the Prediction section of the Schedule tab).`,
        ...f.notes,
      );
      const margin = demandDays.reduce((s, d) => s + d.blocks.reduce((t, b) => t + (b.marginInCenter ?? 0) + (b.marginOnline ?? 0), 0), 0);
      if (arrivals.confidence > 0 && margin > 0) {
        notes.push(
          `Expected demand sets daily staffing. The ${Math.round(arrivals.confidence * 100)}% arrival-time target adds about ${((margin * BLOCK) / 60).toFixed(1)} instructor-hours to the coverage target. The scheduler can move shifts and breaks to cover it without adding people. Some of that margin may remain uncovered.`,
        );
      }
    } catch (err) {
      console.error("Predicting attendance failed", err);
      notes.push(`Drafted for booked demand only: predicting attendance failed (${err instanceof Error ? err.message : err}).`);
    }
  }
  // Only blocks with students are stored.
  const demand = demandDays.map((d) => ({
    date: d.date,
    visits: d.visits,
    blocks: d.blocks.filter((b) => Object.keys(b.students).length > 0 || Object.keys(b.margin ?? {}).length > 0),
  }));
  const unknown = appointments.filter((a) => a.grade === null && a.date >= weekStart && a.date <= end).length;
  if (unknown > 0) notes.push(`${unknown} appointments have a grade the app doesn't recognize, so they aren't counted.`);
  const existing = shifts.filter((s) => s.userId !== null).length;
  // With "ignore", the solver plans as if Sling's shifts weren't there.
  const fixedShifts = slingMode === "around" ? shifts : [];
  if (existing > 0) {
    const n = existing === 1 ? "1 shift already in Sling this week is" : `${existing} shifts already in Sling this week are`;
    notes.push(
      slingMode === "around"
        ? `${n} kept as ${existing === 1 ? "it is" : "they are"}; the draft fills in around ${existing === 1 ? "it" : "them"}.`
        : `${n} ignored: the draft is planned as if ${existing === 1 ? "it weren't" : "they weren't"} there. When sending, choose whether to leave ${existing === 1 ? "it" : "them"} in Sling or delete ${existing === 1 ? "it" : "them"}.`,
    );
  }
  if (ours.size > 0) notes.push(`The ${ours.size} shifts sent to Sling from the last draft are replaced by this one when it's sent.`);

  const locked = previous?.draft.shifts.filter((s) => s.locked) ?? [];
  const overriddenRecurring = previous?.overriddenRecurring ?? [];
  const recurring = recurringShifts(employees, dates, { sling: fixedShifts, timeOff, locked, overridden: new Set(overriddenRecurring), closures, programs });
  // benchKeep() rebuilds this keep from a stored draft for the benchmark: keep the two in step.
  notes.push(...recurring.notes);

  if (costs.name !== "Default") notes.push(`Drafted with the "${costs.name}" cost profile (Center tab).`);

  const events = calendarEvents.events;
  const weights = costs.weights;
  const input: StoredInput = { dates, settings, hours, closures, programs, employees, levels, demand, privates, events, stays, fixedShifts, slingShifts: shifts, slingMode, timeOff, lastWeek, history, notes, weights };
  const draft = await solve(input, [...locked, ...recurring.shifts], true);
  return { draft, input, overriddenRecurring };
}

/**
 * The week's assessments and conferences from the assessment calendar, with
 * notes for the draft. None when no calendar is linked. Fails the draft when
 * it's linked but can't be read. Radius' active students are read only when
 * a booking-form event needs the lookup.
 */
async function weekEvents(
  env: Env,
  accountId: number,
  settings: Awaited<ReturnType<typeof loadSettings>>,
  range: { start: string; end: string },
  employees: Employee[],
): Promise<{ events: StaffedEvent[]; notes: string[] }> {
  let read;
  try {
    read = await readCalendarEvents(env, range, settings.timezone);
  } catch (err) {
    if (err instanceof CalendarError) throw new BadRequest(`${err.message} (Center tab, Assessment calendar)`);
    throw err;
  }
  if (!read) return { events: [], notes: [] };
  const notes: string[] = [];
  const coming = read.filter((e) => !isNotComing(e));
  const needsLookup = coming.some((e) => !/conference|assessment/i.test(e.title) && isBooking(e));
  const active = needsLookup ? await fetchStudentSessions(env, accountId, settings.radiusCenterId) : [];
  const overrides = await loadKindOverrides();
  const events = coming.map((e) => {
    const decided = eventKind(e, active);
    if (decided.warning) notes.push(decided.warning);
    const kind = overrides.get(`${e.uid}#${e.date}`) ?? decided.kind;
    return staffedEvent(e, { kind, detectedKind: decided.kind }, decided.label, EVENT_BUFFER_MINUTES, BLOCK);
  });
  const count = (k: EventKind) => events.filter((e) => e.kind === k).length;
  if (events.length) {
    const other = count("other");
    notes.push(
      `From the assessment calendar: ${count("assessment")} assessments and ${count("conference")} conferences, each with one person and ${EVENT_BUFFER_MINUTES} minutes free before and after.` +
        (other ? ` ${other} other ${other === 1 ? "event isn't" : "events aren't"} staffed (change the kind in the list below if one is an assessment or conference).` : ""),
    );
  }
  const scheduled = employees.filter((e) => e.active && e.schedulable);
  for (const k of STAFFED_KINDS) {
    if (count(k) > 0 && !scheduled.some((e) => (k === "assessment" ? e.assessments : e.conferences))) {
      notes.push(`Nobody on the roster runs ${k}s ("Runs ${k}s" on the Roster tab), so this week's ${count(k)} can't be staffed.`);
    }
  }
  return { events, notes };
}

/**
 * The week's recurring shifts, as draft shifts to keep fixed. Each one is
 * left out when the director overrode it in this week's draft, or the person
 * has approved time off, a Sling shift or a locked draft shift overlapping it,
 * or the center (for a program shift, the program) is closed that day.
 */
function recurringShifts(
  employees: Employee[],
  dates: string[],
  week: { sling: SlingShift[]; timeOff: SlingTimeOff[]; locked: DraftShift[]; overridden: Set<string>; closures: Closure[]; programs: SchoolProgram[] },
): { shifts: DraftShift[]; notes: string[] } {
  const shifts: DraftShift[] = [];
  const notes: string[] = [];
  for (const e of employees.filter((x) => x.active && x.schedulable)) {
    for (const date of dates) {
      for (const r of e.recurringShifts.filter((x) => x.weekday === weekday(date))) {
        if (week.overridden.has(occurrence(r.id, date))) continue;
        // A locked copy of it (kept unchanged from the last draft) is already in.
        if (week.locked.some((s) => s.recurringId === r.id && s.date === date)) continue;
        const start = toMinutes(r.start);
        const end = toMinutes(r.end);
        const overlaps = (iv: { start: number; end: number }) => iv.start < end && start < iv.end;
        const when = `${e.name}'s recurring shift on ${date} (${r.start}–${r.end})`;
        const program = r.where === "program" ? week.programs.find((p) => p.id === r.programId) : undefined;
        if (program ? programClosedOn(program, date) : closedAllDay(week.closures, date)) {
          notes.push(`${when} is left out: ${program ? `${program.name} is closed` : "the center is closed (blocked off in Radius)"} that day.`);
          continue;
        }
        const off = week.timeOff.some((t) => t.approved && t.userId === e.slingUserId && overlaps(timeOffOn(t, date) ?? { start: 0, end: 0 }));
        if (off) {
          notes.push(`${when} is left out: they have approved time off then.`);
          continue;
        }
        const inSling = week.sling.some(
          (s) => s.userId === e.slingUserId && s.date === date && overlaps({ start: toMinutes(s.start), end: s.endDate === s.date ? toMinutes(s.end) : 24 * 60 }),
        );
        const edited = week.locked.some((s) => s.slingUserId === e.slingUserId && s.date === date && overlaps({ start: toMinutes(s.start), end: toMinutes(s.end) }));
        if (inSling || edited) {
          notes.push(`${when} is left out: ${inSling ? "a shift already in Sling" : "a locked shift"} overlaps it.`);
          continue;
        }
        shifts.push({
          id: crypto.randomUUID(),
          locked: false,
          recurringId: r.id,
          slingUserId: e.slingUserId,
          name: e.name,
          date,
          start: r.start,
          end: r.end,
          where: r.where,
          programId: r.programId,
          ...(r.givesWay && r.where === "center" ? { givesWay: true } : {}),
          slingLocationId: null,
          teachingMinutes: 0,
          breakStart: null,
          breakMissed: false,
          issues: [],
        });
      }
    }
  }
  return { shifts, notes };
}

/**
 * Last week's shifts: Sling's, plus the draft's that aren't in Sling (a draft
 * shift overlapping a Sling shift of the same person that day is taken to be
 * the same shift, published).
 */
function pastShifts(sling: SlingShift[], drafted: DraftShift[]): PastShift[] {
  const fromSling: PastShift[] = sling.flatMap((s) =>
    s.userId === null ? [] : [{ userId: s.userId, date: s.date, start: s.start, end: s.endDate === s.date ? s.end : "24:00" }],
  );
  const fromDraft = drafted
    .filter((d) => !fromSling.some((s) => s.userId === d.slingUserId && s.date === d.date && s.start < d.end && d.start < s.end))
    .map((d) => ({ userId: d.slingUserId, date: d.date, start: d.start, end: d.end }));
  return [...fromSling, ...fromDraft];
}

/**
 * Checks one shift from an edit. The server fills in the rest (name, teaching,
 * break, issues). A recurring shift stays recurring only while it's unchanged.
 */
function readShift(value: unknown, input: StoredInput, before: DraftShift[]): DraftShift {
  const s = (value ?? {}) as Record<string, unknown>;
  const person = input.employees.find((e) => e.slingUserId === s.slingUserId);
  if (!person) throw new BadRequest("Each shift needs someone on the roster.");
  if (typeof s.date !== "string" || !input.dates.includes(s.date)) throw new BadRequest("Each shift's date must be in this week.");
  const time = (v: unknown) => v === "24:00" || isTime(v);
  if (!time(s.start) || !time(s.end) || toMinutes(s.start as string) >= toMinutes(s.end as string)) {
    throw new BadRequest("Each shift needs a start time before its end time (HH:MM).");
  }
  if (s.where !== "center" && s.where !== "remote" && s.where !== "program") throw new BadRequest("A shift is at the center, remote or a program.");
  let programId: number | null = null;
  if (s.where === "program") {
    const program = input.programs.find((p) => p.id === s.programId);
    if (!program) throw new BadRequest("Choose the school program.");
    programId = program.id;
  }
  const id = typeof s.id === "string" && /^[\w-]{1,64}$/.test(s.id) ? s.id : crypto.randomUUID();
  const was = before.find((b) => b.id === id && b.recurringId);
  const unchanged =
    was &&
    was.slingUserId === person.slingUserId &&
    was.date === s.date &&
    was.start === s.start &&
    was.end === s.end &&
    was.where === s.where &&
    was.programId === programId;
  return {
    id,
    locked: s.locked === true,
    recurringId: unchanged ? was.recurringId : null,
    slingUserId: person.slingUserId,
    name: person.name,
    date: s.date,
    start: s.start as string,
    end: s.end as string,
    where: s.where,
    programId,
    slingLocationId: null,
    teachingMinutes: 0,
    breakStart: null,
    breakMissed: false,
    issues: [],
  };
}

const publishState = ({ publishedAt, draftUpdatedAt, count, removedSlingIds }: PublishState) => ({
  publishedAt,
  draftUpdatedAt,
  count,
  removedSlingIds,
});

/** Handles /api/drafts/:weekStart, .../generate, .../shifts, .../publish, .../events and .../download, or returns null for other paths. */
export async function handleDrafts(request: Request, env: Env, pathname: string): Promise<Response | null> {
  // GET /api/drafts/generating — { generating: [{ weekStart, ...GenerationState }] }, the weeks
  // whose draft is generating now, so a page opened meanwhile can follow them all.
  if (pathname === "/api/drafts/generating") {
    if (request.method !== "GET") return null;
    return withAccount(request, env, async () => json({ generating: await runningJobs() }));
  }
  const m = pathname.match(/^\/api\/drafts\/([^/]+)(\/generate|\/shifts|\/publish|\/events|\/download)?$/);
  if (!m) return null;
  return withAccount(request, env, async (account) => {
    const weekStart = m[1]!;
    if (!isDate(weekStart) || weekday(weekStart) !== 1) throw new BadRequest("The week must start on a Monday (YYYY-MM-DD).");

    // GET /api/drafts/:weekStart — the latest draft, or null, what's been sent to Sling,
    // and the latest generation (GenerationState), or null.
    if (!m[2] && request.method === "GET") {
      const [stored, published, generating] = await Promise.all([loadDraftItem(weekStart), loadPublished(weekStart), loadJob(weekStart)]);
      return json({ draft: stored?.draft ?? null, published: publishState(published), generating });
    }

    // GET /api/drafts/:weekStart/download — the stored draft and the inputs it was solved
    // from, as a file, for re-solving the week outside the app (e.g. to profile the solver).
    if (m[2] === "/download" && request.method === "GET") {
      const stored = await loadDraftItem(weekStart);
      if (!stored) throw new BadRequest("Generate a draft for this week first.");
      return new Response(JSON.stringify({ weekStart, ...stored }), {
        headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="draft-${weekStart}.json"` },
      });
    }

    // POST /api/drafts/:weekStart/publish — sends the draft to Sling (unpublished there).
    // DELETE /api/drafts/:weekStart/publish — takes the app's shifts for the week out of Sling.
    if (m[2] === "/publish" && (request.method === "POST" || request.method === "DELETE")) {
      const stored = await loadDraftItem(weekStart);
      if (!stored && request.method === "POST") throw new BadRequest("Generate a draft for this week first.");
      const [settings, programs] = await Promise.all([loadSettings(env), loadPrograms(env)]);
      const draft = stored?.draft ?? null;
      const sending = request.method === "POST";
      // POST { deleteSling?: boolean }: also delete the shifts made in Sling that the draft ignored.
      const body = sending ? ((await request.json().catch(() => null)) as { deleteSling?: unknown } | null) : null;
      const deleteSling = body?.deleteSling === true;
      if (deleteSling && draft!.slingMode !== "ignore") {
        throw new BadRequest("This draft works around the shifts already in Sling, so they can't be deleted. Generate it ignoring them first.");
      }
      const result = await publishWeek(env, account.id, {
        weekStart,
        draft,
        shifts: sending ? draft!.shifts : [],
        replaceSling: deleteSling ? draft!.existing.map((e) => e.slingId) : [],
        settings,
        programs,
      });
      return json({ result });
    }

    // POST /api/drafts/:weekStart/generate — { slingMode? } starts a new draft in the background,
    // keeping the locked shifts, and returns { generating } (GenerationState) at once.
    // slingMode says what to do with the shifts already in Sling (SlingMode; "around" by default).
    if (m[2] === "/generate" && request.method === "POST") {
      const body = (await request.json().catch(() => null)) as { slingMode?: unknown } | null;
      const slingMode = body?.slingMode ?? "around";
      if (!SLING_MODES.includes(slingMode as SlingMode)) throw new BadRequest(`slingMode must be one of ${SLING_MODES.join(", ")}.`);
      return json({ generating: await startGeneration(env, account.id, weekStart, slingMode as SlingMode) }, 202);
    }

    // PUT /api/drafts/:weekStart/shifts — { shifts: [{ id?, slingUserId, date, start, end, where, programId?, locked }] }
    // Replaces the draft's shifts with these and checks them.
    if (m[2] === "/shifts" && request.method === "PUT") {
      const stored = await loadDraftItem(weekStart);
      if (!stored) throw new BadRequest("Generate a draft for this week first.");
      const body = await readBody(request);
      if (!Array.isArray(body.shifts) || body.shifts.length > 500) throw new BadRequest("shifts must be a list.");
      const shifts = body.shifts.map((s) => readShift(s, stored.input, stored.draft.shifts));
      // A recurring shift changed or removed here stays out when generating again.
      const kept = new Set(shifts.flatMap((s) => (s.recurringId ? [occurrence(s.recurringId, s.date)] : [])));
      const overridden = stored.draft.shifts.flatMap((s) => (s.recurringId && !kept.has(occurrence(s.recurringId, s.date)) ? [occurrence(s.recurringId, s.date)] : []));
      const draft = await solve(stored.input, shifts, false);
      draft.generatedAt = stored.draft.generatedAt;
      await saveDraft(weekStart, { draft, input: stored.input, overriddenRecurring: [...new Set([...stored.overriddenRecurring, ...overridden])] });
      return json({ draft });
    }

    // PUT /api/drafts/:weekStart/events — { uid, date, kind: "assessment" | "conference" | "other" | null }
    // The director's kind for one assessment-calendar event (null: back to what was detected).
    // The draft is checked again with its shifts unchanged.
    if (m[2] === "/events" && request.method === "PUT") {
      const stored = await loadDraftItem(weekStart);
      if (!stored) throw new BadRequest("Generate a draft for this week first.");
      const body = await readBody(request);
      const event = stored.input.events?.find((e) => e.uid === body.uid && e.date === body.date);
      if (!event) throw new BadRequest("No such event in this draft.");
      if (body.kind !== null && !EVENT_KINDS.includes(body.kind as EventKind)) throw new BadRequest(`kind must be one of ${EVENT_KINDS.join(", ")}, or null.`);
      const chosen = body.kind as EventKind | null;
      await saveKindOverride(event.uid, event.date, chosen === event.detectedKind ? null : chosen);
      event.kind = chosen ?? event.detectedKind;
      const draft = await solve(stored.input, stored.draft.shifts, false);
      draft.generatedAt = stored.draft.generatedAt;
      await saveDraft(weekStart, { draft, input: stored.input, overriddenRecurring: stored.overriddenRecurring });
      return json({ draft });
    }

    return json({ error: "Not found" }, 404);
  });
}
