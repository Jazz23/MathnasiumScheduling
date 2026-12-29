// What the server needs from where it runs: the secrets, and ways to
// start a Sling sign-in and a draft generation in the background. In Lambda
// (server/lambda.ts) the secrets come from SSM Parameter Store and the
// background work runs in its own Lambdas; in `vite` dev (vite.config.ts) all
// of it comes from the dev server.

import type { DraftJob } from "./draftApi";
import type { SlingSignInJob } from "./slingSignIn";

export interface Env {
  /** Base64 AES-256 key for the stored Radius and Sling passwords. */
  RADIUS_CREDENTIAL_KEY: string;
  /** CapMonster Cloud API key, for Sling's login captcha. */
  CAPMONSTER_API_KEY: string;
  /** Claude API key, for reading photographed papers (server/paperCheck.ts). Without it only that fails. */
  ANTHROPIC_API_KEY?: string;
  /** Starts a Sling sign-in that keeps running after the request ends. */
  startSlingSignIn(job: SlingSignInJob): Promise<void>;
  /** Starts generating a week's draft, which keeps running after the request ends. */
  startDraftGeneration(job: DraftJob): Promise<void>;
}
