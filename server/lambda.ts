// The two Lambda entry points, deployed by infra/stack.ts:
//
// - `api`: behind a function URL (response streaming) and CloudFront. Turns
//   each request into a Fetch API Request for handleRequest().
// - `slingSignIn`: invoked asynchronously by `api` to run one Sling sign-in.
// - `draftGeneration`: invoked asynchronously by `api` to generate one week's draft.
// - `bench`: on staging only, invoked by `bun run bench --lambda staging` to
//   solve a stored week on Lambda's CPU and return it (server/bench.ts).
//
// Secrets come from SSM Parameter Store (SecureString parameters under
// SSM_PREFIX), read once per Lambda instance.

import { Hono } from "hono";
import { streamHandle } from "@hono/aws-lambda";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { GetParametersCommand, SSMClient } from "@aws-sdk/client-ssm";
import type { Env } from "./env";
import { handleRequest } from "./app";
import { runSlingSignIn, type SlingSignInJob } from "./slingSignIn";
import { runDraftGeneration, type DraftJob } from "./draftApi";
import highsLoader from "highs";
import { benchSolve, type BenchJob } from "./bench";
import type { SolvedWeek, Solver } from "./scheduler";

const SECRETS = ["RADIUS_CREDENTIAL_KEY", "CAPMONSTER_API_KEY"] as const;
/** Only the Paper Check tab needs it, so the rest of the app runs without it. */
const OPTIONAL_SECRET = "ANTHROPIC_API_KEY";

async function loadSecrets(): Promise<Pick<Env, (typeof SECRETS)[number] | typeof OPTIONAL_SECRET>> {
  const prefix = process.env.SSM_PREFIX;
  if (!prefix) throw new Error("SSM_PREFIX is not set");
  const names = [...SECRETS, OPTIONAL_SECRET].map((s) => `${prefix}/${s}`);
  const { Parameters = [], InvalidParameters = [] } = await new SSMClient({}).send(
    new GetParametersCommand({ Names: names, WithDecryption: true }),
  );
  const missing = InvalidParameters.filter((name) => name !== `${prefix}/${OPTIONAL_SECRET}`);
  if (missing.length) throw new Error(`Missing SSM parameters: ${missing.join(", ")}`);
  const value = (name: string) => Parameters.find((p) => p.Name === `${prefix}/${name}`)?.Value ?? "";
  return {
    RADIUS_CREDENTIAL_KEY: value("RADIUS_CREDENTIAL_KEY"),
    CAPMONSTER_API_KEY: value("CAPMONSTER_API_KEY"),
    ANTHROPIC_API_KEY: value("ANTHROPIC_API_KEY"),
  };
}

let envPromise: Promise<Env> | undefined;

function getEnv(): Promise<Env> {
  envPromise ??= loadSecrets().then((secrets) => {
    const lambda = new LambdaClient({});
    // "Event": queued and run in the background; the call returns at once.
    const invoke = async (variable: string, job: unknown) => {
      const functionName = process.env[variable];
      if (!functionName) throw new Error(`${variable} is not set`);
      await lambda.send(new InvokeCommand({ FunctionName: functionName, InvocationType: "Event", Payload: JSON.stringify(job) }));
    };
    return {
      ...secrets,
      startSlingSignIn: (job: SlingSignInJob) => invoke("SLING_SIGN_IN_FUNCTION", job),
      startDraftGeneration: (job: DraftJob) => invoke("DRAFT_GENERATION_FUNCTION", job),
    };
  });
  // Try again on the next request if loading failed.
  envPromise.catch(() => (envPromise = undefined));
  return envPromise;
}

const app = new Hono();
app.all("*", async (c) => handleRequest(c.req.raw, await getEnv()));
app.onError((err) => {
  console.error(err);
  return Response.json({ error: "Something went wrong." }, { status: 500 });
});

export const api = streamHandle(app);

export async function slingSignIn(job: SlingSignInJob): Promise<void> {
  await runSlingSignIn(await getEnv(), job);
}

export async function draftGeneration(job: DraftJob): Promise<void> {
  await runDraftGeneration(await getEnv(), job);
}

export async function bench(job: BenchJob): Promise<SolvedWeek> {
  return benchSolve(job, (await highsLoader()) as Solver);
}
