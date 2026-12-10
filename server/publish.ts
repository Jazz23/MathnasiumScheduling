// Publishing a week's draft to Sling (feature 8). The app creates its shifts
// in Sling unpublished ("planning"), and the director publishes them there.
//
// Every shift the app creates is recorded with its Sling ID (keys.published),
// so sending the draft again updates or deletes those shifts instead of
// adding copies. The app never touches a Sling shift it didn't create.
//
// Sending again matches each draft shift to a shift sent before: the same
// draft shift (by ID), else one of the same person on the same day, so a
// regenerated draft moves shifts in Sling rather than deleting and adding
// them. Shifts sent before that match nothing are deleted. A recorded shift
// that's gone from Sling (deleted there by hand) is forgotten, and created
// again if the draft still has it.

import type { Env } from "./env";
import { getItem, isConditionFailure, keys, nowSeconds, putItem, updateItem } from "./db";
import { BadRequest } from "./http";
import type { Draft, DraftShift } from "./scheduler";
import type { CenterSettings, SchoolProgram } from "./setup";
import { createShift, deleteShifts, fetchCalendar, fetchUsersAndGroups, updateShift, type SlingShift, type SlingShiftWrite } from "./slingData";
import { addDays } from "./time";

/** How long one publish may hold the week before another may start. */
const LEASE_SECONDS = 300;

/** A shift the app created in Sling, as it was last sent. */
export interface PublishedShift extends SlingShiftWrite {
  slingId: string;
  /** The draft shift it was sent for. */
  draftShiftId: string;
}

interface PublishedItem {
  shifts: PublishedShift[];
  /** When the draft was last sent, and the draft's updatedAt then. */
  publishedAt: number | null;
  draftUpdatedAt: number | null;
  /** Shifts made in Sling (not by the app) that sending a draft deleted, to replace them. */
  removedSlingIds?: string[];
  /** While a publish is running: when its lease runs out. */
  leaseUntil?: number | null;
}

/** What the Schedule tab shows about the week in Sling. */
export interface PublishState {
  publishedAt: number | null;
  /** The draft's updatedAt when it was sent: an older one means the draft changed since. */
  draftUpdatedAt: number | null;
  /** Shifts the app has in Sling for the week. */
  count: number;
  /** Shifts made in Sling that sending a draft deleted. */
  removedSlingIds: string[];
}

export interface PublishResult extends PublishState {
  created: number;
  updated: number;
  deleted: number;
  unchanged: number;
  notes: string[];
}

export async function loadPublished(weekStart: string): Promise<PublishState & { shifts: PublishedShift[] }> {
  const item = await getItem<PublishedItem>(keys.published(weekStart));
  const shifts = item?.shifts ?? [];
  return {
    shifts,
    publishedAt: item?.publishedAt ?? null,
    draftUpdatedAt: item?.draftUpdatedAt ?? null,
    count: shifts.length,
    removedSlingIds: item?.removedSlingIds ?? [],
  };
}

/**
 * Whether a shift the app sent has become the director's in Sling: published
 * there, or changed there (person, times, place, position or break). Drafts
 * then list it as already in Sling, like a shift made there, and sending
 * stops updating or deleting it as the app's own.
 */
export function takenOver(sent: PublishedShift, now: SlingShift): boolean {
  // Sling gives midnight as 00:00 the next day; the app sends "24:00".
  const end = now.end === "00:00" && now.endDate > now.date ? "24:00" : now.end;
  return (
    now.status !== "planning" ||
    now.userId !== sent.userId ||
    now.date !== sent.date ||
    now.start !== sent.start ||
    end !== sent.end ||
    now.locationId !== sent.locationId ||
    // Sent without a position, Sling may give it one.
    (sent.positionId !== null && now.positionId !== sent.positionId) ||
    now.breakMinutes !== sent.breakMinutes
  );
}

/**
 * The Sling IDs of the app's own shifts for the week, so drafts don't treat
 * them as someone else's. Ones the director took over in Sling (takenOver())
 * aren't the app's any more. `calendar` is the week's shifts in Sling now.
 */
export async function ownSlingIds(weekStart: string, calendar: SlingShift[]): Promise<Set<string>> {
  const inSling = new Map(calendar.map((s) => [s.id, s]));
  return new Set(
    (await loadPublished(weekStart)).shifts.filter((p) => !inSling.has(p.slingId) || !takenOver(p, inSling.get(p.slingId)!)).map((p) => p.slingId),
  );
}

const same = (a: SlingShiftWrite, b: SlingShiftWrite) =>
  a.userId === b.userId &&
  a.date === b.date &&
  a.start === b.start &&
  a.end === b.end &&
  a.locationId === b.locationId &&
  a.positionId === b.positionId &&
  a.breakMinutes === b.breakMinutes;

/**
 * Each person's position for new shifts: the one they've worked most in
 * Sling over the weeks read, else their first position in Sling.
 */
function positionsByUser(shifts: SlingShift[], users: { id: number; groupIds: number[] }[], positionIds: Set<number>): Map<number, number | null> {
  const counts = new Map<number, Map<number, number>>();
  for (const s of shifts) {
    if (s.userId === null || s.positionId === null || !positionIds.has(s.positionId)) continue;
    const c = counts.get(s.userId) ?? new Map<number, number>();
    c.set(s.positionId, (c.get(s.positionId) ?? 0) + 1);
    counts.set(s.userId, c);
  }
  const out = new Map<number, number | null>();
  for (const u of users) {
    const usual = [...(counts.get(u.id) ?? new Map<number, number>()).entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    out.set(u.id, usual ?? u.groupIds.find((g) => positionIds.has(g)) ?? null);
  }
  return out;
}

/**
 * Sends the week's draft to Sling: creates, updates and deletes the app's
 * shifts so Sling matches `shifts` (the draft's, or none to take the week's
 * shifts out of Sling). New shifts are unpublished.
 *
 * `replaceSling` lists shifts made in Sling (not by the app) to delete too:
 * the ones a draft generated ignoring them replaces, when the director chose
 * to delete them on sending. It's the only way the app deletes a shift it
 * didn't create, and only when asked to.
 */
export async function publishWeek(
  env: Env,
  accountId: number,
  args: { weekStart: string; draft: Draft | null; shifts: DraftShift[]; replaceSling: string[]; settings: CenterSettings; programs: SchoolProgram[] },
): Promise<PublishResult> {
  const { weekStart, draft, shifts, replaceSling, settings, programs } = args;
  const key = keys.published(weekStart);

  // Where each shift goes in Sling. Checked before anything is sent.
  const locationOf = (s: DraftShift): number | null =>
    s.where === "center"
      ? settings.slingCenterLocationId
      : s.where === "remote"
        ? settings.slingRemoteLocationId
        : (programs.find((p) => p.id === s.programId)?.slingLocationId ?? null);
  const unmapped = [...new Set(shifts.filter((s) => locationOf(s) === null).map((s) => (s.where === "program" ? (programs.find((p) => p.id === s.programId)?.name ?? "a deleted program") : s.where === "center" ? "the center" : "remote work")))];
  if (unmapped.length > 0) throw new BadRequest(`Choose the Sling location for ${unmapped.join(", ")} in the Center tab first.`);

  // One publish of a week at a time, so two can't both create the same shifts.
  const now = nowSeconds();
  try {
    await updateItem(key, { leaseUntil: now + LEASE_SECONDS }, {
      condition: { expression: "attribute_not_exists(leaseUntil) OR leaseUntil < :now", values: { ":now": now } },
    });
  } catch (err) {
    if (isConditionFailure(err)) throw new BadRequest("This week is already being sent to Sling. Try again in a minute.");
    throw err;
  }

  const before = await loadPublished(weekStart);
  const kept: PublishedShift[] = [];
  const result = { created: 0, updated: 0, deleted: 0, unchanged: 0, notes: [] as string[] };
  let failure: unknown = null;
  // Recorded shifts not yet accounted for: kept as they are if sending stops partway.
  let pending: PublishedShift[] = [...before.shifts];
  const removedSlingIds = [...before.removedSlingIds];

  try {
    // Sling, as it stands: the week (to see which of the app's shifts are still
    // there, and their status) and the four weeks before (for each person's usual position).
    const { users, groups } = await fetchUsersAndGroups(env, accountId);
    const calendar = await fetchCalendar(env, accountId, { start: addDays(weekStart, -28), end: addDays(weekStart, 7) }, settings.timezone);
    const inSling = new Map(calendar.shifts.filter((s) => s.date >= weekStart).map((s) => [s.id, s]));
    const positionIds = new Set(groups.filter((g) => g.type === "position" && !g.archived).map((g) => g.id));
    const positions = positionsByUser(calendar.shifts, users, positionIds);

    const gone = pending.filter((p) => !inSling.has(p.slingId));
    if (gone.length > 0) {
      result.notes.push(`${gone.length} shift${gone.length === 1 ? " the app sent was" : "s the app sent were"} deleted in Sling; any still in the draft ${gone.length === 1 ? "was" : "were"} sent again.`);
      pending = pending.filter((p) => inSling.has(p.slingId));
    }
    // Shifts the director took over in Sling are theirs now: no longer
    // updated or deleted as the app's, only replaced like any shift made in
    // Sling (replaceSling). Those the draft lists as already in Sling, so
    // sending does what the draft showed; with no draft, as Sling stands.
    const theirs = new Set(
      draft ? draft.existing.map((e) => e.slingId) : pending.filter((p) => takenOver(p, inSling.get(p.slingId)!)).map((p) => p.slingId),
    );
    pending = pending.filter((p) => !theirs.has(p.slingId));

    // Match each draft shift to one sent before: the same draft shift, else the same person and day.
    const desired = shifts.map((s) => ({
      shift: s,
      write: {
        userId: s.slingUserId,
        date: s.date,
        start: s.start,
        end: s.end,
        locationId: locationOf(s)!,
        positionId: positions.get(s.slingUserId) ?? null,
        breakMinutes: s.breakStart ? settings.breakMinutes : 0,
        status: "planning",
      } satisfies SlingShiftWrite,
    }));
    // Records stay in `pending` until they're handled, so a failure partway still records them.
    const matched = new Map<string, PublishedShift>();
    const claimed = new Set<PublishedShift>();
    const claim = (id: string, test: (p: PublishedShift) => boolean) => {
      const m = pending.find((p) => !claimed.has(p) && test(p));
      if (!m) return;
      matched.set(id, m);
      claimed.add(m);
    };
    for (const d of desired) claim(d.shift.id, (p) => p.draftShiftId === d.shift.id);
    for (const d of desired) if (!matched.has(d.shift.id)) claim(d.shift.id, (p) => p.userId === d.write.userId && p.date === d.write.date);

    // One request at a time.
    let alreadyPublished = 0;
    for (const d of desired) {
      const m = matched.get(d.shift.id);
      if (!m) {
        const slingId = await createShift(env, accountId, d.write, settings.timezone);
        kept.push({ ...d.write, slingId, draftShiftId: d.shift.id });
        result.created++;
        continue;
      }
      // A shift the director already published in Sling stays published.
      const status = inSling.get(m.slingId)?.status ?? m.status;
      const write = { ...d.write, status };
      if (same(m, write)) {
        result.unchanged++;
      } else {
        await updateShift(env, accountId, m.slingId, write, settings.timezone);
        result.updated++;
        if (status !== "planning") alreadyPublished++;
      }
      pending = pending.filter((p) => p !== m);
      kept.push({ ...write, slingId: m.slingId, draftShiftId: d.shift.id });
    }
    const removing = pending.filter((p) => !claimed.has(p));
    if (removing.length > 0) {
      alreadyPublished += removing.filter((p) => inSling.get(p.slingId)?.status !== "planning").length;
      await deleteShifts(env, accountId, removing.map((p) => p.slingId));
      result.deleted = removing.length;
      pending = pending.filter((p) => claimed.has(p));
    }
    // Shifts made in Sling that this draft replaces. Only ones still there, and never the app's own.
    const ours = new Set([...before.shifts.filter((p) => !theirs.has(p.slingId)), ...kept].map((p) => p.slingId));
    const replacing = replaceSling.filter((id) => inSling.has(id) && !ours.has(id));
    if (replacing.length > 0) {
      const wasPublished = replacing.filter((id) => inSling.get(id)!.status !== "planning").length;
      await deleteShifts(env, accountId, replacing);
      removedSlingIds.push(...replacing);
      result.notes.push(
        `${replacing.length} shift${replacing.length === 1 ? "" : "s"} made in Sling ${replacing.length === 1 ? "was" : "were"} deleted, as this draft replaces ${replacing.length === 1 ? "it" : "them"}${wasPublished > 0 ? ` (${wasPublished} had been published, so ${wasPublished === 1 ? "that employee sees" : "those employees see"} the change)` : ""}.`,
      );
    }
    if (alreadyPublished > 0) {
      result.notes.push(`${alreadyPublished} of the shifts changed or deleted had already been published in Sling, so their employees see the change.`);
    }
  } catch (err) {
    failure = err;
  }

  // Record what's in Sling now, even after a failure partway, and release the lease.
  const shiftsNow = [...kept, ...pending];
  const done = failure === null;
  const item: PublishedItem = {
    shifts: shiftsNow,
    publishedAt: done ? nowSeconds() : before.publishedAt,
    draftUpdatedAt: done ? (draft && shifts.length > 0 ? draft.updatedAt : null) : before.draftUpdatedAt,
    removedSlingIds,
    leaseUntil: null,
  };
  await putItem({ ...key, ...item });
  if (failure) throw failure;
  return { ...result, publishedAt: item.publishedAt, draftUpdatedAt: item.draftUpdatedAt, count: shiftsNow.length, removedSlingIds };
}
