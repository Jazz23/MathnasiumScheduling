import type { MouseEvent } from "react";
import { formatDate, formatTime, gradeLabel, percent, type DemandAppointment, type EventStaffing, type PredictedVisit } from "./api";
import { endLabel, shiftTime, type BlockCell, type ShiftSource, type ShownShift, type ShownTimeOff } from "./scheduleModel";

const BLOCK_PX = 30; // one 15-minute block
const DEMAND_STATUSES = new Set(["Scheduled", "Attended", "Drop-In"]);

const minutes = (t: string) => {
  const [h, m] = t.split(":").map(Number) as [number, number];
  return h * 60 + m;
};
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

interface StudentRow {
  studentId: number;
  label: string;
  first: number;
  booked: DemandAppointment[];
  predicted: PredictedVisit[];
}

// One day on a timeline: the day's blocks (students, instructors needed,
// people at the center), then everyone's shifts and time off, the draft's assessments and
// conferences, then the students, booked and predicted, on the same time axis.
export function DayChart({
  date,
  window,
  blocks,
  shifts,
  timeOff,
  names,
  source,
  expected,
  appointments,
  predicted,
  predictedNote,
  events,
  canAdd,
  busy,
  onEditShift,
  onAddShift,
  onCorrect,
}: {
  date: string;
  window: { from: string; to: string };
  blocks: BlockCell[];
  shifts: ShownShift[];
  /** Time off that day, shown on each person's row. */
  timeOff: ShownTimeOff[];
  /** Names of people, for those with time off but no shift that day. */
  names: { slingUserId: number; name: string }[];
  source: ShiftSource;
  expected: boolean;
  appointments: DemandAppointment[];
  predicted: PredictedVisit[];
  predictedNote: string;
  /** The draft's assessments and conferences that day (none on Sling's schedule). */
  events: EventStaffing[];
  canAdd: boolean;
  busy: boolean;
  onEditShift: (s: ShownShift) => void;
  onAddShift: (slingUserId: number | null, start: string) => void;
  onCorrect: (studentId: number) => void;
}) {
  // The axis: the week's window, widened to the day's shifts, on whole hours.
  let from = minutes(window.from);
  let to = minutes(window.to);
  for (const ev of events) {
    from = Math.min(from, minutes(ev.busyStart));
    to = Math.max(to, minutes(ev.busyEnd));
  }
  for (const s of shifts) {
    from = Math.min(from, minutes(s.start));
    to = Math.max(to, s.end === "24:00" ? 24 * 60 : minutes(s.end));
  }
  from = Math.floor(from / 60) * 60;
  to = Math.max(from + 60, Math.ceil(to / 60) * 60);
  const span = to - from;
  const width = (span / 15) * BLOCK_PX;
  const x = (t: number) => `${((Math.max(from, Math.min(to, t)) - from) / span) * 100}%`;
  const place = (start: string, end: number) => ({ left: x(minutes(start)), width: `calc(${x(end)} - ${x(minutes(start))})` });
  const hours = Array.from({ length: span / 60 + 1 }, (_, i) => from + i * 60);

  // Instructors: a row per person, by their first shift, then those with only time off.
  const people = new Map<number, { name: string; shifts: ShownShift[]; timeOff: ShownTimeOff[] }>();
  for (const s of [...shifts].sort((a, b) => a.start.localeCompare(b.start))) {
    const p = people.get(s.slingUserId) ?? { name: s.name, shifts: [], timeOff: [] };
    p.shifts.push(s);
    people.set(s.slingUserId, p);
  }
  for (const t of timeOff) {
    const p = people.get(t.slingUserId) ?? {
      name: names.find((n) => n.slingUserId === t.slingUserId)?.name ?? `Sling user ${t.slingUserId}`,
      shifts: [],
      timeOff: [],
    };
    p.timeOff.push(t);
    people.set(t.slingUserId, p);
  }
  const working = [...people.values()].filter((p) => p.shifts.length > 0).length;

  // Students: a row per student, booked and predicted, by when they first come.
  const students = new Map<number, StudentRow>();
  const row = (v: { studentId: number; name: string | null; grade: number | null; start: string }) => {
    const r = students.get(v.studentId) ?? {
      studentId: v.studentId,
      label: `${v.name ?? `Student ${v.studentId}`}${v.grade !== null ? ` (${gradeLabel(v.grade)})` : ""}`,
      first: minutes(v.start),
      booked: [],
      predicted: [],
    };
    r.first = Math.min(r.first, minutes(v.start));
    students.set(v.studentId, r);
    return r;
  };
  for (const a of appointments) row(a).booked.push(a);
  for (const p of predicted) row(p).predicted.push(p);
  const studentRows = [...students.values()].sort((a, b) => a.first - b.first || a.label.localeCompare(b.label));
  const bookedCount = appointments.filter((a) => !a.ignored && DEMAND_STATUSES.has(a.status)).length;

  const blockRow = (label: string, value: (b: BlockCell) => string, title: string) => (
    <div className="day-row">
      <div className="day-label" title={title}>
        {label}
      </div>
      <div className="day-track day-blocks">
        {blocks.map((b) => (
          <div
            key={b.time}
            className={`day-block ${b.open ? "" : "closed"} ${b.short ? (b.mild ? "short mild" : "short") : ""}`}
            style={place(b.time, minutes(b.time) + 15)}
            title={b.detail}
          >
            {b.empty ? "" : value(b)}
          </div>
        ))}
      </div>
    </div>
  );

  const addAt = (e: MouseEvent<HTMLDivElement>, slingUserId: number) => {
    if (!canAdd || busy || e.target !== e.currentTarget) return;
    const box = e.currentTarget.getBoundingClientRect();
    const t = from + Math.round((((e.clientX - box.left) / box.width) * span) / 15) * 15;
    onAddShift(slingUserId, clock(Math.min(t, 24 * 60 - 180)));
  };

  return (
    <div className="day-chart">
      <div className="legend radius-note day-legend">
        <span>
          <i className="swatch kind-center" /> Center
        </span>
        <span>
          <i className="swatch kind-remote" /> Remote
        </span>
        <span>
          <i className="swatch kind-program" /> School program
        </span>
        {source === "draft" && (
          <>
            <span>
              <i className="swatch kind-center from-sling" /> Made in Sling
            </span>
            <span>✓ Published in Sling as it is</span>
          </>
        )}
        <span>
          <i className="swatch booked" /> Booked
        </span>
        <span>
          <i className="swatch booked online" /> Booked, online
        </span>
        <span>
          <i className="swatch predicted" /> Predicted without a booking
        </span>
        {timeOff.length > 0 && (
          <span>
            <i className="swatch time-off" /> Time off (dashed: requested, not approved)
          </span>
        )}
        {events.length > 0 && (
          <span>
            <i className="swatch event" /> Assessment or conference (shaded: 15 minutes before and after)
          </span>
        )}
      </div>
      <p className="radius-note">
        {formatDate(date)}: {bookedCount} booked {bookedCount === 1 ? "student" : "students"}
        {predictedNote && `, ${predictedNote}`}. {working} {working === 1 ? "person" : "people"} on{" "}
        {source === "sling" ? "Sling's schedule" : "the draft"}.
        {canAdd && " Click a shift to change it, or an empty spot in someone's row to add one there."}
        {" "}Click a predicted student to correct their prediction.
      </p>
      <div className="grid-scroll">
        <div className="day-rows" style={{ minWidth: `calc(var(--day-label) + ${width}px)` }}>
          <div className="day-lines" aria-hidden>
            {hours.map((h) => (
              <i key={h} style={{ left: x(h) }} />
            ))}
          </div>
          <div className="day-row day-axis">
            <div className="day-label" />
            <div className="day-track">
              {hours.slice(0, -1).map((h) => (
                <span key={h} style={{ left: x(h) }}>
                  {formatTime(clock(h))}
                </span>
              ))}
            </div>
          </div>

          <div className="day-section">At the center</div>
          {blockRow(
            expected ? "Students expected" : "Students booked",
            (b) => (expected ? b.students.toFixed(1) : String(b.students)),
            expected ? "Booked students by the chance they come, plus predicted unbooked ones" : "Booked students",
          )}
          {blockRow("Instructors needed", (b) => String(b.needed), "At Radius' student-to-instructor ratios")}
          {blocks.some((b) => b.staff) &&
            blockRow(
              source === "sling" ? "People on Sling" : "People in draft",
              (b) => (b.staff ? String(b.staff.onSite) : ""),
              "People on a shift at the center. Red: fewer than needed, or below the minimums while open.",
            )}

          <div className="day-section">
            Instructors
            {canAdd && (
              <button type="button" className="link-button" onClick={() => onAddShift(null, "15:00")} disabled={busy}>
                + Add a shift
              </button>
            )}
          </div>
          {people.size === 0 && <div className="day-empty radius-note">No shifts or time off this day.</div>}
          {[...people].map(([id, p]) => (
            <div key={id} className="day-row">
              <div className="day-label">{p.name}</div>
              <div className={`day-track ${canAdd ? "addable" : ""}`} onClick={(e) => addAt(e, id)}>
                {/* Time off sits under the shifts, so a shift during it still shows. */}
                {p.timeOff.map((t) => (
                  <div
                    key={t.key}
                    className={`bar time-off ${t.approved ? "" : "requested"}`}
                    style={place(t.start, t.end === "24:00" ? 24 * 60 : minutes(t.end))}
                    title={t.title}
                  >
                    {t.label}
                  </div>
                ))}
                {p.shifts.map((s) => {
                  const end = s.end === "24:00" ? 24 * 60 : minutes(s.end);
                  const cls = `bar kind-${s.kind} ${s.fromSling ? "from-sling" : ""} ${s.crossed ? "crossed" : ""} ${s.unpublished ? "unpublished" : ""} ${s.warn ? "warn" : ""}`;
                  const text = (
                    <>
                      {source === "draft" && s.published && "✓ "}
                      {s.draft?.locked && "🔒 "}
                      {s.draft?.recurringId && "↻ "}
                      {shiftTime(s)} {s.place}
                      {s.notes.length > 0 && ` · ${s.notes.join("; ")}`}
                    </>
                  );
                  const title = `${s.name}, ${formatTime(s.start)}–${endLabel(s.end)} ${s.place}${s.title ? `\n${s.title}` : ""}`;
                  return s.draft ? (
                    <button key={s.key} type="button" className={cls} style={place(s.start, end)} title={title} onClick={() => onEditShift(s)} disabled={busy}>
                      {text}
                    </button>
                  ) : (
                    <div key={s.key} className={cls} style={place(s.start, end)} title={title}>
                      {text}
                    </div>
                  );
                })}
                {/* Break marks sit on the track, at the break's time. */}
                {p.shifts.map(
                  (s) =>
                    s.draft?.breakStart && (
                      <i key={`break-${s.key}`} className="break-mark" style={{ left: x(minutes(s.draft.breakStart)) }} title={`Break ${formatTime(s.draft.breakStart)}`} />
                    ),
                )}
              </div>
            </div>
          ))}

          {events.length > 0 && <div className="day-section">Assessments and conferences</div>}
          {events.map((ev) => (
            <div key={`${ev.uid}#${ev.date}`} className="day-row">
              <div className="day-label" title={ev.title}>
                {ev.title}
              </div>
              <div className="day-track">
                <div
                  className="bar event-buffer"
                  style={place(ev.busyStart, minutes(ev.busyEnd))}
                  title={`With 15 minutes before and after: ${formatTime(ev.busyStart)}–${formatTime(ev.busyEnd)}`}
                />
                <div
                  className={`bar event ${ev.staff ? "" : "short"}`}
                  style={place(ev.start, minutes(ev.end))}
                  title={`${ev.title} (${ev.kind}), ${formatTime(ev.start)}–${formatTime(ev.end)}: ${ev.staff ?? "nobody available to run it"}`}
                >
                  {ev.staff ?? "Nobody"}
                </div>
              </div>
            </div>
          ))}

          <div className="day-section">Students</div>
          {studentRows.length === 0 && <div className="day-empty radius-note">No students booked or predicted.</div>}
          {studentRows.map((r) => (
            <div key={r.studentId} className="day-row">
              <div className="day-label" title={r.label}>
                {r.label}
              </div>
              <div className="day-track">
                {r.booked.map((a, i) => {
                  const counted = !a.ignored && DEMAND_STATUSES.has(a.status);
                  return (
                    <div
                      key={`b${i}`}
                      className={`bar booked ${a.online ? "online" : ""} ${counted ? "" : "not-counted"}`}
                      style={place(a.start, minutes(a.start) + a.minutes)}
                      title={[
                        `${r.label}: ${a.status}, ${formatTime(a.start)}, ${a.minutes} min${a.online ? ", online" : ""}`,
                        a.leftover
                          ? a.ignored
                            ? "The student isn't active in Radius and you marked them to ignore, so this isn't counted."
                            : "The student isn't active in Radius: maybe left over from an ended enrollment. Still counted until you ignore it in the appointments list."
                          : "",
                        a.chance !== null && a.chance < 1 ? `${percent(a.chance)} chance they come, by their no-shows and cancellations.` : "",
                      ]
                        .filter(Boolean)
                        .join("\n")}
                    >
                      {a.leftover && <span className="leftover-mark">!</span>}
                      {a.status}
                      {a.online && ", online"}
                      {a.chance !== null && a.chance < 1 && ` · ${percent(a.chance)}`}
                    </div>
                  );
                })}
                {r.predicted.map((p, i) => (
                  <button
                    key={`p${i}`}
                    type="button"
                    className={`bar predicted ${p.online ? "online" : ""}`}
                    style={{ ...place(p.start, minutes(p.start) + p.minutes), opacity: 0.55 + 0.45 * p.chance }}
                    title={`${r.label}: predicted without a booking, ${formatTime(p.start)}, ${p.minutes} min${p.online ? ", online" : ""}.\n${percent(p.chance)} chance: ${p.basis}.\nClick to correct.`}
                    onClick={() => onCorrect(p.studentId)}
                  >
                    Predicted {percent(p.chance)}
                    {p.online && ", online"}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
