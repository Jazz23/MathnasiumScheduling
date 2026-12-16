import { Disclosure } from "./Disclosure";
import { SectionLinks } from "./SectionLinks";
import { useEffect, useState, type FormEvent } from "react";
import { api, formatDate, WEEKDAYS, type CalendarStatus, type CenterSettings, type Employee, type ProgramClosure, type SchoolProgram, type Setup, type SlingGroups, type Window } from "./api";
import { WeekCalendar, type CalKind } from "./WeekCalendar";
import { CostProfiles } from "./CostProfiles";
import { ProgramStaff } from "./ProgramStaff";

// Center setup (feature 1): hours, presence and shift rules, Sling locations,
// the school programs, the assessment calendar, and the costs drafts weigh.
const OPEN_KIND: CalKind<"open">[] = [{ id: "open", label: "Open", className: "cal-available" }];
const SESSION_KIND: CalKind<"session">[] = [{ id: "session", label: "Session", className: "cal-prefer" }];
const withKind = <K extends string>(windows: Window[], kind: K) => windows.map((w) => ({ ...w, kind }));
const stripKind = (windows: Window[]): Window[] => windows.map(({ weekday, start, end }) => ({ weekday, start, end }));

export function CenterSetup() {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [groups, setGroups] = useState<SlingGroups | null>(null);
  const [employees, setEmployees] = useState<Employee[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ employees: Employee[] }>("/api/roster").then((r) => setEmployees(r.employees), () => setEmployees(null));
    api<Setup>("/api/setup").then(setSetup, (err: Error) => setError(err.message));
    api<SlingGroups>("/api/setup/sling-groups").then(setGroups, () => setGroups({ locations: [], positions: [] }));
  }, []);

  if (error) return <p className="radius-error page">{error}</p>;
  if (!setup) return <p className="radius-note page">Loading…</p>;
  return (
    <div className="page settings-page">
      <SectionLinks label="Center settings" sections={{
        opening: "Opening hours", rules: "Rules", locations: "Sling locations",
        programs: "School programs", assessments: "Assessment calendar", costs: "Costs",
      }} />
      <CenterForm setup={setup} groups={groups} onSaved={setSetup} />
      <Programs
        programs={setup.programs}
        hours={setup.hours.map((h) => ({ weekday: h.weekday, start: h.open, end: h.close }))}
        groups={groups}
        employees={employees}
        onEmployeesSaved={setEmployees}
        onSaved={setSetup}
      />
      <AssessmentCalendar />
      <CostProfiles />
    </div>
  );
}

const when = (seconds: number | null) => (seconds === null ? "never" : new Date(seconds * 1000).toLocaleString());

/**
 * The Google Calendar where assessments and parent-teacher conferences are
 * booked, linked by its secret iCal address. Once linked, only its status is
 * shown: the server never sends the address back.
 */
function AssessmentCalendar() {
  const [status, setStatus] = useState<CalendarStatus | null>(null);
  const [url, setUrl] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<CalendarStatus>("/api/setup/assessment-calendar").then(setStatus, (err: Error) => setError(err.message));
  }, []);

  async function call(method: "PUT" | "DELETE") {
    setBusy(true);
    setError(null);
    try {
      setStatus(await api<CalendarStatus>("/api/setup/assessment-calendar", { method, body: method === "PUT" ? { url } : undefined }));
      setUrl("");
      setReplacing(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function link(e: FormEvent) {
    e.preventDefault();
    void call("PUT");
  }

  function unlink() {
    if (confirm("Unlink the assessment calendar? Drafts will no longer staff assessments and conferences.")) void call("DELETE");
  }

  return (
    <Disclosure id="assessments" title="Assessment calendar" hint={
      error || status?.error ? <span className="critical">Connection needs attention</span> :
      !status ? "Loading…" : !status.linked ? "Not linked" : status.upcoming === null ? "Linked" : `${status.upcoming} events in the next four weeks`
    }>
      <p className="radius-note">
        Drafts staff the assessments and parent-teacher conferences booked in this Google Calendar: one person (with "Runs assessments" or
        "Runs conferences" on the Roster tab) for each, with 15 minutes free before and after.
      </p>
      {!status && !error && <p className="radius-note">Loading…</p>}
      {status?.linked && !replacing && (
        <>
          <p>
            Linked {when(status.linkedAt)}. Last read {when(status.lastReadAt)}.
            {status.upcoming !== null && ` ${status.upcoming} event${status.upcoming === 1 ? "" : "s"} in the next four weeks.`}
          </p>
          {status.error && <p className="radius-error">{status.error}</p>}
          <div className="radius-actions">
            <button type="button" className="radius-secondary" onClick={() => setReplacing(true)} disabled={busy}>
              Replace the address
            </button>
            <button type="button" className="radius-secondary" onClick={unlink} disabled={busy}>
              Unlink
            </button>
          </div>
        </>
      )}
      {status && (!status.linked || replacing) && (
        <form onSubmit={link}>
          <p className="radius-note">
            In Google Calendar on the web: Settings (the gear), the calendar under "Settings for my calendars", Integrate calendar, then copy
            "Secret address in iCal format". Treat it like a password: anyone with it can read every event. If it leaks, use Reset there and
            paste the new one here.
          </p>
          <label>
            Secret address in iCal format
            <input
              type="password"
              autoComplete="off"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://calendar.google.com/calendar/ical/…/private-…/basic.ics"
              required
            />
          </label>
          <div className="radius-actions">
            <button type="submit" className="radius-button" disabled={busy}>
              {busy ? "Checking…" : "Link"}
            </button>
            {replacing && (
              <button type="button" className="radius-secondary" onClick={() => setReplacing(false)} disabled={busy}>
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
      {error && <p className="radius-error">{error}</p>}
    </Disclosure>
  );
}

type NumberKey = { [K in keyof CenterSettings]: CenterSettings[K] extends number ? K : never }[keyof CenterSettings];

type NumberField = [NumberKey, string, string?];
const STAFFING_FIELDS: NumberField[] = [
  ["minStaffOnSite", "People at the center whenever it's open", "Someone on a break counts; someone working remotely doesn't."],
  ["minSupervisorsOnSite", "Of them, supervisors (owner or assistant center director)"],
  [
    "maxStudentsPerInstructor",
    "Most students per instructor at the center, whatever the level",
    "More than this (or than a level's Radius ratio, if looser) is badly short. Fewer instructors than Radius' ratio (3:1 for high school, say) but within this is less bad, and drafts leave it first. Private sessions don't count. 0 makes every shortfall the same.",
  ],
  ["minShiftMinutes", "Shortest shift (minutes)", "A school program session right before or after a shift, with its drive, counts toward this. A program on its own is never too short."],
  ["maxShiftMinutes", "Longest shift (minutes)"],
  ["maxShiftsPerDay", "Shifts per person per day", "Counts shifts at the center and remote shifts. School program sessions don't count."],
];
const PREPARATION_FIELDS: NumberField[] = [
  ["minCenterMinutes", "Shortest center shift next to a school program (minutes)", "However much program time is next to it, a center shift is at least this long (or the shortest shift, if that's less)."],
  ["setupMinutes", "Setup before the first appointment (minutes)"],
  ["cleanupMinutes", "Cleanup after the last appointment (minutes)"],
  ["breakAfterMinutes", "Paid break for shifts of at least (minutes)"],
  ["breakMinutes", "Break length (minutes)"],
  ["homeTravelMinutes", "Travel allowance between home and the center (minutes)"],
];
const DEFAULT_FIELDS: NumberField[] = [
  ["publishLeadDays", "Employees see the schedule this many days ahead"],
  ["radiusCenterId", "Radius center ID"],
];

function CenterForm({ setup, groups, onSaved }: { setup: Setup; groups: SlingGroups | null; onSaved: (s: Setup) => void }) {
  const [settings, setSettings] = useState(setup.settings);
  const savedHours = setup.hours.map((h) => ({ weekday: h.weekday, start: h.open, end: h.close }));
  const [hours, setHours] = useState<Window[]>(savedHours);
  // The API may return the same windows in weekday order after a save.
  const windowKeys = (windows: Window[]) => windows.map((w) => `${w.weekday}/${w.start}/${w.end}`).sort().join(",");
  const dirty = (Object.keys(settings) as (keyof CenterSettings)[]).some((key) => settings[key] !== setup.settings[key]) ||
    windowKeys(hours) !== windowKeys(savedHours);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setStatus(null);
    try {
      const saved = await api<Setup>("/api/setup/center", { method: "PUT", body: { settings, hours } });
      onSaved(saved);
      setStatus("Saved.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }

  const numberField = ([key, label, hint]: NumberField) => (
    <label key={key}>
      {label}
      <input
        type="number"
        value={settings[key]}
        onChange={(e) => setSettings({ ...settings, [key]: Number(e.target.value) })}
        required
      />
      {hint && <small className="radius-note">{hint}</small>}
    </label>
  );
  const openDays = new Set(hours.map((h) => h.weekday)).size;
  const locationSelect = (key: "slingCenterLocationId" | "slingRemoteLocationId") => (
    <select
      value={settings[key] ?? ""}
      onChange={(e) => setSettings({ ...settings, [key]: e.target.value ? Number(e.target.value) : null })}
    >
      <option value="">Not set</option>
      {groups?.locations.map((l) => (
        <option key={l.id} value={l.id}>
          {l.name}
        </option>
      ))}
    </select>
  );

  return (
    <form className="panel center-form" onSubmit={save}>
      <h2>Center</h2>
      <Disclosure id="opening" title="Opening hours" preference="opening" hint={
        hours.length ? `${openDays} ${openDays === 1 ? "day" : "days"} open · ${settings.timezone}` : <span className="warn">No opening hours</span>
      }>
        <p className="radius-note">
          Days without hours are closed. Times blocked off in Radius (Scheduling → Center Availability → Blocked dates) are
          closed too: drafts don't staff them for the center, and no unbooked visits are expected then.
        </p>
        <WeekCalendar value={withKind(hours, "open")} onChange={(next) => setHours(stripKind(next))} kinds={OPEN_KIND} />

      </Disclosure>
      <Disclosure id="rules" title="Scheduling rules" hint={`Minimum on site · ${settings.minStaffOnSite} staff, ${settings.minSupervisorsOnSite} ${settings.minSupervisorsOnSite === 1 ? "supervisor" : "supervisors"}`}>
        <h3>Staffing & shift limits</h3>
        <div className="fields">
          {STAFFING_FIELDS.map(numberField)}
        </div>
        <Disclosure title="Breaks, travel & preparation" hint={`${settings.breakMinutes} min break · ${settings.setupMinutes} min setup`}>
          <div className="fields">
            {PREPARATION_FIELDS.map(numberField)}
            <label>
              Work time per travel time
              <input
                type="number"
                min={0}
                step={0.5}
                value={settings.minWorkTravelRatio}
                onChange={(e) => setSettings({ ...settings, minWorkTravelRatio: Number(e.target.value) })}
                required
              />
              <small className="radius-note">
                Drafts aim for at least this many minutes of work in person for each minute someone drives to the center and back that
                day (their drive is on the Roster tab). 0 turns it off.
              </small>
            </label>
            <label>
              Write-up per visit (minutes)
              <input
                type="number"
                min={0}
                step={0.5}
                value={settings.writeUpMinutes}
                onChange={(e) => setSettings({ ...settings, writeUpMinutes: Number(e.target.value) })}
                required
              />
              <small className="radius-note">
                Each tutor writes up their own students' visits, during a light load or before they leave, so drafts keep them on long
                enough to finish. Private sessions count; school programs don't (their shift times already include it). 0 turns it off.
              </small>
            </label>
          </div>
        </Disclosure>
        <Disclosure title="Draft generation & defaults" hint={`Generate on ${WEEKDAYS[settings.generateWeekday]}`}>
          <div className="fields">
            {DEFAULT_FIELDS.map(numberField)}
            <label>
              Generate next week's draft on
              <select value={settings.generateWeekday} onChange={(e) => setSettings({ ...settings, generateWeekday: Number(e.target.value) })}>
                {WEEKDAYS.map((d, i) => (
                  <option key={i} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Balance hours across the team
              <select value={settings.hourBalance} onChange={(e) => setSettings({ ...settings, hourBalance: Number(e.target.value) })}>
                <option value={0}>Off</option>
                <option value={1}>Light</option>
                <option value={2}>Strong</option>
              </select>
              <small className="radius-note">
                Drafts give everyone a similar share of their preferred hours (maximum hours without one), out of what they're
                available for that week. Light outweighs priority; strong also outweighs prefer times.
              </small>
            </label>
            <label>
              Keep to last week's days and times
              <select value={settings.weekConsistency} onChange={(e) => setSettings({ ...settings, weekConsistency: Number(e.target.value) })}>
                <option value={0}>Off</option>
                <option value={1}>Light</option>
                <option value={2}>Strong</option>
              </select>
              <small className="radius-note">
                Drafts prefer giving people the days and times they worked last week (in Sling or last week's draft), so the
                schedule stays predictable. Light settles ties; strong is worth an hour of labor per hour kept.
              </small>
            </label>
            <label>
              Time zone
              <input value={settings.timezone} onChange={(e) => setSettings({ ...settings, timezone: e.target.value })} required />
            </label>
          </div>

        </Disclosure>
      </Disclosure>
      <Disclosure id="locations" title="Sling locations" hint={settings.slingCenterLocationId == null ?
        <span className="warn">Center unmapped</span> : settings.slingRemoteLocationId == null ? "Center mapped · Remote unmapped" : "Center and remote mapped"}>
        {groups && groups.locations.length === 0 && <p className="radius-note">Link Sling to choose its locations.</p>}
        <div className="fields">
          <label>
            The center {locationSelect("slingCenterLocationId")}
          </label>
          <label>
            Remote shifts {locationSelect("slingRemoteLocationId")}
          </label>
        </div>

      </Disclosure>
      <div className="radius-actions">
        <button type="submit" className="radius-button" disabled={busy}>
          {busy ? "Saving…" : "Save center settings"}
        </button>
        {dirty && !busy && <span className="warn">Unsaved changes</span>}
        {status && !(dirty && status === "Saved.") && <span role="status" className="radius-note">{status}</span>}
      </div>
    </form>
  );
}

const NEW_PROGRAM: Omit<SchoolProgram, "id"> = {
  name: "",
  slingLocationId: null,
  instructorsNeeded: 2,
  travelMinutes: 10,
  active: true,
  sessions: [],
  closedDates: [],
};

function Programs({
  programs,
  hours,
  groups,
  employees,
  onEmployeesSaved,
  onSaved,
}: {
  programs: SchoolProgram[];
  hours: Window[];
  groups: SlingGroups | null;
  employees: Employee[] | null;
  onEmployeesSaved: (employees: Employee[]) => void;
  onSaved: (s: Setup) => void;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <Disclosure id="programs" title="School programs" hint={`${programs.filter((p) => p.active).length} active · ${programs.length} total`}>
      {programs.map((p) => (
        <Disclosure key={p.id} title={p.name} hint={p.active ? `${p.sessions.length} sessions · ${p.instructorsNeeded} instructors` : "Inactive"}>
          <ProgramForm program={p} hours={hours} groups={groups} onSaved={onSaved} />
          {employees && <ProgramStaff programId={p.id} employees={employees} onSaved={onEmployeesSaved} />}
        </Disclosure>
      ))}
      {adding ? (
        <ProgramForm
          program={NEW_PROGRAM}
          hours={hours}
          groups={groups}
          onSaved={(s) => {
            setAdding(false);
            onSaved(s);
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <button type="button" className="radius-secondary" onClick={() => setAdding(true)}>
          Add a program
        </button>
      )}
    </Disclosure>
  );
}

function ProgramForm({
  program,
  hours,
  groups,
  onSaved,
  onCancel,
}: {
  program: Omit<SchoolProgram, "id"> & { id?: number };
  hours: Window[];
  groups: SlingGroups | null;
  onSaved: (s: Setup) => void;
  onCancel?: () => void;
}) {
  const [p, setP] = useState(program);
  const [status, setStatus] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setStatus(null);
    try {
      const saved = await api<Setup>(p.id ? `/api/setup/programs/${p.id}` : "/api/setup/programs", {
        method: p.id ? "PUT" : "POST",
        body: p,
      });
      onSaved(saved);
      setStatus("Saved.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Couldn't save.");
    }
  }

  async function remove() {
    if (!p.id || !confirm(`Delete ${p.name}?`)) return;
    onSaved(await api<Setup>(`/api/setup/programs/${p.id}`, { method: "DELETE" }));
  }

  return (
    <form className="subpanel" onSubmit={save}>
      <div className="fields">
        <label>
          Name
          <input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} required />
        </label>
        <label>
          Sling location
          <select value={p.slingLocationId ?? ""} onChange={(e) => setP({ ...p, slingLocationId: e.target.value ? Number(e.target.value) : null })}>
            <option value="">Not set</option>
            {groups?.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Instructors needed
          <input type="number" min={1} value={p.instructorsNeeded} onChange={(e) => setP({ ...p, instructorsNeeded: Number(e.target.value) })} />
        </label>
        <label>
          Drive from the center (minutes, each way)
          <input type="number" min={0} value={p.travelMinutes} onChange={(e) => setP({ ...p, travelMinutes: Number(e.target.value) })} />
        </label>
        <label className="check">
          <input type="checkbox" checked={p.active} onChange={(e) => setP({ ...p, active: e.target.checked })} /> Active
        </label>
      </div>
      <h4>Sessions</h4>
      <WeekCalendar
        value={withKind(p.sessions, "session")}
        onChange={(next) => setP({ ...p, sessions: stripKind(next) })}
        kinds={SESSION_KIND}
        backdrop={hours}
        backdropLabel="Center open"
      />
      <ClosedDays value={p.closedDates} onChange={(closedDates) => setP({ ...p, closedDates })} />
      <div className="radius-actions">
        <button type="submit" className="radius-button">
          Save program
        </button>
        {onCancel && (
          <button type="button" className="radius-secondary" onClick={onCancel}>
            Cancel
          </button>
        )}
        {p.id && (
          <button type="button" className="radius-secondary" onClick={remove}>
            Delete
          </button>
        )}
        {status && <span className="radius-note">{status}</span>}
      </div>
    </form>
  );
}

/** A program's closed days (school breaks and holidays), saved with the program. */
function ClosedDays({ value, onChange }: { value: ProgramClosure[]; onChange: (next: ProgramClosure[]) => void }) {
  const [draft, setDraft] = useState({ start: "", end: "", note: "" });
  const valid = draft.start !== "" && (draft.end === "" || draft.end >= draft.start);
  function add() {
    if (!valid) return;
    const next = { start: draft.start, end: draft.end || draft.start, note: draft.note.trim() || null };
    onChange([...value, next].sort((a, b) => a.start.localeCompare(b.start)));
    setDraft({ start: "", end: "", note: "" });
  }
  return (
    <>
      <h4>Closed days</h4>
      <p className="radius-note">
        School breaks and holidays when this program doesn't run. Drafts don't staff its sessions on these days, and its
        recurring shifts are left out. Save the program to keep changes.
      </p>
      {value.length > 0 && (
        <ul className="plain-list">
          {value.map((c, i) => (
            <li key={`${c.start}|${c.end}|${i}`}>
              {formatDate(c.start)}
              {c.end !== c.start && ` – ${formatDate(c.end)}`}
              {c.note && `: ${c.note}`}{" "}
              <button type="button" className="link-button" onClick={() => onChange(value.filter((_, j) => j !== i))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="fields">
        <label>
          From
          <input type="date" value={draft.start} onChange={(e) => setDraft({ ...draft, start: e.target.value })} />
        </label>
        <label>
          To (optional)
          <input type="date" value={draft.end} min={draft.start || undefined} onChange={(e) => setDraft({ ...draft, end: e.target.value })} />
        </label>
        <label>
          Note
          <input value={draft.note} maxLength={100} placeholder="Winter break" onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
        </label>
        <button type="button" className="radius-secondary" disabled={!valid} onClick={add}>
          Add closed days
        </button>
      </div>
    </>
  );
}
