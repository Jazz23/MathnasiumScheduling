import { formatDate, formatTime, type Draft, type EventKind } from "./api";
import { shiftTime, type BlockCell, type ShiftSource, type ShownShift, type ShownTimeOff } from "./scheduleModel";

/** One 15-minute block per row and a day per column: students, instructors needed and people at the center. */
export function CoverageWeek({
  days,
  source,
  expected,
  onDay,
}: {
  days: { date: string; blocks: BlockCell[] }[];
  source: ShiftSource;
  expected: boolean;
  onDay: (date: string) => void;
}) {
  const times = days[0]?.blocks.map((b) => b.time) ?? [];
  const staffKnown = days.some((d) => d.blocks.some((b) => b.staff));
  return (
    <>
      <div className="legend radius-note">
        Each cell: <b>students</b> {expected ? "expected, with the predicted unbooked ones in brackets" : "booked"} ·{" "}
        <b>instructors needed</b>
        {staffKnown && (
          <>
            {" "}
            · <b>people at the center</b> {source === "sling" ? "on Sling" : "in the draft"}
          </>
        )}
        . Red: fewer people than instructors needed, or below the people or supervisor minimum while open. Amber (drafts):
        short only of Radius' ratio, within the Center's most students per instructor. Grey: closed. Click
        a day for its day view; hover a cell for details.
      </div>
      <div className="grid-scroll">
        <table className="demand-grid">
          <thead>
            <tr>
              <th />
              {days.map((d) => (
                <th key={d.date}>
                  <button type="button" className="link-button" onClick={() => onDay(d.date)}>
                    {formatDate(d.date)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {times.map((time, row) => (
              <tr key={time}>
                <th>{time.endsWith(":00") ? formatTime(time) : ""}</th>
                {days.map((d) => {
                  const b = d.blocks[row]!;
                  return (
                    <td key={d.date} className={`${b.open ? "" : "closed"} ${b.short ? (b.mild ? "short mild" : "short") : ""}`} title={b.detail}>
                      {!b.empty && (
                        <>
                          <b>{expected ? b.students.toFixed(1) : b.students}</b>
                          {expected && b.unbooked >= 0.05 && <small> (+{b.unbooked.toFixed(1)})</small>}
                          <span> · {b.needed}</span>
                          {b.staff && <span> · {b.staff.onSite}</span>}
                          {b.staff && b.staff.remote > 0 && <small> +{b.staff.remote} remote</small>}
                        </>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** A shift's label in the grids: ✓ when published in Sling, 🔒 locked, ↻ recurring, then the time and place. */
export function ShiftLabel({ s, source }: { s: ShownShift; source: ShiftSource }) {
  return (
    <>
      {source === "draft" && s.published && (
        <span className="sling-check" title="Published in Sling as it is">
          ✓{" "}
        </span>
      )}
      {source === "draft" && s.fromSling && <span className="sling-tag">Sling</span>}
      {source === "draft" && s.fromSling && " "}
      {s.draft?.locked && "🔒 "}
      {s.draft?.recurringId && <span title="Recurring shift (Roster tab)">↻ </span>}
      <span className="shift-time">
        {shiftTime(s)} {s.place}
      </span>
      {s.notes.length > 0 && <span className="radius-note"> · {s.notes.join("; ")}</span>}
    </>
  );
}

/** A row per person, a column per day, with their time off and shifts. Draft shifts open the editor; + adds one. */
export function ShiftsWeek({
  dates,
  people,
  shifts,
  timeOff,
  source,
  canAdd,
  busy,
  selectedId,
  onEdit,
  onAdd,
}: {
  dates: string[];
  people: { slingUserId: number; name: string }[];
  shifts: ShownShift[];
  timeOff: ShownTimeOff[];
  source: ShiftSource;
  canAdd: boolean;
  busy: boolean;
  selectedId: string | null;
  onEdit: (s: ShownShift) => void;
  onAdd: (slingUserId: number, date: string) => void;
}) {
  if (people.length === 0) return <p className="radius-note">No shifts or time off this week.</p>;
  return (
    <div className="grid-scroll">
      <table className="demand-grid draft-grid">
        <thead>
          <tr>
            <th />
            {dates.map((d) => (
              <th key={d}>{formatDate(d)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {people.map((p) => (
            <tr key={p.slingUserId}>
              <th>{p.name}</th>
              {dates.map((d) => (
                <td key={d}>
                  {timeOff
                    .filter((t) => t.slingUserId === p.slingUserId && t.date === d)
                    .map((t) => (
                      <div key={t.key} className={`time-off ${t.approved ? "" : "requested"}`} title={t.title}>
                        {t.label}
                      </div>
                    ))}
                  {shifts
                    .filter((s) => s.slingUserId === p.slingUserId && s.date === d)
                    .map((s) =>
                      s.draft ? (
                        <button
                          key={s.key}
                          type="button"
                          className={`shift ${s.warn ? "warn" : ""} ${selectedId === s.key ? "selected" : ""}`}
                          title={s.title || undefined}
                          onClick={() => onEdit(s)}
                          disabled={busy}
                        >
                          <ShiftLabel s={s} source={source} />
                        </button>
                      ) : (
                        <div
                          key={s.key}
                          className={`shift existing ${source === "sling" ? "sling-view" : ""} ${s.crossed ? "ignored" : ""} ${s.unpublished ? "unpublished" : ""}`}
                          title={s.title}
                        >
                          <ShiftLabel s={s} source={source} />
                        </div>
                      ),
                    )}
                  {canAdd && (
                    <button type="button" className="link-button" onClick={() => onAdd(p.slingUserId, d)} disabled={busy} aria-label="Add a shift">
                      +
                    </button>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const hours = (n: number) => `${+n.toFixed(2)} h`;

/** The draft's assessments and conferences, private sessions, school programs and each person's hours. */
export function DraftDetails({
  draft,
  onEventKind,
  busy,
}: {
  draft: Draft;
  onEventKind: (uid: string, date: string, kind: EventKind) => void;
  busy: boolean;
}) {
  const privates = draft.privates ?? [];
  const events = draft.events ?? [];
  return (
    <>
      {events.length > 0 && (
        <>
          <h3>Assessments and conferences</h3>
          <p className="radius-note">
            From the assessment calendar. Each assessment and conference takes one person, with 15 minutes free before and after; other events
            aren't staffed. If the app got the kind wrong, change it here: it's remembered, and the draft is checked again with its shifts as they
            are.
          </p>
          <ul className="plain-list">
            {events.map((ev) => (
              <li key={`${ev.uid}#${ev.date}`} className={ev.staff || ev.kind === "other" ? undefined : "warn"}>
                {formatDate(ev.date)} {formatTime(ev.start)}–{formatTime(ev.end)} {ev.title}{" "}
                <select
                  value={ev.kind}
                  onChange={(e) => onEventKind(ev.uid, ev.date, e.target.value as EventKind)}
                  disabled={busy}
                  aria-label="Kind"
                >
                  <option value="assessment">Assessment{ev.detectedKind === "assessment" ? "" : " (changed)"}</option>
                  <option value="conference">Conference{ev.detectedKind === "conference" ? "" : " (changed)"}</option>
                  <option value="other">Other, not staffed{ev.detectedKind === "other" ? "" : " (changed)"}</option>
                </select>
                :{" "}
                {ev.kind === "other"
                  ? "not staffed."
                  : ev.staff
                    ? `${ev.staff}, ${formatTime(ev.busyStart)}–${formatTime(ev.busyEnd)}.`
                    : "nobody available to run it."}
              </li>
            ))}
          </ul>
        </>
      )}

      {privates.length > 0 && (
        <>
          <h3>Private sessions</h3>
          <ul className="plain-list">
            {privates.map((p, i) => (
              <li key={i} className={p.instructor ? undefined : "warn"}>
                {formatDate(p.date)} {formatTime(p.start)}–{formatTime(p.end)} {p.student ?? "A student"} ({p.level}
                {p.online ? ", online" : ""}
                {p.chance < 1 ? `, ${Math.round(p.chance * 100)}% likely` : ""}):{" "}
                {p.instructor ? `${p.instructor}, teaching only them.` : "nobody available to teach it alone."}
              </li>
            ))}
          </ul>
        </>
      )}

      {draft.programs.length > 0 && (
        <>
          <h3>School programs</h3>
          <ul className="plain-list">
            {draft.programs.map((p, i) => (
              <li key={i} className={p.short > 0 ? "warn" : undefined}>
                {formatDate(p.date)} {formatTime(p.start)}–{formatTime(p.end)} {p.name}: {p.needed} needed.{" "}
                {p.existing > 0 && `${p.existing} already in Sling. `}
                {p.drafted.length > 0 && `Drafted: ${p.drafted.join(", ")}. `}
                {p.short > 0 && `${p.short} short.`}
              </li>
            ))}
          </ul>
        </>
      )}

      <h3>Hours</h3>
      <div className="grid-scroll">
        <table className="demand-grid">
          <thead>
            <tr>
              <th />
              <th>Draft</th>
              <th>Already in Sling</th>
              <th>Min / preferred / max</th>
              <th title="Total hours, with hours given up to time off, as a share of the hours balancing aimed at: preferred (or maximum) hours, capped at what they could work this week. People with neither get an even split of hours with each other.">
                Share of target
              </th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {draft.employees.map((e) => (
              <tr key={e.slingUserId}>
                <th>{e.name}</th>
                <td>{hours(e.draftedHours)}</td>
                <td>{hours(e.existingHours)}</td>
                <td>
                  {e.minHours ?? "–"} / {e.preferredHours ?? "–"} / {e.maxHours ?? "–"}
                </td>
                <td>
                  {e.targetHours != null
                    ? `${Math.round(((e.draftedHours + e.existingHours + (e.timeOffHours ?? 0)) / e.targetHours) * 100)}% of ${hours(e.targetHours)}`
                    : e.evenSplit
                      ? "Even split"
                      : "–"}
                </td>
                <td className={e.notes.length ? "warn" : undefined}>{e.notes.join("; ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
