// The scheduler benchmark (docs/EFFICIENCY.md): solves stored weeks
// (bench/weeks/, from `bun run fetch-week`) side by side, saves every draft,
// and prints a table, with PASS or FAIL for each expectation in
// bench/expectations.json.
//
//   bun run bench [weekStart ...] [--seconds 120] [--weights key=value,...]
//                 [--sling ignore|keep] [--rescore | --rescore-run <dir>]
//                 [--jobs n] [--label name]
//                 [--out dir] [--lambda staging]
//   bun run bench --diff <results dir> <results dir>
//   bun run bench --report <results dir>     (an earlier run's table again)
//
// With no weeks, every stored week. Each week runs on Node in its own process,
// as on Lambda. 120 seconds is the default because a desktop gets about as far
// in 120 as Lambda does in its 240. Runs sharing the machine slow each other,
// so by default only half the logical CPUs run at once.
//
// --rescore prices each week's stored draft, every shift fixed, under the
// weights given (the week's own, with --weights over them), and
// --rescore-run <dir> each week's draft from that run, so any two drafts
// compare under one set of weights.
// --lambda <stage> solves on that stage's Bench Lambda (staging only, see
// infra/stack.ts) instead, all weeks at once, at Lambda's own speed: use 240
// seconds there. Needs `bun run deploy:staging` with the code to test first.
//
// Results go to bench/results/<time>[-label]/. Exits 1 if any expectation fails.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { build } from "esbuild";
import { COST_DEFINITIONS, type CostWeights } from "../../server/costs";
import type { BenchJob, BenchWeek } from "../../server/bench";
import type { CostKind, SolvedWeek } from "../../server/scheduler";
import { check, measure, rescoreShifts, type BenchOptions, type BenchResult, type Expectations } from "./result";

const ROOT = join(import.meta.dirname, "..", "..");
const BENCH = join(ROOT, "bench");
const WEEKS = join(BENCH, "weeks");
const WORKER = join(BENCH, ".build", "worker.mjs");

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};
const option = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const [, value] = args.splice(i, 2);
  if (value === undefined) throw new Error(`${name} needs a value`);
  return value;
};

const diffIndex = args.indexOf("--diff");
if (diffIndex >= 0) {
  const [a, b] = args.slice(diffIndex + 1);
  if (!a || !b) throw new Error("--diff needs two results folders");
  diff(a, b);
  process.exit(0);
}

const reportDir = option("--report");
if (reportDir) {
  const run = JSON.parse(readFileSync(join(reportDir, "run.json"), "utf8")) as { weeks: string[] };
  process.exit(report(reportDir, run.weeks));
}

const lambdaStage = option("--lambda");
const options: BenchOptions = {
  seconds: Number(option("--seconds") ?? (lambdaStage ? 240 : 120)),
  weights: parseWeights(option("--weights")),
  sling: option("--sling") as BenchOptions["sling"],
  rescore: option("--rescore-run") ?? (flag("--rescore") || undefined),
};
if (options.sling && !["ignore", "keep"].includes(options.sling)) throw new Error("--sling is ignore or keep");
const jobs = Number(option("--jobs") ?? Math.max(1, Math.floor(availableParallelism() / 2)));
const label = option("--label");
const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
const out = option("--out") ?? join(BENCH, "results", label ? `${stamp}-${label}` : stamp);
if (args.some((a) => a.startsWith("--"))) throw new Error(`Unknown option: ${args.find((a) => a.startsWith("--"))}`);

const weeks = args.length ? args : existsSync(WEEKS) ? readdirSync(WEEKS).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort() : [];
if (!weeks.length) {
  console.error("No stored weeks: save some with `bun run fetch-week <weekStart>`.");
  process.exit(2);
}
for (const w of weeks) if (!existsSync(join(WEEKS, `${w}.json`))) throw new Error(`No bench/weeks/${w}.json: run \`bun run fetch-week ${w}\`.`);

mkdirSync(out, { recursive: true });
writeFileSync(join(out, "run.json"), JSON.stringify({ weeks, options, runner: lambdaStage ? `lambda:${lambdaStage}` : "local", jobs, startedAt: new Date().toISOString() }, null, 2));
console.log(`${weeks.length} week(s), ${options.seconds} s each${lambdaStage ? ` on the ${lambdaStage} Lambda` : `, ${Math.min(jobs, weeks.length)} at a time`}${options.rescore ? ", re-scoring the stored drafts" : ""} -> ${out}`);

if (lambdaStage) {
  await Promise.all(weeks.map((w) => runOnLambda(w, lambdaStage)));
} else {
  await build({
    entryPoints: [join(ROOT, "scripts", "bench", "worker.ts")],
    bundle: true,
    platform: "node",
    format: "esm",
    packages: "external",
    outfile: WORKER,
    logLevel: "warning",
  });
  const queue = [...weeks];
  await Promise.all(Array.from({ length: Math.min(jobs, weeks.length) }, async () => {
    for (let w = queue.shift(); w; w = queue.shift()) await runLocally(w);
  }));
}
process.exitCode = report(out, weeks);

function parseWeights(text: string | undefined): Partial<CostWeights> | undefined {
  if (!text) return undefined;
  const known = new Set<string>(COST_DEFINITIONS.map((c) => c.key));
  const weights: Record<string, number> = {};
  for (const pair of text.split(",")) {
    const [key, value] = pair.split("=");
    if (!key || !known.has(key) || value === undefined || Number.isNaN(Number(value))) {
      throw new Error(`Bad weight "${pair}". Keys: ${[...known].join(", ")}`);
    }
    weights[key] = Number(value);
  }
  return weights as Partial<CostWeights>;
}

function runLocally(weekStart: string): Promise<void> {
  return new Promise((resolve) => {
    const child = spawn("node", [WORKER, join(WEEKS, `${weekStart}.json`), join(out, `${weekStart}.json`), JSON.stringify(options)], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    let errors = "";
    child.stderr.on("data", (d) => (errors += d));
    child.on("close", (code) => {
      if (code === 0) console.log(`  ${weekStart} done`);
      else {
        console.error(`  ${weekStart} failed (exit ${code}):\n${errors.trim()}`);
        writeFileSync(join(out, `${weekStart}.error.txt`), errors);
      }
      resolve();
    });
  });
}

async function runOnLambda(weekStart: string, stage: string): Promise<void> {
  const week = JSON.parse(readFileSync(join(WEEKS, `${weekStart}.json`), "utf8")) as BenchWeek;
  const { ref: _, ...rest } = week;
  const job: BenchJob = { week: rest, seconds: options.seconds, weights: options.weights, sling: options.sling, rescore: rescoreShifts(week, options.rescore) };
  const payload = JSON.stringify(job);
  if (payload.length > 6_000_000) throw new Error(`${weekStart} is too big for a Lambda call (${payload.length} bytes)`);
  const lambda = new LambdaClient({ region: process.env.AWS_REGION ?? "us-east-2" });
  const t = performance.now();
  const res = await lambda.send(new InvokeCommand({ FunctionName: `mathnasium-scheduling-${stage}-bench`, Payload: payload }));
  const body = new TextDecoder().decode(res.Payload);
  if (res.FunctionError) {
    console.error(`  ${weekStart} failed: ${body}`);
    writeFileSync(join(out, `${weekStart}.error.txt`), body);
    return;
  }
  const result: BenchResult = { weekStart, runner: `lambda:${stage}`, options, wallSeconds: (performance.now() - t) / 1000, draft: JSON.parse(body) as SolvedWeek };
  writeFileSync(join(out, `${weekStart}.json`), JSON.stringify(result));
  console.log(`  ${weekStart} done`);
}

function loadResults(dir: string): Map<string, BenchResult> {
  const results = new Map<string, BenchResult>();
  for (const f of readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort()) {
    const r = JSON.parse(readFileSync(join(dir, f), "utf8")) as BenchResult;
    results.set(r.weekStart, r);
  }
  return results;
}

function fixed(n: number | null | undefined, digits = 2): string {
  return n === null || n === undefined ? "-" : n.toFixed(digits);
}

function table(rows: string[][]): string {
  const widths = rows[0]!.map((_, c) => Math.max(...rows.map((r) => r[c]!.length)));
  return rows.map((r) => r.map((cell, c) => (c === 0 ? cell.padEnd(widths[c]!) : cell.padStart(widths[c]!))).join("  ")).join("\n");
}

/** Prints the run's table and expectations; returns the exit code. */
function report(dir: string, weekStarts: string[]): number {
  const results = loadResults(dir);
  const expectationsFile = join(BENCH, "expectations.json");
  const expectations: Expectations = existsSync(expectationsFile) ? JSON.parse(readFileSync(expectationsFile, "utf8")) : {};
  const rows = [["week", "status", "secs", "shifts", "hours", "short h", "cost", "checks"]];
  const failures: string[] = [];
  const kinds = new Set<CostKind>();
  let failed = 0;
  for (const w of weekStarts) {
    const r = results.get(w);
    if (!r) {
      rows.push([w, "FAILED", "-", "-", "-", "-", "-", "-"]);
      failed++;
      continue;
    }
    const m = measure(r);
    for (const k of Object.keys(m.parts)) kinds.add(k as CostKind);
    const week = JSON.parse(readFileSync(join(WEEKS, `${w}.json`), "utf8")) as BenchWeek;
    const owners = new Set(week.input.employees.filter((e) => e.role === "owner").map((e) => e.slingUserId));
    const checks = (expectations[w] ?? []).map((e) => check(r, owners, e));
    const passed = checks.filter((c) => c.pass).length;
    for (const c of checks) {
      failures.push(`  ${c.pass ? "PASS" : "FAIL"} ${w} ${c.label}: ${c.value}`);
      if (!c.pass) failed++;
    }
    rows.push([w, m.status, fixed(m.solveSeconds, 0), String(m.shifts), fixed(m.hours), fixed(m.shortHours), fixed(m.cost), checks.length ? `${passed}/${checks.length}` : "-"]);
  }
  console.log(`\n${table(rows)}`);
  if (kinds.size) {
    const order = [...kinds].sort();
    const costRows = [["cost by kind", ...weekStarts]];
    for (const k of order) costRows.push([k, ...weekStarts.map((w) => fixed(results.get(w)?.draft.cost?.parts[k] ?? 0))]);
    console.log(`\n${table(costRows)}`);
  }
  if (failures.length) console.log(`\n${failures.join("\n")}`);
  console.log(`\n${failed ? `FAIL (${failed})` : "PASS"}`);
  return failed ? 1 : 0;
}

function diff(a: string, b: string): void {
  const ra = loadResults(a);
  const rb = loadResults(b);
  const weekStarts = [...ra.keys()].filter((w) => rb.has(w));
  if (!weekStarts.length) throw new Error("The two folders have no week in common.");
  const delta = (x: number | null, y: number | null) => (x === null || y === null ? "-" : `${y - x >= 0 ? "+" : ""}${(y - x).toFixed(2)}`);
  for (const w of weekStarts) {
    const ma = measure(ra.get(w)!);
    const mb = measure(rb.get(w)!);
    const rows = [[w, "A", "B", "B - A"]];
    const line = (name: string, x: number | null, y: number | null) => rows.push([name, fixed(x), fixed(y), delta(x, y)]);
    line("shifts", ma.shifts, mb.shifts);
    line("hours", ma.hours, mb.hours);
    line("short h", ma.shortHours, mb.shortHours);
    line("cost", ma.cost, mb.cost);
    const kinds = new Set([...Object.keys(ma.parts), ...Object.keys(mb.parts)] as CostKind[]);
    for (const k of [...kinds].sort()) line(`  ${k}`, ma.parts[k] ?? 0, mb.parts[k] ?? 0);
    for (const name of [...new Set([...ma.byPerson.keys(), ...mb.byPerson.keys()])].sort()) {
      const x = ma.byPerson.get(name) ?? 0;
      const y = mb.byPerson.get(name) ?? 0;
      if (Math.abs(x - y) > 1e-9) line(`  ${name} h`, x, y);
    }
    console.log(`${table(rows)}\n`);
  }
  console.log(`A: ${a}\nB: ${b}`);
  if (JSON.stringify(ra.get(weekStarts[0]!)!.options.weights) !== JSON.stringify(rb.get(weekStarts[0]!)!.options.weights)) {
    console.log("Costs are comparable only under the same weights: re-score one side with --rescore --weights to compare them.");
  }
}
