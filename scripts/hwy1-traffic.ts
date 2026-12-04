// Builds the Highway 1 southbound traffic table (server/hwy1Traffic.ts) from
// Google's Routes API: for each weekday of a coming week and each half hour
// from 6:00 to 21:30, the predicted drive from Santa Cruz to Aptos leaving
// then, minus the same drive without traffic. Departures are a week or more
// ahead, so Google predicts them mostly from historical traffic, not today's.
// 7 days × 32 times = 224 traffic-aware requests (Routes API "Pro" usage).
//
//   GOOGLE_MAPS_API_KEY=... bun run hwy1-traffic [YYYY-MM-DD]
//
// The date is the Monday of the week to sample; by default the Monday at
// least 8 days from today. Pick a normal school week (not a holiday week).
// HWY1_ORIGIN and HWY1_DESTINATION override the two ends (addresses).

import { writeFileSync } from "node:fs";
import { join } from "node:path";

const KEY = process.env.GOOGLE_MAPS_API_KEY;
if (!KEY) {
  console.error("Set GOOGLE_MAPS_API_KEY.");
  process.exit(1);
}
// On-ramp to Highway 1 southbound in Santa Cruz, and the State Park Drive exit in Aptos.
const ORIGIN = process.env.HWY1_ORIGIN ?? "Ocean St & Water St, Santa Cruz, CA";
const DESTINATION = process.env.HWY1_DESTINATION ?? "State Park Dr & Soquel Dr, Aptos, CA";
const ZONE = "America/Los_Angeles";
const FIRST = 6 * 60;
const LAST = 21 * 60 + 30;
const STEP = 30;

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

function defaultMonday(): string {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: ZONE });
  let d = addDays(today, 8);
  while (weekdayOf(d) !== 1) d = addDays(d, 1);
  return d;
}

/** RFC 3339 for a local time in the center's zone, e.g. 2026-12-14T16:30:00-08:00. */
function localTime(date: string, minute: number): string {
  const hhmm = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
  // The zone's offset at about that time (guessed at UTC-8, then read back).
  const guess = new Date(`${date}T${hhmm}:00-08:00`);
  const name = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, timeZoneName: "longOffset" })
    .formatToParts(guess)
    .find((p) => p.type === "timeZoneName")!.value; // "GMT-08:00"
  return `${date}T${hhmm}:00${name.replace("GMT", "") || "+00:00"}`;
}

const seconds = (s: string | undefined) => (s ? Number(s.replace(/s$/, "")) : NaN);

async function drive(departureTime: string): Promise<{ extra: number; base: number; km: number; via: string }> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": KEY!,
        "X-Goog-FieldMask": "routes.duration,routes.staticDuration,routes.distanceMeters,routes.description",
      },
      body: JSON.stringify({
        origin: { address: ORIGIN },
        destination: { address: DESTINATION },
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_AWARE_OPTIMAL",
        trafficModel: "BEST_GUESS",
        departureTime,
      }),
    });
    if (res.status === 429 && attempt < 4) {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      continue;
    }
    const body = (await res.json()) as {
      routes?: { duration?: string; staticDuration?: string; distanceMeters?: number; description?: string }[];
      error?: { message: string };
    };
    if (!res.ok) throw new Error(`Routes API ${res.status}: ${body.error?.message ?? JSON.stringify(body)}`);
    const route = body.routes?.[0];
    const duration = seconds(route?.duration);
    const base = seconds(route?.staticDuration);
    if (!route || Number.isNaN(duration) || Number.isNaN(base)) throw new Error(`No route for ${departureTime}: ${JSON.stringify(body)}`);
    return { extra: Math.max(0, duration - base) / 60, base: base / 60, km: (route.distanceMeters ?? 0) / 1000, via: route.description ?? "" };
  }
}

const monday = process.argv[2] ?? defaultMonday();
if (!/^\d{4}-\d{2}-\d{2}$/.test(monday) || weekdayOf(monday) !== 1) {
  console.error("The date must be a Monday, as YYYY-MM-DD.");
  process.exit(1);
}

// minutes[weekday][slot]: extra minutes leaving at slot * 30 minutes, Sunday first.
const minutes: number[][] = Array.from({ length: 7 }, () => Array<number>(48).fill(0));
let sample: { base: number; km: number; via: string } | null = null;
for (let i = 0; i < 7; i++) {
  const date = addDays(monday, i);
  const row: string[] = [];
  for (let m = FIRST; m <= LAST; m += STEP) {
    const r = await drive(localTime(date, m));
    sample ??= r;
    minutes[weekdayOf(date)]![m / STEP] = Math.round(r.extra * 10) / 10;
    row.push(`${String(m / 60).padStart(4)}h ${r.extra.toFixed(1).padStart(4)}`);
  }
  console.log(date, row.join(" | "));
}
console.log(`Route: ${sample!.km.toFixed(1)} km via ${sample!.via || "?"}, ${sample!.base.toFixed(1)} min without traffic.`);

const out = `// Generated by scripts/hwy1-traffic.ts: don't edit by hand, run it again.
// Extra minutes of traffic on Highway 1 southbound, Santa Cruz to Aptos
// (${ORIGIN} to ${DESTINATION}, ${sample!.km.toFixed(1)} km, ${sample!.base.toFixed(1)} min without traffic),
// from Google's Routes API for the week of ${monday}.

export const HWY1_SOURCE = ${JSON.stringify(`Google Routes API, week of ${monday}`)};

/** Extra minutes leaving at each half hour (index = minute / 30), per weekday, Sunday first. */
export const HWY1_SOUTHBOUND: number[][] = ${JSON.stringify(minutes)};
`;
writeFileSync(join(import.meta.dirname, "../server/hwy1Traffic.ts"), out);
console.log("Wrote server/hwy1Traffic.ts.");
