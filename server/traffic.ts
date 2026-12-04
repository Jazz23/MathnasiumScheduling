// The extra driving time from traffic on Highway 1 southbound, Santa Cruz to
// Aptos, by day of week and time of day, for the commute of people whose
// route takes it (Employee.commuteTraffic). The table is in
// server/hwy1Traffic.ts, made by scripts/hwy1-traffic.ts from Google's
// predicted traffic for a typical week.

import { HWY1_SOUTHBOUND } from "./hwy1Traffic";

const SLOT = 30;

/** Extra minutes of traffic for a trip leaving at `minute` (from midnight) on `weekday` (0 = Sunday). */
export function trafficMinutes(weekday: number, minute: number): number {
  const day = HWY1_SOUTHBOUND[weekday]!;
  const k = Math.max(0, Math.min(day.length - 1, Math.floor(minute / SLOT)));
  const next = day[Math.min(day.length - 1, k + 1)]!;
  const f = Math.max(0, Math.min(1, minute / SLOT - k));
  return Math.round(day[k]! + (next - day[k]!) * f);
}

/**
 * Minutes of driving for someone's round trip to arrive at `arrive` (minutes
 * from midnight): their light-traffic time each way, plus traffic on the
 * drive in when their route takes Highway 1 southbound. The drive home (after
 * the evening rush, usually, and northbound) is taken at the light-traffic time.
 */
export function commuteMinutes(base: number, traffic: boolean, weekday: number, arrive: number): number {
  return 2 * base + (traffic ? trafficMinutes(weekday, Math.max(0, arrive - base)) : 0);
}
