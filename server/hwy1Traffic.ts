// Extra minutes of traffic on Highway 1 southbound, Santa Cruz to Aptos, by
// weekday and half hour. scripts/hwy1-traffic.ts can regenerate it from
// Google's Routes API.
//
// Monday to Friday: the director's figures (2026-12-04), 0 at 12:00 rising to
// 15 at 17:00 and 10 at 18:00; 15:30 is interpolated, and after 18:00 it's
// taken down to 0 by 19:00. Weekends: a hand estimate (at most about 6).

export const HWY1_SOURCE = "Director's figures (weekdays), hand estimate (weekends)";

/** Extra minutes leaving at each half hour (index = minute / 30), per weekday, Sunday first. */
export const HWY1_SOUTHBOUND: number[][] = [[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0.5,1,1.5,2,2.5,3,3.3,3.5,3.8,4,4,4,4,4,3.5,3,2.5,2,1.5,1,0.5,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,2,4,5,7,10,11.5,13,14,15,14,10,5,0,0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,2,4,5,7,10,11.5,13,14,15,14,10,5,0,0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,2,4,5,7,10,11.5,13,14,15,14,10,5,0,0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,2,4,5,7,10,11.5,13,14,15,14,10,5,0,0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,2,4,5,7,10,11.5,13,14,15,14,10,5,0,0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0.5,1,2,3,4,5,5.5,6,6,6,6,6,5.8,5.5,5.3,5,4.5,4,3,2,1.5,1,0.5,0,0,0,0,0,0,0,0]];
