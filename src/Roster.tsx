import { Disclosure } from "./Disclosure";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  api,
  gradeLabel,
  localToday,
  ROLE_LABELS,
  WEEKDAYS,
  WEEKDAYS_SHORT,
  type AvailabilitySuggestion,
  type Employee,
  type RecurringShift,
  type Role,
  type SchoolProgram,
  type Setup,
  type Window,
} from "./api";
import { WeekCalendar, type CalKind } from "./WeekCalendar";

// The roster (feature 2) with each person's availability and preferences
// (feature 3). People come from Sling; everything else is entered here.
export function Roster() {
  const [employees, setEmployees] = useState<Employee[] | null>(null);
  const [programs, setPrograms] = useState<SchoolProgram[]>([]);
  const [suggestions, setSuggestions] = useState<AvailabilitySuggestion[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ employees: Employee[] }>("/api/roster").then(
      (r) => setEmployees(r.employees),
      (err: Error) => setStatus(err.message),
    );
    api<Setup>("/api/setup").then((s) => setPrograms(s.programs), () => {});
  }, []);

  async function sync() {
    setBusy(true);
    setStatus(null);
    try {
      const r = await api<{ added: number; updated: number; employees: Employee[] }>("/api/roster/sync", { method: "POST" });
      setEmployees(r.employees);
      setStatus(`Imported from Sling: ${r.added} added, ${r.updated} updated.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Couldn't read Sling.");
    } finally {
      setBusy(false);
    }
  }

  async function loadSuggestions() {
    setBusy(true);
    setStatus(null);
    try {
      const r = await api<{ suggestions: AvailabilitySuggestion[] }>("/api/roster/availability-suggestions?weeks=8");
      setSuggestions(r.suggestions);
      setStatus("Loaded each person's usual times from the last 8 weeks of Sling shifts. Open a person to use them.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Couldn't read Sling.");
    } finally {
      setBusy(false);
    }
  }

  if (!employees) return <p className="radius-note page">{status ?? "Loading…"}</p>;
  const shown = employees.filter((e) =>
    (showInactive || e.active) && (!role || e.role === role) &&
    e.name.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div className="page roster-page">
      <h2 id="team" tabIndex={-1}>Roster <small>{shown.length} of {employees.length}</small></h2>
      <div className="toolbar">
        <input type="search" aria-label="Find employee" placeholder="Find employee" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="Filter by role" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">All roles</option>
          {Object.entries(ROLE_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <button type="button" className="radius-button" onClick={sync} disabled={busy}>
          Import from Sling
        </button>
        <button type="button" className="radius-secondary" onClick={loadSuggestions} disabled={busy || employees.length === 0}>
          Suggest availability from past shifts
        </button>
        <label className="check">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show people
          inactive in Sling
        </label>
      </div>
      {status && <p className="radius-note">{status}</p>}
      {employees.length === 0 && <p className="radius-note">No one yet. Import the roster from Sling to start.</p>}

      {!shown.length && employees.length > 0 && <p>No employees match the current filters.</p>}
      <table className="roster">
        <thead>
          <tr>
            <th>Name</th>
            <th>Role</th>
            <th>Teaches up to</th>
            <th>Hours (min / preferred / max)</th>
            <th>Availability</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((e) => {
            const current = e.availability.filter((p) => p.effectiveFrom <= localToday()).at(-1);
            return (
              <tr
                key={e.slingUserId}
                className={`${open === e.slingUserId ? "selected" : ""} ${e.active && e.schedulable ? "" : "muted"}`}
                onClick={(event) => {
                  event.currentTarget.querySelector("button")?.focus({ preventScroll: true });
                  setOpen(e.slingUserId);
                }}
              >
                <td>
                  <button type="button" aria-haspopup="dialog" className="link-button">
                    {e.name}
                  </button>
                  {!e.active && " (inactive in Sling)"}
                  {e.active && !e.schedulable && " (not scheduled)"}
                </td>
                <td data-label="Role">{ROLE_LABELS[e.role]}</td>
                <td data-label="Teaches up to">{e.maxGrade === null ? <span className="warn">Not set</span> : gradeLabel(e.maxGrade)}</td>
                <td data-label="Min / preferred / max">
                  {[e.minHours, e.preferredHours, e.maxHours].map((h) => (h === null ? "–" : h)).join(" / ")}
                  {`, ≤ ${e.maxDays ?? e.dayLimit} days`}
                  {e.maxDays !== null && e.maxDays < e.dayLimit && ` (most ${e.dayLimit})`}
                </td>
                <td data-label="Availability">{current?.windows.length ? summarize(current.windows) : <span className="warn">None entered</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {open !== null && employees.find((e) => e.slingUserId === open) && (
        <EmployeeEditor
          key={open}
          employee={employees.find((e) => e.slingUserId === open)!}
          programs={programs}
          suggestion={suggestions?.find((s) => s.slingUserId === open) ?? null}
          close={() => setOpen(null)}
          onSaved={setEmployees}
        />
      )}
    </div>
  );
}

function summarize(windows: Window[]): string {
  return [...new Set(windows.map((w) => w.weekday))]
    .sort()
    .map((d) => WEEKDAYS_SHORT[d])
    .join(", ");
}

const GRADES = Array.from({ length: 14 }, (_, i) => i - 1);

function EmployeeEditor({
  employee,
  programs,
  suggestion,
  close,
  onSaved,
}: {
  employee: Employee;
  programs: SchoolProgram[];
  suggestion: AvailabilitySuggestion | null;
  close: () => void;
  onSaved: (employees: Employee[]) => void;
}) {
  const drawer = useRef<HTMLDialogElement>(null);
  const discard = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = drawer.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const [edited, setEdited] = useState<Record<string, boolean>>({});
  const mark = (name: string, dirty: boolean) => setEdited((prev) => ({ ...prev, [name]: dirty }));
  const pending = Object.keys(edited).filter((name) => edited[name]);
  const finish = () => {
    discard.current?.close();
    drawer.current?.close();
    close();
  };
  const dismiss = () => pending.length ? discard.current?.showModal() : finish();
  const [e, setE] = useState(employee);
  const [section, setSection] = useState(suggestion ? "Availability" : "Details");
  const [status, setStatus] = useState<string | null>(null);
  const put = async (path: string, body: unknown) => {
    setStatus(null);
    try {
      const r = await api<{ employees: Employee[] }>(`/api/roster/${employee.slingUserId}${path}`, { method: "PUT", body });
      onSaved(r.employees);
      mark("Details", false);
      setStatus("Saved.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Couldn't save.");
    }
  };
  // Availability and preferences share one calendar and one Save button.
  const saveWeek = async (availability: { effectiveFrom: string; windows: Window[] }, preferences: Preference[]) => {
    const base = `/api/roster/${employee.slingUserId}`;
    await api(`${base}/availability`, { method: "PUT", body: availability });
    const r = await api<{ employees: Employee[] }>(`${base}/preferences`, { method: "PUT", body: { preferences } });
    onSaved(r.employees);
    mark("Availability", false);
  };
  const numberOrNull = (v: string) => (v === "" ? null : Number(v));
  const toggle = (list: number[], n: number, on: boolean) => (on ? [...list, n] : list.filter((x) => x !== n));
  // A program is one of: a priority tier (1 to 3), avoid, or neither.
  const programChoice = (id: number) =>
    e.avoidProgramIds.includes(id) ? "avoid" : String(e.programTiers.find((t) => t.programId === id)?.tier ?? "");
  const setProgramChoice = (id: number, choice: string) =>
    setE({
      ...e,
      programTiers: [
        ...e.programTiers.filter((t) => t.programId !== id),
        ...(choice && choice !== "avoid" ? [{ programId: id, tier: Number(choice) }] : []),
      ],
      avoidProgramIds: [...e.avoidProgramIds.filter((x) => x !== id), ...(choice === "avoid" ? [id] : [])],
    });

  function saveDetails(ev: FormEvent) {
    ev.preventDefault();
    void put("", e);
  }

  return (
    <dialog className="employee-drawer panel" aria-labelledby="employee" ref={drawer}
      onCancel={(event) => { event.preventDefault(); dismiss(); }}>
      <header className="drawer-heading">
        <div>
          <h2 id="employee">{employee.name}</h2>
          {employee.email && <span className="radius-note">{employee.email}</span>}
        </div>
        <button type="button" className="radius-secondary" onClick={dismiss}>Close</button>
      </header>
      <div className="toolbar">
        <div className="segmented" role="group" aria-label="Employee sections">
          {["Details", "Availability", "Recurring shifts"].map((name) => (
            <button type="button" key={name} aria-pressed={section === name} onClick={() => {
              setSection(name);
              drawer.current?.scrollTo({ top: 0 });
            }}>{name}{edited[name] && <span className="warn" aria-label="Unsaved"> *</span>}</button>
          ))}
        </div>
      </div>
      <form onSubmit={saveDetails} onChange={() => {
        mark("Details", true);
        setStatus(null);
      }} hidden={section !== "Details"}>
        <div className="fields">
          <label>
            Role
            <select value={e.role} onChange={(x) => setE({ ...e, role: x.target.value as Role })}>
              {Object.entries(ROLE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Teaches up to
            <select value={e.maxGrade ?? ""} onChange={(x) => setE({ ...e, maxGrade: numberOrNull(x.target.value) })}>
              <option value="">Not set</option>
              {GRADES.map((g) => (
                <option key={g} value={g}>
                  {gradeLabel(g)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Teaching limit (% of time on site)
            <input
              type="number"
              min={0}
              max={100}
              placeholder="No limit"
              value={e.teachingLimitPct ?? ""}
              onChange={(x) => setE({ ...e, teachingLimitPct: numberOrNull(x.target.value) })}
            />
          </label>
          <label>
            Own ratio (students per instructor at the center)
            <input
              type="number"
              min={1}
              max={20}
              step={0.5}
              placeholder="Each level's Radius ratio"
              value={e.studentsPerInstructor ?? ""}
              onChange={(x) => setE({ ...e, studentsPerInstructor: numberOrNull(x.target.value) })}
            />
          </label>
          <label>
            Minimum hours a week
            <input type="number" min={0} step={0.5} value={e.minHours ?? ""} onChange={(x) => setE({ ...e, minHours: numberOrNull(x.target.value) })} />
          </label>
          <label>
            Preferred hours a week
            <input
              type="number"
              min={0}
              step={0.5}
              value={e.preferredHours ?? ""}
              onChange={(x) => setE({ ...e, preferredHours: numberOrNull(x.target.value) })}
            />
          </label>
          <label>
            Maximum hours a week
            <input type="number" min={0} step={0.5} value={e.maxHours ?? ""} onChange={(x) => setE({ ...e, maxHours: numberOrNull(x.target.value) })} />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={e.schedulable} onChange={(x) => setE({ ...e, schedulable: x.target.checked })} /> Include in schedules
        </label>
        <Disclosure
          title="Shift preferences & commute"
          hint={e.maxDays ? `Up to ${e.maxDays} days preferred, ${e.dayLimit} at most` : `Up to ${e.dayLimit} days a week`}
        >
          <div className="fields">
            <label>
              Most days a week
              <input
                type="number"
                min={1}
                max={7}
                placeholder="5"
                value={e.dayLimit}
                onChange={(x) => setE({ ...e, dayLimit: numberOrNull(x.target.value) ?? 5 })}
              />
              <small className="radius-note">Drafts go over it only to keep students covered, the center staffed or a program session filled.</small>
            </label>
            <label>
              Days a week they'd like
              <input
                type="number"
                min={1}
                max={7}
                placeholder="No preference"
                value={e.maxDays ?? ""}
                onChange={(x) => setE({ ...e, maxDays: numberOrNull(x.target.value) })}
              />
              <small className="radius-note">A preference: drafts go over it only to cover students or keep the center staffed.</small>
            </label>
            <label>
              Shortest shift they'd take (minutes)
              <input
                type="number"
                min={15}
                step={15}
                placeholder="Center's rule"
                value={e.minShiftMinutes ?? ""}
                onChange={(x) => setE({ ...e, minShiftMinutes: numberOrNull(x.target.value) })}
              />
              <small className="radius-note">A school program session right before or after a shift, with its drive, counts toward this, down to the center's shortest shift next to a program.</small>
            </label>
            <label>
              Drive to the center in light traffic (minutes, one way)
              <input
                type="number"
                min={0}
                max={180}
                placeholder="Not entered"
                value={e.commuteMinutes ?? ""}
                onChange={(x) => setE({ ...e, commuteMinutes: numberOrNull(x.target.value) })}
              />
              <small className="radius-note">
                {e.commuteTraffic
                  ? "Traffic adds the predicted delay on Highway 1 southbound, Santa Cruz to Aptos, for when they set out (worst on weekday afternoons). "
                  : "Check \"Add Highway 1 traffic\" below if their drive in takes Highway 1 south. "}
                Drafts aim for a day's work to be at least the Center tab's multiple of the drive there and back.
              </small>
            </label>
            <label>
              Priority (higher wins ties)
              <input type="number" value={e.priority} onChange={(x) => setE({ ...e, priority: Number(x.target.value) })} />
            </label>
          </div>
          <label className="check">
            <input type="checkbox" checked={e.commuteTraffic} onChange={(x) => setE({ ...e, commuteTraffic: x.target.checked })} /> Add
            Highway 1 traffic to their drive (southbound, Santa Cruz to Aptos)
          </label>
        </Disclosure>
        <Disclosure title="Skills & remote work" hint={[
          e.canWorkRemote && "Remote", e.testPrep && "SAT/ACT", e.assessments && "Assessments", e.conferences && "Conferences",
        ].filter(Boolean).join(" · ") || "None selected"}>
          <div className="checks">
            <label className="check">
              <input type="checkbox" checked={e.canWorkRemote} onChange={(x) => setE({ ...e, canWorkRemote: x.target.checked })} /> Can work
              from home
            </label>
            <label className="check">
              <input type="checkbox" checked={e.testPrep} onChange={(x) => setE({ ...e, testPrep: x.target.checked })} /> SAT/ACT prep
            </label>
            <label className="check">
              <input type="checkbox" checked={e.assessments} onChange={(x) => setE({ ...e, assessments: x.target.checked })} /> Runs
              assessments
            </label>
            <label className="check">
              <input type="checkbox" checked={e.conferences} onChange={(x) => setE({ ...e, conferences: x.target.checked })} /> Runs
              conferences
            </label>
          </div>
          {(e.canWorkRemote || e.wfhWeekdays.length > 0) && <fieldset>
            <legend>Days they'd rather work from home</legend>
            {WEEKDAYS.map((_, i) => (
              <label key={i} className="check">
                <input
                  type="checkbox"
                  checked={e.wfhWeekdays.includes(i)}
                  onChange={(x) => setE({ ...e, wfhWeekdays: toggle(e.wfhWeekdays, i, x.target.checked) })}
                />{" "}
                {WEEKDAYS_SHORT[i]}
              </label>
            ))}
          </fieldset>}
        </Disclosure>
        {programs.length > 0 && (
          <Disclosure title="School programs" hint={`${e.programTiers.length} ranked · ${e.avoidProgramIds.length} to avoid`}>
            <div className="fields">
              {programs.map((p) => (
                <label key={p.id}>
                  {p.name}
                  <select value={programChoice(p.id)} onChange={(x) => setProgramChoice(p.id, x.target.value)}>
                    <option value="">Not ranked</option>
                    <option value="1">1st choice</option>
                    <option value="2">2nd choice</option>
                    <option value="3">3rd choice</option>
                    <option value="avoid">Would rather avoid</option>
                  </select>
                </label>
              ))}
            </div>
            <small className="radius-note">
              Drafts send a program's 1st choices first, then 2nd, then 3rd, then anyone not ranked. Avoid is a
              preference: drafts send them only when no one else can cover the session.
            </small>
          </Disclosure>
        )}
        <label className="block">
          Notes
          <textarea value={e.notes ?? ""} onChange={(x) => setE({ ...e, notes: x.target.value || null })} rows={2} />
        </label>
        <div className="radius-actions">
          <button type="submit" className="radius-button">
            Save details
          </button>
          {status && <span className="radius-note">{status}</span>}
        </div>
      </form>

      <div hidden={section !== "Availability"}>
        <ScheduleEditor onEdit={() => mark("Availability", true)} employee={employee} suggestion={suggestion} save={saveWeek} />
      </div>
      <div hidden={section !== "Recurring shifts"}>
        <RecurringEditor employee={employee} programs={programs} onEdit={() => mark("Recurring shifts", true)}
          onSaved={(saved) => { mark("Recurring shifts", false); onSaved(saved); }} />
      </div>
      <dialog className="shift-dialog block-detail" ref={discard} aria-labelledby="discard-title">
        <h2 id="discard-title">Discard unsaved changes?</h2>
        <p>{employee.name} · {pending.join(", ")}</p>
        <div className="toolbar">
          <button className="radius-secondary" type="button" onClick={() => discard.current?.close()}>Keep editing</button>
          <button className="radius-secondary danger" type="button" onClick={finish}>Discard changes</button>
        </div>
      </dialog>
    </dialog>
  );
}

const WEEK_KINDS: CalKind<"available" | Preference["kind"]>[] = [
  { id: "available", label: "Available", className: "cal-available", layer: "availability" },
  { id: "prefer", label: "Prefers", className: "cal-prefer", layer: "preference", inset: true },
  { id: "avoid", label: "Avoids", className: "cal-avoid", layer: "preference", inset: true },
];

type Preference = Window & { kind: "prefer" | "avoid" };

// Availability (when they can work) and preferences (when they'd like to work
// or not) on one week: availability fills the day, preferences sit on top.
function ScheduleEditor({
  onEdit,
  employee,
  suggestion,
  save,
}: {
  onEdit: () => void;
  employee: Employee;
  suggestion: AvailabilitySuggestion | null;
  save: (availability: { effectiveFrom: string; windows: Window[] }, preferences: Preference[]) => Promise<void>;
}) {
  const latest = employee.availability.at(-1);
  const [effectiveFrom, setEffectiveFrom] = useState(latest?.effectiveFrom ?? localToday());
  const [windows, setWindows] = useState<Window[]>(latest?.windows ?? []);
  const [prefs, setPrefs] = useState<Preference[]>(employee.preferences);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pick = (date: string) => {
    onEdit();
    setEffectiveFrom(date);
    const existing = employee.availability.find((p) => p.effectiveFrom === date);
    if (existing) setWindows(existing.windows);
  };

  const events = [...windows.map((w) => ({ ...w, kind: "available" as const })), ...prefs];
  const onChange = (next: typeof events) => {
    onEdit();
    setStatus(null);
    setWindows(next.filter((e) => e.kind === "available").map(({ weekday, start, end }) => ({ weekday, start, end })));
    setPrefs(next.filter((e): e is Preference => e.kind !== "available"));
  };

  async function submit() {
    setBusy(true);
    setStatus(null);
    try {
      await save({ effectiveFrom, windows }, prefs);
      setStatus("Saved.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h3 id="availability" tabIndex={-1}>Availability and preferences</h3>
      <details className="guide"><summary>How availability and preferences work</summary>
      <p className="radius-note">
        <b>Available</b>: when they can work. The scheduler never schedules anyone outside these times. <b>Prefers</b> and{" "}
        <b>Avoids</b>: times they'd like to work or not; the scheduler tries to honor these but may not. A new starting date
        keeps the old availability for earlier weeks (for example a new school term); preferences apply to every week.
      </p>
      </details>
      {employee.availability.length > 1 && (
        <p className="radius-note">
          Saved availability:{" "}
          {employee.availability.map((p) => (
            <button key={p.effectiveFrom} type="button" className="link-button" onClick={() => pick(p.effectiveFrom)}>
              from {p.effectiveFrom}
            </button>
          ))}
        </p>
      )}
      <label>
        Availability starting{" "}
        <input type="date" value={effectiveFrom} onChange={(e) => { if (e.target.value) { onEdit(); setEffectiveFrom(e.target.value); } }} />
      </label>
      {suggestion && (
        <p className="radius-note">
          Worked in the last {suggestion.weeks} weeks:{" "}
          {suggestion.windows.map((w) => `${WEEKDAYS_SHORT[w.weekday]} ${w.start}–${w.end} (${w.timesWorked}×)`).join(", ")}{" "}
          <button
            type="button"
            className="link-button"
            onClick={() => { onEdit(); setWindows(suggestion.windows.map(({ weekday, start, end }) => ({ weekday, start, end }))); }}
          >
            Use these as availability
          </button>
        </p>
      )}
      <WeekCalendar
        value={events}
        onChange={onChange}
        kinds={WEEK_KINDS}
        backdrop={suggestion?.windows ?? []}
        backdropLabel={suggestion ? `Worked in the last ${suggestion.weeks} weeks` : undefined}
      />
      <div className="radius-actions">
        <button type="button" className="radius-button" onClick={() => void submit()} disabled={busy}>
          {busy ? "Saving…" : "Save availability and preferences"}
        </button>
        {status && <span className="radius-note">{status}</span>}
      </div>
    </>
  );
}

// Shifts someone works every week. Drafts always include them (a hard rule),
// except where they have approved time off or the director changes or
// removes one in a week's draft.
function RecurringEditor({
  onEdit,
  employee,
  programs,
  onSaved,
}: {
  onEdit: () => void;
  employee: Employee;
  programs: SchoolProgram[];
  onSaved: (employees: Employee[]) => void;
}) {
  const [list, setList] = useState<RecurringShift[]>(employee.recurringShifts);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const changeList = (next: RecurringShift[]) => {
    onEdit();
    setStatus(null);
    setList(next);
  };
  const update = (i: number, change: Partial<RecurringShift>) => changeList(list.map((r, j) => (j === i ? { ...r, ...change } : r)));
  const add = () => changeList([...list, { weekday: 1, start: "15:00", end: "19:00", where: "center", programId: null }]);

  async function save() {
    setBusy(true);
    setStatus(null);
    try {
      const r = await api<{ employees: Employee[] }>(`/api/roster/${employee.slingUserId}/recurring`, {
        method: "PUT",
        body: { recurringShifts: list },
      });
      onSaved(r.employees);
      setList(r.employees.find((e) => e.slingUserId === employee.slingUserId)?.recurringShifts ?? list);
      setStatus("Saved.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h3 id="recurring" tabIndex={-1}>Recurring shifts</h3>
      <p className="radius-note">
        Shifts they work every week. Every draft includes them as they are, even outside their availability, unless they
        have approved time off then, a shift already in Sling overlaps it, or you change or remove it in that week's draft.
        A center shift that can be shortened for a program gives way to a session of a program they're ranked for, only
        when nobody ranked higher can work it: the part during the session and the drive, and the shorter side left over,
        is dropped.
      </p>
      {list.length === 0 && <p className="radius-note">None.</p>}
      {list.map((r, i) => (
        <div key={r.id ?? `new-${i}`} className="fields">
          <label>
            Day{" "}
            <select value={r.weekday} onChange={(x) => update(i, { weekday: Number(x.target.value) })}>
              {WEEKDAYS.map((d, n) => (
                <option key={n} value={n}>
                  {d}
                </option>
              ))}
            </select>
          </label>
          <label>
            From <input type="time" step={900} value={r.start} onChange={(x) => update(i, { start: x.target.value })} required />
          </label>
          <label>
            To <input type="time" step={900} value={r.end} onChange={(x) => update(i, { end: x.target.value })} required />
          </label>
          <label>
            Where{" "}
            <select
              value={r.where === "program" ? `program:${r.programId}` : r.where}
              onChange={(x) =>
                x.target.value.startsWith("program:")
                  ? update(i, { where: "program", programId: Number(x.target.value.slice(8)) })
                  : update(i, { where: x.target.value as "center" | "remote", programId: null, givesWay: x.target.value === "center" && r.givesWay })
              }
            >
              <option value="center">Center</option>
              <option value="remote">Remote</option>
              {programs.map((p) => (
                <option key={p.id} value={`program:${p.id}`}>
                  {p.name} (including the drive)
                </option>
              ))}
            </select>
          </label>
          {r.where === "center" && (
            <label title="When a session of a school program they're ranked for (Details) needs someone and nobody ranked higher can go, drafts may cut this shift short so they can work it.">
              <input type="checkbox" checked={!!r.givesWay} onChange={(x) => update(i, { givesWay: x.target.checked })} /> Can be shortened for a
              program they're ranked for
            </label>
          )}
          <button type="button" className="radius-secondary" onClick={() => changeList(list.filter((_, j) => j !== i))}>
            Remove
          </button>
        </div>
      ))}
      <div className="radius-actions">
        <button type="button" className="radius-secondary" onClick={add} disabled={busy}>
          Add a recurring shift
        </button>
        <button type="button" className="radius-button" onClick={() => void save()} disabled={busy}>
          {busy ? "Saving…" : "Save recurring shifts"}
        </button>
        {status && <span className="radius-note">{status}</span>}
      </div>
    </>
  );
}
