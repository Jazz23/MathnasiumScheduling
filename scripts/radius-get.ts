// Prints a Radius page or request, made as the local dev database's Radius
// account (the first one), for finding Radius endpoints. Reads only what the
// account can see; use it for GETs and grid reads, never for changes.
//
//   bun --env-file=.env.local scripts/radius-get.ts <path> [form fields as a=1&b=2, to POST]
//
// A grid read (POST) needs `__RequestVerificationToken` from a page of the same session.
import { DynamoDBClient, ScanCommand } from "@aws-sdk/client-dynamodb";
import { radiusFetch } from "../server/radius";

const [path, form] = process.argv.slice(2);
if (!path) throw new Error("Usage: scripts/radius-get.ts <path> [form fields]");
const client = new DynamoDBClient(process.env.DYNAMODB_ENDPOINT ? { endpoint: process.env.DYNAMODB_ENDPOINT } : {});
const { Items = [] } = await client.send(
  new ScanCommand({ TableName: process.env.TABLE_NAME, FilterExpression: "sk = :s", ExpressionAttributeValues: { ":s": { S: "ACCOUNT" } } }),
);
const accountId = Number(Items[0]?.pk?.S?.split("#")[1]);
if (!accountId) throw new Error("No Radius account in the database: log in with Radius in the dev app first.");
const env = { RADIUS_CREDENTIAL_KEY: process.env.RADIUS_CREDENTIAL_KEY!, CAPMONSTER_API_KEY: "", startSlingSignIn: async () => {}, startDraftGeneration: async () => {} };
const init: RequestInit = form
  ? { method: "POST", body: form, headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Requested-With": "XMLHttpRequest" } }
  : {};
const response = await radiusFetch(env, accountId, path, init);
console.error(response.status, response.headers.get("Location") ?? "");
console.log(await response.text());
