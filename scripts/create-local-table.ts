// Creates the dev table in DynamoDB Local, with the same keys as
// infra/stack.ts. Reads TABLE_NAME and DYNAMODB_ENDPOINT from .env.local
// (Bun loads it). If the endpoint is on this machine, it first starts the
// DynamoDB Local container (named below) when it isn't running, with its
// data in .dynamodb-local/ in the project. Does nothing
// if the table exists, or if DYNAMODB_ENDPOINT is not set (a real AWS table,
// which CDK makes). `bun run dev` runs it first.
//
//   bun run db:local

import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { CreateTableCommand, DynamoDBClient, ResourceInUseException } from "@aws-sdk/client-dynamodb";

const CONTAINER = "mathnasium-dynamodb-local";
// Bind-mounted into the container, so the data outlives the container and
// Docker itself (e.g. a workspace restart). Gitignored.
const DATA_DIR = join(import.meta.dirname, "..", ".dynamodb-local");

const endpoint = process.env.DYNAMODB_ENDPOINT;
const TableName = process.env.TABLE_NAME;
if (!TableName) throw new Error("Set TABLE_NAME in .env.local");
if (!endpoint) {
  console.log(`DYNAMODB_ENDPOINT is not set: using the AWS table ${TableName}.`);
  process.exit(0);
}

const url = new URL(endpoint);
if (["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname)) startContainer(url.port || "8000");

function docker(...args: string[]) {
  const r = spawnSync("docker", args, { encoding: "utf8" });
  return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
}

function startContainer(port: string) {
  mkdirSync(DATA_DIR, { recursive: true });
  // The image runs as uid 1000; let it write here if this user's uid differs.
  if (process.getuid?.() !== 1000) chmodSync(DATA_DIR, 0o777);

  // Running and created with the bind mount (an older container was in-memory).
  const state = docker("inspect", "-f", '{{.State.Running}} {{range .Mounts}}{{.Source}}{{end}}', CONTAINER);
  const [running, source] = state.out.split(" ");
  if (state.ok && source !== DATA_DIR) docker("rm", "-f", CONTAINER);
  else if (state.ok && running === "true") return;

  const r =
    state.ok && source === DATA_DIR
      ? docker("start", CONTAINER)
      : docker(
          "run", "-d", "--name", CONTAINER, "-p", `${port}:8000`,
          "-v", `${DATA_DIR}:/home/dynamodblocal/data`,
          "amazon/dynamodb-local", "-jar", "DynamoDBLocal.jar", "-sharedDb", "-dbPath", "./data",
        );
  if (!r.ok) {
    console.error(`Could not start DynamoDB Local (is Docker running?): ${r.err}`);
    process.exit(1);
  }
  console.log(`Started DynamoDB Local (container ${CONTAINER}) on port ${port}.`);
}

async function createTable() {
  await new DynamoDBClient({ endpoint }).send(
    new CreateTableCommand({
      TableName,
      BillingMode: "PAY_PER_REQUEST",
      AttributeDefinitions: [
        { AttributeName: "pk", AttributeType: "S" },
        { AttributeName: "sk", AttributeType: "S" },
      ],
      KeySchema: [
        { AttributeName: "pk", KeyType: "HASH" },
        { AttributeName: "sk", KeyType: "RANGE" },
      ],
    }),
  );
}

// A container that just started takes a few seconds to answer: until then the
// connection is refused, or Docker's port proxy accepts it and then resets it.
const NOT_READY = ["ECONNREFUSED", "ECONNRESET", "EPIPE"];

for (let attempt = 1; ; attempt++) {
  try {
    await createTable();
    console.log(`Created ${TableName} at ${endpoint}.`);
    break;
  } catch (err) {
    if (err instanceof ResourceInUseException) {
      console.log(`${TableName} already exists.`);
      break;
    }
    if (!NOT_READY.includes((err as { code?: string }).code ?? "")) throw err;
    if (attempt >= 30) {
      console.error(`DynamoDB Local is not answering at ${endpoint}.`);
      process.exit(1);
    }
    await sleep(1000);
  }
}
