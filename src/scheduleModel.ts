// What the Schedule tab shows, worked out once for its week and day views:
// the shifts (the draft's, or Sling's alone), time off, and each 15-minute block's
// students, instructors needed and people at the center.

import { formatDate, formatTime, type Demand, type LiveAttendance, type DemandTimeOff, type Draft, type DraftShift, type ExistingShift, type PredictedVisit, type ShiftEdit } from "./api";

/** A shift open in the editor: an existing one (with its id) or a new one. */
export type Editing = ShiftEdit & { isNew: boolean };

export const toEdit = ({ id, slingUserId, date, start, end, where, programId, locked }: DraftShift): ShiftEdit => ({
  id,
  slingUserId,
  date,
  start,
  end,
  where,
  programId,
  locked,
});

/** A new shift for a person on a day, locked like any shift added by hand. */
export const newShift = (slingUserId: number, date: string, start = "15:00", end = "18:00"): Editing => ({
  isNew: true,
  slingUserId,
  date,
  start,
  end,
  where: "center",
  programId: null,
  locked: true,
});

export const endLabel = (end: string) => formatTime(end === "24:00" ? "00:00" : end);

/** Which shifts are shown: the draft (with the shifts made in Sling it knows of), or Sling's schedule alone. */
export type ShiftSource = "draft" | "sling";
/** Students: expected (booked by the chance they come, plus predicted), or booked alone. */
export type StudentMode = "expected" | "booked";

export type Place = "center" | "remote" | "program" | "other";

export interface ShownShift {
  key: string;
  slingUserId: number;
  name: string;
  date: string;
  start: string;
  end: string;
  kind: Place;
  /** "Center", "Remote", the program's name, or "Other location". */
  place: string;
  /** The draft's shift, which can be edited; null for a shift in Sling. */
  draft: DraftShift | null;
  /** A shift made in Sling (in the draft view), or any shift in the Sling view. */
  fromSling: boolean;
  /** Published in Sling, or (for a draft shift) the same as a published Sling shift: marked ✓ in the draft view. */
  published: boolean;
  /** A draft shift that is also in Sling as it is (published or not), shown once in place of both: marked ✓. */
  inSling: boolean;
  /** In Sling but not published yet. */
  unpublished: boolean;
  /** Made in Sling and ignored by the draft. */
  crossed: boolean;
  /** Short notes shown with the shift. */
  notes: string[];
  /** Hover text. */
  title: string;
  warn: boolean;
}

const PLACE: Record<Exclude<Place, "program">, string> = { center: "Center", remote: "Remote", other: "Other location" };

const shiftKey = (s: { slingUserId: number; date: string; start: string; end: string }, locationId: number | null) =>
  `${s.slingUserId}|${s.date}|${s.start}|${s.end}|${locationId}`;

export function shownShifts(
  source: ShiftSource,
  demand: Demand | null,
  draft: Draft | null,
  sending: { removed: Set<string>; deletingOnSend: boolean },
): ShownShift[] {
  if (source === "sling") {
    return (demand?.shifts ?? []).map((s) => {
      const published = s.status === "published";
      return {
        key: s.slingId,
        slingUserId: s.slingUserId,
        name: s.name,
        date: s.date,
        start: s.start,
        end: s.end,
        kind: s.kind,
        place: s.where,
        draft: null,
        fromSling: true,
        published,
        inSling: false,
        unpublished: !published,
        crossed: false,
        notes: [...(published ? [] : ["unpublished"]), ...(s.repeating ? ["repeating"] : [])],
        title: `In Sling, ${published ? "published" : "not published yet"}${s.repeating ? ", repeating" : ""}. Change it in Sling.`,
        warn: false,
      };
    });
  }
  if (!draft) return [];

  const programName = new Map(draft.choices.programs.map((p) => [p.id, p.name]));
  const placeName = (kind: Place, programId: number | null) => (kind === "program" ? (programName.get(programId!) ?? "Program") : PLACE[kind]);
  // Published Sling shifts, to mark the draft's shifts that are already in Sling and published as they are.
  const publishedInSling = new Set(
    (demand?.shifts ?? []).filter((s) => s.status === "published").map((s) => shiftKey(s, s.locationId)),
  );
  const { removed, deletingOnSend } = sending;

  // A draft shift the same as one made in Sling (person, day, times and place) is shown once, as the draft's with a ✓.
  const sameKey = (s: { slingUserId: number; date: string; start: string; end: string; where: string; programId: number | null }) =>
    `${s.slingUserId}|${s.date}|${s.start}|${s.end}|${s.where}|${s.programId}`;
  const unmatched = new Map<string, ExistingShift[]>();
  for (const s of draft.existing) {
    if (removed.has(s.slingId)) continue;
    const k = sameKey(s);
    unmatched.set(k, [...(unmatched.get(k) ?? []), s]);
  }
  const twin = new Map<string, ExistingShift>();
  for (const s of draft.shifts) {
    const match = unmatched.get(sameKey(s))?.shift();
    if (match) twin.set(s.id, match);
  }
  const merged = new Set([...twin.values()].map((s) => s.slingId));

  const existing = draft.existing.filter((s) => !merged.has(s.slingId)).map((s): ShownShift => {
    const gone = removed.has(s.slingId);
    const ignored = draft.slingMode === "ignore";
    return {
      key: `sling-${s.slingId}`,
      slingUserId: s.slingUserId,
      name: s.name,
      date: s.date,
      start: s.start,
      end: s.end,
      kind: s.where,
      place: placeName(s.where, s.programId),
      draft: null,
      fromSling: true,
      published: s.published && !gone,
      inSling: false,
      unpublished: !s.published && !gone,
      crossed: ignored,
      notes: gone ? ["deleted"] : [...(s.published ? [] : ["unpublished"]), ...(ignored ? [deletingOnSend ? "deleted when sent" : "ignored"] : [])],
      title: gone
        ? "Deleted from Sling when this draft was sent."
        : `Already in Sling (${s.published ? "published" : "unpublished"}). ${
            ignored ? `The draft ignores it; sending ${deletingOnSend ? "deletes it from Sling" : "leaves it in Sling"}.` : "The draft works around it."
          } Change it in Sling.`,
      warn: false,
    };
  });

  const drafted = draft.shifts.map((s): ShownShift => {
    const inSling = twin.get(s.id);
    const published = inSling ? inSling.published : publishedInSling.has(shiftKey(s, s.slingLocationId));
    return {
      key: s.id,
      slingUserId: s.slingUserId,
      name: s.name,
      date: s.date,
      start: s.start,
      end: s.end,
      kind: s.where,
      place: placeName(s.where, s.programId),
      draft: s,
      fromSling: false,
      published,
      inSling: published || !!inSling,
      unpublished: false,
      crossed: false,
      notes: [
        ...(inSling && !inSling.published ? ["unpublished in Sling"] : []),
        ...(s.breakStart ? [`break ${formatTime(s.breakStart)}`] : []),
        ...(s.breakMissed ? ["no break"] : []),
        ...s.issues,
      ],
      title: [
        published ? "Published in Sling as it is here." : inSling ? "In Sling as it is here, not published yet." : "",
        s.locked ? "Locked: generating again keeps it." : "",
        s.recurringId ? "Recurring shift (Roster tab)." : "",
        s.writeUpMinutes ? `About ${s.writeUpMinutes} minutes of write-ups.` : "",
        ...s.issues,
        s.breakMissed ? "No break: none fits an hour from each end, or covering one would leave students short." : "",
      ]
        .filter(Boolean)
        .join("\n"),
      warn: s.issues.length > 0 || s.breakMissed,
    };
  });

  return [...existing, ...drafted];
}

export const shiftTime = (s: { start: string; end: string }) => `${formatTime(s.start)}–${endLabel(s.end)}`;

/** A person's time off on one day, from Sling, for the week and day views. */
export interface ShownTimeOff {
  key: string;
  slingUserId: number;
  date: string;
  start: string;
  end: string;
  allDay: boolean;
  approved: boolean;
  /** "Time off" or "Time off 2:00 PM–5:00 PM", with "requested" when not approved yet. */
  label: string;
  /** Hover text: the whole time off, which may span days. */
  title: string;
}

export function shownTimeOff(timeOff: DemandTimeOff[]): ShownTimeOff[] {
  return timeOff.flatMap((t, i) => {
    if (t.slingUserId === null) return [];
    const range =
      `${formatDate(t.startDate)}${t.startTime ? ` ${formatTime(t.startTime)}` : ""} – ` +
      `${formatDate(t.endDate)}${t.endTime ? ` ${formatTime(t.endTime)}` : ""}`;
    const title = `${t.name}: time off ${range}${t.approved ? "" : "\nRequested, not approved yet: the draft still schedules them then."}`;
    return t.days.map((d) => ({
      key: `${i}|${d.date}`,
      slingUserId: t.slingUserId!,
      date: d.date,
      start: d.start,
      end: d.end,
      allDay: d.allDay,
      approved: t.approved,
      label: `${t.approved ? "Time off" : "Time off requested"}${d.allDay ? "" : ` ${shiftTime(d)}`}`,
      title,
    }));
  });
}

/** A day the center is closed all or part of: a label for its header and hover text. */
export interface DayClosure {
  /** Closed all day: no opening hours, or the whole day blocked off in Radius. */
  allDay: boolean;
  label: string;
  title: string;
}

/**
 * The week's closed days, by date: days without opening hours, and days with
 * times blocked off in Radius. Days open as usual aren't in the map.
 */
export function dayClosures(demand: Demand): Map<string, DayClosure> {
  const out = new Map<string, DayClosure>();
  for (const { date, open } of demand.hours) {
    // Missing from responses of before they were read.
    const blocks = (demand.closures ?? []).filter((c) => c.date === date);
    if (open.length === 0) {
      const radius = blocks.some((c) => c.start === null);
      out.set(date, { allDay: true, label: "Closed", title: radius ? "Closed all day: blocked off in Radius" : "Closed: no opening hours this day" });
    } else if (blocks.length > 0) {
      const times = blocks.map((c) => `${formatTime(c.start!)}–${endLabel(c.end!)}`).join(", ");
      out.set(date, { allDay: false, label: `Closed ${times}`, title: `Closed ${times}: blocked off in Radius` });
    }
  }
  return out;
}

/** One 15-minute block of a day, as both views show it. */
export interface BlockCell {
  time: string;
  open: boolean;
  /** Students: expected (fractional) or booked. */
  students: number;
  /** Of `students`, the predicted unbooked ones (expected only). */
  unbooked: number;
  /** Instructors needed at the center. */
  needed: number;
  /** People at the center, with supervisors and remote; null when not known (no draft, or Sling unread). */
  staff: { onSite: number; supervisors: number; remote: number } | null;
  short: boolean;
  /**
   * Short, but in the draft only of Radius' ratio, within the hard line (Center
   * tab): the lesser shortfall. Only known for drafts.
   */
  mild: boolean;
  /** Hover text. */
  detail: string;
  empty: boolean;
}

export function blockCells(
  demand: Demand,
  source: ShiftSource,
  draft: Draft | null,
  mode: StudentMode | "scheduled" | "actual",
  live: LiveAttendance | null = null,
): { date: string; blocks: BlockCell[] }[] {
  const liveBlocks = new Map(live?.blocks.map((b) => [b.time, b] as const));
  const liveStart = live?.blocks.findLast((b) => b.time <= live.time)?.time;
  const expected = mode === "expected" && !demand.prediction.error;
  const levelName = new Map(demand.levels.map((l) => [String(l.id), l.name]));
  const coverage = new Map((draft?.coverage ?? []).flatMap((c) => c.blocks.map((b) => [`${c.date}|${b.time}`, b] as const)));
  const isOpen = (date: string, time: string) =>
    demand.hours.find((h) => h.date === date)?.open.some((h) => time >= h.open && time < h.close) ?? false;
  // Times blocked off in Radius. Missing from responses of before they were read.
  const blocked = (date: string, time: string) =>
    (demand.closures ?? []).some((c) => c.date === date && (c.start === null || (time >= c.start && time < c.end!)));

  return demand.days.map((day) => ({
    date: day.date,
    blocks: day.blocks.map((base): BlockCell => {
      const current = live?.date === day.date;
      const snapshot = current && base.time === liveStart ? live?.time : undefined;
      const history = current ? liveBlocks.get(base.time) : mode === "scheduled" || mode === "actual" ? base[mode] : undefined;
      const block = history ? { ...history, staff: base.staff, expected: null } : base;
      const open = isOpen(day.date, block.time);
      let booked = block.unknownLevel;
      for (const c of Object.values(block.students)) booked += c.inCenter + c.online;
      const e = expected ? block.expected : null;
      const needed = Math.ceil((e ? e.instructorsInCenter + e.marginInCenter : block.instructorsInCenter) - 1e-9);

      let staff: BlockCell["staff"] = null;
      let gaps: string[] = [];
      let mildOnly = false;
      if (source === "sling") {
        staff = demand.centerLocationMapped ? block.staff : null;
      } else if (draft) {
        const c = coverage.get(`${day.date}|${block.time}`);
        staff = c ? { onSite: c.onSite, supervisors: c.supervisors, remote: c.remote } : { onSite: 0, supervisors: 0, remote: 0 };
        gaps = history ? [] : c?.gaps ?? [];
        const mildShort = c?.mildInCenter ?? 0;
        mildOnly = !history && !!c && mildShort >= 0.01 && c.shortInCenter - mildShort < 0.01;
      }
      const presenceShort = open && staff !== null && (staff.onSite < demand.minStaffOnSite || staff.supervisors < demand.minSupervisorsOnSite);
      const short = staff !== null && (staff.onSite < needed || presenceShort);
      const mild = short && mildOnly && !presenceShort;
      const students = e ? e.students : booked;
      const detail = [
        `${formatDate(day.date)} ${formatTime(snapshot ?? block.time)}${open ? "" : blocked(day.date, block.time) ? " (closed: blocked off in Radius)" : " (closed)"}`,
        ...Object.entries(block.students).map(
          ([id, c]) => `${snapshot ? "Checked in" : current ? "Attendance and bookings" : mode === "actual" ? "Attended" : mode === "scheduled" ? "Scheduled" : "Booked"} ${levelName.get(id) ?? id}: ${c.inCenter} in center${c.online ? `, ${c.online} online` : ""}`,
        ),
        block.unknownLevel ? `Unknown grade: ${block.unknownLevel}` : "",
        block.expected
          ? `Expected: ${block.expected.students.toFixed(1)} students (${block.expected.unbooked.toFixed(1)} unbooked), ${block.expected.instructorsInCenter.toFixed(2)} instructors in center`
          : "",
        e && e.marginInCenter + e.marginOnline > 0.005
          ? `For arrival times: ${e.marginInCenter.toFixed(2)} instructors more in center${e.marginOnline > 0.005 ? `, ${e.marginOnline.toFixed(2)} online` : ""}`
          : "",
        `Instructors needed: ${needed} at the center${block.instructorsOnline ? `, ${block.instructorsOnline.toFixed(2)} online` : ""}`,
        staff
          ? `${source === "sling" ? "On Sling" : "In the draft"}: ${staff.onSite} at the center (${staff.supervisors} supervisors)${staff.remote ? `, ${staff.remote} remote` : ""}`
          : "",
        ...gaps,
      ]
        .filter(Boolean)
        .join("\n");
      return {
        time: block.time,
        open,
        students,
        unbooked: e ? e.unbooked : 0,
        needed,
        staff,
        short,
        mild,
        detail,
        empty: !snapshot && students < 0.05 && !staff?.onSite && !staff?.remote,
      };
    }),
  }));
}

/** Predicted visits to show for a day: all, or the most likely, as many as the day's expected number of them. */
export function predictedShown(visits: PredictedVisit[], date: string, mode: "likely" | "all" | "none"): PredictedVisit[] {
  if (mode === "none") return [];
  const day = visits.filter((v) => v.date === date).sort((a, b) => b.chance - a.chance);
  if (mode === "all") return day;
  return day.slice(0, Math.round(day.reduce((s, v) => s + v.chance, 0)));
}
