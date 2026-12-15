// Saves weeks' stored drafts and the inputs they were solved from to
// bench/weeks/<weekStart>.json, for `bun run bench` (docs/EFFICIENCY.md).
// Reads the stack's DynamoDB table with your AWS credentials and never
// writes to it. The files hold the week's expected student counts by block,
// so bench/ is gitignored: don't commit them.
//
//   bun run fetch-week 2026-12-14 [2026-12-07 ...] [--stage prod|staging] [--table <name>]
//
// The table is found by its name (MathnasiumScheduling-<stage>-Table...), in
// us-east-2 unless AWS_REGION says otherwise. .env.local's TABLE_NAME and
// DYNAMODB_ENDPOINT (the local dev table) are ignored.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DynamoDBClient, ListTablesCommand } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import type { BenchWeek } from "../server/bench";
import type { Draft } from "../server/scheduler";

const WEEKS_DIR = join(import.meta.dirname, "..", "bench", "weeks");

const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const [, value] = args.splice(i, 2);
  if (!value) throw new Error(`${name} needs a value`);
  return value;
};
const stage = option("--stage") ?? "prod";
let tableName = option("--table");
const weeks = args;
if (!weeks.length || weeks.some((w) => !/^\d{4}-\d{2}-\d{2}$/.test(w))) {
  console.error("Usage: bun run fetch-week <weekStart YYYY-MM-DD> [...] [--stage prod|staging] [--table <name>]");
  process.exit(2);
}

const client = new DynamoDBClient({ region: process.env.AWS_REGION ?? "us-east-2" });
const db = DynamoDBDocumentClient.from(client);

if (!tableName) {
  const prefix = `MathnasiumScheduling-${stage}-Table`;
  const names: string[] = [];
  let start: string | undefined;
  do {
    const page = await client.send(new ListTablesCommand({ ExclusiveStartTableName: start }));
    names.push(...(page.TableNames ?? []));
    start = page.LastEvaluatedTableName;
  } while (start);
  const found = names.filter((n) => n.startsWith(prefix));
  if (found.length !== 1) throw new Error(`Expected one table named ${prefix}..., found ${found.length}. Pass --table.`);
  tableName = found[0]!;
}

mkdirSync(WEEKS_DIR, { recursive: true });
for (const weekStart of weeks) {
  const { Item } = await db.send(new GetCommand({ TableName: tableName, Key: { pk: "CENTER", sk: `DRAFT#${weekStart}` } }));
  if (!Item?.input) {
    console.error(`${weekStart}: no stored draft with inputs in ${tableName}`);
    process.exitCode = 1;
    continue;
  }
  const ref = JSON.parse(Item.draft as string) as Draft;
  const input = JSON.parse(Item.input as string) as BenchWeek["input"];
  // What generating again keeps fixed (draftApi.ts): the locked shifts, and the recurring ones.
  const keep = ref.shifts.filter((s) => s.locked || s.recurringId);
  const week: BenchWeek & { stage: string; fetchedAt: string } = { weekStart, stage, fetchedAt: new Date().toISOString(), input, keep, ref };
  const file = join(WEEKS_DIR, `${weekStart}.json`);
  writeFileSync(file, JSON.stringify(week));
  console.log(`${weekStart}: ${ref.shifts.length} shifts (${keep.length} kept) -> ${file}`);
}
