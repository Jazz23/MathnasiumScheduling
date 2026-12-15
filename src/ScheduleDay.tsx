import { useRef, type MouseEvent } from "react";
import { formatDate, formatTime, gradeLabel, percent, type ActualVisit, type DemandAppointment, type EventStaffing, type PredictedVisit } from "./api";
import { endLabel, shiftTime, type BlockCell, type ShiftSource, type ShownShift, type ShownTimeOff } from "./scheduleModel";

const BLOCK_PX = 30; // one 15-minute block
const DEMAND_STATUSES = new Set(["Scheduled", "Attended", "Drop-In"]);

const minutes = (t: string) => {
  const [h, m] = t.split(":").map(Number) as [number, number];
  return h * 60 + m;
};
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

type StudentVisit = DemandAppointment | PredictedVisit | ActualVisit;

function sessionGroup(v: StudentVisit) {
  if ("private" in v && v.private) return "private";
  if ("sessionType" in v && v.sessionType) {
    const type = v.sessionType.toLowerCase().replace(/[ _-]/g, "");
    if (type === "highschool") return "high-school";
    if (type === "greatfoundations") return "foundations";
    if (type === "standard") return "standard";
  }
  // Predictions and some membership names have no Radius session category.
  if (v.grade !== null && v.grade <= 0) return "foundations";
  return v.grade !== null && v.grade >= 9 ? "high-school" : "standard";
}

function studentLabel(v: StudentVisit) {
  return `${v.name ?? `Student ${v.studentId}`}${v.grade !== null ? ` (${gradeLabel(v.grade)})` : ""}`;
}

// In arrival order, reuse the first free seat. An exact handoff fits.
function seatRows(visits: StudentVisit[]) {
  const rows: { end: number; visits: StudentVisit[] }[] = [];
  visits.sort((a, b) => a.start.localeCompare(b.start) || studentLabel(a).localeCompare(studentLabel(b)));
  for (const visit of visits) {
    const start = minutes(visit.start);
    let row = rows.find((r) => r.end <= start);
    if (!row) {
      row = { end: start, visits: [] };
      rows.push(row);
    }
    row.visits.push(visit);
    row.end = start + (visit.minutes ?? 1);
  }
  return rows;
}

// predictedShown supplies highest chance first. Stay below every overlapping
// prediction already placed, even if there's a free seat higher up.
function predictionRows(predicted: PredictedVisit[]) {
  const rows: { visits: PredictedVisit[] }[] = [];
  for (const visit of predicted) {
    const start = minutes(visit.start);
    const end = start + visit.minutes;
    let index = rows.length;
    while (index > 0 && !rows[index - 1]!.visits.some((other) => {
      const from = minutes(other.start);
      return from < end && start < from + other.minutes;
    })) index--;
    (rows[index] ??= { visits: [] }).visits.push(visit);
  }
  return rows;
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
  history,
  updatedAt,
  actual,
  now,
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
  history: "scheduled" | "actual" | null;
  actual: ActualVisit[];
  updatedAt?: string;
  now: string | null;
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
  const visits = [...appointments, ...predicted, ...actual];
  // Pack each group separately so a free seat above can't pull a cancellation or prediction up.
  const cancelled = (a: DemandAppointment) => /^(late )?cancel/i.test(a.status);
  const seats = [
    ...seatRows([...appointments.filter((a) => !cancelled(a)), ...actual]),
    ...predictionRows(predicted),
    ...seatRows(appointments.filter(cancelled)),
  ];
  for (const v of visits) {
    from = Math.min(from, minutes(v.start));
    to = Math.max(to, Math.min(1440, minutes(v.start) + (v.minutes ?? 1)));
  }
  const current = now ? minutes(now) : null;
  from = Math.floor(from / 60) * 60;
  to = Math.max(from + 60, Math.ceil(to / 60) * 60);
  const span = to - from;
  const timeline = useRef<HTMLDivElement>(null);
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

  const counted = (a: DemandAppointment) => history === "scheduled" || (!a.ignored && DEMAND_STATUSES.has(a.status));
  const upcoming = actual.filter((v) => v.upcoming).length;
  const count = history === "actual" ? actual.length - upcoming : appointments.filter(counted).length;
  const kind = history === "actual" ? "Attended" : history === "scheduled" ? "Scheduled" : "Booked";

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
      <div className="day-tools">
        {current !== null && current >= from && current < to && (
          <button type="button" className="radius-secondary" onClick={() => {
            timeline.current?.querySelector(".day-now i")?.scrollIntoView({ inline: "center", block: "nearest" });
          }}>Jump to now</button>
        )}
        <details>
          <summary>Timeline key & help</summary>
          <p>
            {canAdd && " Click a shift to change it, or an empty spot in someone's row to add one there."}
            {!history && " Click a predicted student to correct their prediction."}
          </p>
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
            <span><i className="swatch booked foundations" /> Great Foundations</span>
            <span><i className="swatch booked standard" /> Standard</span>
            <span><i className="swatch booked high-school" /> High School</span>
            <span><i className="swatch booked private" /> Private</span>
            <span>
              <i className="swatch booked online" /> {kind}, online
            </span>
            {updatedAt && (
              <span>
                <i className="swatch booked upcoming" /> Upcoming and estimated remaining time
              </span>
            )}
            {!history && (
              <span>
                <i className="swatch predicted" /> Predicted without a booking
              </span>
            )}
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
        </details>
      </div>
      <p className="radius-note">
        {formatDate(date)}: {count} {kind.toLowerCase()} {count === 1 ? "visit" : "visits"}
        {updatedAt && `, ${upcoming} upcoming · Radius as of ${formatTime(updatedAt)}`}
        {!history && predictedNote && `, ${predictedNote}`}. {working} {working === 1 ? "person" : "people"} on{" "}
        {source === "sling" ? "Sling's schedule" : "the draft"}.
        {actual.some((v) => v.minutes === null) && " Dots mark arrivals without a departure. Only the arrival block is counted."}
      </p>
      <div className="grid-scroll" ref={timeline}>
        <div className="day-rows" style={{ minWidth: `calc(var(--day-label) + ${width}px)` }}>
          <div className="day-lines" aria-hidden>
            {hours.map((h) => (
              <i key={h} style={{ left: x(h) }} />
            ))}
          </div>
          {current !== null && current >= from && current < to && (
            <div className="day-lines day-now" aria-label={`Current time ${formatTime(now!)}`}>
              <i style={{ left: x(current) }} />
            </div>
          )}
          <div className="day-row day-axis">
            <div className="day-label">{now && <strong className="day-clock">Now {formatTime(now)}</strong>}</div>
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
            updatedAt ? "Present / scheduled" : history === "actual" ? "Students present" : expected ? "Students expected" : "Students booked",
            (b) => (expected ? b.students.toFixed(1) : String(b.students)),
            expected ? "Booked students by the chance they come, plus predicted unbooked ones" : updatedAt ? "Recorded attendance and upcoming appointments" : `${kind} students`,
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
                      {source === "draft" && (s.published || s.inSling) && "✓ "}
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
          {seats.length === 0 && (
            <div className="day-empty radius-note">
              {updatedAt ? "No attendance or upcoming appointments." : history === "actual" ? "No attendance recorded." : history ? "No students scheduled." : "No students booked or predicted."}
            </div>
          )}
          {seats.map((seat, index) => (
            <div key={index} className="day-row">
              <div className="day-label">Seat {index + 1}</div>
              <div className="day-track">
                {seat.visits.map((v, i) => {
                  const label = studentLabel(v);
                  const end = minutes(v.start) + (v.minutes ?? 1);
                  const style = place(v.start, end);
                  const time = formatTime(v.start) + (v.minutes === null ? " (departure missing)" : `–${endLabel(clock(Math.min(1440, Math.round(end))))}`);
                  const group = sessionGroup(v);
                  const details = `${label}, ${time}${group === "private" ? ", private" : ""}${v.online ? ", online" : ""}`;
                  if ("basis" in v) {
                    return (
                      <button
                        key={i}
                        type="button"
                        className={`bar predicted ${group} ${v.online ? "online" : ""}`}
                        style={style}
                        title={`${details}, predicted without a booking.\n${percent(v.chance)} chance: ${v.basis}.\nClick to correct.`}
                        onClick={() => onCorrect(v.studentId)}
                      >
                        {label} · {percent(v.chance)}
                      </button>
                    );
                  }
                  const booking = "status" in v ? v : null;
                  const planned = "upcoming" in v && v.upcoming;
                  const active = "inProgress" in v && v.inProgress;
                  const remaining = active && current !== null && end > current
                    ? Math.min(100, 100 * (end - current) / (end - minutes(v.start)))
                    : 0;
                  const chance = !history && booking?.chance != null && booking.chance < 1 ? percent(booking.chance) : null;
                  const title = [
                    details,
                    booking?.status ?? (planned ? "Scheduled" : active ? "Checked in. Estimated end based on session length from arrival." : "Radius attendance"),
                    booking?.leftover && (booking.ignored
                      ? "Inactive in Radius and marked to ignore."
                      : "Inactive in Radius. Counted until ignored in the appointments list."),
                    chance && `${chance} chance they come, by their no-shows and cancellations.`,
                  ].filter(Boolean).join("\n");
                  return (
                    <div
                      key={i}
                      className={`bar booked ${group} ${planned ? "upcoming" : ""} ${v.online ? "online" : ""} ${booking && !counted(booking) ? "not-counted" : ""} ${v.minutes === null ? "arrival-only" : ""}`}
                      style={style}
                      title={title}
                      aria-label={title}
                    >
                      {remaining > 0 && <span className="planned-tail" style={{ width: `${remaining}%` }} />}
                      {booking?.leftover && <span className="leftover-mark">!</span>}
                      <span className="visit-name">{label}</span>
                      {chance && ` · ${chance}`}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
