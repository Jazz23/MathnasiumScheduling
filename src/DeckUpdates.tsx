import { useCallback, useEffect, useState } from "react";
import { api, formatDate, formatTime, type DeckUpdateStudent, type DeckUpdates as Data } from "./api";
import { Disclosure } from "./Disclosure";

// The Deck Updates tab: students whose Digital Workout Plan entry in Radius
// asked for a deck update, grouped by where they're taught (the center or a
// school program). A request is done once a deck is made after the session,
// an assessment is added for the student that day or later, or the director marks it
// done here (server/deckUpdates.ts).

/** How long to wait before reading more students' decks (Radius limits how fast the app can ask). */
const RECHECK_MS = 60_000;

const when = (at: string) => (at.length > 10 ? `${formatDate(at.slice(0, 10))} ${formatTime(at.slice(11))}` : formatDate(at));
const decks = (s: DeckUpdateStudent) => [s.latest.primary && "Primary", s.latest.secondary && "Secondary"].filter(Boolean).join(", ");
const radiusLink = (studentId: number) => `https://radius.mathnasium.com/Student/Details/${studentId}`;

/** Later sessions that didn't ask for a deck update: listed when few, counted when many. */
function notNeededText(dates: string[]): string {
  if (dates.length === 1) return `Not needed in a later session on ${formatDate(dates[0]!)}`;
  if (dates.length <= 3) return `Not needed in later sessions on ${dates.map(formatDate).join(", ")}`;
  return `Not needed in ${dates.length} later sessions, the latest on ${formatDate(dates.at(-1)!)}`;
}

function doneText(done: NonNullable<DeckUpdateStudent["done"]>): string {
  if (done.by === "deck") return `Deck made ${when(done.at)}`;
  if (done.by === "assessment") return `Assessment added ${when(done.at)}`;
  return "Marked done";
}

export function DeckUpdates({ onOpenCount }: { onOpenCount: (count: number | null) => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState<number | null>(null);

  const load = useCallback(async (refresh = false) => {
    setBusy(true);
    setError(null);
    try {
      const next = await api<Data>(`/api/deck-updates${refresh ? "?refresh=1" : ""}`);
      setData(next);
      onOpenCount(next.students.filter((s) => !s.done).length);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't read deck updates from Radius.");
    } finally {
      setBusy(false);
    }
  }, [onOpenCount]);

  useEffect(() => {
    void load();
  }, [load]);

  // Some students' decks are still to be read: read more in a minute.
  useEffect(() => {
    if (!data?.unchecked) return;
    const timer = window.setTimeout(() => void load(), RECHECK_MS);
    return () => window.clearTimeout(timer);
  }, [data, load]);

  async function mark(s: DeckUpdateStudent, done: boolean) {
    setSaving(s.studentId);
    setError(null);
    try {
      await api(`/api/deck-updates/${s.studentId}/done`, done ? { method: "PUT", body: { through: s.latest.at } } : { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save.");
    } finally {
      setSaving(null);
    }
  }

  const open = data?.students.filter((s) => !s.done) ?? [];
  const done = data?.students.filter((s) => s.done) ?? [];
  const locationName = (key: string) => data?.locations.find((l) => l.key === key)?.name ?? key;

  return (
    <section className="panel">
      <h2>Deck updates</h2>
      <p className="radius-note">
        Students whose Digital Workout Plan entry in Radius asked for a primary or secondary deck update
        {data ? ` since ${formatDate(data.since)}` : ""}. A request is done when a deck is made for the student after
        the session ends, when an assessment is added for them that day or later (its pages stand in for a deck), or when you mark it done. A newer request opens it
        again. Each list shows the soonest bookings first, followed by students with no session booked in Radius in the next year.
      </p>
      <div className="radius-actions">
        <button type="button" className="radius-button" onClick={() => void load(true)} disabled={busy}>
          {busy ? "Reading Radius…" : "Refresh"}
        </button>
        {error && <span className="radius-error" role="alert">{error}</span>}
      </div>
      {data && data.unchecked > 0 && (
        <p className="radius-note" role="status">
          {data.unchecked} {data.unchecked === 1 ? "student is" : "students are"} still to be checked for new decks and
          assessments in Radius, which limits how fast the app can ask, so they show as open for now. Checking again in a
          minute. Open students' assessments are checked again every few hours, or when you press Refresh.
        </p>
      )}
      {data?.notes.map((n) => <p key={n} className="radius-note">{n}</p>)}
      {!data && !error && <p className="radius-note">Reading Radius…</p>}

      {data &&
        data.locations.map((loc) => {
          const rows = open.filter((s) => s.location === loc.key);
          return (
            <div key={loc.key}>
              <h3>
                {loc.name} <small className="radius-note">· {rows.length} open</small>
              </h3>
              {rows.length === 0 ? (
                <p className="radius-note">No open deck updates.</p>
              ) : (
                <div className="grid-scroll">
                  <table className="demand-grid">
                    <thead>
                      <tr>
                        <th>Student</th>
                        <th aria-sort="ascending">Next session</th>
                        <th>Deck</th>
                        <th title="Sessions that asked for a deck update since the last deck, assessment or mark">Asked in sessions on</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((s) => (
                        <tr key={s.studentId}>
                          <th>
                            <a href={radiusLink(s.studentId)} target="_blank" rel="noreferrer">{s.name ?? `Student ${s.studentId}`}</a>
                          </th>
                          <td>{s.nextSession ? when(s.nextSession) : "None booked"}</td>
                          <td>{decks(s)}</td>
                          <td>
                            {s.flagged.map(formatDate).join(", ")}
                            {s.laterNotNeeded.length > 0 && (
                              <div className="radius-note">
                                {notNeededText(s.laterNotNeeded)}, but no new deck or assessment was added.
                              </div>
                            )}
                          </td>
                          <td>
                            <button type="button" className="link-button" onClick={() => void mark(s, true)} disabled={saving !== null}>
                              {saving === s.studentId ? "Saving…" : "Mark done"}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })}

      {data && done.length > 0 && (
        <Disclosure title={`Done (${done.length})`} hint="soonest session first">
          <div className="grid-scroll">
            <table className="demand-grid">
              <thead>
                <tr>
                  <th>Student</th>
                  <th aria-sort="ascending">Next session</th>
                  <th>Where</th>
                  <th>Last asked</th>
                  <th>Done by</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {done.map((s) => (
                  <tr key={s.studentId}>
                    <th>
                      <a href={radiusLink(s.studentId)} target="_blank" rel="noreferrer">{s.name ?? `Student ${s.studentId}`}</a>
                    </th>
                    <td>{s.nextSession ? when(s.nextSession) : "None booked"}</td>
                    <td>{locationName(s.location)}</td>
                    <td>{formatDate(s.latest.date)}</td>
                    <td>{doneText(s.done!)}</td>
                    <td>
                      {s.done!.by === "manual" && (
                        <button type="button" className="link-button" onClick={() => void mark(s, false)} disabled={saving !== null}>
                          {saving === s.studentId ? "Saving…" : "Undo"}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Disclosure>
      )}
    </section>
  );
}
