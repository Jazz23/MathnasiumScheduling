// The prediction benchmark: predicts past weeks as drafts would (as of the
// Wednesday before, checkWeek() in server/prediction.ts) under model variants
// side by side, from a visit history saved once, and prints a table.
//
//   bun run predict-bench --fetch [--from 2026-05-01] [--to 2026-12-20]
//   bun run predict-bench [--weeks 2026-09-13..2026-12-13] [--skip 2026-12-13,...]
//                         [--variant name:key=value,... ...] [--settings key=value,...] [--detail]
//
// --fetch reads Radius as the local dev database's Radius account (like
// scripts/radius-get.ts: log in with Radius in the dev app first), in four
// requests or so, and saves the visits and appointments to
// bench/prediction/history.json, and the students' schools (Radius' School
// Report, for server/schoolCalendars.ts) to bench/prediction/schools.json.
// They hold students' names, schools and visits, so bench/ is gitignored:
// never commit it. The opening hours come from the
// newest bench/weeks/ file (bun run fetch-week) and the calendar effects from
// bench/prediction/effects.json (a list of { id, start, end, label, factor },
// written with Thanksgiving 2026 closed if missing); Radius only lists
// blocked dates still to come, so past closures have to be there.
//
// Weeks are Sunday to Saturday, as the Schedule tab's accuracy check has them.
// A variant is ModelOptions (server/prediction.ts) over the defaults, such as
// `nopickup:pickup=off`; "base" (the defaults, as the app runs) always runs first.
// --settings changes PredictionSettings for every variant.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DynamoDBClient, ScanCommand } from "@aws-sdk/client-dynamodb";
import {
  DEFAULT_MODEL_OPTIONS,
  DEFAULT_PREDICTION_SETTINGS,
  checkWeek,
  mergeAccuracy,
  type AccuracyWeek,
  type CalendarEffect,
  type ModelOptions,
  type PredictionSettings,
} from "../server/prediction";
import { fetchAppointments, fetchLevels, fetchStudentSchools, fetchVisits, type Appointment, type Visit } from "../server/radiusData";
import { schoolDaysFor } from "../server/schoolCalendars";
import { loadSettings, type OpeningHours } from "../server/setup";
import { addDays, today as todayIn, weekday } from "../server/time";

const ROOT = join(import.meta.dirname, "..");
const DIR = join(ROOT, "bench", "prediction");
const HISTORY = join(DIR, "history.json");
const EFFECTS = join(DIR, "effects.json");
const SCHOOLS = join(DIR, "schools.json");
const BLOCK_MINUTES = 15;

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};
const options = (name: string) => {
  const out: string[] = [];
  for (let i = args.indexOf(name); i >= 0; i = args.indexOf(name)) {
    const [, value] = args.splice(i, 2);
    if (value === undefined) throw new Error(`${name} needs a value`);
    out.push(value);
  }
  return out;
};
const option = (name: string) => options(name).at(-1);

interface SavedHistory {
  fetchedAt: string;
  start: string;
  end: string;
  visits: Visit[];
  appointments: Appointment[];
}

if (flag("--fetch")) {
  const env = { RADIUS_CREDENTIAL_KEY: process.env.RADIUS_CREDENTIAL_KEY!, CAPMONSTER_API_KEY: "", startSlingSignIn: async () => {}, startDraftGeneration: async () => {} };
  const client = new DynamoDBClient(process.env.DYNAMODB_ENDPOINT ? { endpoint: process.env.DYNAMODB_ENDPOINT } : {});
  const { Items = [] } = await client.send(
    new ScanCommand({ TableName: process.env.TABLE_NAME, FilterExpression: "sk = :s", ExpressionAttributeValues: { ":s": { S: "ACCOUNT" } } }),
  );
  const accountId = Number(Items[0]?.pk?.S?.split("#")[1]);
  if (!accountId) throw new Error("No Radius account in the database: log in with Radius in the dev app first.");
  const center = await loadSettings(env);
  const range = { start: option("--from") ?? "2026-05-01", end: option("--to") ?? addDays(todayIn(center.timezone), -1) };
  const auth = await fetchLevels(env, accountId, center.radiusCenterId);
  // One after the other: Radius dislikes bursts.
  const appointments = await fetchAppointments(env, accountId, center.radiusCenterId, range, auth);
  const visits = await fetchVisits(env, accountId, center.radiusCenterId, range, auth, center.timezone);
  const schools = await fetchStudentSchools(env, accountId, center.radiusCenterId, auth);
  mkdirSync(DIR, { recursive: true });
  writeFileSync(SCHOOLS, JSON.stringify([...schools]));
  const saved: SavedHistory = { fetchedAt: new Date().toISOString(), ...range, visits, appointments };
  writeFileSync(HISTORY, JSON.stringify(saved));
  console.log(`${range.start} to ${range.end}: ${visits.length} visits, ${appointments.length} appointments -> ${HISTORY}`);
  process.exit(0);
}

if (!existsSync(HISTORY)) {
  console.error("No saved history: run `bun run predict-bench --fetch` first.");
  process.exit(2);
}
const history = JSON.parse(readFileSync(HISTORY, "utf8")) as SavedHistory;

if (!existsSync(EFFECTS)) {
  const thanksgiving: CalendarEffect[] = [{ id: 1, start: "2026-11-26", end: "2026-11-26", label: "Thanksgiving", factor: 0 }];
  writeFileSync(EFFECTS, JSON.stringify(thanksgiving, null, 2));
  console.log(`Wrote ${EFFECTS} with Thanksgiving closed: add the center's other calendar dates there.`);
}
const effects = JSON.parse(readFileSync(EFFECTS, "utf8")) as CalendarEffect[];
const schools = new Map<number, string>(existsSync(SCHOOLS) ? (JSON.parse(readFileSync(SCHOOLS, "utf8")) as [number, string][]) : []);
if (!schools.size) console.log(`No ${SCHOOLS}: school calendars have no students (run --fetch again).`);
const schoolDay = schoolDaysFor(schools);

const weekFiles = existsSync(join(ROOT, "bench", "weeks"))
  ? readdirSync(join(ROOT, "bench", "weeks")).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort()
  : [];
if (!weekFiles.length) {
  console.error("No opening hours: save a week with `bun run fetch-week <weekStart>` first.");
  process.exit(2);
}
const hours = (JSON.parse(readFileSync(join(ROOT, "bench", "weeks", weekFiles.at(-1)!), "utf8")) as { input: { hours: OpeningHours[] } }).input.hours;

// Settings for every variant.
const settings: PredictionSettings = { ...DEFAULT_PREDICTION_SETTINGS };
for (const pair of (option("--settings") ?? "").split(",").filter(Boolean)) {
  const [key, value] = pair.split("=") as [keyof PredictionSettings, string];
  if (!(key in settings)) throw new Error(`No setting ${key}`);
  (settings as unknown as Record<string, unknown>)[key] = value === "true" ? true : value === "false" ? false : Number(value);
}

// Variants: "name:key=value,...".
const parseValue = (v: string): unknown => (v === "true" ? true : v === "false" ? false : Number.isFinite(Number(v)) ? Number(v) : v);
const variants: { name: string; model: Partial<ModelOptions> }[] = [{ name: "base", model: {} }];
for (const spec of options("--variant")) {
  const [name, body = ""] = spec.includes(":") ? spec.split(/:(.*)/s) : [spec, spec];
  const model: Record<string, unknown> = {};
  for (const pair of body.split(",").filter(Boolean)) {
    const [key, value] = pair.split("=");
    if (!key || value === undefined || !(key in DEFAULT_MODEL_OPTIONS)) throw new Error(`Bad variant ${spec}: no option ${key}`);
    model[key] = parseValue(value);
  }
  variants.push({ name: name!, model: model as Partial<ModelOptions> });
}

// Weeks: Sundays from..to.
const lastSunday = addDays(history.end, -weekday(history.end) - (weekday(history.end) === 6 ? 0 : 7));
const [from, to] = (option("--weeks") ?? `2026-09-13..${lastSunday}`).split("..") as [string, string];
if (weekday(from) !== 0 || weekday(to) !== 0) throw new Error("Weeks start on Sundays.");
const skip = new Set((option("--skip") ?? "").split(",").filter(Boolean));
const weeks: string[] = [];
for (let w = from; w <= to; w = addDays(w, 7)) if (!skip.has(w)) weeks.push(w);
if (addDays(to, 6) > history.end) throw new Error(`The history ends ${history.end}: weeks to ${to} need it to ${addDays(to, 6)}.`);
const detail = flag("--detail");
if (args.length) throw new Error(`Unknown arguments: ${args.join(" ")}`);

interface Summary {
  name: string;
  weeks: AccuracyWeek[];
  blocks: number;
  error: number;
  bias: number;
  bookedError: number;
  visits: number;
  predicted: number;
  unbookedVisits: number;
  predictedUnbooked: number;
  brierBooked: number;
  brierUnbooked: number;
}

const blocksOf = (w: AccuracyWeek) => w.byHour.reduce((s, h) => s + h.blocks, 0);
const summaries: Summary[] = variants.map(({ name, model }) => {
  const checked = weeks.map((w) => checkWeek(w, history, settings, effects, hours, BLOCK_MINUTES, { model, schoolDay }));
  const blocks = checked.reduce((s, w) => s + blocksOf(w), 0);
  const byBlocks = (k: "blockError" | "blockBias" | "bookedBlockError") => checked.reduce((s, w) => s + w[k] * blocksOf(w), 0) / blocks;
  const sum = (k: "visits" | "predicted" | "unbookedVisits" | "predictedUnbooked") => checked.reduce((s, w) => s + w[k], 0);
  const brier = checked.reduce(
    (s, w) => ({ b: s.b + w.brier.booked, bn: s.bn + w.brier.bookedCount, u: s.u + w.brier.unbooked }),
    { b: 0, bn: 0, u: 0 },
  );
  return {
    name,
    weeks: checked,
    blocks,
    error: byBlocks("blockError"),
    bias: byBlocks("blockBias"),
    bookedError: byBlocks("bookedBlockError"),
    visits: sum("visits"),
    predicted: sum("predicted"),
    unbookedVisits: sum("unbookedVisits"),
    predictedUnbooked: sum("predictedUnbooked"),
    brierBooked: brier.bn ? brier.b / brier.bn : 0,
    // Per week, as the count of student-days differs between variants.
    brierUnbooked: brier.u / checked.length,
  };
});

const pad = (s: string | number, n: number) => String(s).padStart(n);
const f = (x: number, d = 3) => x.toFixed(d);
console.log(`Weeks ${weeks[0]} to ${weeks.at(-1)} (${weeks.length}${skip.size ? `, skipping ${[...skip].join(", ")}` : ""}); history saved ${history.fetchedAt.slice(0, 10)}.`);
console.log(`Booked appointments alone: error per block ${f(summaries[0]!.bookedError)}.\n`);
console.log(`${"variant".padEnd(16)} ${pad("error", 7)} ${pad("leaning", 8)} ${pad("visits", 7)} ${pad("expected", 9)} ${pad("unbooked", 9)} ${pad("expected", 9)} ${pad("Brier bk", 9)} ${pad("Brier ub/wk", 12)}`);
for (const s of summaries) {
  console.log(
    `${s.name.padEnd(16)} ${pad(f(s.error), 7)} ${pad(f(s.bias), 8)} ${pad(s.visits, 7)} ${pad(f(s.predicted, 0), 9)} ${pad(s.unbookedVisits, 9)} ${pad(f(s.predictedUnbooked, 0), 9)} ${pad(f(s.brierBooked), 9)} ${pad(f(s.brierUnbooked, 1), 12)}`,
  );
}

console.log(`\nError per block by week (leaning in brackets):`);
console.log(`${"week".padEnd(11)} ${pad("booked", 7)} ${pad("came", 5)} ${pad("unbk", 5)} ${summaries.map((s) => pad(s.name, 16)).join(" ")}`);
for (let i = 0; i < weeks.length; i++) {
  const w0 = summaries[0]!.weeks[i]!;
  console.log(
    `${weeks[i]!.padEnd(11)} ${pad(w0.booked, 7)} ${pad(w0.visits, 5)} ${pad(w0.unbookedVisits, 5)} ${summaries.map((s) => pad(`${f(s.weeks[i]!.blockError)} (${f(s.weeks[i]!.blockBias, 2)})`, 16)).join(" ")}`,
  );
}

if (detail) {
  for (const s of summaries) {
    const { calibration } = mergeAccuracy(s.weeks);
    console.log(`\n${s.name}: calibration (count, expected, came)`);
    for (const b of calibration.filter((c) => c.count > 0)) {
      console.log(`  ${b.kind.padEnd(9)} ${f(b.from, 1)}–${f(b.to, 1)} ${pad(b.count, 6)} ${pad(f(b.expected, 1), 8)} ${pad(b.came, 6)}`);
    }
  }
}
