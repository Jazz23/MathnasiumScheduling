// Calls to the server's /api routes, and the shapes they return. The server
// owns these shapes (server/*.ts); keep the two in step.

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(path, {
    method: init?.method ?? "GET",
    headers: init?.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Request failed (HTTP ${res.status})`);
  return data;
}

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export interface Window {
  weekday: number;
  start: string;
  end: string;
}

export interface Level {
  id: number;
  name: string;
  firstGrade: number;
  lastGrade: number;
  inCenterRatio: number;
  onlineRatio: number;
}

interface StudentCounts {
  time: string;
  students: Record<string, { inCenter: number; online: number }>;
  unknownLevel: number;
  instructorsInCenter: number;
  instructorsOnline: number;
}

export interface DemandBlock extends StudentCounts {
  scheduled?: StudentCounts;
  actual?: StudentCounts;
  /** Booked students by the chance they come, plus predicted unbooked ones; null when prediction failed. */
  expected: {
    students: number;
    unbooked: number;
    instructorsInCenter: number;
    instructorsOnline: number;
    /** The arrival margin: instructors more, so the block is short because of arrival times with no more than 1 − the setting's chance. */
    marginInCenter: number;
    marginOnline: number;
  } | null;
  staff: { onSite: number; supervisors: number; remote: number } | null;
}

export interface DemandAppointment {
  studentId: number;
  name: string | null;
  grade: number | null;
  date: string;
  start: string;
  minutes: number;
  status: string;
  wasScheduled: boolean;
  online: boolean;
  private: boolean;
  sessionType: string | null;
  /** Scheduled, from today on, for a student not active in Radius: maybe left over from an ended enrollment. Still demand unless ignored. */
  leftover: boolean;
  /** A leftover whose student the director marked to ignore: not demand. */
  ignored: boolean;
  /** The chance the student comes, by their no-shows and late cancellations; null without a prediction. */
  chance: number | null;
}

/** A shift in Sling, made there or sent by the app. */
export interface SlingScheduleShift {
  slingId: string;
  slingUserId: number;
  name: string;
  date: string;
  start: string;
  /** "24:00" when it ends at midnight or later. */
  end: string;
  locationId: number | null;
  kind: "center" | "remote" | "program" | "other";
  programId: number | null;
  /** The place's name: "Center", "Remote", a program's, or "Other location". */
  where: string;
  /** "published", or "planning" while unpublished. */
  status: string;
  repeating: boolean;
}

export type ActualVisit = Pick<DemandAppointment, "studentId" | "name" | "grade" | "date" | "start" | "online" | "private" | "sessionType"> & {
  minutes: number | null;
  upcoming: boolean;
  inProgress: boolean;
};

export interface LiveAttendance {
  date: string;
  time: string;
  visits: ActualVisit[];
  blocks: StudentCounts[];
}

export interface Demand {
  timezone: string;
  centerToday: string;
  attendanceError: string | null;
  actual: ActualVisit[];
  start: string;
  blockMinutes: number;
  window: { from: string; to: string };
  levels: Level[];
  minStaffOnSite: number;
  minSupervisorsOnSite: number;
  centerLocationMapped: boolean;
  slingError: string | null;
  appointmentsByStatus: Record<string, number>;
  onlineAppointments: number;
  unknownGrades: number;
  /** Scheduled appointments of students not active in Radius, and how many of them are ignored (not demand). */
  leftovers: { count: number; ignored: number; note: string | null };
  appointments: DemandAppointment[];
  prediction: { error: string | null; notes: string[]; bookedExpected: number | null; unbookedExpected: number | null };
  /** The week's predicted unbooked visits. */
  predicted: PredictedVisit[];
  /** Each day's open hours, less the times blocked off in Radius. */
  hours: { date: string; open: { open: string; close: string }[] }[];
  /** Times blocked off in Radius this week. */
  closures: Closure[];
  days: { date: string; blocks: DemandBlock[] }[];
  shifts: SlingScheduleShift[];
  timeOff: DemandTimeOff[];
}

/** Time off from Sling. `days` is its part on each day of the week asked for ("24:00" ends at midnight). */
export interface DemandTimeOff {
  slingUserId: number | null;
  name: string;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  approved: boolean;
  days: { date: string; start: string; end: string; allDay: boolean }[];
}

export interface CenterSettings {
  radiusCenterId: number;
  timezone: string;
  minStaffOnSite: number;
  minSupervisorsOnSite: number;
  maxStudentsPerInstructor: number;
  minShiftMinutes: number;
  minCenterMinutes: number;
  maxShiftMinutes: number;
  maxShiftsPerDay: number;
  setupMinutes: number;
  cleanupMinutes: number;
  breakAfterMinutes: number;
  breakMinutes: number;
  homeTravelMinutes: number;
  minWorkTravelRatio: number;
  writeUpMinutes: number;
  publishLeadDays: number;
  generateWeekday: number;
  hourBalance: number;
  weekConsistency: number;
  slingCenterLocationId: number | null;
  slingRemoteLocationId: number | null;
}

export interface SchoolProgram {
  id: number;
  name: string;
  slingLocationId: number | null;
  instructorsNeeded: number;
  travelMinutes: number;
  active: boolean;
  sessions: Window[];
  /** Dates it doesn't run (school breaks and holidays), inclusive. */
  closedDates: ProgramClosure[];
}

export interface ProgramClosure {
  start: string;
  end: string;
  note: string | null;
}

/** A time blocked off in Radius: the center is closed. `start` and `end` are null for the whole day. */
export interface Closure {
  date: string;
  start: string | null;
  end: string | null;
}

export interface Setup {
  settings: CenterSettings;
  hours: { weekday: number; open: string; close: string }[];
  programs: SchoolProgram[];
}

/** One cost drafts weigh (server/costs.ts). */
export interface CostDefinition {
  key: string;
  name: string;
  group: string;
  unit: string;
  description: string;
  default: number;
  min: number;
  max: number;
}

/** A saved cost profile: only the costs that differ from the defaults. */
export interface CostProfile {
  id: number;
  name: string;
  weights: Record<string, number>;
}

/** GET /api/costs. activeId null means drafts use the defaults. */
export interface Costs {
  definitions: CostDefinition[];
  defaultName: string;
  profiles: CostProfile[];
  activeId: number | null;
  createdId?: number;
}

/** The assessment calendar's link (server/assessmentCalendar.ts). The address itself is never sent. */
export interface CalendarStatus {
  linked: boolean;
  linkedAt: number | null;
  lastReadAt: number | null;
  /** Events in the next four weeks; null when not linked or unreadable. */
  upcoming: number | null;
  /** Why the calendar couldn't be read, when it's linked. */
  error: string | null;
}

export interface SlingGroups {
  locations: { id: number; name: string }[];
  positions: { id: number; name: string }[];
}

export type Role = "owner" | "assistant_director" | "instructor" | "front_desk";
export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  assistant_director: "Assistant center director",
  instructor: "Instructor",
  front_desk: "Front desk",
};

/** A shift someone works every week, placed in every draft unless time off or an edit overrides it. */
export interface RecurringShift {
  id?: string;
  weekday: number;
  start: string;
  end: string;
  where: "center" | "remote" | "program";
  programId: number | null;
  /** A center shift only: drafts may shorten it for a program they're ranked for, when no one ranked higher can work it. */
  givesWay?: boolean;
}

export interface Employee {
  slingUserId: number;
  name: string;
  email: string | null;
  active: boolean;
  role: Role;
  maxGrade: number | null;
  testPrep: boolean;
  assessments: boolean;
  conferences: boolean;
  teachingLimitPct: number | null;
  /** Students per instructor at the center in place of each level's ratio; null for the levels' ratios. */
  studentsPerInstructor: number | null;
  canWorkRemote: boolean;
  priority: number;
  minHours: number | null;
  preferredHours: number | null;
  maxHours: number | null;
  maxDays: number | null;
  /** The most days a week they should work; going over costs a lot. */
  dayLimit: number;
  minShiftMinutes: number | null;
  commuteMinutes: number | null;
  commuteTraffic: boolean;
  wfhWeekdays: number[];
  schedulable: boolean;
  notes: string | null;
  /** Priority tier at each program they're ranked for: 1 (first choice) to 3. */
  programTiers: { programId: number; tier: number }[];
  avoidProgramIds: number[];
  availability: { effectiveFrom: string; windows: Window[] }[];
  preferences: (Window & { kind: "prefer" | "avoid" })[];
  recurringShifts: RecurringShift[];
}

export interface AvailabilitySuggestion {
  slingUserId: number;
  weeks: number;
  windows: (Window & { timesWorked: number })[];
}

export const gradeLabel = (g: number) => (g === -1 ? "Pre K" : g === 0 ? "K" : `Grade ${g}`);

/** 'HH:MM' (24-hour) as '1:30 PM'. */
export function formatTime(time: string): string {
  const [h, m] = time.split(":").map(Number) as [number, number];
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** 'YYYY-MM-DD' as 'Mon 11/30'. */
export function formatDate(date: string): string {
  const d = new Date(date + "T00:00:00Z");
  return `${WEEKDAYS_SHORT[d.getUTCDay()]} ${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

export function addDays(date: string, days: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Today's date in the browser's time zone. */
export function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The Monday on or before `date` (Sling's weeks, and so drafts, start on Monday). */
export function mondayOf(date: string): string {
  const day = new Date(date + "T00:00:00Z").getUTCDay();
  return addDays(date, -((day + 6) % 7));
}

/** The Sunday on or before `date` (the app's calendars start on Sunday). */
export function sundayOf(date: string): string {
  return addDays(date, -new Date(date + "T00:00:00Z").getUTCDay());
}

export interface DraftShift {
  id: string;
  locked: boolean;
  /** Set while the shift is an unchanged recurring shift from the Roster tab. */
  recurringId: string | null;
  slingUserId: number;
  name: string;
  date: string;
  start: string;
  end: string;
  where: "center" | "remote" | "program";
  programId: number | null;
  slingLocationId: number | null;
  teachingMinutes: number;
  /** Minutes spent on write-ups, and write-ups left at the end. Missing in drafts from before. */
  writeUpMinutes?: number;
  writeUpLeftMinutes?: number;
  breakStart: string | null;
  breakMissed: boolean;
  issues: string[];
}

export interface CoverageBlock {
  time: string;
  open: boolean;
  neededInCenter: number;
  neededOnline: number;
  shortInCenter: number;
  shortOnline: number;
  /** Of shortInCenter, the part within the hard line (Center tab): short of Radius' ratio only. Missing in drafts from before. */
  mildInCenter?: number;
  onSite: number;
  supervisors: number;
  remote: number;
  /** Minutes of write-ups done in the block, and left to do at its end, over everyone. Missing in drafts from before. */
  writeUpMinutes?: number;
  writeUpBacklog?: number;
  /** Students expected to switch instructors in the block, for the first time and again. Missing in drafts from before. */
  switches?: { first: number; again: number };
  gaps: string[];
}

/**
 * What a draft does with the shifts already in Sling: drafts around them, or
 * plans as if they weren't there. Sending an ignoring draft can also delete them.
 */
export type SlingMode = "around" | "ignore";

/** A shift already in Sling (made there, not by the app). */
export interface ExistingShift {
  slingId: string;
  slingUserId: number;
  name: string;
  date: string;
  start: string;
  end: string;
  where: "center" | "remote" | "program" | "other";
  programId: number | null;
  /** Published in Sling, rather than unpublished. */
  published: boolean;
}

export interface Draft {
  weekStart: string;
  generatedAt: number;
  updatedAt: number;
  status: string;
  solveSeconds: number;
  shifts: DraftShift[];
  existing: ExistingShift[];
  slingMode: SlingMode;
  coverage: { date: string; blocks: CoverageBlock[] }[];
  employees: {
    slingUserId: number;
    name: string;
    draftedHours: number;
    existingHours: number;
    minHours: number | null;
    preferredHours: number | null;
    maxHours: number | null;
    targetHours: number | null;
    /** Balanced by an even split with the others who have no preferred or maximum hours. */
    evenSplit?: boolean;
    /** Hours they'd usually work given up to time off, counted as worked. */
    timeOffHours?: number;
    notes: string[];
  }[];
  programs: {
    programId: number;
    name: string;
    date: string;
    start: string;
    end: string;
    needed: number;
    existing: number;
    drafted: string[];
    short: number;
  }[];
  /** Private sessions and who teaches each (one person, nobody else meanwhile). Missing in drafts from before. */
  privates?: {
    date: string;
    start: string;
    end: string;
    student: string | null;
    level: string;
    online: boolean;
    /** The chance the student comes: 1 when drafted for booked demand. */
    chance: number;
    instructor: string | null;
  }[];
  /** Assessments and conferences from the assessment calendar and who runs each. Missing in drafts from before. */
  events?: EventStaffing[];
  warnings: string[];
  choices: { people: { slingUserId: number; name: string }[]; programs: { id: number; name: string }[] };
}

/** "other": on the calendar but neither, so not staffed. */
export type EventKind = "assessment" | "conference" | "other";

/** An assessment or conference in a draft (server/scheduler.ts EventStaffing). */
export interface EventStaffing {
  uid: string;
  kind: EventKind;
  /** The kind the title or the Radius lookup gave, before the director's correction. */
  detectedKind: EventKind;
  title: string;
  date: string;
  /** The event's own times. */
  start: string;
  end: string;
  /** With the 15-minute buffers: the time the person is taken. */
  busyStart: string;
  busyEnd: string;
  /** Who runs it; null when nobody could, or for "other" (not staffed). */
  staff: string | null;
}

/** A week's latest draft generation, which runs in the background (server/draftApi.ts). Times in milliseconds. */
export interface GenerationState {
  state: "running" | "done" | "failed";
  startedAt: number;
  finishedAt: number | null;
  message: string | null;
}

/** GET /api/drafts/generating: the weeks whose draft is generating now. */
export interface RunningGenerations {
  generating: ({ weekStart: string } & GenerationState)[];
}

/** GET /api/drafts/:weekStart. */
export interface WeekDraft {
  draft: Draft | null;
  published: PublishState;
  /** Null before the week's first generation, and in drafts from before it ran in the background. */
  generating: GenerationState | null;
}

/** The app's shifts in Sling for a week. */
export interface PublishState {
  /** When the draft was last sent to Sling (or its shifts taken out), or null if never. */
  publishedAt: number | null;
  /** The draft's updatedAt when it was sent; older than the draft's means it changed since. Null when nothing's in Sling. */
  draftUpdatedAt: number | null;
  /** Shifts the app has in Sling for the week. */
  count: number;
  /** Shifts made in Sling that sending a draft (one that ignored them) deleted. */
  removedSlingIds: string[];
}

export interface PublishResult extends PublishState {
  created: number;
  updated: number;
  deleted: number;
  unchanged: number;
  notes: string[];
}

/** What the client sends when editing a draft's shifts. */
export type ShiftEdit = Pick<DraftShift, "slingUserId" | "date" | "start" | "end" | "where" | "programId" | "locked"> & { id?: string };

// Predicted attendance (server/prediction.ts, server/predictionApi.ts).

export interface PredictionSettings {
  historyWeeks: number;
  halfLifeWeeks: number;
  minChance: number;
  inactiveWeeks: number;
  adjustBooked: boolean;
  useInDrafts: boolean;
  /** Staff so a block is short because of arrival times with no more than 1 − this chance; 0 is off. */
  arrivalConfidence: number;
}

export interface CalendarEffect {
  id: number;
  start: string;
  end: string;
  label: string;
  /** Scales unbooked visits: 0 = closed, 0.5 = half as many, 1.5 = half as many again. */
  factor: number;
}

export interface OverrideDay {
  weekday: number;
  start: string;
  minutes: number;
  chance: number;
  online: boolean;
}

export interface StudentOverride {
  studentId: number;
  stopped: boolean;
  days: OverrideDay[] | null;
  note: string;
  updatedAt: number;
}

export interface WeekdayPattern extends OverrideDay {
  visits: number;
  opportunities: number;
}

export interface PredictedVisit {
  studentId: number;
  name: string | null;
  grade: number | null;
  date: string;
  start: string;
  minutes: number;
  online: boolean;
  chance: number;
  source: "learned" | "override";
  basis: string;
}

export interface PredictionStudent {
  studentId: number;
  name: string | null;
  grade: number | null;
  lastSeen: string | null;
  patterns: WeekdayPattern[];
  /** Share of booked appointments missed: no-shows and late cancellations. */
  missRate: number | null;
  sessionsLeft: { enrollment: string | null; remaining: number | null } | null;
  override: StudentOverride | null;
}

export interface WeekPrediction {
  weekStart: string;
  settings: PredictionSettings;
  effects: CalendarEffect[];
  cutoff: string;
  historyStart: string;
  sessionsKnown: boolean;
  notes: string[];
  booked: { count: number; expected: number; adjusted: number };
  unbooked: PredictedVisit[];
  students: PredictionStudent[];
  /** Days in the history with far fewer students than usual for their weekday, left out when learning. */
  quietDays: { date: string; students: number; usual: number }[];
  /** Coming dates (8 weeks) whose weekday last year, 364 days earlier, had far fewer students than usual. */
  lastYear: { date: string; lastYear: string; students: number; usual: number }[];
}

export interface AccuracyDay {
  date: string;
  visits: number;
  predicted: number;
  booked: number;
  unbookedVisits: number;
  predictedUnbooked: number;
}

/** One hour of the day's blocks, summed: divide by `blocks` for averages. `bias` > 0 is too many expected. */
export interface HourError {
  hour: number;
  blocks: number;
  absError: number;
  bias: number;
}

export interface CalibrationBin {
  kind: "booked" | "unbooked";
  from: number;
  to: number;
  count: number;
  expected: number;
  came: number;
}

export interface AccuracyWeek extends Omit<AccuracyDay, "date"> {
  weekStart: string;
  days: AccuracyDay[];
  blockError: number;
  bookedBlockError: number;
  blockBias: number;
  bookedBlockBias: number;
  byHour: HourError[];
  calibration: CalibrationBin[];
  arrivals: ArrivalCheck;
}

/** The arrival margin against arrival times alone, for the predicted students who came. */
export interface ArrivalCheck {
  confidence: number;
  blocks: number;
  /** Blocks with more of them there than at their usual times. */
  shortUsual: number;
  /** Blocks with more of them there than their usual times plus the margin. */
  shortMargin: number;
  marginHours: number;
}

/** A past week's saved draft: the demand it was planned for against who signed in. */
export interface PlanWeek {
  weekStart: string;
  plannedHours: number;
  actualHours: number;
  blockError: number;
  blockBias: number;
  byHour: HourError[];
  /** Open blocks with more students signed in than planned for, the arrival margin included. */
  shortBlocks: number;
  blocks: number;
  savedAt: number;
  expected: boolean;
}

export interface AccuracyResult {
  weeks: AccuracyWeek[];
  byHour: HourError[];
  calibration: CalibrationBin[];
  plans: PlanWeek[];
  notes: string[];
}

export const percent = (x: number) => `${Math.round(x * 100)}%`;

// Deck updates (server/deckUpdates.ts).

export interface DeckUpdateLocation {
  /** "center", "program:<id>", or "school:<name>". */
  key: string;
  name: string;
}

export interface DeckUpdateStudent {
  /** Next scheduled start in center time, YYYY-MM-DDTHH:MM. */
  nextSession: string | null;
  studentId: number;
  name: string | null;
  location: string;
  latest: { entryId: number; date: string; at: string; primary: boolean; secondary: boolean };
  /** Dates of the sessions flagged since the last deck, assessment or mark known. */
  flagged: string[];
  /** For an open request: later sessions whose finalized DWP entry didn't ask for a deck update, with no deck or assessment added. */
  laterNotNeeded: string[];
  /** `at` is 'YYYY-MM-DD' for an assessment, 'YYYY-MM-DDTHH:MM' otherwise. */
  done: { by: "deck" | "assessment" | "manual"; at: string } | null;
}

export interface DeckUpdates {
  since: string;
  locations: DeckUpdateLocation[];
  students: DeckUpdateStudent[];
  unchecked: number;
  notes: string[];
}

// Mastery Checks and Attendance (server/paperCheck.ts).

/** A session on a paper workout plan. Null where the paper is blank or couldn't be read. */
export interface PaperSession {
  date: string | null;
  start: string | null;
  end: string | null;
}

export type Paper = {
  name: string | null;
  /** The students the name fits: active ones, or if there are none, inactive ones. One when it's clear who it is. */
  studentIds: number[];
} & (
  | { kind: "mastery"; code: string | null; title: string | null }
  | { kind: "workout"; sessions: PaperSession[]; blankSessions: boolean }
);

export interface PaperStudent {
  studentId: number;
  name: string;
  /** Whether they have an active enrollment. */
  active: boolean;
}

export interface PaperVisit {
  date: string;
  arrival: string;
  minutes: number | null;
}

export interface AttendanceCheck {
  /** One per session sent, in order; null when Radius has no visit that day. */
  visits: (PaperVisit | null)[];
  /** Visits in Radius between the paper's first and last session that aren't on it. */
  notOnPaper: PaperVisit[];
  /** When the paper has empty session blocks: visits in Radius after its last session. */
  later: PaperVisit[];
}

/** A mastery check's PK in one of the student's learning plans. */
export interface PlanItem {
  assignmentId: number;
  code: string;
  title: string;
  plan: string;
  active: boolean;
  completedOn: string | null;
  mastered: boolean;
  canMaster: boolean;
}

/** An enrollment a missing session can be added to. */
export interface PaperEnrollment {
  id: number;
  name: string;
}

/** One line of a student's attendance in Radius: a visit, or a booking they missed or cancelled. */
export interface AttendanceEntry {
  /** Null when there was no visit. */
  id: number | null;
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
