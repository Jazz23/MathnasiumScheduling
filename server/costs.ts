// /api/costs/*: the costs drafts weigh against each other (the solver's
// objective weights), and named profiles of them. The built-in profile is the
// defaults below; the director can save profiles with other values and choose
// which one drafts use. Each draft stores the weights it was made with, so
// checking an edited draft weighs it the same way.
//
// Labor is 1 per 15-minute block (4 per hour), so anything costing more than
// 4 per hour is worth paying for with extra time on the schedule.

import type { Env } from "./env";
import { getItem, keys, nextId, nowSeconds, putItem } from "./db";
import { BadRequest, json, num, readBody, str, withAccount } from "./http";

export interface CostDefinition {
  key: string;
  name: string;
  group: string;
  /** What one unit of the cost is counted per, e.g. "per 15-minute block". */
  unit: string;
  description: string;
  default: number;
  min: number;
  max: number;
}

const BLOCK = "per person per 15-minute block";

export const COST_DEFINITIONS = [
  // Labor
  { key: "labor", group: "Labor", name: "Time at the center", unit: BLOCK, default: 1, min: 0, max: 100,
    description: "The basic cost of paying someone to be at the center. Every other cost is measured against this: 1 per block is 4 per hour." },
  { key: "remoteLabor", group: "Labor", name: "Time on a remote shift", unit: BLOCK, default: 1.2, min: 0, max: 100,
    description: "The cost of a remote shift. A bit more than the center, so drafts use remote shifts only when they help." },
  { key: "shiftStart", group: "Labor", name: "Starting a shift", unit: "per shift", default: 3, min: 0, max: 1000,
    description: "Favors fewer, longer shifts within the daily staff count set by coverage needs." },
  { key: "idle", group: "Labor", name: "Idle time", unit: BLOCK, default: 20, min: 0, max: 10000,
    description: "Each person working beyond what a block needs (the instructors for its students, or the people-on-site rule if that's more). At 20, more than minimum hours, preferred hours, prefer times, hour balancing and work per travel time can win back, so none of them adds idle time; coverage, presence, programs and supervisors still can." },

  // Coverage
  { key: "shortInstructor", group: "Coverage", name: "Short an instructor", unit: "per missing instructor per 15-minute block", default: 1000, min: 0, max: 100000,
    description: "Students without enough instructors even at the Center's most students per instructor (4:1), or at their level's Radius ratio if that's looser; online students short of their ratio; an unstaffed private session, assessment or conference. Far above everything except the presence rules, so drafts cover students whenever anyone is available." },
  { key: "shortMild", group: "Coverage", name: "Short of Radius' ratio, within the hard line", unit: "per missing instructor per 15-minute block", default: 300, min: 0, max: 100000,
    description: "In-center students with fewer instructors than their level's Radius ratio (3:1 for high school, say) but no more students per instructor than the Center's hard line (4:1). Less bad than being short an instructor, so a draft that can't cover everyone leaves this kind first; still far above every preference." },
  { key: "noStaff", group: "Coverage", name: "Too few people at the center", unit: "per missing person per 15-minute block", default: 5000, min: 0, max: 100000,
    description: "Below the people-on-site rule while the center is open." },
  { key: "noSupervisor", group: "Coverage", name: "No supervisor at the center", unit: "per missing supervisor per 15-minute block", default: 5000, min: 0, max: 100000,
    description: "Below the supervisors-on-site rule while the center is open." },
  { key: "writeUpLeft", group: "Coverage", name: "Write-ups left at the end of a shift", unit: "per minute of write-ups", default: 10, min: 0, max: 10000,
    description: "Session write-ups a tutor hasn't finished when their shift ends (150 per block). More than lengthening the shift a block to finish them, far less than a block short of an instructor." },

  // Students
  { key: "switchOnce", group: "Students", name: "A student switching instructors", unit: "per student switched", default: 10, min: 0, max: 10000,
    description: "A student's instructor leaving while the student stays (their shift ends, or they go to a program, a private or an event), so the student moves to someone else. Counted by the chance the student comes. Covering someone's break isn't a switch. Keeping the leaving instructor a block nobody else needs costs about 21, so at 10 that's worth it to save three students a switch, not one or two." },
  { key: "switchAgain", group: "Students", name: "A student switching again", unit: "per switch after the first", default: 50, min: 0, max: 10000,
    description: "Each switch after a student's first in one visit. At 50 it's worth more than two blocks of an idle extra person, and far less than a block short an instructor (1000, or 250 per student at 4:1). With both switch costs at 0, drafts don't track who has which students." },
  { key: "loadOver2", group: "Students", name: "An instructor with more than 2 students", unit: "per student over 2 per 15-minute block", default: 0, min: 0, max: 10000,
    description: "Each expected student past two that one person teaches at once. Off by default. Like the cost past three, it also influences how strongly the scheduler favors sharing large waves when refining shifts." },
  { key: "loadOver3", group: "Students", name: "An instructor with more than 3 students", unit: "per student over 3 per 15-minute block", default: 5, min: 0, max: 10000,
    description: "Each expected student past three that one person teaches at once, on top of any cost past two. Once shifts are found, the scheduler can move or lengthen them to share students and large arrival waves more evenly." },
  { key: "arrivalWeight", group: "Students", name: "Settling in: extra weight of an arriving student", unit: "extra students per student, in the block they arrive", default: 1, min: 0, max: 10,
    description: "Checking in, pulling binders and starting the first task make a student's first 15 minutes heavier. In the block they arrive, each counts as 1 plus this many students in the load costs above. At 1, the 3.4 expected students arriving together at 1:00 weigh 6.8, so one person alone costs about 19 past three." },
  { key: "waveStudents", group: "Students", name: "Students arriving together that make a wave", unit: "expected students arriving in one 15-minute block", default: 2, min: 0, max: 100,
    description: "When at least this many students arrive together, one extra person doesn't count as idle when refining shifts. For waves of at least 3.25 expected arrivals, the scheduler also favors two people teaching if arrival weighting and load costs are on. Both rules use the day's existing headcount. Set to 0 to turn them off." },

  // Breaks
  { key: "breakMissed", group: "Breaks", name: "No break in a long shift", unit: "per shift", default: 200, min: 0, max: 100000,
    description: "A shift of the Center's break length or more without its break: none fits an hour from each end, outside the person's privates and events, or covering one would cost more. Worth lengthening someone's shift to cover it. A 10-minute break that leaves an instructor short for its block costs about 670, so drafts never do that instead; short only of Radius' ratio (about 200) is about even with this." },
  { key: "breakFewAtCenter", group: "Breaks", name: "Break with fewer than two others at the center", unit: "per missing person per break", default: 40, min: 0, max: 10000,
    description: "Someone at the center on a break while fewer than two others are there, so they can't leave it. It moves a break to when two others are there, and can move, lengthen or swap shifts for it, but never puts more shifts on a day than the draft would have without it." },
  { key: "breakOffMiddle", group: "Breaks", name: "Break near the start or end of its shift", unit: "per 15-minute block, rising", default: 0.5, min: 0, max: 1000,
    description: "A break is never in the first or last hour of its shift. In the second hour from either end it costs this for its first block in, then 2×, 3× and 4× this for each block nearer the end (0.5, 1.5, 3 and 5 in all), so breaks settle toward the middle. Weighed only when placing breaks within the drafted shifts." },

  // School programs
  { key: "programShort", group: "School programs", name: "Short a person at a program", unit: "per missing person per session", default: 3000, min: 0, max: 100000,
    description: "A school program session with fewer people than it needs." },
  { key: "programTier", group: "School programs", name: "A lower priority tier at a program", unit: "per tier below first choice per session", default: 50, min: 0, max: 100000,
    description: "A program session worked by someone ranked below first choice for that program on the Roster tab: 50 for second choice and 100 for third, so drafts send first choices, then second, then third. Keep it under a third of the cost for someone not ranked, so third choices still come before them." },
  { key: "notAssigned", group: "School programs", name: "Someone not ranked for the program", unit: "per session", default: 150, min: 0, max: 100000,
    description: "A program session worked by someone with no priority tier for that program on the Roster tab (when anyone has one)." },
  { key: "avoidProgram", group: "School programs", name: "A program someone would rather avoid", unit: "per session", default: 400, min: 0, max: 100000,
    description: "A program session worked by someone who'd rather not work it. Still less than leaving the session short." },
  { key: "recurringGiveWay", group: "School programs", name: "Shortening a recurring shift for a program", unit: "per session", default: 20, min: 0, max: 100000,
    description: "A program session worked by someone whose recurring center shift that day gives way to programs (Roster tab), cut short for it. On top of their tier's cost, so with the defaults they go after anyone else of their own tier but before anyone of a lower tier (20 + 50 for a second choice is less than 100 for a third) or not ranked (150). Keep it under the cost of a lower tier, or a lower tier goes first. More than another person's day, so drafts bring in someone of the same tier when they can." },

  // Preferences
  { key: "avoid", group: "Preferences", name: "Working an avoid time", unit: BLOCK, default: 4, min: 0, max: 10000,
    description: "Working during one of a person's avoid times (Roster tab)." },
  { key: "prefer", group: "Preferences", name: "Working a prefer time", unit: BLOCK, default: -0.5, min: -100, max: 0,
    description: "A reward (so it's negative) for working during one of a person's prefer times. It never pays for idle time unless it's larger than idle time plus labor." },
  { key: "wfhAtCenter", group: "Preferences", name: "At the center on a work-from-home day", unit: BLOCK, default: 6, min: 0, max: 10000,
    description: "Working at the center on one of a person's work-from-home days (Roster tab)." },
  { key: "overMaxDays", group: "Preferences", name: "Over preferred days a week", unit: "per extra day", default: 20, min: 0, max: 10000,
    description: "Each day worked beyond the most days a week a person would like. 20 is worth 5 hours of labor; never worth leaving students short." },
  { key: "overDayLimit", group: "Preferences", name: "Over the most days a week", unit: "per extra day", default: 500, min: 0, max: 100000,
    description: "Each day worked beyond the most days a week a person should work (5 unless set on the Roster tab), on top of any cost for going over the days they'd like. 500 is worth more than a program's lower tier, someone not ranked or a program they'd avoid, but less than leaving a session short (3000) or an instructor short for one block (1000)." },
  { key: "daysOffApart", group: "Preferences", name: "Days off apart", unit: "per pair of days off not together", default: 75, min: 0, max: 10000,
    description: "Keeps each person's days off (closed days and days they can't work count) next to each other. The first pair that could be together and isn't costs this, the second pair half as much, the third a quarter, and so on: two days off are strongly kept together, and a third day next to them is preferred less strongly. Sunday counts as next to Monday. It never rewards taking more days off, only how they're arranged. 75 is worth about 19 hours of labor, more than sending a second choice to a program (50) to keep someone's two days off together; never worth leaving students short." },
  { key: "trafficIn", group: "Preferences", name: "Highway 1 traffic on the drive in", unit: "per minute of traffic", default: 0.1, min: 0, max: 100,
    description: "For people whose drive takes Highway 1: a tie-breaker toward arriving before the traffic (6 per hour of traffic)." },
  { key: "commuteShort", group: "Preferences", name: "Too little work for the drive", unit: "per minute short", default: 0.15, min: 0, max: 100,
    description: "Minutes of in-person work short of the Center's work-per-travel-time rule (9 per hour). Worth lengthening a shift into needed time for." },

  // Hours
  { key: "underPreferred", group: "Hours", name: "Under preferred hours", unit: "per hour short", default: 3, min: 0, max: 10000,
    description: "Each hour a person is below their preferred hours. At 3 it's a tie-breaker; to add idle time for someone short, it has to be more than idle time plus labor per hour (84)." },
  { key: "overPreferred", group: "Hours", name: "Over preferred hours", unit: "per hour over", default: 6, min: 0, max: 10000,
    description: "Each hour a person is above their preferred hours. This can change who works or how long they work. It can't bring in an extra person." },
  { key: "belowMinimum", group: "Hours", name: "Under minimum hours", unit: "per hour short", default: 60, min: 0, max: 10000,
    description: "Each hour a person is below their minimum hours. At 60 (15 per block) it's worth giving them needed time, never idle time." },
  { key: "teachingOverLimit", group: "Hours", name: "Over the teaching limit", unit: "per 15-minute block of teaching", default: 30, min: 0, max: 10000,
    description: "Teaching beyond the share of their time a person's teaching limit allows." },
  { key: "hourBalanceLight", group: "Hours", name: "Hour balancing: light", unit: "per hour of difference between two people", default: 0.5, min: 0, max: 1000,
    description: "Used when the Center's \"Balance hours\" is Light: the cost of two people having different shares of their target hours, divided among the team. Moving an hour from someone above the team's share to someone below saves twice this. At 0.5 it outweighs priority but not prefer times." },
  { key: "hourBalanceStrong", group: "Hours", name: "Hour balancing: strong", unit: "per hour of difference between two people", default: 2, min: 0, max: 1000,
    description: "Used when \"Balance hours\" is Strong. At 2 it's worth an hour of labor per hour moved, so it also outweighs prefer times." },
  { key: "weekConsistencyLight", group: "Hours", name: "Keep to last week: light", unit: BLOCK, default: 0.25, min: 0, max: 1000,
    description: "Used when \"Keep to last week's days and times\" is Light: each block worked at a time the person didn't work on that weekday last week. Settles ties." },
  { key: "weekConsistencyStrong", group: "Hours", name: "Keep to last week: strong", unit: BLOCK, default: 1, min: 0, max: 1000,
    description: "Used when it's Strong. At 1, each hour kept is worth an hour of labor." },
] as const satisfies readonly CostDefinition[];

export type CostKey = (typeof COST_DEFINITIONS)[number]["key"];
export type CostWeights = Record<CostKey, number>;

export const DEFAULT_WEIGHTS = Object.fromEntries(COST_DEFINITIONS.map((c) => [c.key, c.default])) as CostWeights;

export interface CostProfile {
  id: number;
  name: string;
  /** Only the costs set in this profile; the rest take the defaults. */
  weights: Partial<CostWeights>;
}

/** The profiles item (keys.costProfiles). activeId null means the defaults. */
interface ProfilesItem {
  profiles: CostProfile[];
  activeId: number | null;
  updatedAt: number;
}

const DEFAULT_NAME = "Default";

async function loadProfiles(): Promise<ProfilesItem> {
  const item = await getItem<ProfilesItem>(keys.costProfiles());
  return { profiles: item?.profiles ?? [], activeId: item?.activeId ?? null, updatedAt: item?.updatedAt ?? 0 };
}

const saveProfiles = (item: Omit<ProfilesItem, "updatedAt">) =>
  putItem({ ...keys.costProfiles(), ...item, updatedAt: nowSeconds() } satisfies ProfilesItem & { pk: string; sk: string });

/** The weights drafts use: the active profile over the defaults, and its name. */
export async function loadActiveCosts(): Promise<{ name: string; weights: CostWeights }> {
  const { profiles, activeId } = await loadProfiles();
  const active = profiles.find((p) => p.id === activeId);
  return active ? { name: active.name, weights: { ...DEFAULT_WEIGHTS, ...active.weights } } : { name: DEFAULT_NAME, weights: DEFAULT_WEIGHTS };
}

/** A profile's name and weights from a request body. Values equal to the default aren't stored. */
function profileValues(body: Record<string, unknown>, others: CostProfile[]): Omit<CostProfile, "id"> {
  const name = str(body.name, "Name", 60)!;
  if (name.toLowerCase() === DEFAULT_NAME.toLowerCase() || others.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    throw new BadRequest(`There's already a profile named ${name}.`);
  }
  const input = (body.weights ?? {}) as Record<string, unknown>;
  if (typeof input !== "object" || input === null) throw new BadRequest("weights must be an object.");
  const weights: Partial<CostWeights> = {};
  for (const c of COST_DEFINITIONS) {
    if (input[c.key] === undefined || input[c.key] === null || input[c.key] === "") continue;
    const v = num(input[c.key], c.name, c.min, c.max)!;
    if (v !== c.default) weights[c.key] = v;
  }
  return { name, weights };
}

async function costsView() {
  const { profiles, activeId } = await loadProfiles();
  return {
    definitions: COST_DEFINITIONS,
    defaultName: DEFAULT_NAME,
    profiles,
    activeId: profiles.some((p) => p.id === activeId) ? activeId : null,
  };
}

/** Handles /api/costs/* routes, or returns null for other paths. */
export async function handleCosts(request: Request, env: Env, pathname: string): Promise<Response | null> {
  if (pathname !== "/api/costs" && !pathname.startsWith("/api/costs/")) return null;
  return withAccount(request, env, async () => {
    const { method } = request;

    // GET /api/costs — the costs, their defaults and descriptions, the saved profiles and which one drafts use.
    if (pathname === "/api/costs" && method === "GET") return json(await costsView());

    // PUT /api/costs/active — { id }: the profile drafts use; null for the defaults.
    if (pathname === "/api/costs/active" && method === "PUT") {
      const body = await readBody(request);
      const state = await loadProfiles();
      const id = body.id === null || body.id === undefined ? null : Number(body.id);
      if (id !== null && !state.profiles.some((p) => p.id === id)) throw new BadRequest("No such profile.");
      await saveProfiles({ profiles: state.profiles, activeId: id });
      return json(await costsView());
    }

    // POST /api/costs/profiles — { name, weights }: a new profile.
    if (pathname === "/api/costs/profiles" && method === "POST") {
      const state = await loadProfiles();
      const values = profileValues(await readBody(request), state.profiles);
      const id = await nextId("costProfile");
      await saveProfiles({ profiles: [...state.profiles, { id, ...values }], activeId: state.activeId });
      return json({ ...(await costsView()), createdId: id }, 201);
    }

    // PUT|DELETE /api/costs/profiles/:id — { name, weights }: replaces a profile; deleting the active one goes back to the defaults.
    const profileId = pathname.match(/^\/api\/costs\/profiles\/(\d+)$/)?.[1];
    if (profileId && (method === "PUT" || method === "DELETE")) {
      const id = Number(profileId);
      const state = await loadProfiles();
      if (!state.profiles.some((p) => p.id === id)) throw new BadRequest("No such profile.");
      if (method === "PUT") {
        const values = profileValues(await readBody(request), state.profiles.filter((p) => p.id !== id));
        await saveProfiles({ profiles: state.profiles.map((p) => (p.id === id ? { id, ...values } : p)), activeId: state.activeId });
      } else {
        await saveProfiles({ profiles: state.profiles.filter((p) => p.id !== id), activeId: state.activeId === id ? null : state.activeId });
      }
      return json(await costsView());
    }

    return json({ error: "Not found" }, 404);
  });
}
