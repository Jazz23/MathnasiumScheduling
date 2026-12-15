import { Disclosure } from "./Disclosure";
import { SectionLinks } from "./SectionLinks";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  addDays,
  api,
  formatDate,
  formatTime,
  gradeLabel,
  localToday,
  percent,
  WEEKDAYS,
  type AccuracyResult,
  type AccuracyWeek,
  type CalibrationBin,
  type HourError,
  type CalendarEffect,
  type OverrideDay,
  type PredictionSettings,
  type PredictionStudent,
  type WeekPrediction,
} from "./api";

// Predicted attendance (feature 5), on the Schedule tab: the students the app
// expects without a booking in the week and why, the director's corrections,
// dates that change attendance, the settings, and how accurate past weeks'
// predictions were. `correct` asks to open a student's correction (from the
// day view); `onChanged` tells the tab the expected demand changed.
export function PredictionPanel({
  start,
  correct,
  onChanged,
}: {
  start: string;
  correct: { studentId: number; at: number } | null;
  onChanged: () => void;
}) {
  const [data, setData] = useState<WeekPrediction | null>(null);
  const [failure, setFailure] = useState<{ start: string; message: string } | null>(null);
  const [reload, setReload] = useState(0);
  const error = failure?.start === start ? failure.message : null;
  const shown = data?.weekStart === start ? data : null;
  const loading = !error && !shown;
  const [editing, setEditing] = useState<PredictionStudent | null>(null);

  useEffect(() => {
    let cancelled = false;
    api<WeekPrediction>(`/api/prediction?start=${start}`).then(
      (d) => !cancelled && setData(d),
      (err: Error) => !cancelled && setFailure({ start, message: err.message }),
    );
    return () => {
      cancelled = true;
    };
  }, [start, reload]);

  // A correction asked for from the day view opens once the week has loaded.
  const [opened, setOpened] = useState<number | null>(null);
  if (correct && shown && opened !== correct.at) {
    setOpened(correct.at);
    const student = shown.students.find((s) => s.studentId === correct.studentId);
    if (student) setEditing(student);
  }
  const editor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (editing) editor.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [editing]);

  const refresh = () => {
    setData(null);
    setReload((n) => n + 1);
    onChanged();
  };

  return (
    <>
      {loading && <p className="radius-note">Reading Radius' history…</p>}
      {error && (
        <p className="radius-error" role="alert">
          {error}
        </p>
      )}
      {shown && (
        <>
          <SectionLinks label="Prediction tools" sections={{
            forecast: "Forecast", corrections: "Corrections", effects: "Calendar",
            parameters: "Settings", accuracy: "Accuracy",
          }} />
          <div ref={editor}>
            {editing && (
              <OverrideEditor
                key={editing.studentId}
                student={editing}
                onClose={() => setEditing(null)}
                onSaved={() => {
                  setEditing(null);
                  refresh();
                }}
              />
            )}
          </div>
          <WeekSummary data={shown} onCorrect={setEditing} />
          <Disclosure id="corrections" title="Your corrections" hint={`${shown.students.filter((s) => s.override).length} students`}>
            <Overrides students={shown.students.filter((s) => s.override)} onEdit={setEditing} />
          </Disclosure>
          <Disclosure id="effects" title="Dates that change attendance" hint={<>
            {shown.effects.length} calendar entries
            {!!shown.lastYear.length && <span className="warn"> · {shown.lastYear.length} upcoming dates were quiet last year</span>}
          </>}>
            <CalendarEffects effects={shown.effects} quietDays={shown.quietDays} lastYear={shown.lastYear} onSaved={refresh} />
          </Disclosure>
          <Disclosure id="parameters" title="Prediction settings" hint={shown.settings.useInDrafts ? "Drafts use expected demand" : "Drafts use booked demand"}>
            <SettingsForm settings={shown.settings} onSaved={refresh} />
          </Disclosure>
        </>
      )}
      <Disclosure id="accuracy" title="Forecast accuracy" hint="Compare past predictions with attendance">
        <Accuracy />
      </Disclosure>
    </>
  );
}

const studentLabel = (s: { name: string | null; studentId: number; grade: number | null }) =>
  `${s.name ?? `Student ${s.studentId}`}${s.grade !== null ? ` (${gradeLabel(s.grade)})` : ""}`;

function WeekSummary({ data, onCorrect }: { data: WeekPrediction; onCorrect: (s: PredictionStudent) => void }) {
  const byId = new Map(data.students.map((s) => [s.studentId, s]));
  const dates = [...new Set(data.unbooked.map((u) => u.date))].sort();
  const unbookedTotal = data.unbooked.reduce((s, u) => s + u.chance, 0);
  return (
    <section className="panel">
      <h2 id="forecast" tabIndex={-1}>Weekly forecast</h2>
      <div className="forecast-totals">
        <span><strong>{data.booked.count}</strong> booked</span>
        <span><strong>{unbookedTotal.toFixed(1)}</strong> expected without a booking</span>
        <span><strong>{(data.booked.expected + unbookedTotal).toFixed(1)}</strong> expected visits</span>
      </div>
      <details className="guide"><summary>How the forecast was calculated</summary>
      <p className="radius-note">
        Learned from visits {formatDate(data.historyStart)} – {formatDate(addDays(data.cutoff, -1))}, recent weeks counting
        more. {data.booked.count} booked appointments
        {data.settings.adjustBooked
          ? `, about ${data.booked.expected.toFixed(1)} expected after no-shows and cancellations (${data.booked.adjusted} adjusted)`
          : ""}
        , plus about {unbookedTotal.toFixed(1)} unbooked visits.
        {!data.sessionsKnown && " Sessions left this month aren't used for this week."}
      </p>
      </details>
      {data.notes.map((n, i) => (
        <p key={i} className="warn">
          {n}
        </p>
      ))}
      {data.unbooked.length === 0 ? (
        <p className="radius-note">No unbooked visits predicted.</p>
      ) : (
        dates.map((date) => {
          const visits = data.unbooked.filter((u) => u.date === date);
          const expected = visits.reduce((sum, visit) => sum + visit.chance, 0);
          return (
            <Disclosure key={date} title={formatDate(date)} hint={`${expected.toFixed(1)} expected without a booking · ${visits.length} ${visits.length === 1 ? "prediction" : "predictions"}`}>
              <div className="grid-scroll">
                <table className="demand-grid">
                  <thead>
                    <tr>
                      <th>Student</th>
                      <th>Usually</th>
                      <th>Chance</th>
                      <th>Why</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {visits.map((u) => (
                      <tr key={`${date}-${u.studentId}`}>
                        <td>{studentLabel(u)}</td>
                        <td>
                          {formatTime(u.start)}, {u.minutes} min{u.online ? ", online" : ""}
                        </td>
                        <td>{percent(u.chance)}</td>
                        <td>{u.basis}</td>
                        <td>
                          <button type="button" className="link-button" onClick={() => onCorrect(byId.get(u.studentId)!)}>
                            Correct
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Disclosure>
          );
        })
      )}
    </section>
  );
}

function Overrides({ students, onEdit }: { students: PredictionStudent[]; onEdit: (s: PredictionStudent) => void }) {

  return (
    <section className="panel">
      {!students.length && <p className="radius-note">No corrections yet.</p>}
      <ul className="plain-list">
        {students.map((s) => (
          <li key={s.studentId}>
            {studentLabel(s)}:{" "}
            {s.override!.stopped
              ? "has stopped coming"
              : s.override!.days!.map((d) => `${WEEKDAYS[d.weekday]} ${formatTime(d.start)} (${percent(d.chance)})`).join(", ")}
            {s.override!.note && ` — ${s.override!.note}`}{" "}
            <button type="button" className="link-button" onClick={() => onEdit(s)}>
              Change
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function OverrideEditor({ student, onClose, onSaved }: { student: PredictionStudent; onClose: () => void; onSaved: () => void }) {
  const o = student.override;
  const [stopped, setStopped] = useState(o?.stopped ?? false);
  const [days, setDays] = useState<OverrideDay[]>(
    o?.days ?? student.patterns.map(({ weekday, start, minutes, chance, online }) => ({ weekday, start, minutes, chance: Math.round(chance * 100) / 100, online })),
  );
  const [note, setNote] = useState(o?.note ?? "");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const setDay = (i: number, patch: Partial<OverrideDay>) => setDays(days.map((d, j) => (j === i ? { ...d, ...patch } : d)));

  async function call(method: "PUT" | "DELETE", body?: unknown) {
    setBusy(true);
    setStatus(null);
    try {
      await api(`/api/prediction/overrides/${student.studentId}`, { method, body });
      onSaved();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Couldn't save.");
      setBusy(false);
    }
  }

  const save = (e: FormEvent) => {
    e.preventDefault();
    void call("PUT", { stopped, days: stopped ? null : days, note });
  };

  return (
    <form className="panel subpanel" onSubmit={save}>
      <h3>Correct {studentLabel(student)}</h3>
      <p className="radius-note">
        {student.lastSeen ? `Last seen ${formatDate(student.lastSeen)}. ` : ""}
        {student.missRate !== null ? `Misses ${percent(student.missRate)} of booked appointments (no-shows, late cancellations and cancellations after the schedule is made). ` : ""}
        {student.sessionsLeft?.remaining != null
          ? `${student.sessionsLeft.remaining} sessions left${student.sessionsLeft.enrollment ? ` (${student.sessionsLeft.enrollment})` : ""}.`
          : ""}
      </p>
      <label className="checks">
        <input type="checkbox" checked={stopped} onChange={(e) => setStopped(e.target.checked)} /> Has stopped coming
      </label>
      {!stopped && (
        <>
          <p className="radius-note">The days they come without booking. These replace what the app learned.</p>
          {days.map((d, i) => (
            <div key={i} className="fields">
              <label>
                Day
                <select value={d.weekday} onChange={(e) => setDay(i, { weekday: Number(e.target.value) })}>
                  {WEEKDAYS.map((w, n) => (
                    <option key={n} value={n}>
                      {w}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Arrives
                <input type="time" step={900} value={d.start} onChange={(e) => setDay(i, { start: e.target.value })} required />
              </label>
              <label>
                Minutes
                <input type="number" min={15} max={240} value={d.minutes} onChange={(e) => setDay(i, { minutes: Number(e.target.value) })} required />
              </label>
              <label>
                Chance (%)
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={Math.round(d.chance * 100)}
                  onChange={(e) => setDay(i, { chance: Number(e.target.value) / 100 })}
                  required
                />
              </label>
              <label className="checks">
                <input type="checkbox" checked={d.online} onChange={(e) => setDay(i, { online: e.target.checked })} /> Online
              </label>
              <button type="button" className="link-button" onClick={() => setDays(days.filter((_, j) => j !== i))}>
                Remove
              </button>
            </div>
          ))}
          <button
            type="button"
            className="radius-secondary"
            onClick={() => setDays([...days, { weekday: 1, start: "15:00", minutes: 60, chance: 0.9, online: false }])}
          >
            Add a day
          </button>
        </>
      )}
      <div className="fields">
        <label>
          Note
          <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="e.g. comes Wednesdays now" />
        </label>
      </div>
      <div className="radius-actions">
        <button type="submit" className="radius-button" disabled={busy}>
          Save
        </button>
        {o && (
          <button type="button" className="radius-secondary" disabled={busy} onClick={() => void call("DELETE")}>
            Remove correction
          </button>
        )}
        <button type="button" className="radius-secondary" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        {status && <span className="radius-error">{status}</span>}
      </div>
    </form>
  );
}

function CalendarEffects({
  effects,
  quietDays,
  lastYear,
  onSaved,
}: {
  effects: CalendarEffect[];
  quietDays: WeekPrediction["quietDays"];
  lastYear: WeekPrediction["lastYear"];
  onSaved: () => void;
}) {
  const today = localToday();
  const [draft, setDraft] = useState({ start: today, end: today, label: "", factor: 0 });
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function call(path: string, method: "POST" | "DELETE", body?: unknown) {
    setBusy(true);
    setStatus(null);
    try {
      await api(path, { method, body });
      onSaved();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <p className="radius-note">
        School holidays, closures and seasons such as summer or exam time. Unbooked visits on these dates are scaled by the
        attendance given: 0% for a closure, 50% for half as many, 150% for half as many again. These dates are also left
        out when learning, so they don't skew the usual weeks. Booked appointments are counted as booked.
      </p>
      {lastYear.length > 0 && (
        <p className="warn">
          Coming up, quiet last year:{" "}
          {lastYear.map((q, i) => (
            <span key={q.date}>
              {i > 0 && ", "}
              <button
                type="button"
                className="link-button"
                title="Fill in the form below with this date"
                onClick={() => setDraft({ start: q.date, end: q.date, label: "", factor: Math.round((q.students / q.usual) * 20) / 20 })}
              >
                {formatDate(q.date)}
              </button>{" "}
              ({formatDate(q.lastYear)}: {q.students} students, usually {q.usual})
            </span>
          ))}
          . Holidays can move by a week from year to year, so check the dates before adding them.
        </p>
      )}
      {quietDays.length > 0 && (
        <p className="radius-note">
          Days with far fewer students than usual, already left out when learning:{" "}
          {quietDays.map((q, i) => (
            <span key={q.date}>
              {i > 0 && ", "}
              <button
                type="button"
                className="link-button"
                title="Fill in the form below with this date"
                onClick={() => setDraft({ start: q.date, end: q.date, label: "", factor: Math.round((q.students / q.usual) * 20) / 20 })}
              >
                {formatDate(q.date)}
              </button>{" "}
              ({q.students} students, usually {q.usual})
            </span>
          ))}
          . If one is a holiday that comes back, add this year's date.
        </p>
      )}
      {effects.length > 0 && (
        <ul className="plain-list">
          {effects.map((e) => (
            <li key={e.id}>
              {formatDate(e.start)}
              {e.end !== e.start && ` – ${formatDate(e.end)}`}: {e.label}, {percent(e.factor)} attendance{" "}
              <button type="button" className="link-button" disabled={busy} onClick={() => void call(`/api/prediction/calendar/${e.id}`, "DELETE")}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault();
          void call("/api/prediction/calendar", "POST", draft);
        }}
      >
        <label>
          From
          <input type="date" value={draft.start} onChange={(e) => setDraft({ ...draft, start: e.target.value })} required />
        </label>
        <label>
          To
          <input type="date" value={draft.end} onChange={(e) => setDraft({ ...draft, end: e.target.value })} required />
        </label>
        <label>
          What
          <input value={draft.label} maxLength={100} onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder="Winter break" required />
        </label>
        <label>
          Attendance (%)
          <input
            type="number"
            min={0}
            max={300}
            value={Math.round(draft.factor * 100)}
            onChange={(e) => setDraft({ ...draft, factor: Number(e.target.value) / 100 })}
            required
          />
        </label>
        <button type="submit" className="radius-button" disabled={busy}>
          Add
        </button>
        {status && <span className="radius-error">{status}</span>}
      </form>
    </section>
  );
}

function SettingsForm({ settings, onSaved }: { settings: PredictionSettings; onSaved: () => void }) {
  const [s, setS] = useState(settings);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setStatus(null);
    try {
      await api("/api/prediction/settings", { method: "PUT", body: s });
      onSaved();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Couldn't save.");
      setBusy(false);
    }
  }

  const number = (key: "historyWeeks" | "halfLifeWeeks" | "inactiveWeeks", label: string, hint: string) => (
    <label>
      {label}
      <input type="number" value={s[key]} onChange={(e) => setS({ ...s, [key]: Number(e.target.value) })} required />
      <small className="radius-note">{hint}</small>
    </label>
  );

  return (
    <form className="panel" onSubmit={save}>
      <div className="fields">
        {number("historyWeeks", "Weeks of history", "How far back to learn from (4–52).")}
        {number("halfLifeWeeks", "Half-life (weeks)", "A visit this many weeks old counts half as much as one last week.")}
        {number("inactiveWeeks", "Stop predicting after (weeks unseen)", "Students not seen for this long aren't predicted.")}
        <label>
          Lowest chance (%)
          <input
            type="number"
            min={0}
            max={90}
            value={Math.round(s.minChance * 100)}
            onChange={(e) => setS({ ...s, minChance: Number(e.target.value) / 100 })}
            required
          />
          <small className="radius-note">Unbooked visits less likely than this aren't predicted.</small>
        </label>
        <label>
          Adjust shifts for arrival times
          <select value={s.arrivalConfidence} onChange={(e) => setS({ ...s, arrivalConfidence: Number(e.target.value) })}>
            <option value={0}>Off: usual times only</option>
            {[0.8, 0.9, 0.95].map((c) => (
              <option key={c} value={c}>
                {percent(c)} sure per block
              </option>
            ))}
          </select>
          <small className="radius-note">
            Expected visits at usual times set the number of people each day. The scheduler can move or lengthen
            shifts and move breaks to meet this target without adding people. The target allows for early or late
            arrivals and changes in visit length. Siblings arrive together.
          </small>
        </label>
      </div>
      <label className="checks">
        <input type="checkbox" checked={s.adjustBooked} onChange={(e) => setS({ ...s, adjustBooked: e.target.checked })} /> Adjust booked
        appointments for each student's no-shows, and for when they usually arrive and how long they stay
      </label>
      <label className="checks">
        <input type="checkbox" checked={s.useInDrafts} onChange={(e) => setS({ ...s, useInDrafts: e.target.checked })} /> Generate drafts
        for expected demand (booked plus predicted), not booked alone
      </label>
      <div className="radius-actions">
        <button type="submit" className="radius-button" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </button>
        {status && <span className="radius-error">{status}</span>}
      </div>
    </form>
  );
}

const signed = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(2)}`;
const hourLabel = (h: number) => formatTime(`${String(h).padStart(2, "0")}:00`);

function Accuracy() {
  const [weeks, setWeeks] = useState(4);
  const [result, setResult] = useState<AccuracyResult | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function check() {
    setBusy(true);
    setStatus(null);
    try {
      setResult(await api<AccuracyResult>(`/api/prediction/accuracy?weeks=${weeks}`));
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Couldn't check.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <p className="radius-note">
        Predicts each past week as of the Wednesday before it, when drafts are made, from the history and bookings
        known then, with the current settings and dates but without your corrections, and compares it with who signed
        in. Bookings made later count as not booked, and ones cancelled later as booked. The drafts below show how the
        demand actually planned for compared. A student counts
        in a 15-minute block by the share of it they were there. Leaning: + means more students expected than came, −
        fewer.
      </p>
      <div className="radius-actions">
        <label>
          Last{" "}
          <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>
            {[1, 2, 4, 6, 8].map((n) => (
              <option key={n} value={n}>
                {n} {n === 1 ? "week" : "weeks"}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="radius-button" onClick={() => void check()} disabled={busy}>
          {busy ? "Checking…" : "Check"}
        </button>
        {status && <span className="radius-error">{status}</span>}
      </div>
      {result && (
        <>
          <div className="grid-scroll">
            <table className="demand-grid">
              <thead>
                <tr>
                  <th>Week of</th>
                  <th>Visits</th>
                  <th>Expected</th>
                  <th>Booked</th>
                  <th>Unbooked visits</th>
                  <th>Predicted unbooked</th>
                  <th title="Average difference per open 15-minute block between students expected and students there">Error per block</th>
                  <th title="Average of (expected − there) per open block">Leaning</th>
                  <th title="The error counting booked appointments alone">Booked alone</th>
                  <th title="The leaning counting booked appointments alone">Leaning</th>
                </tr>
              </thead>
              <tbody>
                {result.weeks.map((w) => (
                  <tr key={w.weekStart}>
                    <th>{formatDate(w.weekStart)}</th>
                    <td>{w.visits}</td>
                    <td>{w.predicted.toFixed(1)}</td>
                    <td>{w.booked}</td>
                    <td>{w.unbookedVisits}</td>
                    <td>{w.predictedUnbooked.toFixed(1)}</td>
                    <td>{w.blockError.toFixed(2)} students</td>
                    <td>{signed(w.blockBias)}</td>
                    <td>{w.bookedBlockError.toFixed(2)} students</td>
                    <td>{signed(w.bookedBlockBias)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ByHour title="By time of day" rows={result.byHour} />
          <Calibration bins={result.calibration} />
          <ArrivalTimes weeks={result.weeks} notes={result.notes} />
          <h3>The drafts</h3>
          {result.plans.length === 0 ? (
            <p className="radius-note">No saved drafts for these weeks.</p>
          ) : (
            <>
              <p className="radius-note">
                The demand each week's draft was planned for, as last generated, against who signed in. Here a student counts in
                every block they're there for any of, as drafts count them.
              </p>
              <div className="grid-scroll">
                <table className="demand-grid">
                  <thead>
                    <tr>
                      <th>Week of</th>
                      <th>Planned for</th>
                      <th>Last saved</th>
                      <th>Student-hours planned</th>
                      <th>Student-hours there</th>
                      <th>Error per block</th>
                      <th>Leaning</th>
                      <th title="Open blocks with more students signed in than the draft planned for, its arrival margin included">Blocks short</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.plans.map((p) => (
                      <tr key={p.weekStart}>
                        <th>{formatDate(p.weekStart)}</th>
                        <td>{p.expected ? "Expected demand" : "Booked demand"}</td>
                        <td>{new Date(p.savedAt * 1000).toLocaleDateString()}</td>
                        <td>{p.plannedHours.toFixed(0)}</td>
                        <td>{p.actualHours.toFixed(0)}</td>
                        <td>{p.blockError.toFixed(2)} students</td>
                        <td>{signed(p.blockBias)}</td>
                        <td>{p.blocks ? percent(p.shortBlocks / p.blocks) : "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

function ArrivalTimes({ weeks, notes }: { weeks: AccuracyWeek[]; notes: string[] }) {
  const shown = weeks.filter((w) => w.arrivals.blocks > 0);
  if (shown.length === 0) return null;
  const total = shown.reduce(
    (t, w) => ({ blocks: t.blocks + w.arrivals.blocks, usual: t.usual + w.arrivals.shortUsual, margin: t.margin + w.arrivals.shortMargin }),
    { blocks: 0, usual: 0, margin: 0 },
  );
  const confidence = shown[0]!.arrivals.confidence;
  return (
    <>
      <h3>Arrival times</h3>
      <p className="radius-note">
        Only the predicted students who came, as if sure to: how often a block had more of them there than at their usual
        times, and than their usual times plus the {percent(confidence)} margin. When the margin works, the last column
        stays near {percent(1 - confidence)} or under. Whether students come isn't part of it (the error and leaning above).
      </p>
      {notes.map((n) => (
        <p key={n} className="radius-note">
          {n}
        </p>
      ))}
      <div className="grid-scroll">
        <table className="demand-grid">
          <thead>
            <tr>
              <th>Week of</th>
              <th>Blocks</th>
              <th>Short at usual times</th>
              <th>Margin (student-hours)</th>
              <th>Short with the margin</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((w) => (
              <tr key={w.weekStart}>
                <th>{formatDate(w.weekStart)}</th>
                <td>{w.arrivals.blocks}</td>
                <td>{percent(w.arrivals.shortUsual / w.arrivals.blocks)}</td>
                <td>{w.arrivals.marginHours.toFixed(1)}</td>
                <td>{percent(w.arrivals.shortMargin / w.arrivals.blocks)}</td>
              </tr>
            ))}
            <tr>
              <th>All</th>
              <td>{total.blocks}</td>
              <td>{percent(total.usual / total.blocks)}</td>
              <td>{shown.reduce((s, w) => s + w.arrivals.marginHours, 0).toFixed(1)}</td>
              <td>{percent(total.margin / total.blocks)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

function ByHour({ title, rows }: { title: string; rows: HourError[] }) {
  const shown = rows.filter((r) => r.blocks > 0);
  if (shown.length === 0) return null;
  return (
    <>
      <h3>{title}</h3>
      <div className="grid-scroll">
        <table className="demand-grid">
          <thead>
            <tr>
              <th />
              {shown.map((r) => (
                <th key={r.hour}>{hourLabel(r.hour)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th>Error per block</th>
              {shown.map((r) => (
                <td key={r.hour}>{(r.absError / r.blocks).toFixed(2)}</td>
              ))}
            </tr>
            <tr>
              <th>Leaning</th>
              {shown.map((r) => (
                <td key={r.hour}>{signed(r.bias / r.blocks)}</td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

function Calibration({ bins }: { bins: CalibrationBin[] }) {
  const shown = bins.filter((b) => b.count > 0);
  if (shown.length === 0) return null;
  return (
    <>
      <h3>Do the chances come true?</h3>
      <p className="radius-note">
        Every prediction in these weeks, grouped by its chance, and how many of those students came that day. When the
        chances are right, the last two columns match.
      </p>
      <div className="grid-scroll">
        <table className="demand-grid">
          <thead>
            <tr>
              <th>Kind</th>
              <th>Chance</th>
              <th>Predictions</th>
              <th>Expected to come</th>
              <th>Came</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((b) => (
              <tr key={`${b.kind}-${b.from}`}>
                <th>{b.kind === "booked" ? "Booked" : "Unbooked"}</th>
                <td>
                  {percent(b.from)}–{percent(b.to)}
                </td>
                <td>{b.count}</td>
                <td>{percent(b.expected / b.count)}</td>
                <td>{percent(b.came / b.count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
