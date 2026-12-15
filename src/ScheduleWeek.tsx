import { Disclosure } from "./Disclosure";
import { useRef, useState } from "react";
import { localToday, formatDate, formatTime, type Draft, type EventKind } from "./api";
import { shiftTime, type BlockCell, type DayClosure, type ShiftSource, type ShownShift, type ShownTimeOff } from "./scheduleModel";

/** One 15-minute block per row and a day per column: students, instructors needed and people at the center. */
export function CoverageWeek({
  days,
  source,
  expected,
  closures,
  onDay,
}: {
  days: { date: string; blocks: BlockCell[] }[];
  source: ShiftSource;
  expected: boolean;
  /** Days the center is closed all or part of. */
  closures: Map<string, DayClosure>;
  onDay: (date: string) => void;
}) {
  const [onlyShort, setOnlyShort] = useState(false);
  const detail = useRef<HTMLDialogElement>(null);
  const [description, setDescription] = useState("");
  const times = days[0]?.blocks.map((b) => b.time) ?? [];
  const staffKnown = days.some((d) => d.blocks.some((b) => b.staff));
  return (
    <>
      <div className="toolbar coverage-key">
        <span className="radius-note">
          {staffKnown ? `On site (${source === "sling" ? "Sling" : "draft"}) / instructors needed` : "Instructors needed"}
          {" · "}{expected ? "Expected students (+ unbooked portion)" : "Booked students"} in muted text
        </span>
        {staffKnown && <label className="check"><input type="checkbox" checked={onlyShort}
          onChange={(e) => setOnlyShort(e.target.checked)} />Shortages only</label>}
      </div>
      <details className="guide"><summary>How to read coverage</summary>
        <p className="radius-note">Red for staff or supervisor shortages · Amber for Radius ratio gaps within the center limit · Grey for closed.
        Select a block for details or a date for Day view.</p>
      </details>
      <dialog className="shift-dialog block-detail" ref={detail} aria-label="Coverage details"
        onClick={(e) => { if (e.target === e.currentTarget) detail.current?.close(); }}>
        <p>{description}</p>
        <button type="button" className="radius-secondary" onClick={() => detail.current?.close()}>Close</button>
      </dialog>
      {onlyShort && staffKnown && !days.some((d) => d.blocks.some((b) => b.short)) && <p>No shortages this week.</p>}
      <div className="grid-scroll schedule-grid">
        <table className="demand-grid coverage-table">
          <thead>
            <tr>
              <th />
              {days.map((d) => (
                <th key={d.date} className={closures.get(d.date)?.allDay ? "closed-day" : undefined}>
                  <button type="button" className="link-button" onClick={() => onDay(d.date)}>
                    {formatDate(d.date)}
                  </button>
                  <ClosedTag closure={closures.get(d.date)} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {times.map((time, row) => onlyShort && staffKnown && !days.some((d) => d.blocks[row]?.short) ? null : (
              <tr key={time}>
                <th>{formatTime(time)}</th>
                {days.map((d) => {
                  const b = d.blocks[row]!;
                  return (
                    <td key={d.date} className={`${b.open ? "" : "closed"} ${b.short ? (b.mild ? "short mild" : "short") : ""}`} title={b.detail}>
                      {(!b.empty || b.short) && (
                        <button type="button" className="coverage-cell"
                          aria-label={b.detail}
                          onClick={() => {
                            setDescription(b.detail);
                            detail.current?.showModal();
                          }}>
                          <strong>{b.short && "! "}{b.staff && `${b.staff.onSite}/`}{b.needed}</strong>
                          {b.staff && b.staff.remote > 0 && <small> +{b.staff.remote} remote</small>}
                          <span>{expected ? b.students.toFixed(1) : b.students}
                            {expected && b.unbooked >= 0.05 && ` (+${b.unbooked.toFixed(1)})`}
                          </span>
                        </button>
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

/** Under a date in the week grids: when the center is closed that day. */
function ClosedTag({ closure }: { closure: DayClosure | undefined }) {
  return closure ? <small className="closed-tag" title={closure.title}>{closure.label}</small> : null;
}

/** A shift's label in the grids: ✓ when published in Sling, 🔒 locked, ↻ recurring, then the time and place. */
export function ShiftLabel({ s, source }: { s: ShownShift; source: ShiftSource }) {
  // Keep both AM/PM markers when a shift crosses noon or midnight.
  const time = shiftTime(s).replace(/ (AM|PM)–(?=.* \1$)/, "–");
  return (
    <>
      {source === "draft" && (s.published || s.inSling) && (
        <span className="sling-check" title={s.published ? "Published in Sling as it is" : "In Sling as it is, not published yet"}>
          ✓{" "}
        </span>
      )}
      {source === "draft" && s.fromSling && <span className="sling-tag">Sling</span>}
      {source === "draft" && s.fromSling && " "}
      {s.draft?.locked && "🔒 "}
      {s.draft?.recurringId && <span title="Recurring shift (Roster tab)">↻ </span>}
      <span className="shift-time">
        <strong>{time}</strong> <span className="shift-place">{s.place}</span>
      </span>
      {s.notes.length > 0 && <span className="radius-note"> · {s.notes.join("; ")}</span>}
    </>
  );
}

/** A row per person, a column per day, with their time off and shifts. Draft shifts open the editor; + adds one. */
export function ShiftsWeek({
  dates,
  employees,
  people,
  shifts,
  timeOff,
  source,
  canAdd,
  busy,
  selectedId,
  closures,
  onEdit,
  onAdd,
}: {
  dates: string[];
  employees: Draft["employees"] | undefined;
  people: { slingUserId: number; name: string }[];
  shifts: ShownShift[];
  timeOff: ShownTimeOff[];
  source: ShiftSource;
  canAdd: boolean;
  busy: boolean;
  selectedId: string | null;
  /** Days the center is closed all or part of. */
  closures: Map<string, DayClosure>;
  onEdit: (s: ShownShift) => void;
  onAdd: (slingUserId: number, date: string) => void;
}) {
  const weeklyHours = new Map(employees?.map((e) => [e.slingUserId, hours(e.draftedHours + e.existingHours)]));
  if (people.length === 0) return <p className="radius-note">No shifts or time off this week.</p>;
  return (
    <div className="grid-scroll schedule-grid">
      <table className="demand-grid draft-grid">
        <thead>
          <tr>
            <th>Team</th>
            {dates.map((d) => (
              <th key={d} aria-current={d === localToday() ? "date" : undefined} className={closures.get(d)?.allDay ? "closed-day" : undefined}>
                {formatDate(d)}
                <ClosedTag closure={closures.get(d)} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {people.map((p) => (
            <tr key={p.slingUserId}>
              <th scope="row">
                {p.name}
                {weeklyHours.has(p.slingUserId) && <small className="weekly-hours" title="Draft plus existing hours">{weeklyHours.get(p.slingUserId)}</small>}
              </th>
              {dates.map((d) => (
                <td key={d} className={closures.get(d)?.allDay ? "closed-day" : undefined}>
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
                          data-kind={s.kind}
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
                          data-kind={s.kind}
                          className={`shift existing ${source === "sling" ? "sling-view" : ""} ${s.crossed ? "ignored" : ""} ${s.unpublished ? "unpublished" : ""}`}
                          title={s.title}
                        >
                          <ShiftLabel s={s} source={source} />
                        </div>
                      ),
                    )}
                  {canAdd && (
                    <button type="button" className="link-button add-shift" onClick={() => onAdd(p.slingUserId, d)} disabled={busy} aria-label={`Add a shift for ${p.name} on ${formatDate(d)}`}>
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
  const unstaffed = events.filter((e) => e.kind !== "other" && !e.staff).length +
    privates.filter((p) => !p.instructor).length + draft.programs.filter((p) => p.short > 0).length;
  const notes = draft.employees.filter((e) => e.notes.length).length;
  return (
    <>
      <Disclosure id="events" title="Events & programs" hint={<>
        {events.length} events · {privates.length} private sessions · {draft.programs.length} programs
        {unstaffed > 0 && <span className="critical"> · {unstaffed} need staffing</span>}
      </>}>
        {!events.length && !privates.length && !draft.programs.length && <p className="radius-note">No events, private sessions or programs this week.</p>}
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

      </Disclosure>
      <Disclosure id="hours" title="Hours" hint={<>
        {draft.employees.length} team members
        {notes > 0 && <span className="warn"> · {notes} with notes</span>}
      </>}>
        <div className="grid-scroll">
          <table className="demand-grid hours-grid">
            <thead>
              <tr>
                <th>Team</th>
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
      </Disclosure>
    </>
  );
}
