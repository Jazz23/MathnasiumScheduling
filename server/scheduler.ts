// The scheduler (feature 6): builds a week's draft as an integer program,
// solves it with HiGHS, and reads the result back into shifts and a coverage
// report. Pure apart from the solver: the inputs are loaded by
// server/draftApi.ts.
//
// The model works in blocks of BLOCK minutes. For each employee and day:
//   on_b   1 if working at the center in block b
//   st_b   1 if a center shift starts at b (makes on_b contiguous runs)
//   rm_b   1 if on a remote shift in block b (only where there are online students)
//   rs_b   1 if a remote shift starts at b
//   p_s    1 if working school program session s (the shift is the session; the
//          drive each way keeps the person busy too)
//   pv_s   1 if teaching private session s: the person is there for all of it
//          and teaches nobody else meanwhile
//   ev_s   1 if running assessment or conference s (from the assessment
//          calendar): at the center for it and the buffers around it, doing
//          nothing else meanwhile
// and continuous teaching variables: tc (in-center students) and to (online
// students), in instructors, per level, for everyone but the privates.
// With write-ups on (settings.writeUpMinutes), each person also has, per block:
//   wu_b   the share of the block spent on write-ups (with teaching, at most 1)
//   bl_b   their backlog of write-ups at the block's end, in minutes: it grows
//          with what they teach and shrinks as they write
//   wl_b   write-up minutes left undone when their shift ends after the block
// Coverage, presence, program staffing
// and hours have slack variables with penalties, so the model always has a
// solution and the slack shows what couldn't be met.
//
// Fixed shifts: existing Sling shifts, and the draft shifts to keep (locked
// ones and recurring shifts when generating again, every one when checking an
// edited draft). The
// person is busy then, and a fixed shift counts toward presence, teaching and
// program staffing like a drafted one. With `draftNew` false nothing new is
// drafted: the model then only works out teaching and the coverage report,
// which is how a hand-edited draft is checked.

import type { DemandDay, PrivateSession, StaffedEvent, StayGroup } from "./demand";
import type { Level } from "./radiusData";
import { DEFAULT_DAY_LIMIT, type Employee } from "./roster";
import { availabilityOn, programTiersOf, SUPERVISOR_ROLES } from "./roster";
import { openWindows, programClosedOn, type Closure } from "./closures";
import type { CenterSettings, OpeningHours, SchoolProgram } from "./setup";
import { timeOffOn, type SlingShift, type SlingTimeOff } from "./slingData";

export { timeOffOn };
import { fromMinutes, toMinutes, weekday } from "./time";
import { commuteMinutes } from "./traffic";
import { DEFAULT_WEIGHTS, type CostWeights } from "./costs";
import { searchShifts, type SearchSolver } from "./shiftSearch";

export const BLOCK = 15;
const DAY = 24 * 60;
/** Blocks a break keeps from each end of its shift. */
const HOUR_BLOCKS = 60 / BLOCK;
/** Blocks past that hour where a break still costs more the nearer it is to an end. */
const MIDDLE_BLOCKS = 60 / BLOCK;
/**
 * Seconds kept from the time limit for the second solve, which places the
 * breaks and the students: up to 6 on a desktop in busy weeks, so likely
 * more on Lambda (it gets the rest of the time limit too, if any).
 */
const PLACEMENT_SECONDS = 10;
/** People who should stay at the center while someone there is on a break, so they can leave it. */
const BREAK_OTHERS = 2;

// Objective weights (the costs drafts weigh against each other) are in
// server/costs.ts, with what each one means; the director can change them in
// named profiles. Labor is 1 per block (4 per hour), so anything weighted
// above 4 per hour is worth paying for with extra time on the schedule.

export interface SchedulerInput {
  /** The week's dates, Monday first. */
  dates: string[];
  settings: CenterSettings;
  hours: OpeningHours[];
  /** Times Radius has blocked off: closed. Missing in drafts saved before they were read. */
  closures?: Closure[];
  programs: SchoolProgram[];
  employees: Employee[];
  levels: Level[];
  /** Booked demand per BLOCK over the whole day (00:00–24:00), for each date. */
  demand: DemandDay[];
  /**
   * The week's private sessions, each staffed by one person alone. Missing in
   * drafts saved before privates were staffed apart (they count at the ratios then).
   */
  privates?: PrivateSession[];
  /**
   * The week's assessments and conferences, each run by one person alone, in
   * person. Missing in drafts saved before they were staffed (none then).
   */
  events?: StaffedEvent[];
  /**
   * The week's visits as stay groups (students arriving and leaving in the
   * same blocks), for keeping each student with one instructor. Not used by
   * the model yet. Missing in drafts saved before they were stored.
   */
  stays?: StayGroup[];
  /** Existing Sling shifts in the week, kept as they are. */
  fixedShifts: SlingShift[];
  timeOff: SlingTimeOff[];
  /** Draft shifts to keep as they are (they stay in the draft). */
  keep: DraftShift[];
  /** Whether to draft new shifts around the fixed ones, or only check them. */
  draftNew: boolean;
  /** The costs to weigh (server/costs.ts). Missing in drafts saved before they could be changed: the defaults. */
  weights?: Partial<CostWeights>;
  /** Who worked when in the week before (Sling shifts and that week's draft), for consistency. */
  lastWeek?: PastShift[];
  /**
   * Who worked when in the four weeks before, the same way: what someone
   * usually works on a weekday, for hours given up to time off. Missing in
   * drafts saved before it was read: last week stands in.
   */
  history?: PastShift[];
}

/** A shift from the week before: who, which date, and when (end may be "24:00"). */
export interface PastShift {
  userId: number;
  date: string;
  start: string;
  end: string;
}

export interface DraftShift {
  id: string;
  /** Kept when the draft is generated again. */
  locked: boolean;
  /**
   * The person's recurring shift this is, placed as a fixed shift when the
   * draft was generated; null for any other shift, or once it's been edited.
   */
  recurringId: string | null;
  /**
   * Set only on a recurring center shift being placed when generating, when
   * it gives way to programs (Roster tab): the solver may shorten it so its
   * person can work a session of a program they're ranked for. Never on a
   * drafted shift.
   */
  givesWay?: boolean;
  slingUserId: number;
  name: string;
  date: string;
  start: string;
  end: string; // may be "24:00"
  where: "center" | "remote" | "program";
  programId: number | null;
  /** Sling location to publish to; null if it isn't mapped yet. */
  slingLocationId: number | null;
  teachingMinutes: number;
  /** Minutes spent on write-ups, and write-ups left at the end. Missing in drafts from before. */
  writeUpMinutes?: number;
  writeUpLeftMinutes?: number;
  breakStart: string | null;
  /** True when the shift is long enough for a break but the draft has none (none could fit, or covering one cost too much). */
  breakMissed: boolean;
  /** Rules this shift breaks (from hand edits, or kept from an earlier draft). */
  issues: string[];
}

export interface CoverageBlock {
  time: string;
  open: boolean;
  /** Instructors needed for in-center and online students, at Radius' ratios. */
  neededInCenter: number;
  neededOnline: number;
  /** Instructors not found for them. */
  shortInCenter: number;
  shortOnline: number;
  /** Of shortInCenter, the part within the hard line (settings.maxStudentsPerInstructor): short of Radius' ratio only. Missing in drafts from before. */
  mildInCenter?: number;
  /** People at the center (drafted and existing shifts), and how many are supervisors. */
  onSite: number;
  supervisors: number;
  remote: number;
  /** Minutes of write-ups done in the block, and left to do at its end, over everyone. Missing in drafts from before. */
  writeUpMinutes?: number;
  writeUpBacklog?: number;
  /**
   * Students expected to switch instructors in the block: for the first time,
   * and again. Missing in drafts from before, and when drafts don't track it.
   */
  switches?: { first: number; again: number };
  /** Why the block is short, when it is. */
  gaps: string[];
}

export interface CoverageDay {
  date: string;
  blocks: CoverageBlock[];
}

export interface EmployeeSummary {
  slingUserId: number;
  name: string;
  draftedHours: number;
  existingHours: number;
  minHours: number | null;
  preferredHours: number | null;
  maxHours: number | null;
  /**
   * The hours hour balancing aimed at: preferred (or maximum) hours, capped at
   * what the person could work this week. Null when they aren't balanced
   * against a target.
   */
  targetHours: number | null;
  /** Balanced by an even split of hours with the others who have no preferred or maximum hours. */
  evenSplit?: boolean;
  /** Hours they'd usually have worked during their approved time off, counted as worked for their hours. */
  timeOffHours?: number;
  notes: string[];
}

/** A private session and who teaches it. */
export interface PrivateStaffing {
  date: string;
  start: string;
  end: string;
  student: string | null;
  level: string;
  online: boolean;
  /** The chance the student comes: 1 when drafted for booked demand. */
  chance: number;
  /** Who teaches it; null when nobody could. */
  instructor: string | null;
}

/** An assessment or conference and who runs it. */
export interface EventStaffing {
  uid: string;
  kind: StaffedEvent["kind"];
  detectedKind: StaffedEvent["kind"];
  title: string;
  date: string;
  /** The event's own times. */
  start: string;
  end: string;
  /** With the buffers: the time the person is taken. */
  busyStart: string;
  busyEnd: string;
  /** Who runs it; null when nobody could. */
  staff: string | null;
}

export interface ProgramStaffing {
  programId: number;
  name: string;
  date: string;
  start: string;
  end: string;
  needed: number;
  existing: number;
  drafted: string[];
  short: number;
}

/**
 * What a draft does with the shifts already in Sling (made there, not by the
 * app): drafts around them ("around"), or plans as if they weren't there
 * ("ignore"). Whether sending an ignoring draft deletes them from Sling is
 * chosen when it's sent.
 */
export type SlingMode = "around" | "ignore";
export const SLING_MODES: SlingMode[] = ["around", "ignore"];

/** A shift already in Sling (made there, not by the app). */
export interface ExistingShift {
  slingId: string;
  slingUserId: number;
  name: string;
  date: string;
  start: string;
  end: string; // '24:00' when it runs past midnight
  /** Where it is, by its Sling location; "other" for a location the Center tab doesn't map. */
  where: "center" | "remote" | "program" | "other";
  programId: number | null;
  /** Published in Sling (employees see it), rather than unpublished. */
  published: boolean;
}

export interface Draft {
  weekStart: string;
  /** When Radius and Sling were read for this draft. */
  generatedAt: number;
  /** When the draft last changed (generated or edited). */
  updatedAt: number;
  /** Search complete means the neighborhoods finished without a proof of optimality. */
  status: string;
  solveSeconds: number;
  shifts: DraftShift[];
  /** Shifts already in Sling this week that the app didn't make, shown read-only. */
  existing: ExistingShift[];
  /** What the draft did with them: see SlingMode. */
  slingMode: SlingMode;
  coverage: CoverageDay[];
  employees: EmployeeSummary[];
  programs: ProgramStaffing[];
  /** Private sessions and who teaches each. Missing in drafts from before. */
  privates?: PrivateStaffing[];
  /** Assessments and conferences and who runs each. Missing in drafts from before. */
  events?: EventStaffing[];
  warnings: string[];
  /**
   * The objective of the final solve, in total and by kind (CostKind), under
   * the weights it was solved with. Constants are left out, so only drafts of
   * the same week and weights compare. Missing in drafts from before.
   */
  cost?: { total: number; parts: Partial<Record<CostKind, number>> };
  /** For editing: who can be given shifts, and the school programs. */
  choices: { people: { slingUserId: number; name: string }[]; programs: { id: number; name: string }[] };
}

/** What the objective's costs are about, for Draft.cost. */
export type CostKind =
  | "labor" | "shift starts" | "preferences" | "consistency" | "programs" | "coverage" | "breaks" | "write-ups"
  | "idle" | "switches" | "load" | "waves" | "hours" | "teaching limit" | "days" | "commute" | "balance";

/** What solveWeek returns; the caller adds the shifts already in Sling. */
export type SolvedWeek = Omit<Draft, "existing" | "slingMode">;

/** The part of HiGHS' API the scheduler uses: solves of LP text, and the persistent model the first solve's search works on. */
export interface Solver extends SearchSolver {
  solve(
    lp: string,
    options: Record<string, unknown>,
  ): { Status: string; ObjectiveValue?: number; Columns: Record<string, { Primal: number }> };
}

// --- Small helpers --------------------------------------------------------

type Term = [number, string];

function linear(terms: Term[]): string {
  let out = "";
  for (const [c, v] of terms) {
    if (c === 0) continue;
    const coef = Math.abs(c) === 1 ? "" : `${+Math.abs(c).toFixed(6)} `;
    out += `${out ? (c < 0 ? " - " : " + ") : c < 0 ? "- " : ""}${coef}${v}`;
  }
  return out;
}

const fmt = (n: number) => String(+n.toFixed(6));

interface Interval {
  start: number; // minutes from midnight
  end: number;
}

const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;

/** A shift the model can't change: from Sling, or a draft shift being kept. */
interface Fixed extends Interval {
  userId: number;
  date: string;
  kind: "center" | "remote" | "program" | "other";
  programId: number | null;
  /** The draft shift, when it's one; null for a Sling shift. */
  draft: DraftShift | null;
  /** Minutes of drive each way around a program shift, during which the person is busy; 0 otherwise. */
  drive: number;
}

/** The time a fixed shift keeps its person busy: a program shift with the drive each way. */
function busyOf(f: Interval & { drive: number }): Interval {
  return { start: Math.max(0, f.start - f.drive), end: Math.min(DAY, f.end + f.drive) };
}

/** The part of a shift on `date`, in minutes. Shifts running past midnight end at 24:00. */
function shiftInterval(s: SlingShift): Interval {
  return { start: toMinutes(s.start), end: s.endDate === s.date ? toMinutes(s.end) : DAY };
}

const canTeachAnything = (e: Employee) => e.role !== "front_desk";
const canTeach = (e: Employee, level: Level) => canTeachAnything(e) && (e.maxGrade === null || level.lastGrade <= e.maxGrade);
/**
 * Instructors of the level one instructor of a person's time at the center is
 * worth: their own ratio over the level's (roster), or 1. Online teaching
 * always uses the level's ratio.
 */
const ratioFactor = (e: Employee, level: Level) => (e.studentsPerInstructor ? e.studentsPerInstructor / level.inCenterRatio : 1);

// --- The model ------------------------------------------------------------

interface DayPlan {
  date: string;
  d: number; // index in the week
  /** Blocks (start minute) when the center is open. */
  open: Set<number>;
  /** Blocks the presence rules apply to: opening hours plus setup before and cleanup after. */
  presence: Set<number>;
  /** Blocks in which center shifts may be drafted: open hours, appointments, setup and cleanup. */
  centerBlocks: number[];
  /** Blocks shown in the coverage report. */
  reportBlocks: number[];
  /** Instructors needed per block start, per level ID, for students not in privates. */
  inCenter: Map<number, Map<number, number>>;
  /**
   * Of `inCenter`, the instructors that may be short at the lesser cost: the
   * gap between the level's ratio and the hard line (settings.maxStudentsPerInstructor).
   * Only levels stricter than the hard line have one.
   */
  inCenterMild: Map<number, Map<number, number>>;
  online: Map<number, Map<number, number>>;
  /** Blocks remote shifts may use: those with online students, privates included. */
  remoteBlocks: number[];
  /** Online appointments at usual times, including private sessions. */
  usualRemote: Set<number>;
  privates: Private[];
  events: EventPlan[];
  /**
   * Write-up minutes per instructor-minute of teaching, per level ID, for
   * in-center and online students: the day's expected visits times
   * writeUpMinutes, spread over the instructors they need. Empty with write-ups off.
   */
  writeUpRate: { inCenter: Map<number, number>; online: Map<number, number> };
}

/** A private session to staff, in whole blocks. */
interface Private {
  key: string;
  session: PrivateSession;
  level: Level;
  start: number;
  end: number;
  blocks: number[];
  vars: { e: number; v: string }[];
  short: string;
}

/** An assessment or conference to staff, in whole blocks (buffers included). */
interface EventPlan {
  key: string;
  event: StaffedEvent;
  blocks: number[];
  vars: { e: number; v: string }[];
  short: string;
}

/** Whether someone may run this kind of event (Roster tab). */
const runsEvent = (e: Employee, event: StaffedEvent) =>
  event.kind === "assessment" ? e.assessments : event.kind === "conference" ? e.conferences : false;

interface PersonDay {
  /** Blocks free for new work (available, no time off, no existing shift). */
  free: Set<number>;
  /** Blocks available at all (ignoring existing shifts), for gap explanations. */
  available: Set<number>;
  /** Blocks of approved time off. */
  timeOff: Set<number>;
  /** Blocks they'd be available but for time off. */
  offAvailable: Set<number>;
  /** Blocks with no time off and no existing shift, available or not: where a program's drive may go. */
  clear: Set<number>;
  /** Blocks of an existing shift at the center, and on a remote shift. */
  fixedCenter: Set<number>;
  fixedRemote: Set<number>;
}

interface Session {
  key: string;
  program: SchoolProgram;
  date: string;
  d: number;
  start: number;
  end: number;
  /** The session plus the drive each way: the time the person is busy (the shift is just the session). */
  busy: Interval;
  existing: number;
  /** Draft shifts being kept for this session. */
  kept: DraftShift[];
  vars: { e: number; v: string }[];
  short: string;
}

/** The week's shifts already in Sling (not the app's own), as fixed shifts. */
function slingFixed(input: Pick<SchedulerInput, "fixedShifts" | "dates" | "programs" | "settings">): Fixed[] {
  const { settings } = input;
  return input.fixedShifts
    .filter((s) => s.userId !== null && input.dates.includes(s.date))
    .map((s): Fixed => {
      const program = s.locationId === null ? undefined : input.programs.find((p) => p.slingLocationId === s.locationId);
      const kind: Fixed["kind"] =
        settings.slingCenterLocationId !== null && s.locationId === settings.slingCenterLocationId
          ? "center"
          : settings.slingRemoteLocationId !== null && s.locationId === settings.slingRemoteLocationId
            ? "remote"
            : program
              ? "program"
              : "other";
      return {
        ...shiftInterval(s),
        userId: s.userId!,
        date: s.date,
        kind,
        programId: kind === "program" ? program!.id : null,
        draft: null,
        drive: kind === "program" ? program!.travelMinutes : 0,
      };
    });
}

/** The week's shifts already in Sling, for showing next to the draft's. */
export function existingShifts(input: Pick<SchedulerInput, "fixedShifts" | "dates" | "programs" | "settings" | "employees">): ExistingShift[] {
  const names = new Map(input.employees.map((e) => [e.slingUserId, e.name]));
  const status = new Map(input.fixedShifts.map((s) => [s.id, s.status]));
  const ids = input.fixedShifts.filter((s) => s.userId !== null && input.dates.includes(s.date)).map((s) => s.id);
  return slingFixed(input)
    .map((f, i) => ({
      slingId: ids[i]!,
      slingUserId: f.userId,
      name: names.get(f.userId) ?? `Sling user ${f.userId}`,
      date: f.date,
      start: fromMinutes(f.start),
      end: fromMinutes(f.end),
      where: f.kind,
      programId: f.programId,
      published: status.get(ids[i]!) !== "planning",
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.name.localeCompare(b.name));
}

function buildWeekModel(input: SchedulerInput, phase: "headcount" | "full") {
  const { settings, levels } = input;
  const W: CostWeights = { ...DEFAULT_WEIGHTS, ...input.weights };
  const warnings: string[] = [];
  const levelById = new Map(levels.map((l) => [l.id, l]));

  const people = input.employees.filter((e) => e.active && e.schedulable);
  const onRoster = new Map(input.employees.map((e) => [e.slingUserId, e]));
  const fixedOf = (s: DraftShift): Fixed => ({
    start: toMinutes(s.start),
    end: toMinutes(s.end),
    userId: s.slingUserId,
    date: s.date,
    kind: s.where,
    programId: s.programId,
    draft: s,
    drive: s.where === "program" ? (input.programs.find((p) => p.id === s.programId)?.travelMinutes ?? 0) : 0,
  });
  // Recurring center shifts that give way to programs are drafted, held to
  // their times unless a program session takes part of one (below), rather
  // than fixed. One that can't be drafted as it is stays fixed.
  const givingWay = input.draftNew ? input.keep.filter((s) => s.givesWay && s.where === "center" && input.dates.includes(s.date)) : [];
  const fixed: Fixed[] = [
    ...slingFixed(input),
    ...input.keep.filter((s) => input.dates.includes(s.date) && !givingWay.includes(s)).map(fixedOf),
  ];

  if (settings.slingCenterLocationId === null) {
    warnings.push("The center's Sling location isn't set (Center tab), so existing Sling shifts don't count toward coverage.");
  }
  if (input.hours.length === 0) warnings.push("No opening hours are set (Center tab), so the presence rules aren't applied.");

  // Days: open blocks, the blocks shifts may use, and demand per level.
  const setupBlocks = Math.ceil(settings.setupMinutes / BLOCK);
  const cleanupBlocks = Math.ceil(settings.cleanupMinutes / BLOCK);
  // Drafts saved before privates were staffed apart have none: their privates count at the ratios.
  const privatesById = input.privates;
  // Drafts saved before write-ups were counted have no setting: none then.
  const writeUpMinutes = settings.writeUpMinutes ?? 0;
  // Drafts saved before the two tiers of shortfall have no hard line: every shortfall is the worse kind then.
  const hardLine = settings.maxStudentsPerInstructor ?? 0;
  const days: DayPlan[] = input.dates.map((date, d) => {
    const open = new Set<number>();
    const presence = new Set<number>();
    for (const h of openWindows(input.hours, input.closures, date)) {
      const from = Math.floor(toMinutes(h.open) / BLOCK) * BLOCK;
      for (let t = from; t < toMinutes(h.close); t += BLOCK) open.add(t);
      for (let t = Math.max(0, from - setupBlocks * BLOCK); t < Math.min(DAY, toMinutes(h.close) + settings.cleanupMinutes); t += BLOCK) presence.add(t);
    }
    const inCenter = new Map<number, Map<number, number>>();
    const inCenterMild = new Map<number, Map<number, number>>();
    const online = new Map<number, Map<number, number>>();
    const usualRemote = new Set<number>();
    const demandDay = input.demand.find((x) => x.date === date);
    for (const block of demandDay?.blocks ?? []) {
      const t = toMinutes(block.time);
      // The arrival margin's students (server/arrivals.ts) are staffed at the ratios like the rest.
      for (const id of new Set([...Object.keys(block.students), ...Object.keys(block.margin ?? {})])) {
        const level = levelById.get(Number(id));
        if (!level) continue;
        const count = block.students[level.id] ?? { inCenter: 0, online: 0 };
        const margin = phase === "full" ? block.margin?.[level.id] : undefined;
        // Students in privates are staffed one by one below, not at the ratios.
        const priv = privatesById ? block.privates?.[level.id] : undefined;
        const inCenterShared = count.inCenter - (priv?.inCenter ?? 0) + (margin?.inCenter ?? 0);
        const usualOnline = count.online - (priv?.online ?? 0);
        if (usualOnline > 1e-9) usualRemote.add(t);
        const onlineShared = usualOnline + (margin?.online ?? 0);
        if (inCenterShared > 1e-9) {
          const m = inCenter.get(t) ?? new Map<number, number>();
          m.set(level.id, inCenterShared / level.inCenterRatio);
          inCenter.set(t, m);
          // Short of the level's ratio but within the hard line is the lesser shortfall.
          if (hardLine > level.inCenterRatio) {
            const mild = inCenterMild.get(t) ?? new Map<number, number>();
            mild.set(level.id, inCenterShared / level.inCenterRatio - inCenterShared / hardLine);
            inCenterMild.set(t, mild);
          }
        }
        if (onlineShared > 1e-9) {
          const m = online.get(t) ?? new Map<number, number>();
          m.set(level.id, onlineShared / level.onlineRatio);
          online.set(t, m);
        }
      }
    }
    const privates: Private[] = (privatesById ?? [])
      .filter((p) => p.date === date && levelById.has(p.levelId) && p.weight > 0)
      .map((session, k) => {
        const start = Math.floor(toMinutes(session.start) / BLOCK) * BLOCK;
        const end = Math.min(DAY, Math.ceil((toMinutes(session.start) + session.minutes) / BLOCK) * BLOCK);
        const blocks: number[] = [];
        for (let t = start; t < end; t += BLOCK) blocks.push(t);
        const key = `${d}_${k}`;
        return { key, session, level: levelById.get(session.levelId)!, start, end, blocks, vars: [], short: `pvs_${key}` };
      });
    // Events that are neither assessments nor conferences aren't staffed (they're still listed).
    const events: EventPlan[] = (input.events ?? [])
      .filter((ev) => ev.date === date && ev.minutes > 0 && ev.kind !== "other")
      .map((event, k) => {
        const blocks: number[] = [];
        for (let t = toMinutes(event.start); t < toMinutes(event.start) + event.minutes; t += BLOCK) blocks.push(t);
        const key = `${d}_${k}`;
        return { key, event, blocks, vars: [], short: `evs_${key}` };
      });
    for (const p of privates) if (p.session.online) for (const t of p.blocks) usualRemote.add(t);
    const remoteBlocks = [...new Set([...online.keys(), ...usualRemote])].sort((a, b) => a - b);
    // Center shifts may run from setup before the first open or busy block to cleanup after the last.
    // Open blocks, not presence: presence already includes setup and cleanup, which would add them twice.
    const busy = [
      ...open,
      ...inCenter.keys(),
      ...privates.filter((p) => !p.session.online).flatMap((p) => p.blocks),
      ...events.flatMap((ev) => ev.blocks),
    ];
    const centerBlocks: number[] = [];
    if (busy.length) {
      const first = Math.max(0, Math.min(...busy) - setupBlocks * BLOCK);
      const last = Math.min(DAY - BLOCK, Math.max(...busy) + cleanupBlocks * BLOCK);
      for (let t = first; t <= last; t += BLOCK) centerBlocks.push(t);
    }
    const shown = [...centerBlocks, ...remoteBlocks];
    for (const f of [...fixed, ...givingWay.map(fixedOf)]) {
      if (f.date !== date || f.kind !== "center") continue;
      for (let t = Math.floor(f.start / BLOCK) * BLOCK; t < f.end; t += BLOCK) shown.push(t);
    }
    const reportBlocks: number[] = [];
    if (shown.length) for (let t = Math.min(...shown); t <= Math.max(...shown); t += BLOCK) reportBlocks.push(t);
    // Write-up rates: when teaching just meets the need (arrival margin
    // included), the day's write-ups come to writeUpMinutes per expected visit.
    const writeUpRate = { inCenter: new Map<number, number>(), online: new Map<number, number>() };
    if (writeUpMinutes > 0) {
      for (const [id, visits] of Object.entries(demandDay?.visits ?? {})) {
        const levelId = Number(id);
        for (const place of ["inCenter", "online"] as const) {
          const need = [...(place === "inCenter" ? inCenter : online).values()].reduce((a, m) => a + (m.get(levelId) ?? 0), 0);
          if (visits[place] > 1e-9 && need > 1e-9) writeUpRate[place].set(levelId, (writeUpMinutes * visits[place]) / (need * BLOCK));
        }
      }
    }
    return { date, d, open, presence, centerBlocks, reportBlocks, inCenter, inCenterMild, online, remoteBlocks, usualRemote, privates, events, writeUpRate };
  });

  const approvedTimeOff = input.timeOff.filter((t) => t.approved);

  // The recurring shifts that give way, as drafted center time. One stays
  // fixed when its person isn't scheduled, or it can't be drafted whole:
  // shorter than their shortest shift or longer than the longest, or with
  // time off then or another fixed shift of theirs that day. Its blocks are
  // center blocks for its person even outside the day's (centerBlocksOf):
  // the owner's starts before the center opens.
  const flexible: { shift: DraftShift; i: number; d: number; start: number; end: number; blocks: number[] }[] = [];
  for (const s of givingWay) {
    const i = people.findIndex((e) => e.slingUserId === s.slingUserId);
    const d = input.dates.indexOf(s.date);
    const iv = { start: toMinutes(s.start), end: toMinutes(s.end) };
    const blocks: number[] = [];
    for (let t = Math.floor(iv.start / BLOCK) * BLOCK; t < iv.end; t += BLOCK) blocks.push(t);
    const e = people[i];
    const drafted =
      !!e &&
      blocks.length >= Math.ceil((e.minShiftMinutes ?? settings.minShiftMinutes) / BLOCK) &&
      blocks.length <= Math.floor(settings.maxShiftMinutes / BLOCK) &&
      !approvedTimeOff.some((t) => {
        const off = t.userId === s.slingUserId ? timeOffOn(t, s.date) : null;
        return !!off && overlaps(off, { start: blocks[0]!, end: blocks.at(-1)! + BLOCK });
      }) &&
      !fixed.some((f) => f.userId === s.slingUserId && f.date === s.date);
    if (drafted) flexible.push({ shift: s, i, d, ...iv, blocks });
    else fixed.push(fixedOf(s));
  }
  /** The blocks a person's center shift may use on a day: the day's, and their recurring shift's there that gives way. */
  const centerBlocksOf = (i: number, d: number) => {
    const own = flexible.filter((f) => f.i === i && f.d === d).flatMap((f) => f.blocks);
    return own.length ? [...new Set([...days[d]!.centerBlocks, ...own])].sort((a, b) => a - b) : days[d]!.centerBlocks;
  };

  // People's days: availability, time off and existing shifts.
  const pending = input.timeOff.filter((t) => !t.approved && t.userId !== null && onRoster.has(t.userId));
  for (const t of pending) {
    warnings.push(`${onRoster.get(t.userId!)!.name} has time off waiting for approval (${t.startDate}${t.endDate !== t.startDate ? ` to ${t.endDate}` : ""}). It's ignored until approved.`);
  }

  const personDays: PersonDay[][] = people.map((e, i) => {
    const pattern = availabilityOn(e, input.dates[0]!);
    const laterPatterns = e.availability.filter((p) => p.effectiveFrom > input.dates[0]! && p.effectiveFrom <= input.dates.at(-1)!);
    if (!pattern && laterPatterns.length === 0 && input.draftNew) warnings.push(`${e.name} has no availability entered for this week, so they aren't drafted.`);
    return days.map(({ date, d }) => {
      const windows = (availabilityOn(e, date)?.windows ?? []).filter((w) => w.weekday === weekday(date));
      const off = approvedTimeOff.filter((t) => t.userId === e.slingUserId).flatMap((t) => timeOffOn(t, date) ?? []);
      const theirs = fixed.filter((f) => f.userId === e.slingUserId && f.date === date);
      const fixedCenter = new Set<number>();
      const fixedRemote = new Set<number>();
      const fixedAny = new Set<number>();
      for (const f of theirs) {
        const busy = busyOf(f);
        for (let t = Math.floor(busy.start / BLOCK) * BLOCK; t < busy.end; t += BLOCK) {
          fixedAny.add(t);
          if (t < f.start || t >= f.end) continue; // the drive
          if (f.kind === "center") fixedCenter.add(t);
          else if (f.kind === "remote") fixedRemote.add(t);
        }
      }
      const available = new Set<number>();
      const free = new Set<number>();
      const timeOff = new Set<number>();
      const offAvailable = new Set<number>();
      for (let t = 0; t < DAY; t += BLOCK) if (off.some((o) => overlaps(o, { start: t, end: t + BLOCK }))) timeOff.add(t);
      for (const w of windows) {
        for (let t = Math.ceil(toMinutes(w.start) / BLOCK) * BLOCK; t + BLOCK <= toMinutes(w.end); t += BLOCK) {
          if (timeOff.has(t)) {
            offAvailable.add(t);
            continue;
          }
          available.add(t);
          if (!fixedAny.has(t) && input.draftNew) free.add(t);
        }
      }
      // A recurring shift that gives way is theirs to work, available or not.
      for (const f of flexible) {
        if (f.i !== i || f.d !== d) continue;
        for (const t of f.blocks) {
          available.add(t);
          free.add(t);
        }
      }
      const clear = new Set<number>();
      if (input.draftNew) for (let t = 0; t < DAY; t += BLOCK) if (!timeOff.has(t) && !fixedAny.has(t)) clear.add(t);
      return { free, available, timeOff, clear, fixedCenter, fixedRemote, offAvailable };
    });
  });

  // Hours given up to time off: what they usually work in its blocks. A
  // weekday with recurring shifts is those; otherwise it's the average of the
  // last four weeks' shifts that weekday, over the weeks they worked at all.
  // Time off on a day they don't usually work gives up nothing.
  const history = input.history ?? input.lastWeek ?? [];
  const weekIndex = (date: string) => Math.floor((Date.parse(input.dates[0]!) - Date.parse(date)) / (7 * 86_400_000));
  const shiftBlocks = (start: string, end: string) => {
    const blocks: number[] = [];
    for (let t = Math.floor(toMinutes(start) / BLOCK) * BLOCK; t < toMinutes(end); t += BLOCK) blocks.push(t);
    return blocks;
  };
  const timeOffHours: number[] = people.map((e, i) => {
    const theirs = history.filter((s) => s.userId === e.slingUserId);
    const weeksWorked = new Set(theirs.map((s) => weekIndex(s.date))).size;
    let minutes = 0;
    for (const day of days) {
      const off = personDays[i]![day.d]!.timeOff;
      if (!off.size) continue;
      const wd = weekday(day.date);
      const recurring = e.recurringShifts.filter((r) => r.weekday === wd);
      if (recurring.length) {
        for (const r of recurring) minutes += shiftBlocks(r.start, r.end).filter((t) => off.has(t)).length * BLOCK;
      } else if (weeksWorked) {
        let past = 0;
        for (const s of theirs.filter((s) => weekday(s.date) === wd)) past += shiftBlocks(s.start, s.end).filter((t) => off.has(t)).length * BLOCK;
        minutes += past / weeksWorked;
      }
    }
    return minutes / 60;
  });

  // --- Variables and constraints ---
  const obj: Term[] = [];
  // What each term of the objective is about, for Draft.cost. A term made of
  // several costs on one variable lists its parts; they add up, in order, to
  // its coefficient, so the LP is the same as without them.
  const kinds = new WeakMap<Term, [CostKind, number][]>();
  const tag = (kind: CostKind, c: number, v: string): Term => {
    const term: Term = [c, v];
    kinds.set(term, [[kind, c]]);
    return term;
  };
  const mixed = (v: string, parts: [CostKind, number][]): Term => {
    const term: Term = [parts.slice(1).reduce((c, [, x]) => c + x, parts[0]![1]), v];
    kinds.set(term, parts);
    return term;
  };
  // Only a coverage gap can justify another person-day. Keep these costs
  // in the full objective too, when choosing who works and for how long.
  const coverageObj: Term[] = [];
  const coverageCost = (weight: number, variable: string, kind: CostKind = "coverage") => {
    const term = tag(kind, weight, variable);
    coverageObj.push(term);
    obj.push(term);
  };
  // Break placement, load and arrival waves enter during capped refinement
  // and remain in the final solve with shifts fixed.
  const placementObj: Term[] = [];
  const placementRows: string[] = [];
  // Who has each visit's students (switches): in the second solve, and in the
  // search's polish, which may move shifts to keep students with one instructor.
  const switchObj: Term[] = [];
  const switchRows: string[] = [];
  const rows: string[] = [];
  /** Each yes/no, with the person and day it's about: the first solve's search frees them by day and by person. */
  const binaries = new Map<string, { person: number; day: number }>();
  const row = (terms: Term[], sense: "<=" | ">=" | "=", rhs: number) => {
    const lhs = linear(terms);
    if (lhs) rows.push(` r${rows.length}: ${lhs} ${sense} ${fmt(rhs)}`);
  };
  const placementRow = (terms: Term[], sense: "<=" | ">=" | "=", rhs: number) => {
    const lhs = linear(terms);
    if (lhs) placementRows.push(` q${placementRows.length}: ${lhs} ${sense} ${fmt(rhs)}`);
  };
  const switchRow = (terms: Term[], sense: "<=" | ">=" | "=", rhs: number) => {
    const lhs = linear(terms);
    if (lhs) switchRows.push(` sl${switchRows.length}: ${lhs} ${sense} ${fmt(rhs)}`);
  };
  const bin = (name: string, person: number, day: number) => {
    binaries.set(name, { person, day });
    return name;
  };

  const onVar = new Map<string, string>(); // `${e}:${d}:${t}` -> on var
  const rmVar = new Map<string, string>();
  const occupancy = new Map<string, string[]>(); // binaries that occupy a person in a block
  const occupy = (key: string, v: string) => occupancy.set(key, [...(occupancy.get(key) ?? []), v]);
  const hoursTerms: Term[][] = people.map(() => []);
  const tcVars = new Map<string, Term[]>(); // `${d}:${t}:${level}` -> teaching terms (in-center)
  const toVars = new Map<string, Term[]>(); // online
  const teachVar = new Map<string, string>(); // `${e}:${d}:${t}:${level}:${c|o}` -> that person's teaching var there
  const teachOf = new Map<string, string[]>(); // `${e}:${d}:${t}` -> that person's teaching vars there
  const privOf = new Map<string, string[]>(); // `${e}:${d}:${t}` -> that person's private-session vars there
  const privEnds = new Map<string, Term[]>(); // `${e}:${d}:${t}` -> write-up minutes of their privates ending in that block
  const evOf = new Map<string, string[]>(); // `${e}:${d}:${t}` -> that person's event vars there
  const wuVar = new Map<string, string>(); // `${e}:${d}:${t}` -> write-up var
  const blVar = new Map<string, string>(); // backlog at the block's end
  const wlVar = new Map<string, string>(); // write-ups left when the shift ends after the block
  const breakOf = new Map<string, Term[]>(); // `${e}:${d}:${t}` -> that person's break vars there, by the share of the block
  const breakVars: { i: number; d: number; kind: "center" | "remote"; t: number; v: string }[] = []; // where each break could start
  const breakBlocks = settings.breakMinutes > 0 ? Math.ceil(settings.breakMinutes / BLOCK) : 0;
  const breakAfterBlocks = Math.max(1, Math.ceil(settings.breakAfterMinutes / BLOCK));
  const teachTerms: Term[][] = people.map(() => []); // for teaching limits
  const centerTime: Term[][] = people.map(() => []);
  const centerTimeFixed: number[] = people.map(() => 0);
  const minBlocks = (e: Employee) => Math.ceil((e.minShiftMinutes ?? settings.minShiftMinutes) / BLOCK);
  // Blocks of a center shift that must be worked even with program time next to it.
  const minCenterBlocks = Math.ceil(settings.minCenterMinutes / BLOCK);
  const maxBlocks = Math.floor(settings.maxShiftMinutes / BLOCK);
  const homeTravel = Math.ceil(settings.homeTravelMinutes / BLOCK);

  // Last week's pattern: for each person, the blocks they worked on each
  // weekday. Null for someone with no shifts last week (new, or away), who
  // has no pattern to keep to.
  const consistencyWeight = [0, W.weekConsistencyLight, W.weekConsistencyStrong][settings.weekConsistency] ?? 0;
  const lastWeek = input.lastWeek ?? [];
  const pattern: (Map<number, Set<number>> | null)[] = people.map((e) => {
    const theirs = lastWeek.filter((s) => s.userId === e.slingUserId);
    if (!theirs.length) return null;
    const m = new Map<number, Set<number>>();
    for (const s of theirs) {
      const set = m.get(weekday(s.date)) ?? new Set<number>();
      for (let t = Math.floor(toMinutes(s.start) / BLOCK) * BLOCK; t < toMinutes(s.end); t += BLOCK) set.add(t);
      m.set(weekday(s.date), set);
    }
    return m;
  });
  const isNewTime = (i: number, date: string, t: number) => !!pattern[i] && !pattern[i]!.get(weekday(date))?.has(t);
  const newTimeCost = (i: number, date: string, t: number) => (isNewTime(i, date, t) ? consistencyWeight : 0);
  if (consistencyWeight > 0 && input.draftNew && lastWeek.length === 0) {
    warnings.push("Nobody had shifts last week, so there was no pattern to stay consistent with.");
  }

  // School program sessions.
  const sessions: Session[] = [];
  for (const program of input.programs.filter((p) => p.active)) {
    // Each person's priority tier here (1 is first choice); drafts send the
    // higher tiers first, and the unranked last when anyone is ranked.
    const tierOf = new Map(
      people.flatMap((e) => programTiersOf(e).filter((t) => t.programId === program.id).map((t) => [e.slingUserId, t.tier] as const)),
    );
    for (const day of days) {
      if (programClosedOn(program, day.date)) continue;
      for (const s of program.sessions.filter((x) => x.weekday === weekday(day.date))) {
        const start = toMinutes(s.start);
        const end = toMinutes(s.end);
        const busy = { start: Math.max(0, start - program.travelMinutes), end: Math.min(DAY, end + program.travelMinutes) };
        const here = fixed.filter((f) => f.date === day.date && f.kind === "program" && f.programId === program.id && overlaps(f, { start, end }));
        const existing = here.filter((f) => !f.draft).length;
        const kept = here.flatMap((f) => (f.draft ? [f.draft] : []));
        const key = `${program.id}_${day.d}_${start}`;
        const session: Session = { key, program, date: day.date, d: day.d, start, end, busy, existing, kept, vars: [], short: `ps_${key}` };
        people.forEach((e, i) => {
          if (!canTeachAnything(e)) return;
          const pd = personDays[i]![day.d]!;
          // Availability covers the session; the drive each way needs only to be
          // clear of time off and other shifts (people enter the session's time).
          for (let t = Math.floor(busy.start / BLOCK) * BLOCK; t < busy.end; t += BLOCK) {
            const inSession = t >= start && t + BLOCK <= end;
            if (!(inSession ? pd.free : pd.clear).has(t)) return;
          }
          const v = bin(`p_${i}_${key}`, i, day.d);
          session.vars.push({ e: i, v });
          for (let t = Math.floor(busy.start / BLOCK) * BLOCK; t < busy.end; t += BLOCK) occupy(`${i}:${day.d}:${t}`, v);
          hoursTerms[i]!.push([(end - start) / 60, v]);
          const tier = tierOf.get(e.slingUserId);
          if (tier !== undefined) obj.push(tag("programs", W.programTier * (tier - 1), v));
          else if (tierOf.size) obj.push(tag("programs", W.notAssigned, v));
          if (e.avoidProgramIds.includes(program.id)) obj.push(tag("programs", W.avoidProgram, v));
          let newBlocks = 0;
          for (let t = Math.floor(start / BLOCK) * BLOCK; t < end; t += BLOCK) if (isNewTime(i, day.date, t)) newBlocks++;
          obj.push(tag("consistency", consistencyWeight * newBlocks, v));
        });
        const needed = Math.max(0, program.instructorsNeeded - existing - kept.length);
        if (needed > 0 || session.vars.length) {
          coverageCost(W.programShort, session.short, "programs");
          // A person already working elsewhere today doesn't raise the
          // daily count. Don't let hours preferences overfill a session.
          row([...session.vars.map(({ v }) => [1, v] as Term), [1, session.short]], "=", needed);
        }
        sessions.push(session);
      }
    }
  }

  // A recurring shift that gives way may be shortened for a session of a
  // program its person is ranked for whose trip (the drive each way) overlaps
  // it: the shift's blocks in the trip, and the shorter side left over (one
  // shift a day), are then excused. Each such session costs recurringGiveWay
  // to them, a coverage cost so even the first solve (which has no tier
  // costs) weighs it above another person's day. It's under one tier's cost,
  // so it goes after others of the person's tier but before any lower tier.
  const giveWays = flexible.map((f) => {
    const ranked = new Set(programTiersOf(people[f.i]!).map((t) => t.programId));
    const options = sessions
      .filter((s) => s.d === f.d && ranked.has(s.program.id) && overlaps(s.busy, f))
      .flatMap((session) => {
        const v = session.vars.find((x) => x.e === f.i)?.v;
        if (!v) return [];
        const before = f.blocks.filter((t) => t + BLOCK <= session.busy.start);
        const after = f.blocks.filter((t) => t >= session.busy.end);
        const kept = new Set(after.length >= before.length ? after : before);
        return [{ session, v, excused: new Set(f.blocks.filter((t) => !kept.has(t))) }];
      });
    for (const o of options) coverageCost(W.recurringGiveWay, o.v, "programs");
    return { ...f, options };
  });

  // Program time next to each person's day, for minimum shift lengths: their
  // sessions that could be drafted (with the drive each way) and their
  // existing or kept program shifts, in whole blocks.
  const programsNear = new Map<string, { v: string | null; start: number; end: number }[]>();
  const addNear = (i: number, d: number, p: { v: string | null; start: number; end: number }) =>
    programsNear.set(`${i}:${d}`, [...(programsNear.get(`${i}:${d}`) ?? []), p]);
  for (const s of sessions) {
    for (const { e, v } of s.vars) addNear(e, s.d, { v, start: Math.floor(s.busy.start / BLOCK) * BLOCK, end: Math.ceil(s.busy.end / BLOCK) * BLOCK });
  }
  people.forEach((e, i) => {
    for (const f of fixed) {
      if (f.userId !== e.slingUserId || f.kind !== "program") continue;
      const busy = busyOf(f);
      addNear(i, input.dates.indexOf(f.date), { v: null, start: Math.floor(busy.start / BLOCK) * BLOCK, end: Math.ceil(busy.end / BLOCK) * BLOCK });
    }
  });

  // Each person's shift starts per day, for counting the days they work.
  const dayStarts = new Map<string, string[]>();
  // Each person's center shift starts per day, with their block: when they'd arrive.
  const centerStarts = new Map<string, { t: number; v: string }[]>();
  people.forEach((e, i) => {
    const labor = 1 - Math.max(-100, Math.min(100, e.priority)) * 0.002;
    const avoid = e.preferences.filter((p) => p.kind === "avoid");
    const prefer = e.preferences.filter((p) => p.kind === "prefer");
    const preferenceCost = (date: string, t: number) => {
      const wd = weekday(date);
      const inside = (w: { weekday: number; start: string; end: string }) => w.weekday === wd && t >= toMinutes(w.start) && t < toMinutes(w.end);
      return (avoid.some(inside) ? W.avoid : 0) + (prefer.some(inside) ? W.prefer : 0);
    };

    for (const day of days) {
      const pd = personDays[i]![day.d]!;
      const wfh = e.wfhWeekdays.includes(weekday(day.date));
      const starts: string[] = [];

      // Center shift: on_b and st_b.
      const blocks = centerBlocksOf(i, day.d).filter((t) => pd.free.has(t));
      const has = new Set(blocks);
      const min = minBlocks(e);
      const dayOn: string[] = [];
      // The minimum length as, per block u, the starts within it before u:
      //   Σ st_s ≤ on_u,  s in (u − min, u]
      // rather than on_u ≥ st_s for each (Rajan and Takriti's turn-on
      // inequalities): tighter, and still exact, since two starts that both
      // need u would need the block before the second off and on at once.
      const upAt = new Map<number, string[]>();
      const needUp = (u: number, st: string) => upAt.set(u, [...(upAt.get(u) ?? []), st]);
      for (const t of blocks) {
        const b = t / BLOCK;
        const on = bin(`on_${i}_${day.d}_${b}`, i, day.d);
        onVar.set(`${i}:${day.d}:${t}`, on);
        dayOn.push(on);
        occupy(`${i}:${day.d}:${t}`, on);
        hoursTerms[i]!.push([BLOCK / 60, on]);
        centerTime[i]!.push([1, on]);
        obj.push(mixed(on, [
          ["labor", W.labor * labor],
          ["preferences", wfh ? W.wfhAtCenter : 0],
          ["preferences", preferenceCost(day.date, t)],
          ["consistency", newTimeCost(i, day.date, t)],
        ]));
        // A start is allowed where a whole minimum-length shift fits. Program
        // time right before or after the shift counts toward the minimum: block
        // k of the shift needn't be worked if a program session (with its
        // drive) ends where the shift starts and makes up the rest, or starts
        // at or before block k and makes up the rest. The first minCenterBlocks
        // are always worked, whatever program time is next to the shift.
        const near = programsNear.get(`${i}:${day.d}`) ?? [];
        const needs: { k: number; terms: Term[] }[] = [];
        let fits = true;
        for (let k = 1; k < min; k++) {
          const excused = k < minCenterBlocks ? [] : near.filter((p) => {
            const length = (p.end - p.start) / BLOCK;
            if (p.end === t) return k >= min - length;
            const j = (p.start - t) / BLOCK;
            return j >= 1 && j <= k && j + length >= min;
          });
          if (excused.some((p) => p.v === null)) continue; // an existing program shift makes it up
          const terms: Term[] = [
            ...(has.has(t + k * BLOCK) ? ([[1, `on_${i}_${day.d}_${b + k}`]] as Term[]) : []),
            ...excused.map((p) => [1, p.v!] as Term),
          ];
          if (!terms.length) fits = false;
          needs.push({ k, terms });
        }
        const prev = onVar.get(`${i}:${day.d}:${t - BLOCK}`);
        if (fits) {
          const st = bin(`st_${i}_${day.d}_${b}`, i, day.d);
          starts.push(st);
          centerStarts.set(`${i}:${day.d}`, [...(centerStarts.get(`${i}:${day.d}`) ?? []), { t, v: st }]);
          obj.push(tag("shift starts", W.shiftStart, st));
          row([[1, st], [-1, on], ...(prev ? ([[1, prev]] as Term[]) : [])], ">=", 0);
          needUp(t, st);
          for (const { k, terms } of needs) {
            // Only a plain on ≥ st joins the sums; rows a program can excuse stay as they are.
            if (terms.length === 1 && terms[0]![1] === `on_${i}_${day.d}_${b + k}`) needUp(t + k * BLOCK, st);
            else row([...terms, [-1, st]], ">=", 0);
          }
        } else {
          // No shift can start here: only continue one.
          row([[1, on], ...(prev ? ([[-1, prev]] as Term[]) : [])], "<=", 0);
        }
      }
      for (const [u, sts] of upAt) row([[1, onVar.get(`${i}:${day.d}:${u}`)!], ...sts.map((v) => [-1, v] as Term)], ">=", 0);
      if (dayOn.length) row(dayOn.map((v) => [1, v] as Term), "<=", maxBlocks);

      // Remote shift: only in blocks with online students, never on a work-from-home day.
      if (e.canWorkRemote && !wfh && canTeachAnything(e)) {
        const remoteBlocks = day.remoteBlocks.filter((t) => pd.free.has(t));
        // An adjacent margin-only block mustn't make a previously valid
        // short remote shift infeasible when refinement starts.
        const rhas = new Set(remoteBlocks.filter((t) => day.usualRemote.has(t)));
        const dayRm: string[] = [];
        const upAtR = new Map<number, string[]>(); // the minimum length, as for center shifts
        const needUpR = (u: number, rs: string) => upAtR.set(u, [...(upAtR.get(u) ?? []), rs]);
        for (const t of remoteBlocks) {
          const b = t / BLOCK;
          const rm = bin(`rm_${i}_${day.d}_${b}`, i, day.d);
          rmVar.set(`${i}:${day.d}:${t}`, rm);
          dayRm.push(rm);
          occupy(`${i}:${day.d}:${t}`, rm);
          hoursTerms[i]!.push([BLOCK / 60, rm]);
          obj.push(mixed(rm, [
            ["labor", W.remoteLabor * labor],
            ["preferences", preferenceCost(day.date, t)],
            ["consistency", newTimeCost(i, day.date, t)],
          ]));
          // Travel between home and the center.
          for (let k = 1; k <= homeTravel; k++) {
            for (const tt of [t - k * BLOCK, t + k * BLOCK]) {
              const on = onVar.get(`${i}:${day.d}:${tt}`);
              if (on) row([[1, rm], [1, on]], "<=", 1);
            }
          }
          const prev = rmVar.get(`${i}:${day.d}:${t - BLOCK}`);
          const rs = bin(`rs_${i}_${day.d}_${b}`, i, day.d);
          starts.push(rs);
          obj.push(tag("shift starts", W.shiftStart, rs));
          row([[1, rs], [-1, rm], ...(prev ? ([[1, prev]] as Term[]) : [])], ">=", 0);
          // Remote shifts are as short as the online appointments allow, so the
          // minimum shift length applies only within the blocks that have them.
          needUpR(t, rs);
          for (let k = 1; k < min && rhas.has(t + k * BLOCK); k++) needUpR(t + k * BLOCK, rs);
        }
        for (const [u, rss] of upAtR) row([[1, rmVar.get(`${i}:${day.d}:${u}`)!], ...rss.map((v) => [-1, v] as Term)], ">=", 0);
        if (dayRm.length) row(dayRm.map((v) => [1, v] as Term), "<=", maxBlocks);
      }
      if (starts.length) row(starts.map((v) => [1, v] as Term), "<=", settings.maxShiftsPerDay);
      dayStarts.set(`${i}:${day.d}`, starts);

      // Breaks: a center or remote shift of breakAfterMinutes or more gets one,
      // a yes/no per block it could start in, at least an hour from each end.
      // It takes its minutes of the person's time (in the capacity row below),
      // so the others cover their students, and the idle-time rule counts it as
      // work. Counted over the person's day at each place: with two shifts a
      // day, both together. The owner takes no breaks.
      for (const kind of breakBlocks > 0 && e.role !== "owner" ? (["center", "remote"] as const) : []) {
        const vars = kind === "center" ? onVar : rmVar;
        const kept = new Set<number>(); // blocks of the person's kept draft shifts there
        for (const f of fixed) {
          if (!f.draft || f.userId !== e.slingUserId || f.date !== day.date || f.kind !== kind) continue;
          for (let t = Math.floor(f.start / BLOCK) * BLOCK; t < f.end; t += BLOCK) kept.add(t);
        }
        /** Working there in block t: its variable, 1 on a kept shift, or null. */
        const work = (t: number): Term | 1 | null => {
          const v = vars.get(`${i}:${day.d}:${t}`);
          return v ? [1, v] : kept.has(t) ? 1 : null;
        };
        const worked = (list: number[]) => {
          const terms: Term[] = [];
          let c = 0;
          for (const t of list) {
            const w = work(t);
            if (w === 1) c++;
            else if (w) terms.push(w);
          }
          return { terms, c };
        };
        const ts: number[] = [];
        for (let t = 0; t < DAY; t += BLOCK) if (work(t)) ts.push(t);
        if (ts.length < breakAfterBlocks) continue;
        const k1 = kind[0];
        const cands: { t: number; v: string }[] = [];
        for (const t of ts) {
          const span = Array.from({ length: breakBlocks }, (_, k) => t + k * BLOCK);
          const around = Array.from({ length: HOUR_BLOCKS }, (_, k) => [t - (k + 1) * BLOCK, t + (breakBlocks + k) * BLOCK]).flat();
          if (![...span, ...around].every((x) => work(x))) continue;
          const v = bin(`bk${k1}_${i}_${day.d}_${t / BLOCK}`, i, day.d);
          cands.push({ t, v });
          for (const x of [...span, ...around]) {
            const w = work(x)!;
            if (w !== 1) row([[1, v], [-1, w[1]]], "<=", 0);
          }
          span.forEach((x, k) => {
            const key = `${i}:${day.d}:${x}`;
            breakOf.set(key, [...(breakOf.get(key) ?? []), [Math.min(BLOCK, settings.breakMinutes - k * BLOCK) / BLOCK, v]]);
          });
          breakVars.push({ i, d: day.d, kind, t, v });
        }
        // long: 1 exactly when the day's blocks there come to breakAfterMinutes or more.
        //   D·long ≥ worked − A + 1   and   A·long ≤ worked
        const all = worked(ts);
        const A = breakAfterBlocks;
        const D = ts.length - A + 1;
        const long = bin(`lg${k1}_${i}_${day.d}`, i, day.d);
        row([[D, long], ...all.terms.map(([k, v]) => [-k, v] as Term)], ">=", all.c - A + 1);
        row([[A, long], ...all.terms.map(([k, v]) => [-k, v] as Term)], "<=", all.c);
        if (kept.size === 0 && settings.maxShiftsPerDay === 1) {
          // Tighter, from the starts: with one shift a day the blocks worked
          // there are one run, which begins at a start. So a run through u that
          // began at or before u − A + 1 is long:
          //   long ≥ on_u − Σ starts in (u − A + 1, u]
          const startAt = (t: number): string | undefined =>
            kind === "center"
              ? (centerStarts.get(`${i}:${day.d}`) ?? []).find((s) => s.t === t)?.v
              : rmVar.has(`${i}:${day.d}:${t}`)
                ? `rs_${i}_${day.d}_${t / BLOCK}`
                : undefined;
          for (const u of ts) {
            const from = u - (A - 1) * BLOCK;
            if (from < ts[0]!) continue; // every start is in the window: nothing new
            const window: Term[] = [];
            for (let s = from + BLOCK; s <= u; s += BLOCK) {
              const v = startAt(s);
              if (v) window.push([1, v]);
            }
            row([[1, long], [-1, (work(u) as Term)[1]], ...window], ">=", 0);
          }
          // And a long run covers the middle of the stretch of blocks it's in:
          // in a stretch [a, b], every run of A blocks covers [b − A + 1, a + A − 1].
          const segs: [number, number][] = [];
          for (const t of ts) {
            const last = segs.at(-1);
            if (last && t === last[1] + BLOCK) last[1] = t;
            else segs.push([t, t]);
          }
          const longSegs = segs.filter(([a, b]) => (b - a) / BLOCK + 1 >= A);
          if (!longSegs.length) row([[1, long]], "<=", 0);
          else if (longSegs.length === 1) {
            const [a, b] = longSegs[0]!;
            for (let t = b - (A - 1) * BLOCK; t <= a + (A - 1) * BLOCK; t += BLOCK) row([[1, long], [-1, (work(t) as Term)[1]]], "<=", 0);
          }
        }
        // One break if long, none otherwise; a long day without one costs W.breakMissed.
        const miss = `bm${k1}_${i}_${day.d}`;
        coverageCost(W.breakMissed, miss, "breaks");
        row([[1, miss]], "<=", 1);
        row([...cands.map(({ v }) => [1, v] as Term), [1, miss], [-1, long]], ">=", 0);
        if (cands.length) row([...cands.map(({ v }) => [1, v] as Term), [-1, long]], "<=", 0);
        // Toward the middle: within MIDDLE_BLOCKS more of either end, each block
        // the shift doesn't reach costs more the nearer it is to the break
        // (convex, so the break settles where both sides are even):
        //   gap ≥ break − (working that block)
        for (const c of W.breakOffMiddle > 0 ? cands : []) {
          for (let k = 1; k <= MIDDLE_BLOCKS; k++) {
            const cost = W.breakOffMiddle * (MIDDLE_BLOCKS - k + 1);
            for (const x of [c.t - (HOUR_BLOCKS + k) * BLOCK, c.t + (breakBlocks + HOUR_BLOCKS + k - 1) * BLOCK]) {
              const w = work(x);
              if (w === 1) continue;
              if (!w) {
                placementObj.push(tag("breaks", cost, c.v));
                continue;
              }
              const gap = `bg_${c.v}_${x / BLOCK}`;
              placementObj.push(tag("breaks", cost, gap));
              placementRow([[1, c.v], [-1, w[1]], [-1, gap]], "<=", 0);
            }
          }
        }
      }

      // Private sessions: someone who can teach the level, there for the whole
      // session (at the center, or for an online private also on a remote
      // shift). Teaching it fills their capacity, so they teach nobody else.
      for (const p of day.privates) {
        if (!canTeach(e, p.level) || (p.session.online && wfh)) continue;
        const links: Term[][] = [];
        let fits = true;
        for (const t of p.blocks) {
          if (pd.fixedCenter.has(t) || (p.session.online && pd.fixedRemote.has(t))) continue;
          const on = onVar.get(`${i}:${day.d}:${t}`);
          const rm = p.session.online ? rmVar.get(`${i}:${day.d}:${t}`) : undefined;
          if (!on && !rm) {
            fits = false;
            break;
          }
          links.push([...(on ? ([[-1, on]] as Term[]) : []), ...(rm ? ([[-1, rm]] as Term[]) : [])]);
        }
        if (!fits) continue;
        const v = bin(`pv_${i}_${p.key}`, i, day.d);
        p.vars.push({ e: i, v });
        for (const terms of links) row([[1, v], ...terms], "<=", 0);
        for (const t of p.blocks) privOf.set(`${i}:${day.d}:${t}`, [...(privOf.get(`${i}:${day.d}:${t}`) ?? []), v]);
        if (writeUpMinutes > 0) {
          const endKey = `${i}:${day.d}:${p.blocks.at(-1)!}`;
          privEnds.set(endKey, [...(privEnds.get(endKey) ?? []), [writeUpMinutes * p.session.weight, v]]);
        }
      }

      // Assessments and conferences: someone with the roster's checkbox for
      // the kind, at the center for every block of it (buffers included).
      // Never on a work-from-home day. It fills their capacity like a private,
      // so with the buffers in its blocks, their events and privates can't overlap.
      for (const ev of day.events) {
        if (!runsEvent(e, ev.event) || wfh) continue;
        const links: string[] = [];
        let fits = true;
        for (const t of ev.blocks) {
          if (pd.fixedCenter.has(t)) continue;
          const on = onVar.get(`${i}:${day.d}:${t}`);
          if (!on) {
            fits = false;
            break;
          }
          links.push(on);
        }
        if (!fits) continue;
        const v = bin(`ev_${i}_${ev.key}`, i, day.d);
        ev.vars.push({ e: i, v });
        for (const on of links) row([[1, v], [-1, on]], "<=", 0);
        for (const t of ev.blocks) evOf.set(`${i}:${day.d}:${t}`, [...(evOf.get(`${i}:${day.d}:${t}`) ?? []), v]);
      }

      // Teaching, where the person is at the center or on a remote shift, and
      // write-ups for those who teach.
      const writes = writeUpMinutes > 0 && canTeachAnything(e);
      const chain: { t: number; wu: string; gen: Term[]; most: number }[] = [];
      const personBlocks = [...new Set([...day.reportBlocks, ...(writes ? [...pd.fixedCenter, ...pd.fixedRemote] : [])])].sort((a, b) => a - b);
      for (const t of personBlocks) {
        const key = `${i}:${day.d}:${t}`;
        const on = onVar.get(key);
        const rm = rmVar.get(key);
        const atCenter = !!on || pd.fixedCenter.has(t);
        const remote = !!rm || pd.fixedRemote.has(t);
        if (!atCenter && !remote) continue;
        if (!on && pd.fixedCenter.has(t)) centerTimeFixed[i]! += 1;
        const centerTerms: Term[] = [];
        const allTerms: Term[] = [];
        const gen: Term[] = []; // write-up minutes the block's teaching adds
        let most = 0;
        const addGen = (rate: number | undefined, v: string) => {
          if (!writes || !rate) return;
          gen.push([BLOCK * rate, v]);
          most = Math.max(most, BLOCK * rate);
        };
        for (const [levelId] of day.inCenter.get(t) ?? []) {
          const level = levelById.get(levelId)!;
          if (!atCenter || !canTeach(e, level)) continue;
          const v = `tc_${i}_${day.d}_${t / BLOCK}_${levelId}`;
          // With their own ratio, their time covers (and writes up for) that many of the level's instructors.
          const f = ratioFactor(e, level);
          centerTerms.push([1, v]);
          allTerms.push([1, v]);
          const rate = day.writeUpRate.inCenter.get(levelId);
          addGen(rate && rate * f, v);
          teachVar.set(`${i}:${day.d}:${t}:${levelId}:c`, v);
          tcVars.set(`${day.d}:${t}:${levelId}`, [...(tcVars.get(`${day.d}:${t}:${levelId}`) ?? []), [f, v]]);
        }
        if (!wfh) {
          for (const [levelId] of day.online.get(t) ?? []) {
            if (!canTeach(e, levelById.get(levelId)!)) continue;
            const v = `to_${i}_${day.d}_${t / BLOCK}_${levelId}`;
            allTerms.push([1, v]);
            addGen(day.writeUpRate.online.get(levelId), v);
            teachVar.set(`${i}:${day.d}:${t}:${levelId}:o`, v);
            toVars.set(`${day.d}:${t}:${levelId}`, [...(toVars.get(`${day.d}:${t}:${levelId}`) ?? []), [1, v]]);
          }
        }
        for (const v of privOf.get(key) ?? []) allTerms.push([1, v]);
        for (const term of writes ? (privEnds.get(key) ?? []) : []) {
          gen.push(term);
          // A private uses the entire block, so its write-ups replace, never
          // add to, regular teaching's maximum.
          most = Math.max(most, term[0]);
        }
        // Writing: wherever someone who teaches works. It counts toward their
        // teaching limit, which keeps time free for other duties.
        // Before the first possible teaching there's no backlog to work on.
        const wu = writes && (chain.length || gen.length) ? `wu_${i}_${day.d}_${t / BLOCK}` : null;
        if (wu) {
          wuVar.set(key, wu);
          // Sum the same rounded coefficients as the LP for the backlog bound.
          chain.push({ t, wu, gen, most: Number(fmt(most)) });
          teachTerms[i]!.push([1, wu]);
        }
        // An event isn't teaching (no teaching limit, no write-up), but it takes the person's whole time.
        const evs: Term[] = (evOf.get(key) ?? []).map((v) => [1, v]);
        if (!allTerms.length && !wu && !evs.length) continue;
        if (allTerms.length) {
          teachOf.set(key, allTerms.map(([, v]) => v));
          teachTerms[i]!.push(...allTerms);
        }
        // In-center students only from the center, and all teaching (and
        // writing, and a break) within the person's time. Blocks of an existing
        // shift have no on/rm variables (they aren't free), so there the limit
        // is a constant.
        const isFixed = pd.fixedCenter.has(t) || pd.fixedRemote.has(t);
        if (centerTerms.length) row([...centerTerms, ...(on ? ([[-1, on]] as Term[]) : [])], "<=", on ? 0 : 1);
        const capVars: Term[] = [];
        if (on) capVars.push([-1, on]);
        if (rm) capVars.push([-1, rm]);
        row([...allTerms, ...evs, ...(wu ? ([[1, wu]] as Term[]) : []), ...(breakOf.get(key) ?? []), ...capVars], "<=", isFixed ? 1 : 0);
      }

      // The backlog, over the blocks the person may work, in order:
      //   bl_t = bl_prev - wl_prev + (write-ups from teaching in t) - BLOCK * wu_t
      // and it's cleared when their shift ends after t, unless left undone:
      //   bl_t - wl_t <= M * (working in the block after t)
      // where M is the most they could have built up by t. Working the next
      // block is a constant 1 on a fixed shift; leaving for a school program,
      // or not working, is 0.
      if (chain.length) {
        // With one drafted shift and no fixed time, carrying anything to
        // the next block leaves at most maxBlocks - 1 blocks to generate it.
        // A gap in availability always clears the backlog.
        const single = settings.maxShiftsPerDay === 1 && !pd.fixedCenter.size && !pd.fixedRemote.size;
        const lookback = single ? Math.max(0, maxBlocks - 1) : chain.length;
        let prev: { bl: string; wl: string | null } | null = null;
        let most = 0;
        let first = 0;
        for (const [j, c] of chain.entries()) {
          if (j && chain[j - 1]!.t + BLOCK !== c.t) {
            first = j;
            most = 0;
          }
          most += c.most;
          if (j - first >= lookback) most -= chain[first++]!.most;
          const key = `${i}:${day.d}:${c.t}`;
          const bl = `bl_${i}_${day.d}_${c.t / BLOCK}`;
          blVar.set(key, bl);
          const carried: Term[] = prev ? [[-1, prev.bl], ...(prev.wl ? ([[1, prev.wl]] as Term[]) : [])] : [];
          row([[1, bl], ...carried, ...c.gen.map(([k, v]) => [-k, v] as Term), [BLOCK, c.wu]], "=", 0);
          const next = c.t + BLOCK;
          let wl: string | null = null;
          if (!pd.fixedCenter.has(next) && !pd.fixedRemote.has(next)) {
            wl = `wl_${i}_${day.d}_${c.t / BLOCK}`;
            wlVar.set(key, wl);
            obj.push(tag("write-ups", W.writeUpLeft, wl));
            const working = [onVar.get(`${i}:${day.d}:${next}`), rmVar.get(`${i}:${day.d}:${next}`)].filter((v): v is string => !!v);
            row([[1, bl], [-1, wl], ...working.map((v) => [-most, v] as Term)], "<=", 0);
          }
          prev = { bl, wl };
        }
      }
    }
  });

  // No wait between a program and a center shift: a drafted center shift
  // after a person's program session that day starts when they're back (the
  // session's end plus the drive), and one before it ends when they leave.
  // A shift continuing a fixed center shift is left alone: its gap is fixed.
  people.forEach((_, i) => {
    for (const day of days) {
      const near = programsNear.get(`${i}:${day.d}`) ?? [];
      if (!near.length) continue;
      const pd = personDays[i]![day.d]!;
      const on = (t: number) => onVar.get(`${i}:${day.d}:${t}`);
      for (const t of centerBlocksOf(i, day.d)) {
        const here = on(t);
        if (!here) continue;
        const prev = on(t - BLOCK);
        const next = on(t + BLOCK);
        for (const p of near) {
          const program: Term[] = p.v ? [[1, p.v]] : [];
          const limit = p.v ? 1 : 0;
          // Starting at t, after the program with a gap.
          if (t > p.end && !pd.fixedCenter.has(t - BLOCK)) row([[1, here], ...(prev ? ([[-1, prev]] as Term[]) : []), ...program], "<=", limit);
          // Ending after t, before the program with a gap.
          if (t + BLOCK < p.start && !pd.fixedCenter.has(t + BLOCK)) row([[1, here], ...(next ? ([[-1, next]] as Term[]) : []), ...program], "<=", limit);
        }
      }
    }
  });

  // A recurring shift that gives way is worked whole, but for the blocks a
  // program session it gives way to excuses.
  for (const g of giveWays) {
    for (const t of g.blocks) {
      const on = onVar.get(`${g.i}:${g.d}:${t}`);
      const excuses = g.options.filter((o) => o.excused.has(t)).map((o) => [1, o.v] as Term);
      row([...(on ? ([[1, on]] as Term[]) : []), ...excuses], ">=", 1);
    }
  }

  // One thing at a time for each person.
  for (const vars of occupancy.values()) if (vars.length > 1) row(vars.map((v) => [1, v] as Term), "<=", 1);

  // Expected in-center arrivals per `${d}:${t}:${levelId}` and per `${d}:${t}`
  // (the first block of each stay group), for the heavy-load costs below.
  const arrivalsAt = new Map<string, number>();
  for (const g of input.stays ?? []) {
    const d = input.dates.indexOf(g.date);
    if (d < 0 || g.online) continue;
    for (const key of [`${d}:${toMinutes(g.first)}:${g.levelId}`, `${d}:${toMinutes(g.first)}`]) {
      arrivalsAt.set(key, (arrivalsAt.get(key) ?? 0) + g.students);
    }
  }
  /** Each block's idle slack, for the wave allowance below. */
  const idleSlacks: { d: number; t: number; slack: string }[] = [];

  // Coverage and presence, per block.
  const supervisorIdx = new Set(people.flatMap((e, i) => (SUPERVISOR_ROLES.has(e.role) ? [i] : [])));
  const fixedOnSite = (date: string, t: number) => {
    let all = 0;
    let sup = 0;
    for (const f of fixed) {
      if (f.date !== date || f.kind !== "center" || f.start > t || f.end <= t) continue;
      all++;
      const e = onRoster.get(f.userId);
      if (e && SUPERVISOR_ROLES.has(e.role)) sup++;
    }
    return { all, sup };
  };
  for (const day of days) {
    // Each private: one person, or the shortfall for all its blocks.
    for (const p of day.privates) {
      coverageCost(W.shortInstructor * p.blocks.length, p.short);
      row([...p.vars.map(({ v }) => [1, v] as Term), [1, p.short]], ">=", p.session.weight);
    }
    // Each assessment or conference: one person, or the shortfall for all its blocks.
    for (const ev of day.events) {
      coverageCost(W.shortInstructor * ev.blocks.length, ev.short);
      row([...ev.vars.map(({ v }) => [1, v] as Term), [1, ev.short]], ">=", 1);
    }
    for (const t of day.reportBlocks) {
      for (const [levelId, need] of day.inCenter.get(t) ?? []) {
        // Short past the hard line (sc_) at the full cost; short of the
        // level's ratio but within the hard line (sm_, capped at the gap
        // between the two) at the lesser one, so that's used first.
        const short = `sc_${day.d}_${t / BLOCK}_${levelId}`;
        coverageCost(W.shortInstructor, short);
        const terms: Term[] = [...(tcVars.get(`${day.d}:${t}:${levelId}`) ?? []), [1, short]];
        const mildCap = day.inCenterMild.get(t)?.get(levelId) ?? 0;
        if (mildCap > 1e-9) {
          const mild = `sm_${day.d}_${t / BLOCK}_${levelId}`;
          coverageCost(W.shortMild, mild);
          row([[1, mild]], "<=", mildCap);
          terms.push([1, mild]);
        }
        row(terms, ">=", need);
      }
      for (const [levelId, need] of day.online.get(t) ?? []) {
        const short = `so_${day.d}_${t / BLOCK}_${levelId}`;
        coverageCost(W.shortInstructor, short);
        row([...(toVars.get(`${day.d}:${t}:${levelId}`) ?? []), [1, short]], ">=", need);
      }
      if (!day.presence.has(t)) continue;
      const { all, sup } = fixedOnSite(day.date, t);
      const ons = people.flatMap((_, i) => onVar.get(`${i}:${day.d}:${t}`) ?? []);
      if (settings.minStaffOnSite > all) {
        const slack = `ns_${day.d}_${t / BLOCK}`;
        coverageCost(W.noStaff, slack);
        row([...ons.map((v) => [1, v] as Term), [1, slack]], ">=", settings.minStaffOnSite - all);
      }
      if (settings.minSupervisorsOnSite > sup) {
        const slack = `nv_${day.d}_${t / BLOCK}`;
        coverageCost(W.noSupervisor, slack);
        const supOns = [...supervisorIdx].flatMap((i) => onVar.get(`${i}:${day.d}:${t}`) ?? []);
        row([...supOns.map((v) => [1, v] as Term), [1, slack]], ">=", settings.minSupervisorsOnSite - sup);
      }
      // Someone on a break at the center counts toward the presence rules, but
      // to leave the center, BREAK_OTHERS others should be there:
      //   others there + short ≥ BREAK_OTHERS × (break starts here)
      for (const b of breakVars) {
        if (b.kind !== "center" || b.d !== day.d || b.t !== t) continue;
        const others = all - (personDays[b.i]![day.d]!.fixedCenter.has(t) ? 1 : 0);
        if (others >= BREAK_OTHERS) continue;
        const few = `bf_${b.i}_${day.d}_${t / BLOCK}`;
        placementObj.push(tag("breaks", W.breakFewAtCenter, few));
        const otherOns = people.flatMap((_, j) => (j === b.i ? [] : (onVar.get(`${j}:${day.d}:${t}`) ?? [])));
        placementRow([...otherOns.map((v) => [1, v] as Term), [1, few], [-BREAK_OTHERS, b.v]], ">=", -others);
      }
    }

    // Idle time: people working (at the center or remote) beyond what the
    // block needs, which is the instructors for all its students (in center,
    // online and privates, rounded up) or, during presence, the people-on-site
    // rule if that's more. Center people can teach online students too, so a
    // remote shift beside enough people at the center is idle as well. Fixed
    // shifts count but are never removed, so their surplus costs every draft
    // the same. Each person-block over costs W.idle, so only coverage,
    // presence, programs or a supervisor can justify it.
    const blocks = [...new Set([...day.centerBlocks, ...day.remoteBlocks])];
    for (const t of blocks) {
      const vars = people.flatMap((_, i) => [onVar.get(`${i}:${day.d}:${t}`), rmVar.get(`${i}:${day.d}:${t}`)].filter((v): v is string => !!v));
      if (!vars.length) continue;
      const sum = (m: Map<number, number> | undefined) => [...(m ?? new Map<number, number>()).values()].reduce((a, b) => a + b, 0);
      const privateNeed =
        day.privates.filter((p) => p.blocks.includes(t)).reduce((a, p) => a + p.session.weight, 0) + day.events.filter((ev) => ev.blocks.includes(t)).length;
      const fixedHere = fixedOnSite(day.date, t).all + people.filter((_, i) => personDays[i]![day.d]!.fixedRemote.has(t)).length;
      const slack = `idle_${day.d}_${t / BLOCK}`;
      // Breaks count as work too: time added to cover one isn't idle.
      const resting = people.flatMap((_, i) => (breakOf.get(`${i}:${day.d}:${t}`) ?? []).map(([k, v]) => [-k, v] as Term));
      if (writeUpMinutes > 0) {
        // With write-ups, the need isn't rounded up, and time spent writing
        // counts as work: someone staying to write pays only for the part of
        // the block they don't use. Without writing this differs from the
        // rounded need by a constant, as long as the students are covered.
        const allowed = Math.max(sum(day.inCenter.get(t)) + sum(day.online.get(t)) + privateNeed, day.presence.has(t) ? settings.minStaffOnSite : 0);
        if (vars.length + fixedHere <= allowed + 1e-9) continue;
        const writing = people.flatMap((_, i) => wuVar.get(`${i}:${day.d}:${t}`) ?? []);
        obj.push(tag("idle", W.idle, slack));
        idleSlacks.push({ d: day.d, t, slack });
        row([...vars.map((v) => [1, v] as Term), ...writing.map((v) => [-1, v] as Term), ...resting, [-1, slack]], "<=", allowed - fixedHere);
        continue;
      }
      const need = Math.ceil(sum(day.inCenter.get(t)) + sum(day.online.get(t)) + privateNeed - 1e-6);
      const allowed = Math.max(need, day.presence.has(t) ? settings.minStaffOnSite : 0);
      if (vars.length + fixedHere <= allowed) continue;
      obj.push(tag("idle", W.idle, slack));
      idleSlacks.push({ d: day.d, t, slack });
      row([...vars.map((v) => [1, v] as Term), ...resting, [-1, slack]], "<=", allowed - fixedHere);
    }
  }

  // One instructor per visit (docs/PLAN.md): who has each stay group's
  // students, a layer over the teaching variables, which stay as they are.
  // For each group g, block j of it, and person i teaching its level and
  // place there:
  //   ha_i_g_j  the share (in instructors) with i since the group arrived. It
  //             only shrinks, so the group's first switches are
  //             Σ ha_first − Σ ha_last
  //   hb_i_g_j  the share with i that has switched at least once (none in the
  //             first block); each drop, sw2 ≥ hb_(j−1) − hb_j, is another switch
  //   hn_g_j    the share with nobody: only as much as the block is short
  // Every student is somewhere: Σ (ha + hb) + hn = n. A person's students are
  // ones they teach: Σ_g (ha + hb) ≤ teaching + cv, where cv, within the
  // share of the block their break takes, lets them keep their students
  // while others teach them on their break. So a break cover isn't a switch.
  // It's all in the second solve (decided 2026-12-13): with the shifts fixed
  // it takes seconds, where in the first busy weeks didn't solve in time
  // (docs/PLAN.md). Shifts weigh switches only in the search's last step, a
  // polish with this layer once the shift search stops improving.
  interface StayPlan {
    d: number;
    blocks: number[];
    ratio: number;
    /** Per person, per block: their ha var, or null. */
    ha: (string | null)[][];
    /** Per block: the sw2 vars. */
    sw2: string[][];
  }
  const stayPlans: StayPlan[] = [];
  const tracksStays = (W.switchOnce > 0 || W.switchAgain > 0) && !!input.stays?.length;
  if (tracksStays) {
    const held = new Map<string, Term[]>(); // `${i}:${d}:${t}:${level}:${c|o}` -> ha and hb there
    const unheld = new Map<string, Term[]>(); // `${d}:${t}:${level}:${c|o}` -> hn there
    input.stays!.forEach((g, k) => {
      const d = input.dates.indexOf(g.date);
      const level = levelById.get(g.levelId);
      if (d < 0 || !level) return;
      const place = g.online ? "o" : "c";
      const ratio = g.online ? level.onlineRatio : level.inCenterRatio;
      const n = g.students / ratio;
      const blocks: number[] = [];
      for (let t = toMinutes(g.first); t <= toMinutes(g.last); t += BLOCK) blocks.push(t);
      // A group in one block can't switch: its students are covered as demand, nothing more.
      if (n <= 1e-9 || blocks.length < 2) return;
      const ha: (string | null)[][] = people.map(() => []);
      const hb: (string | null)[][] = people.map(() => []);
      const sw2: string[][] = blocks.map(() => []);
      blocks.forEach((t, j) => {
        const somewhere: Term[] = [];
        people.forEach((_, i) => {
          const key = `${i}:${d}:${t}:${g.levelId}:${place}`;
          if (!teachVar.has(key)) {
            ha[i]!.push(null);
            hb[i]!.push(null);
            return;
          }
          const terms = held.get(key) ?? [];
          held.set(key, terms);
          // ha only continues a run from the group's first block.
          const prevA = j > 0 ? ha[i]![j - 1] : null;
          let a: string | null = null;
          if (j === 0 || prevA) {
            a = `ha_${i}_${k}_${j}`;
            if (prevA) switchRow([[1, a], [-1, prevA]], "<=", 0);
            terms.push([1, a]);
            somewhere.push([1, a]);
          }
          ha[i]!.push(a);
          let b: string | null = null;
          if (j > 0) {
            b = `hb_${i}_${k}_${j}`;
            terms.push([1, b]);
            somewhere.push([1, b]);
          }
          hb[i]!.push(b);
        });
        if (j > 0) {
          people.forEach((_, i) => {
            const prev = hb[i]![j - 1];
            if (!prev) return;
            const s = `sw2_${i}_${k}_${j}`;
            const now = hb[i]![j];
            switchRow([[1, s], [-1, prev], ...(now ? ([[1, now]] as Term[]) : [])], ">=", 0);
            switchObj.push(tag("switches", W.switchAgain * ratio, s));
            sw2[j]!.push(s);
          });
        }
        const hn = `hn_${k}_${j}`;
        const uk = `${d}:${t}:${g.levelId}:${place}`;
        unheld.set(uk, [...(unheld.get(uk) ?? []), [1, hn]]);
        switchRow([...somewhere, [1, hn]], "=", n);
      });
      // First switches: what left the people the students arrived with.
      people.forEach((_, i) => {
        const first = ha[i]![0];
        const last = ha[i]![blocks.length - 1];
        if (first) switchObj.push(tag("switches", W.switchOnce * ratio, first));
        if (last) switchObj.push(tag("switches", -W.switchOnce * ratio, last));
      });
      stayPlans.push({ d, blocks, ratio, ha, sw2 });
    });

    // A person's students are ones they teach, but for their break's share of the block.
    const covers = new Map<string, string[]>(); // `${i}:${d}:${t}` -> cv vars
    for (const [key, terms] of held) {
      const [i, d, t, levelId, place] = key.split(":");
      const pb = `${i}:${d}:${t}`;
      // Shares are in the level's instructors; teaching and cover in the person's time.
      const level = levelById.get(Number(levelId))!;
      const f = place === "c" ? ratioFactor(people[Number(i)]!, level) : 1;
      const cover: Term[] = [];
      if (breakOf.has(pb)) {
        const cv = `cv_${i}_${d}_${Number(t) / BLOCK}_${levelId}_${place}`;
        covers.set(pb, [...(covers.get(pb) ?? []), cv]);
        cover.push([-f, cv]);
      }
      switchRow([...terms, [-f, teachVar.get(key)!], ...cover], "<=", 0);
    }
    for (const [pb, cvs] of covers) {
      switchRow([...cvs.map((v) => [1, v] as Term), ...breakOf.get(pb)!.map(([c, v]) => [-c, v] as Term)], "<=", 0);
    }

    // Nobody has a student only as far as the block is short (already costed).
    for (const [uk, hns] of unheld) {
      const [ds, ts, ids, place] = uk.split(":");
      const d = Number(ds);
      const t = Number(ts);
      const levelId = Number(ids);
      const day = days[d]!;
      const b = t / BLOCK;
      const short: Term[] = [];
      if (day.reportBlocks.includes(t)) {
        if (place === "c" && day.inCenter.get(t)?.has(levelId)) {
          short.push([-1, `sc_${d}_${b}_${levelId}`]);
          if ((day.inCenterMild.get(t)?.get(levelId) ?? 0) > 1e-9) short.push([-1, `sm_${d}_${b}_${levelId}`]);
        }
        if (place === "o" && day.online.get(t)?.has(levelId)) short.push([-1, `so_${d}_${b}_${levelId}`]);
      }
      // No shortfall to tie it to (it shouldn't happen): it costs as much as one.
      if (short.length) switchRow([...hns, ...short], "<=", 0);
      else for (const [, v] of hns) switchObj.push(tag("coverage", W.shortInstructor, v));
    }
  }

  // Hours, and teaching limits.
  const fixedHours = (e: Employee, drafts: boolean) =>
    fixed.filter((f) => f.userId === e.slingUserId && !!f.draft === drafts).reduce((h, f) => h + (f.end - f.start) / 60, 0);
  const existingHours = people.map((e) => fixedHours(e, false));
  const keptHours = people.map((e) => fixedHours(e, true));
  const flexibleHours = people.map((_, i) => flexible.filter((f) => f.i === i).reduce((h, f) => h + (f.blocks.length * BLOCK) / 60, 0));
  people.forEach((e, i) => {
    const h = hoursTerms[i]!;
    const fixedH = existingHours[i]! + keptHours[i]!;
    // Hours given up to time off count toward preferred and minimum hours, not the maximum.
    const countedH = fixedH + timeOffHours[i]!;
    if (h.length) {
      // A recurring shift that gives way is drafted, but kept whatever the maximum, like a fixed one.
      if (e.maxHours !== null) row(h, "<=", Math.max(flexibleHours[i]!, e.maxHours - fixedH));
      if (e.preferredHours !== null) {
        obj.push(tag("hours", W.underPreferred, `hu_${i}`), tag("hours", W.overPreferred, `ho_${i}`));
        row([...h, [1, `hu_${i}`], [-1, `ho_${i}`]], "=", e.preferredHours - countedH);
      }
      if (e.minHours !== null && e.minHours > countedH) {
        obj.push(tag("hours", W.belowMinimum, `hm_${i}`));
        row([...h, [1, `hm_${i}`]], ">=", e.minHours - countedH);
      }
    }
    if (e.teachingLimitPct !== null && teachTerms[i]!.length) {
      const share = e.teachingLimitPct / 100;
      obj.push(tag("teaching limit", W.teachingOverLimit, `tl_${i}`));
      row([...teachTerms[i]!, ...centerTime[i]!.map(([c, v]) => [-c * share, v] as Term), [-1, `tl_${i}`]], "<=", share * centerTimeFixed[i]!);
    }
  });

  // Whether a person works a day: true with a fixed shift that day (already
  // worked), null when nothing can be drafted for them (a day off), otherwise
  // the binary wd_i_d, which is 1 exactly when any center or remote shift
  // starts or they work a program session. It's held to 0 without work too:
  // days off apart would otherwise call a lone day off worked to dodge its cost.
  // A recurring shift that gives way is worked in part at least, so its day is worked too.
  const fixedDays = (e: Employee) =>
    new Set([
      ...fixed.filter((f) => f.userId === e.slingUserId).map((f) => f.date),
      ...flexible.filter((f) => f.shift.slingUserId === e.slingUserId).map((f) => f.shift.date),
    ]);
  const fixedDaysOf = people.map(fixedDays);
  const worksVars = new Map<string, string | null>();
  const worksOn = (i: number, day: DayPlan): true | string | null => {
    if (fixedDaysOf[i]!.has(day.date)) return true;
    const key = `${i}:${day.d}`;
    if (worksVars.has(key)) return worksVars.get(key)!;
    const starts = dayStarts.get(key) ?? [];
    const programVars = sessions.filter((s) => s.d === day.d).flatMap((s) => s.vars.filter((x) => x.e === i).map((x) => x.v));
    let wd: string | null = null;
    if (starts.length || programVars.length) {
      wd = bin(`wd_${i}_${day.d}`, i, day.d);
      if (starts.length) row([...starts.map((v) => [1, v] as Term), [-settings.maxShiftsPerDay, wd]], "<=", 0);
      for (const v of programVars) row([[1, v], [-1, wd]], "<=", 0);
      row([[1, wd], ...[...starts, ...programVars].map((v) => [-1, v] as Term)], "<=", 0);
    }
    worksVars.set(key, wd);
    return wd;
  };

  // Preferred most days a week: each day worked beyond maxDays costs overMaxDays.
  people.forEach((e, i) => {
    if (e.maxDays === null) return;
    const dayVars: Term[] = days.flatMap((day) => {
      const w = worksOn(i, day);
      return typeof w === "string" ? [[1, w] as Term] : [];
    });
    if (!dayVars.length) return;
    obj.push(tag("days", W.overMaxDays, `dx_${i}`));
    row([...dayVars, [-1, `dx_${i}`]], "<=", e.maxDays - fixedDaysOf[i]!.size);
  });

  // Most days a week (added 2026-12-16): each day worked beyond dayLimit costs
  // overDayLimit, on top of overMaxDays. Inputs stored before it take the default.
  people.forEach((e, i) => {
    const dayVars: Term[] = days.flatMap((day) => {
      const w = worksOn(i, day);
      return typeof w === "string" ? [[1, w] as Term] : [];
    });
    const room = (e.dayLimit ?? DEFAULT_DAY_LIMIT) - fixedDaysOf[i]!.size;
    if (dayVars.length <= room) return;
    obj.push(tag("days", W.overDayLimit, `dl_${i}`));
    row([...dayVars, [-1, `dl_${i}`]], "<=", room);
  });

  // Days off together (added 2026-12-11): a person's days off, counting days
  // the center is closed and days they can't be drafted, should be next to
  // each other. Each pair of neighboring days off is worth something, the
  // first pair the most: daysOffApart, then half that for the second pair,
  // a quarter for the third, and so on. So two days off are strongly kept
  // together, and with three, a third next to them is still preferred, less
  // strongly. Sunday is next to the next Monday, as if the week repeated.
  //
  // So that it doesn't also reward taking more days off (which would push
  // everyone toward fewer, longer days), it's charged against the pairs the
  // same number of days off could have: with k days off, of the k − 1
  // possible pairs (j = 0 … k − 2) each one without a real pair costs its
  // weight, the real ones taking the costliest.
  //
  // It's modelled as a choice of the person's week (changed 2026-12-13): a
  // weight dp per pattern of the days they might work (continuous; with the
  // wd binaries, exactly one is 1) costing what the pattern comes to. That's
  // the convex hull of their (days worked, cost), so the first solve's
  // relaxation can't split a day off into fractions that each look paired,
  // as it could when the pairs were counted with binaries filled in order.
  if (W.daysOffApart > 0) {
    const n = days.length;
    const cyclic = n === 7;
    people.forEach((_, i) => {
      const work = days.map((day) => worksOn(i, day));
      const free = work.flatMap((w, d) => (typeof w === "string" ? [d] : []));
      if (!free.length) return; // nothing to decide
      const maybeOff = work.filter((w) => w !== true).length;
      if (Math.min(n - 1, maybeOff - 1) <= 0) return;
      const patterns: Term[] = [];
      const worked: Term[][] = free.map(() => []); // per free day, the patterns working it
      for (let mask = 0; mask < 1 << free.length; mask++) {
        const off = work.map((w, d) => w === null || (typeof w === "string" && !(mask & (1 << free.indexOf(d)))));
        const k = off.filter(Boolean).length;
        let pairs = 0;
        for (let d = 0; d < (cyclic ? n : n - 1); d++) if (off[d] && off[(d + 1) % n]) pairs++;
        let cost = 0;
        for (let j = Math.min(pairs, k - 1); j <= k - 2; j++) cost += W.daysOffApart / 2 ** j;
        const v = `dp_${i}_${mask}`;
        patterns.push([1, v]);
        if (cost) obj.push(tag("days", cost, v));
        free.forEach((_, b) => {
          if (mask & (1 << b)) worked[b]!.push([1, v]);
        });
      }
      row(patterns, "=", 1);
      free.forEach((d, b) => row([...worked[b]!, [-1, work[d] as string]], "=", 0));
    });
  }

  // Work time per travel time: on each day someone comes in (a center shift or
  // a program session), their in-person minutes should be at least
  // minWorkTravelRatio times their round trip, which is twice their
  // light-traffic drive plus, for those whose route takes Highway 1
  // southbound, the traffic when they set out (server/traffic.ts). Their
  // arrival is the start of their first center shift or program session (with
  // its drive from the center). The shortfall is a slack variable:
  //   ratio * (2 * base * in_d + tr_d) - work_d - cs_d <= 0
  // where in_d is 1 if they come in at all, and tr_d is the traffic at their
  // first arrival: tr_d >= traffic(t) * (x - ar_prev) for each way of arriving
  // at t, with ar_prev (at most the arrivals before t) free to cancel it when
  // they're already in. A fixed shift in person (from Sling, or kept) counts
  // too, as a way of arriving that's already decided and as work, so adding
  // to a short day helps. tr_d also costs W.trafficIn per minute on its own,
  // so between otherwise equal shifts they arrive before the traffic.
  const ratio = settings.minWorkTravelRatio;
  if (input.draftNew && ratio > 0) {
    people.forEach((e, i) => {
      if (!e.commuteMinutes) return;
      const base = e.commuteMinutes;
      for (const day of days) {
        // v is null for a fixed shift: always there.
        const arrivals: { t: number; v: string | null; minutes: number }[] = [
          ...(centerStarts.get(`${i}:${day.d}`) ?? []).map((x) => ({ ...x, minutes: 0 })),
          ...sessions
            .filter((s) => s.d === day.d)
            .flatMap((s) => s.vars.filter((x) => x.e === i).map((x) => ({ t: Math.floor(s.busy.start / BLOCK) * BLOCK, v: x.v, minutes: s.end - s.start }))),
          ...fixed
            .filter((f) => f.userId === e.slingUserId && f.date === day.date && (f.kind === "center" || f.kind === "program"))
            .map((f) => ({ t: Math.floor(busyOf(f).start / BLOCK) * BLOCK, v: null, minutes: f.end - f.start })),
        ].sort((a, b) => a.t - b.t);
        if (!arrivals.some((a) => a.v)) continue; // nothing to decide
        const key = `${i}_${day.d}`;
        const fixedWork = arrivals.reduce((m, a) => m + (a.v ? 0 : a.minutes), 0);
        const comesIn = arrivals.some((a) => !a.v);
        const work: Term[] = [
          ...centerBlocksOf(i, day.d).flatMap((t) => {
            const on = onVar.get(`${i}:${day.d}:${t}`);
            return on ? ([[BLOCK, on]] as Term[]) : [];
          }),
          ...arrivals.flatMap((a) => (a.v ? ([[a.minutes, a.v]] as Term[]) : [])),
        ];
        // ratio * (2 * base * in + tr) - work - cs <= fixed work; when they come in anyway, in is 1.
        let rhs = fixedWork;
        const terms: Term[] = [];
        if (comesIn) rhs -= ratio * 2 * base;
        else {
          // With one shift a day, at most one center start is 1, so in ≥ their sum (tighter than ≥ each).
          const oneShift = settings.maxShiftsPerDay === 1 ? new Set((centerStarts.get(`${i}:${day.d}`) ?? []).map((s) => s.v)) : new Set<string>();
          if (oneShift.size) row([[1, `cin_${key}`], ...[...oneShift].map((v) => [-1, v] as Term)], ">=", 0);
          for (const a of arrivals) if (!oneShift.has(a.v!)) row([[1, `cin_${key}`], [-1, a.v!]], ">=", 0);
          terms.push([ratio * 2 * base, `cin_${key}`]);
        }
        if (e.commuteTraffic) {
          const times = [...new Set(arrivals.map((a) => a.t))];
          times.forEach((t, k) => {
            const here = arrivals.filter((a) => a.t === t);
            const vars = here.flatMap((a) => (a.v ? ([[-1, a.v]] as Term[]) : []));
            const always = here.length - vars.length;
            const prev: Term[] = k > 0 ? [[-1, `car_${key}_${k - 1}`]] : [];
            row([[1, `car_${key}_${k}`], ...prev, ...vars], "<=", always);
            const traffic = commuteMinutes(base, true, weekday(day.date), t) - 2 * base;
            if (traffic <= 0) return;
            const cancel: Term[] = k > 0 ? [[traffic, `car_${key}_${k - 1}`]] : [];
            for (const a of here) {
              if (a.v) row([[1, `ctr_${key}`], [-traffic, a.v], ...cancel], ">=", 0);
              else row([[1, `ctr_${key}`], ...cancel], ">=", traffic);
            }
          });
          terms.push([ratio, `ctr_${key}`]);
          obj.push(tag("commute", W.trafficIn, `ctr_${key}`));
        }
        obj.push(tag("commute", W.commuteShort, `cs_${key}`));
        row([...terms, ...work.map(([c, v]) => [-c, v] as Term), [-1, `cs_${key}`]], "<=", rhs);
        // Tighter, per start: with one shift a day and no program or fixed
        // shift that day, a shift starting at s is all their work, so of it
        // only its first K blocks count, K covering what that arrival needs:
        //   cs ≥ need_s · st_s − BLOCK · Σ on over [s, s + K)
        // Otherwise the relaxation lets one long shift's spare time make up a
        // short one's (this was most of the first solve's gap, on 2027-01-11).
        if (settings.maxShiftsPerDay === 1 && !comesIn && !arrivals.some((a) => a.v && a.minutes > 0)) {
          for (const s of centerStarts.get(`${i}:${day.d}`) ?? []) {
            const traffic = e.commuteTraffic ? Math.max(0, commuteMinutes(base, true, weekday(day.date), s.t) - 2 * base) : 0;
            const need = ratio * (2 * base + traffic);
            const ons: Term[] = [];
            for (let k = 0; k < Math.ceil(need / BLOCK - 1e-9); k++) {
              const on = onVar.get(`${i}:${day.d}:${s.t + k * BLOCK}`);
              if (on) ons.push([BLOCK, on]);
            }
            row([[1, `cs_${key}`], ...ons, [-need, s.v]], ">=", 0);
          }
        }
      }
    });
  }

  // Hour balancing. People with preferred or maximum hours get a similar
  // share of that target, capped at what they could work this week ignoring
  // time off (as hours given up to it are counted as worked). Everyone else
  // gets an even split of hours with each other. Counted hours include
  // existing and kept shifts and hours given up to time off. The owner isn't
  // balanced, and nor is anyone who can't work an hour this week. Each pair's
  // difference (in hours at the group's average target, for shares) is a
  // slack variable.
  const capacityOf = (e: Employee, i: number, withTimeOff: boolean) => {
    // Per day: the blocks with work they're available for, up to the longest
    // shifts allowed, or their fixed shifts if those are longer. It uses
    // availability rather than free blocks, so checking an edited draft gets
    // the same target as generating it.
    let capacity = 0;
    for (const day of days) {
      const pd = personDays[i]![day.d]!;
      const theirs = fixed.filter((f) => f.userId === e.slingUserId && f.date === day.date);
      const fixedMinutes = theirs.reduce((m, f) => m + f.end - f.start, 0);
      const workable = [...new Set([...centerBlocksOf(i, day.d), ...day.remoteBlocks])].filter((t) => pd.available.has(t) || (withTimeOff && pd.offAvailable.has(t))).length * BLOCK;
      capacity += Math.max(fixedMinutes, Math.min(workable, settings.maxShiftMinutes * settings.maxShiftsPerDay)) / 60;
    }
    return e.maxHours !== null ? Math.min(capacity, e.maxHours) : capacity;
  };
  const balancedAtAll = people.map((e, i) => e.role !== "owner" && capacityOf(e, i, false) >= 1);
  const targetHours: (number | null)[] = people.map((e, i) => {
    const target = e.preferredHours ?? e.maxHours;
    if (!balancedAtAll[i] || target === null || target <= 0) return null;
    const t = Math.min(target, capacityOf(e, i, true));
    return t >= 1 ? t : null;
  });
  const evenSplit = people.map((e, i) => balancedAtAll[i]! && e.preferredHours === null && e.maxHours === null);
  const balanceWeight = [0, W.hourBalanceLight, W.hourBalanceStrong][settings.hourBalance] ?? 0;
  const countedHours = (i: number) => existingHours[i]! + keptHours[i]! + timeOffHours[i]!;
  // hv_i: hours drafted for person i (fixed shifts are constants).
  const hv = (i: number) => (hoursTerms[i]!.length ? `hv_${i}` : null);
  const balanceGroup = (group: number[], scale: (i: number) => number, offset: (i: number) => number) => {
    if (group.length < 2) return;
    for (const i of group) if (hv(i)) row([[1, hv(i)!], ...hoursTerms[i]!.map(([c, v]) => [-c, v] as Term)], "=", 0);
    const weight = balanceWeight / (group.length - 1);
    for (const [a, i] of group.entries()) {
      for (const j of group.slice(a + 1)) {
        if (!hv(i) && !hv(j)) continue;
        // share_i - share_j = scale_i * hv_i - scale_j * hv_j + c
        const c = scale(i) * offset(i) - scale(j) * offset(j);
        const diff: Term[] = [...(hv(i) ? [[scale(i), hv(i)!] as Term] : []), ...(hv(j) ? [[-scale(j), hv(j)!] as Term] : [])];
        const bal = `bal_${i}_${j}`;
        obj.push(tag("balance", weight, bal));
        row([[1, bal], ...diff.map(([k, v]) => [-k, v] as Term)], ">=", c);
        row([[1, bal], ...diff], ">=", -c);
      }
    }
  };
  if (input.draftNew && balanceWeight > 0) {
    const targeted = people.flatMap((_, i) => (targetHours[i] !== null ? [i] : []));
    const ref = targeted.reduce((s, i) => s + targetHours[i]!, 0) / Math.max(1, targeted.length);
    balanceGroup(targeted, (i) => ref / targetHours[i]!, (i) => countedHours(i) - targetHours[i]!);
    balanceGroup(
      people.flatMap((_, i) => (evenSplit[i] ? [i] : [])),
      () => 1,
      countedHours,
    );
  }

  // Heavy loads: per person and block, the expected students they teach past 2
  // (ld2_) and past 3 (ld3_), at each level's ratio; privates aren't counted.
  // Students weigh 1 + W.arrivalWeight in the block they arrive (settling in),
  // so a group arriving together is heavier than the same group later on.
  // Only once the shifts are found (the second solve and the polish), so it
  // can move or lengthen shifts but never add one: weighed in the shift
  // search, it would buy lighter loads with more shifts all week.
  const balancesLoad = W.loadOver2 > 0 || W.loadOver3 > 0;
  if (balancesLoad) {
    const load = new Map<string, Term[]>(); // `${i}:${d}:${t}` -> students taught there
    for (const [key, v] of teachVar) {
      const [i, d, t, levelId, place] = key.split(":");
      const level = levelById.get(Number(levelId));
      if (!level) continue;
      const ratio = place === "o" ? level.onlineRatio : level.inCenterRatio;
      // Students per instructor-block (at the person's own ratio, if any), the arriving share weighted.
      let students = place === "o" ? ratio : ratio * ratioFactor(people[Number(i)]!, level);
      if (place === "c" && W.arrivalWeight > 0) {
        const here = (days[Number(d)]!.inCenter.get(Number(t))?.get(level.id) ?? 0) * ratio;
        const arriving = Math.min(here, arrivalsAt.get(`${d}:${t}:${level.id}`) ?? 0);
        if (here > 1e-9) students *= 1 + (W.arrivalWeight * arriving) / here;
      }
      const pb = `${i}:${d}:${t}`;
      load.set(pb, [...(load.get(pb) ?? []), [students, v]]);
      // An owner with a teaching limit doesn't take students just to lighten
      // someone else's load: here each student they teach costs the most a
      // student moved off someone can save. The shift search doesn't weigh it,
      // so they still cover a short gap rather than someone being called in,
      // and with the shifts found, covering a gap still beats a shortfall.
      const e = people[Number(i)]!;
      if (e.role === "owner" && e.teachingLimitPct !== null) placementObj.push(tag("load", (W.loadOver2 + W.loadOver3) * students, v));
    }
    for (const [pb, terms] of load) {
      // Teaching fills at most the person's time, so the most they can have is the loosest ratio.
      const most = Math.max(...terms.map(([r]) => r));
      const [i, d, t] = pb.split(":");
      const name = `${i}_${d}_${Number(t) / BLOCK}`;
      for (const [over, weight] of [[2, W.loadOver2], [3, W.loadOver3]] as const) {
        if (weight <= 0 || most <= over) continue;
        const v = `ld${over}_${name}`;
        placementObj.push(tag("load", weight, v));
        placementRow([[1, v], ...terms.map(([r, x]) => [-r, x] as Term)], ">=", -over);
      }
    }
    // Waves: in a block where at least W.waveStudents are expected to arrive,
    // one person beyond what the block needs isn't idle (wv_ refunds up to one
    // person-block of the idle slack), so the load costs can bring a second
    // person in with the students rather than a block later. Here, not in the
    // shift search, for the same reason as the load costs.
    if (W.waveStudents > 0) {
      for (const { d, t, slack } of idleSlacks) {
        if ((arrivalsAt.get(`${d}:${t}`) ?? 0) < W.waveStudents - 1e-9) continue;
        const wv = `wv_${d}_${t / BLOCK}`;
        placementObj.push(tag("idle", -W.idle, wv));
        placementRow([[1, wv], [-1, slack]], "<=", 0);
        placementRow([[1, wv]], "<=", 1);
      }
    }
  }

  // --- Solve ---
  // Twice: first the shifts, with breaks taking their time but not yet the
  // costs of where they go (with them, the week of 2026-12-21 didn't finish in
  // 120 seconds), nor who has each visit's students; then, with every shift,
  // program and private fixed as found, where each break goes and who has the
  // students, weighing everything. The second is small.
  const lpOf = (objective: Term[], extra: string[]) =>
    [
      "Minimize",
      ` obj: ${linear(objective) || "0 x_empty"}`,
      "Subject To",
      ...(rows.length || extra.length ? [...rows, ...extra] : [" r0: x_empty >= 0"]),
      ...(binaries.size ? ["Binaries", ` ${[...binaries.keys()].join(" ")}`] : []),
      "End",
    ].join("\n");
  // Materialize these in both models before serializing either LP, even
  // when day-off preferences are disabled. Fixed people already count every
  // time, so only variable workdays need a cap.
  const workdays = input.draftNew ? days.map((day) => people.flatMap((_, i) => {
    const worked = worksOn(i, day);
    return typeof worked === "string" ? [worked] : [];
  })) : [];
  // One point per distinct additional person on a day, independent of
  // shift length, split shifts, preferred hours and the cost profile's
  // shift-start price. Fixed people are already counted by worksOn.
  const headcountLp = () => lpOf([...coverageObj, ...workdays.flat().map((v): Term => [1, v])], []);
  const polishLp = (draft: ReadonlyMap<string, number>) => {
    const caps: string[] = [];
    // Each var in `plus` allows one more: the headcount found has no tier
    // costs, so it sends whoever is free to a program rather than shorten a
    // recurring shift that gives way, and the person that frees needs a
    // center shift of their own when the full costs choose the swap.
    const cap = (name: string, vars: string[], plus: string[] = []) => {
      if (!vars.length) return;
      const had = vars.filter((v) => (draft.get(v) ?? 0) > 0.5).length - plus.filter((v) => (draft.get(v) ?? 0) > 0.5).length;
      caps.push(` ${name}: ${linear([...vars.map((v) => [1, v] as Term), ...plus.map((v) => [-1, v] as Term)])} <= ${had}`);
    };
    for (const [d] of days.entries()) {
      const givingWay = giveWays.filter((g) => g.d === d).flatMap((g) => g.options.map((o) => o.v));
      cap(`dcap${d}`, people.flatMap((_, i) => dayStarts.get(`${i}:${d}`) ?? []), givingWay);
      cap(`peoplecap${d}`, workdays[d]!);
    }
    return lpOf([...obj, ...placementObj, ...switchObj], [...placementRows, ...switchRows, ...caps]);
  };
  // Share large waves only within the headcount found for usual times.
  if (input.draftNew && phase === "full" && balancesLoad && W.waveStudents > 0 && W.arrivalWeight > 0) {
    const rushThreshold = Math.max(3.25, W.waveStudents);
    const otherTeaching = 0.2; // instructor equivalents, about one student at 4:1
    // At default costs, 30 for one teacher outweighs 20 for an idle block.
    const penalty = Math.min(30, 6 * (W.loadOver2 + W.loadOver3) * W.arrivalWeight);
    for (const [key, arriving] of arrivalsAt) {
      const [d, t, level] = key.split(":");
      if (level !== undefined || arriving < rushThreshold) continue;
      const levelsHere = days[Number(d)]!.inCenter.get(Number(t));
      if (!levelsHere) continue;
      const groups = people.map((person, i) => {
        if (person.teachingLimitPct === 0) return [];
        return [...levelsHere.keys()]
          .map((id) => teachVar.get(`${i}:${key}:${id}:c`))
          .filter((v) => v !== undefined);
      }).filter((g) => g.length);
      if (groups.length < 2) continue;
      const slack = `rush_${d}_${t}`;
      for (const group of groups) {
        const others = groups.filter((g) => g !== group).flat().map((v) => [1, v] as Term);
        placementRow([...others, [1, slack]], ">=", otherTeaching);
      }
      placementObj.push(tag("waves", penalty / otherTeaching, slack));
    }
  }
  /** The full objective at a solution, by kind. */
  const costOf = (value: (v: string) => number): NonNullable<Draft["cost"]> => {
    const parts: Partial<Record<CostKind, number>> = {};
    let total = 0;
    for (const term of [...obj, ...placementObj, ...switchObj]) {
      const x = value(term[1]);
      if (!x) continue;
      for (const [kind, c] of kinds.get(term) ?? [["labor", term[0]] as [CostKind, number]]) {
        parts[kind] = (parts[kind] ?? 0) + c * x;
        total += c * x;
      }
    }
    for (const k of Object.keys(parts) as CostKind[]) parts[k] = +parts[k]!.toFixed(2);
    return { total: +total.toFixed(2), parts };
  };
  return {
    headcountLp, checkLp: () => lpOf(obj, []), polishLp, binaries, tracksStays, costOf,
    needsPlacement: placementObj.length > 0 || switchObj.length > 0,
    placementLp: (fixes: string[]) => lpOf([...obj, ...placementObj, ...switchObj], [...placementRows, ...switchRows, ...fixes]),
    warnings, levelById, people, onRoster, fixed, writeUpMinutes, hardLine, days, personDays,
    timeOffHours, onVar, rmVar, teachOf, wuVar, blVar, wlVar, breakVars, consistencyWeight,
    pattern, isNewTime, sessions, fixedOnSite, stayPlans, existingHours, fixedDays, fixedDaysOf,
    targetHours, evenSplit, balanceWeight, giveWays, centerBlocksOf,
  };
}

export function solveWeek(input: SchedulerInput, solver: Solver, opts: { timeLimitSeconds: number }): SolvedWeek {
  const { settings } = input;
  const model = buildWeekModel(input, "full");
  const {
    polishLp, binaries, tracksStays, placementLp, costOf,
    warnings, levelById, people, onRoster, fixed, writeUpMinutes, hardLine, days, personDays,
    timeOffHours, onVar, rmVar, teachOf, wuVar, blVar, wlVar, breakVars, consistencyWeight,
    pattern, isNewTime, sessions, fixedOnSite, stayPlans, existingHours, fixedDays, fixedDaysOf,
    targetHours, evenSplit, balanceWeight, giveWays, centerBlocksOf,
  } = model;
  // Size the team at usual arrival times. Even without an arrival margin
  // the full cost profile must only run inside the resulting daily caps.
  const hasMargin = input.draftNew && input.demand.some((day) => day.blocks.some((b) => Object.keys(b.margin ?? {}).length > 0));
  const initialLp = input.draftNew
    ? (hasMargin ? buildWeekModel(input, "headcount") : model).headcountLp()
    : model.checkLp();
  const t0 = performance.now();
  const second = model.needsPlacement || input.draftNew;
  const shiftLimit = second ? Math.max(1, opts.timeLimitSeconds - PLACEMENT_SECONDS) : opts.timeLimitSeconds;
  const result = input.draftNew
    ? searchShifts(solver, initialLp, binaries, shiftLimit, polishLp)
    : solver.solve(initialLp, { output_flag: false, mip_rel_gap: 0.01, time_limit: shiftLimit });
  let cols = result.Columns ?? {};
  if (!["Optimal", "Time limit reached", "Search complete"].includes(result.Status) || Object.keys(cols).length === 0) {
    throw new Error(`The solver couldn't find a schedule (${result.Status}).`);
  }
  if (result.Status === "Time limit reached") {
    warnings.push(`The solver stopped at its ${shiftLimit}-second limit, so this is the best draft it found, not necessarily the best possible.`);
  }
  if (second) {
    const isBreak = (v: string) => v.startsWith("bkc_") || v.startsWith("bkr_") || v.startsWith("lgc_") || v.startsWith("lgr_");
    const fixes = [...binaries.keys()].filter((v) => !isBreak(v)).map((v, k) => ` fx${k}: ${v} = ${(cols[v]?.Primal ?? 0) > 0.5 ? 1 : 0}`);
    const left = Math.max(PLACEMENT_SECONDS, opts.timeLimitSeconds - (performance.now() - t0) / 1000);
    const placed = solver.solve(placementLp(fixes), { output_flag: false, mip_rel_gap: 0.01, time_limit: left });
    if (["Optimal", "Time limit reached"].includes(placed.Status) && Object.keys(placed.Columns ?? {}).length) cols = placed.Columns!;
    else {
      // A headcount-only solution hasn't optimized write-ups or placement
      // and may have no shortfall values for the added margin.
      const refined = "refined" in result && result.refined;
      if (input.draftNew && !refined) throw new Error(`Couldn't calculate final coverage (${placed.Status}).`);
      warnings.push(
        `Kept the previous break placements because final placement failed (${placed.Status}).${tracksStays && !refined ? " Student switches aren't counted." : ""}`,
      );
    }
  }
  const solveSeconds = (performance.now() - t0) / 1000;
  const val = (name: string) => cols[name]?.Primal ?? 0;
  const yes = (name: string | undefined) => !!name && val(name) > 0.5;

  // --- Read the draft back ---
  /** Minutes of write-ups done in a shift, and left at its end; nothing with write-ups off. */
  const writeUpsOf = (i: number, d: number, iv: Interval): { writeUpMinutes?: number; writeUpLeftMinutes?: number } => {
    if (writeUpMinutes <= 0) return { writeUpMinutes: undefined, writeUpLeftMinutes: undefined };
    let done = 0;
    let left = 0;
    for (let t = Math.floor(iv.start / BLOCK) * BLOCK; t < iv.end; t += BLOCK) {
      done += val(wuVar.get(`${i}:${d}:${t}`) ?? "") * BLOCK;
      left += val(wlVar.get(`${i}:${d}:${t}`) ?? "");
    }
    return { writeUpMinutes: Math.round(done), writeUpLeftMinutes: Math.round(left) };
  };
  const NEW = { locked: false, recurringId: null, breakStart: null, breakMissed: false, issues: [] as string[] };
  const shifts: DraftShift[] = [];
  const personIdx = new Map(people.map((e, i) => [e.slingUserId, i]));
  const programById = new Map(input.programs.map((p) => [p.id, p]));
  for (const f of fixed) {
    if (!f.draft) continue;
    const i = personIdx.get(f.userId);
    const d = input.dates.indexOf(f.date);
    let teachingMinutes = 0;
    if (f.kind === "program") teachingMinutes = f.end - f.start;
    else if (i !== undefined) {
      for (let t = Math.floor(f.start / BLOCK) * BLOCK; t < f.end; t += BLOCK) {
        for (const v of teachOf.get(`${i}:${d}:${t}`) ?? []) teachingMinutes += val(v) * BLOCK;
      }
    }
    const writeUps = i === undefined || f.kind === "program" ? { writeUpMinutes: undefined, writeUpLeftMinutes: undefined } : writeUpsOf(i, d, f);
    shifts.push({
      ...f.draft,
      name: onRoster.get(f.userId)?.name ?? f.draft.name,
      slingLocationId:
        f.kind === "center"
          ? settings.slingCenterLocationId
          : f.kind === "remote"
            ? settings.slingRemoteLocationId
            : (programById.get(f.programId!)?.slingLocationId ?? null),
      teachingMinutes: Math.round(teachingMinutes),
      ...writeUps,
      breakStart: null,
      breakMissed: false,
      issues: [],
    });
  }
  people.forEach((e, i) => {
    for (const day of days) {
      const runs = (vars: Map<string, string>, blocks: number[]) => {
        const out: Interval[] = [];
        for (const t of blocks) {
          if (!yes(vars.get(`${i}:${day.d}:${t}`))) continue;
          const last = out.at(-1);
          if (last && last.end === t) last.end = t + BLOCK;
          else out.push({ start: t, end: t + BLOCK });
        }
        return out;
      };
      const teaching = (iv: Interval) => {
        let blocks = 0;
        for (let t = iv.start; t < iv.end; t += BLOCK) for (const v of teachOf.get(`${i}:${day.d}:${t}`) ?? []) blocks += val(v);
        return Math.round(blocks * BLOCK);
      };
      for (const iv of runs(onVar, centerBlocksOf(i, day.d))) {
        shifts.push({
          id: crypto.randomUUID(),
          slingUserId: e.slingUserId,
          name: e.name,
          date: day.date,
          start: fromMinutes(iv.start),
          end: fromMinutes(iv.end),
          where: "center",
          programId: null,
          slingLocationId: settings.slingCenterLocationId,
          teachingMinutes: teaching(iv),
          ...writeUpsOf(i, day.d, iv),
          ...NEW,
        });
      }
      for (const iv of runs(rmVar, day.remoteBlocks)) {
        shifts.push({
          id: crypto.randomUUID(),
          slingUserId: e.slingUserId,
          name: e.name,
          date: day.date,
          start: fromMinutes(iv.start),
          end: fromMinutes(iv.end),
          where: "remote",
          programId: null,
          slingLocationId: settings.slingRemoteLocationId,
          teachingMinutes: teaching(iv),
          ...writeUpsOf(i, day.d, iv),
          ...NEW,
        });
      }
    }
  });
  const programs: ProgramStaffing[] = sessions.map((s) => {
    const drafted = s.vars.filter(({ v }) => yes(v));
    for (const { e } of drafted) {
      shifts.push({
        id: crypto.randomUUID(),
        slingUserId: people[e]!.slingUserId,
        name: people[e]!.name,
        date: s.date,
        start: fromMinutes(s.start),
        end: fromMinutes(s.end),
        where: "program",
        programId: s.program.id,
        slingLocationId: s.program.slingLocationId,
        teachingMinutes: s.end - s.start,
        ...NEW,
      });
    }
    return {
      programId: s.program.id,
      name: s.program.name,
      date: s.date,
      start: fromMinutes(s.start),
      end: fromMinutes(s.end),
      needed: s.program.instructorsNeeded,
      existing: s.existing,
      drafted: [...s.kept.map((k) => onRoster.get(k.slingUserId)?.name ?? k.name), ...drafted.map(({ e }) => people[e]!.name)],
      short: Math.round(val(s.short)),
    };
  });

  // A recurring shift that gave way: its center shift that day (what's left
  // of it, and any time drafted next to it) stays the recurring shift, so
  // editing it in the draft overrides it.
  for (const g of giveWays) {
    const e = people[g.i]!;
    const mine = shifts.filter((s) => s.slingUserId === e.slingUserId && s.date === g.shift.date && s.where === "center" && s.recurringId === null);
    const left = mine.filter((s) => toMinutes(s.start) < g.end && g.start < toMinutes(s.end));
    for (const s of left) s.recurringId = g.shift.recurringId;
    const taken = g.options.find((o) => yes(o.v));
    if (!taken) continue;
    const when = `${e.name}'s recurring shift on ${g.shift.date} (${g.shift.start}–${g.shift.end})`;
    const program = `${taken.session.program.name} (${fromMinutes(taken.session.start)}–${fromMinutes(taken.session.end)})`;
    warnings.push(
      left.length
        ? `${when} is shortened to ${left.map((s) => `${s.start}–${s.end}`).join(" and ")} so they can work ${program}: nobody else ranked for it could.`
        : `${when} is left out so they can work ${program}: nobody else ranked for it could.`,
    );
  }

  // Private sessions: who teaches each.
  const privates: PrivateStaffing[] = days.flatMap((day) =>
    day.privates.map((p) => {
      const who = p.vars.find(({ v }) => yes(v));
      return {
        date: day.date,
        start: p.session.start,
        end: fromMinutes(Math.min(DAY, toMinutes(p.session.start) + p.session.minutes)),
        student: p.session.name,
        level: p.level.name,
        online: p.session.online,
        chance: +p.session.weight.toFixed(2),
        instructor: who ? people[who.e]!.name : null,
      };
    }),
  );

  // Calendar events: who runs each assessment and conference. Other events are listed, unstaffed, so their kind can be changed.
  const plans = new Map(days.flatMap((day) => day.events.map((ev) => [ev.event, ev] as const)));
  const events: EventStaffing[] = (input.events ?? [])
    .filter((ev) => input.dates.includes(ev.date))
    .map((event) => {
      const plan = plans.get(event);
      const who = plan?.vars.find(({ v }) => yes(v));
      return {
        uid: event.uid,
        kind: event.kind,
        detectedKind: event.detectedKind,
        title: event.title,
        date: event.date,
        start: event.eventStart,
        end: fromMinutes(Math.min(DAY, toMinutes(event.eventStart) + event.eventMinutes)),
        busyStart: event.start,
        busyEnd: fromMinutes(Math.min(DAY, toMinutes(event.start) + event.minutes)),
        staff: who ? people[who.e]!.name : null,
      };
    });

  /** Students switching instructors in a block, from the stay groups. */
  const switchesAt = (d: number, t: number) => {
    let first = 0;
    let again = 0;
    for (const p of stayPlans) {
      if (p.d !== d) continue;
      const j = p.blocks.indexOf(t);
      if (j < 1) continue;
      for (const runs of p.ha) first += (val(runs[j - 1] ?? "") - val(runs[j] ?? "")) * p.ratio;
      for (const s of p.sw2[j]!) again += val(s) * p.ratio;
    }
    return { first: +first.toFixed(2), again: +again.toFixed(2) };
  };

  // Coverage report.
  const idx = new Map(people.map((e, i) => [e.slingUserId, i]));
  const coverage: CoverageDay[] = days.map((day) => ({
    date: day.date,
    blocks: day.reportBlocks.map((t): CoverageBlock => {
      const fixedHere = fixedOnSite(day.date, t);
      let onSite = fixedHere.all;
      let supervisors = fixedHere.sup;
      let remote = 0;
      people.forEach((e, i) => {
        if (yes(onVar.get(`${i}:${day.d}:${t}`))) {
          onSite++;
          if (SUPERVISOR_ROLES.has(e.role)) supervisors++;
        }
        if (yes(rmVar.get(`${i}:${day.d}:${t}`)) || personDays[i]![day.d]!.fixedRemote.has(t)) remote++;
      });
      const sum = (m: Map<number, number> | undefined) => [...(m ?? new Map<number, number>()).values()].reduce((a, b) => a + b, 0);
      const shortBy = (prefix: string, m: Map<number, number> | undefined) =>
        [...(m ?? new Map<number, number>()).keys()].map((id) => ({ id, short: val(`${prefix}_${day.d}_${t / BLOCK}_${id}`) }));
      // In center: past the hard line (sc_) plus short of the ratio within it (sm_).
      const mildIn = shortBy("sm", day.inCenterMild.get(t));
      const severeIn = shortBy("sc", day.inCenter.get(t));
      const mildOf = (id: number) => mildIn.find((x) => x.id === id)?.short ?? 0;
      const shortIn = severeIn.map((x) => ({ id: x.id, short: x.short + mildOf(x.id), severe: x.short >= 0.01 }));
      const shortOn = shortBy("so", day.online.get(t)).map((x) => ({ ...x, severe: true }));
      const ratioText = (level: Level) => `${level.name} (short of Radius' ${level.inCenterRatio}:1, within ${hardLine}:1)`;
      const privatesHere = day.privates.filter((p) => p.blocks.includes(t));
      const privateNeed = (online: boolean) => privatesHere.filter((p) => p.session.online === online).reduce((a, p) => a + p.session.weight, 0);
      const privateShort = (online: boolean) => privatesHere.filter((p) => p.session.online === online).reduce((a, p) => a + val(p.short), 0);
      const eventsHere = day.events.filter((ev) => ev.blocks.includes(t));
      const eventsShort = eventsHere.filter((ev) => val(ev.short) >= 0.01);
      const gaps: string[] = [];
      const short: { label: string; level: Level }[] = [
        ...[...shortIn, ...shortOn]
          .filter((x) => x.short >= 0.01)
          .map((x) => {
            const level = levelById.get(x.id)!;
            return { label: x.severe ? level.name : ratioText(level), level };
          }),
        ...privatesHere
          .filter((p) => val(p.short) >= 0.01)
          .map((p) => ({ label: `${p.level.name} private${p.session.name ? ` (${p.session.name})` : ""}`, level: p.level })),
      ];
      for (const { label, level } of short) {
        const able = people.filter((e) => canTeach(e, level));
        const availableNow = able.filter((e) => personDays[idx.get(e.slingUserId)!]![day.d]!.available.has(t));
        const unused = availableNow.filter((e) => {
          const i = idx.get(e.slingUserId)!;
          return !yes(onVar.get(`${i}:${day.d}:${t}`)) && !personDays[i]![day.d]!.fixedCenter.has(t);
        });
        gaps.push(
          availableNow.length === 0
            ? `${label}: nobody who can teach it is available`
            : unused.length === 0
              ? `${label}: everyone available who can teach it is already scheduled`
              : `${label}: ${unused.map((e) => e.name).join(", ")} available but not scheduled (hours, shift length or other limits)`,
        );
      }
      for (const ev of eventsShort) {
        const able = people.filter((e) => runsEvent(e, ev.event));
        const availableNow = able.filter((e) => personDays[idx.get(e.slingUserId)!]![day.d]!.available.has(t));
        gaps.push(
          able.length === 0
            ? `${ev.event.title}: nobody on the roster runs ${ev.event.kind}s`
            : availableNow.length === 0
              ? `${ev.event.title}: nobody who runs ${ev.event.kind}s is available`
              : `${ev.event.title}: ${availableNow.map((e) => e.name).join(", ")} available but busy or not free for all of it (with 15 minutes before and after)`,
        );
      }
      if (day.presence.has(t)) {
        const availableCount = people.filter((e) => personDays[idx.get(e.slingUserId)!]![day.d]!.available.has(t)).length;
        if (onSite < settings.minStaffOnSite) gaps.push(`${onSite} at the center, ${settings.minStaffOnSite} needed (${availableCount} available)`);
        if (supervisors < settings.minSupervisorsOnSite) gaps.push("No supervisor at the center");
      }
      return {
        time: fromMinutes(t),
        open: day.open.has(t),
        neededInCenter: +(sum(day.inCenter.get(t)) + privateNeed(false) + eventsHere.length).toFixed(2),
        neededOnline: +(sum(day.online.get(t)) + privateNeed(true)).toFixed(2),
        shortInCenter: +(shortIn.reduce((a, s) => a + s.short, 0) + privateShort(false) + eventsShort.length).toFixed(2),
        shortOnline: +(shortOn.reduce((a, s) => a + s.short, 0) + privateShort(true)).toFixed(2),
        mildInCenter: +mildIn.reduce((a, s) => a + s.short, 0).toFixed(2),
        onSite,
        supervisors,
        remote,
        ...(writeUpMinutes > 0
          ? {
              writeUpMinutes: +people.reduce((a, _, i) => a + val(wuVar.get(`${i}:${day.d}:${t}`) ?? "") * BLOCK, 0).toFixed(1),
              writeUpBacklog: +people
                .reduce((a, _, i) => a + val(blVar.get(`${i}:${day.d}:${t}`) ?? "") - val(wlVar.get(`${i}:${day.d}:${t}`) ?? ""), 0)
                .toFixed(1),
            }
          : {}),
        ...(tracksStays ? { switches: switchesAt(day.d, t) } : {}),
        gaps,
      };
    }),
  }));

  // Breaks, as the solver placed them. The owner takes none.
  for (const s of shifts) {
    if (s.where === "program" || onRoster.get(s.slingUserId)?.role === "owner") continue;
    const start = toMinutes(s.start);
    const end = toMinutes(s.end);
    const i = personIdx.get(s.slingUserId);
    const d = input.dates.indexOf(s.date);
    const taken = breakVars.find((x) => x.i === i && x.d === d && x.kind === s.where && x.t >= start && x.t < end && yes(x.v));
    if (taken) s.breakStart = fromMinutes(taken.t);
    else if (settings.breakMinutes > 0 && end - start >= settings.breakAfterMinutes) s.breakMissed = true;
  }
  findIssues(shifts, input, people, personDays, fixed);
  for (const s of shifts) {
    if ((s.writeUpLeftMinutes ?? 0) >= 1) s.issues.push(`Ends with about ${s.writeUpLeftMinutes} minutes of write-ups left`);
  }

  // Per-person summary.
  const employees: EmployeeSummary[] = people.map((e, i) => {
    const drafted = shifts.filter((s) => s.slingUserId === e.slingUserId).reduce((h, s) => h + (toMinutes(s.end) - toMinutes(s.start)) / 60, 0);
    const total = drafted + existingHours[i]!;
    // With hours given up to time off, for minimum and preferred hours.
    const counted = total + timeOffHours[i]!;
    const notes: string[] = [];
    if (timeOffHours[i]! >= 0.01) notes.push(`${+timeOffHours[i]!.toFixed(2)} h they'd usually work given up to time off, counted as worked`);
    if (e.minHours !== null && counted < e.minHours - 0.01) notes.push(`Below minimum hours (${e.minHours})`);
    if (e.preferredHours !== null && counted < e.preferredHours - 0.01) notes.push(`Under preferred hours (${e.preferredHours})`);
    if (e.preferredHours !== null && counted > e.preferredHours + 0.01) notes.push(`Over preferred hours (${e.preferredHours})`);
    if (e.maxHours !== null && total > e.maxHours + 0.01) notes.push(`Over maximum hours (${e.maxHours})`);
    if (e.maxDays !== null) {
      const daysWorked = new Set([...shifts.filter((s) => s.slingUserId === e.slingUserId).map((s) => s.date), ...fixedDays(e)]).size;
      if (daysWorked > e.maxDays) notes.push(`Works ${daysWorked} days, more than the ${e.maxDays} they'd like`);
    }
    {
      const limit = e.dayLimit ?? DEFAULT_DAY_LIMIT;
      const daysWorked = new Set([...shifts.filter((s) => s.slingUserId === e.slingUserId).map((s) => s.date), ...fixedDays(e)]).size;
      if (daysWorked > limit) notes.push(`Works ${daysWorked} days, over their most of ${limit}`);
    }
    const theirShifts = shifts.filter((s) => s.slingUserId === e.slingUserId);
    if (theirShifts.length) {
      const runs = daysOffRuns(input.dates, new Set([...theirShifts.map((s) => s.date), ...fixedDaysOf[i]!]));
      if (runs.length > 1) notes.push(`Days off apart: ${runs.join(", ")}`);
    }
    const shortDays = commuteShortDays(e, shifts, fixed, input);
    if (shortDays.length) notes.push(`Little work for the drive on ${shortDays.join(", ")} (aiming for ${settings.minWorkTravelRatio}× the drive)`);
    if (val(`tl_${i}`) > 0.01) notes.push(`Teaching over their ${e.teachingLimitPct}% limit`);
    const wfhCenter = shifts.some((s) => s.slingUserId === e.slingUserId && s.where === "center" && e.wfhWeekdays.includes(weekday(s.date)));
    if (wfhCenter) notes.push("At the center on a work-from-home day");
    const avoided = e.preferences.filter((p) => p.kind === "avoid");
    const inAvoid = shifts.some(
      (s) =>
        s.slingUserId === e.slingUserId &&
        avoided.some((p) => p.weekday === weekday(s.date) && s.start < p.end && p.start < s.end),
    );
    if (inAvoid) notes.push("Works during a time they'd rather avoid");
    const avoidedPrograms = [
      ...new Set(
        shifts
          .filter((s) => s.slingUserId === e.slingUserId && s.where === "program" && e.avoidProgramIds.includes(s.programId!))
          .map((s) => programById.get(s.programId!)?.name ?? "a program"),
      ),
    ];
    if (avoidedPrograms.length) notes.push(`At ${avoidedPrograms.join(", ")}, which they'd rather avoid`);
    const tiers = programTiersOf(e);
    const lowerTier = [
      ...new Set(
        shifts
          .filter((s) => s.slingUserId === e.slingUserId && s.where === "program")
          .flatMap((s) => {
            const tier = tiers.find((t) => t.programId === s.programId)?.tier;
            return tier && tier > 1 ? [`${programById.get(s.programId!)?.name ?? "a program"} (${tier === 2 ? "2nd" : "3rd"} choice)`] : [];
          }),
      ),
    ];
    if (lowerTier.length) notes.push(`At ${lowerTier.join(", ")}`);
    if (consistencyWeight > 0 && pattern[i]) {
      let newMinutes = 0;
      for (const s of shifts.filter((s) => s.slingUserId === e.slingUserId)) {
        for (let t = Math.floor(toMinutes(s.start) / BLOCK) * BLOCK; t < toMinutes(s.end); t += BLOCK) if (isNewTime(i, s.date, t)) newMinutes += BLOCK;
      }
      if (newMinutes > 0) notes.push(`${+(newMinutes / 60).toFixed(2)} h at times they didn't work last week`);
    }
    return {
      slingUserId: e.slingUserId,
      name: e.name,
      draftedHours: +drafted.toFixed(2),
      existingHours: +existingHours[i]!.toFixed(2),
      minHours: e.minHours,
      preferredHours: e.preferredHours,
      maxHours: e.maxHours,
      targetHours: targetHours[i] === null || balanceWeight === 0 ? null : +targetHours[i]!.toFixed(2),
      evenSplit: evenSplit[i]! && balanceWeight > 0,
      timeOffHours: +timeOffHours[i]!.toFixed(2),
      notes,
    };
  });

  shifts.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.name.localeCompare(b.name));
  const now = Math.floor(Date.now() / 1000);
  return {
    weekStart: input.dates[0]!,
    generatedAt: now,
    updatedAt: now,
    status: result.Status,
    solveSeconds: +solveSeconds.toFixed(2),
    shifts,
    coverage,
    employees,
    programs,
    privates,
    events,
    warnings,
    cost: costOf(val),
    choices: {
      people: input.employees.filter((e) => e.active).map((e) => ({ slingUserId: e.slingUserId, name: e.name })),
      programs: input.programs.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name })),
    },
  };
}

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * The days someone works in person for less than minWorkTravelRatio times
 * their drive there and back, as "Tue (1 h for 45 min of driving)". Counts
 * their drafted shifts and their shifts already in Sling at the center or a
 * program; they arrive for the first one (a program's with its drive).
 */
/** A week's days off in runs of neighboring days, e.g. ["Tue", "Fri–Sun"]; Sunday runs on into Monday. */
function daysOffRuns(dates: string[], worked: Set<string>): string[] {
  const n = dates.length;
  const off = dates.map((date) => !worked.has(date));
  if (off.every(Boolean) || !off.some(Boolean)) return [];
  // Start just after a worked day, so a run across the week's end stays whole.
  const first = (off.findIndex((o) => !o) + 1) % n;
  const runs: string[] = [];
  let start = -1;
  for (let k = 0; k <= n; k++) {
    const d = (first + k) % n;
    if (k < n && off[d]) {
      if (start < 0) start = d;
    } else if (start >= 0) {
      const end = (d - 1 + n) % n;
      const name = (x: number) => WEEKDAY_NAMES[weekday(dates[x]!)];
      runs.push(start === end ? name(start)! : `${name(start)}–${name(end)}`);
      start = -1;
    }
  }
  return runs;
}

function commuteShortDays(e: Employee, shifts: DraftShift[], fixed: Fixed[], input: SchedulerInput): string[] {
  const ratio = input.settings.minWorkTravelRatio;
  if (ratio <= 0 || !e.commuteMinutes) return [];
  const drive = (programId: number | null) => input.programs.find((p) => p.id === programId)?.travelMinutes ?? 0;
  const inPerson = [
    ...shifts
      .filter((s) => s.slingUserId === e.slingUserId && s.where !== "remote")
      .map((s) => ({ date: s.date, start: toMinutes(s.start), end: toMinutes(s.end), drive: s.where === "program" ? drive(s.programId) : 0 })),
    ...fixed.filter((f) => !f.draft && f.userId === e.slingUserId && (f.kind === "center" || f.kind === "program")),
  ];
  const out: string[] = [];
  for (const date of input.dates) {
    const today = inPerson.filter((s) => s.date === date);
    if (!today.length) continue;
    const arrive = Math.min(...today.map((s) => s.start - s.drive));
    const work = today.reduce((m, s) => m + s.end - s.start, 0);
    const travel = commuteMinutes(e.commuteMinutes, e.commuteTraffic, weekday(date), arrive);
    if (work < ratio * travel - 0.5) out.push(`${WEEKDAY_NAMES[weekday(date)]} (${+(work / 60).toFixed(2)} h for ${travel} min of driving)`);
  }
  return out;
}

/**
 * Notes on each shift where it breaks a rule. Drafted shifts follow the rules,
 * so these come from hand edits, or from kept shifts after the inputs changed.
 */
function findIssues(shifts: DraftShift[], input: SchedulerInput, people: Employee[], personDays: PersonDay[][], fixed: Fixed[]): void {
  const idx = new Map(people.map((e, i) => [e.slingUserId, i]));
  const min = (e: Employee) => e.minShiftMinutes ?? input.settings.minShiftMinutes;
  /** A shift's busy time: a program shift with the drive each way. */
  const busyOfShift = (o: DraftShift) =>
    busyOf({
      start: toMinutes(o.start),
      end: toMinutes(o.end),
      drive: o.where === "program" ? (input.programs.find((p) => p.id === o.programId)?.travelMinutes ?? 0) : 0,
    });
  const programShifts = [
    ...fixed.filter((f) => !f.draft && f.kind === "program").map((f) => ({ userId: f.userId, date: f.date, ...busyOf(f) })),
    ...shifts.filter((o) => o.where === "program").map((o) => ({ userId: o.slingUserId, date: o.date, ...busyOfShift(o) })),
  ];
  /** Minutes of program shifts (with the drive) right before or after a shift, which count toward its minimum length. */
  const programNext = (userId: number, date: string, start: number, end: number) =>
    programShifts
      .filter((p) => p.userId === userId && p.date === date && ((start >= p.end && start - p.end < BLOCK) || (p.start >= end && p.start - end < BLOCK)))
      .reduce((sum, p) => sum + p.end - p.start, 0);
  for (const s of shifts) {
    const i = idx.get(s.slingUserId);
    if (i === undefined) {
      s.issues.push("Not on the roster as someone to schedule");
      continue;
    }
    const e = people[i]!;
    const pd = personDays[i]![input.dates.indexOf(s.date)]!;
    const start = toMinutes(s.start);
    const end = toMinutes(s.end);
    const busy = busyOfShift(s);
    const blocks: number[] = [];
    for (let t = Math.floor(busy.start / BLOCK) * BLOCK; t < busy.end; t += BLOCK) blocks.push(t);
    if (blocks.some((t) => pd.timeOff.has(t))) s.issues.push("During approved time off");
    // A recurring shift is the director's own rule, so it isn't held to availability.
    // A program shift's drive isn't either: availability covers the session itself.
    else if (!s.recurringId && blocks.some((t) => t >= start && t + BLOCK <= end && !pd.available.has(t))) s.issues.push("Outside their availability");
    const others = [
      ...fixed.filter((f) => !f.draft).map((f) => ({ id: "", userId: f.userId, date: f.date, ...busyOf(f) })),
      ...shifts.map((o) => ({ id: o.id, userId: o.slingUserId, date: o.date, ...busyOfShift(o) })),
    ];
    if (others.some((o) => o.id !== s.id && o.userId === s.slingUserId && o.date === s.date && overlaps(o, busy))) {
      s.issues.push("Overlaps another of their shifts");
    }
    const floor = Math.min(min(e), input.settings.minCenterMinutes);
    if (s.where === "center" && end - start < floor) s.issues.push(`Shorter than ${floor} minutes`);
    else if (s.where !== "program" && end - start + programNext(s.slingUserId, s.date, start, end) < min(e)) {
      s.issues.push(`Shorter than ${min(e)} minutes`);
    }
    if (s.where !== "program" && end - start > input.settings.maxShiftMinutes) s.issues.push(`Longer than ${input.settings.maxShiftMinutes} minutes`);
    if (s.where === "center" && e.wfhWeekdays.includes(weekday(s.date))) s.issues.push("At the center on a work-from-home day");
    if (s.where === "remote" && !e.canWorkRemote) s.issues.push("Can't work remotely");
  }
}
