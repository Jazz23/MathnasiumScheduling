import { useCallback, useEffect, useRef, useState } from "react";
import { api, formatTime, type AttendanceEntry, type PaperStudent } from "./api";
import { message, PaperCheck, radiusLink, StudentInput, useStudents } from "./PaperCheck";

// The Attendance tab: one student's attendance from Radius, newest first,
// loading more as the page is scrolled, and the check of a photographed
// workout plan (src/PaperCheck.tsx).

/** "12/29", with its year when that isn't this one. */
const shortDate = (date: string) => {
  const [year, month, day] = date.split("-").map(Number);
  return `${month}/${day}${year === new Date().getFullYear() ? "" : `/${year}`}`;
};
/** A booking the student cancelled or didn't come to. */
const missed = (e: AttendanceEntry) => !e.arrival && /cancel|no.?show/i.test(e.status);
const entryKey = (e: AttendanceEntry) => `${e.id}|${e.date}|${e.arrival}|${e.booked}|${e.status}`;

interface History {
  student: PaperStudent;
  entries: AttendanceEntry[];
  /** Pages read so far. */
  pages: number;
  /** Whether Radius has more. */
  more: boolean;
  total: number;
}

export function Attendance() {
  const { students, error: studentsError, retry } = useStudents();
  const [name, setName] = useState("");
  const [history, setHistory] = useState<History | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const end = useRef<HTMLDivElement>(null);
  // Only the latest request counts: another student may be picked meanwhile.
  const request = useRef(0);

  const load = useCallback(async (from: History) => {
    const id = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const page = from.pages + 1;
      const next = await api<{ entries: AttendanceEntry[]; total: number; more: boolean }>("/api/paper/history", { method: "POST", body: { studentId: from.student.studentId, page } });
      if (id !== request.current) return;
      // A visit added in Radius meanwhile moves the pages along, so some can come twice.
      const known = new Set(from.entries.map(entryKey));
      setHistory({ ...from, pages: page, total: next.total, more: next.more, entries: [...from.entries, ...next.entries.filter((e) => !known.has(entryKey(e)))] });
    } catch (err) {
      if (id === request.current) setError(message(err, "Couldn't read attendance from Radius."));
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, []);

  function show(student: PaperStudent) {
    const empty: History = { student, entries: [], pages: 0, more: true, total: 0 };
    setName(student.name);
    setHistory(empty);
    input.current?.blur(); // puts a phone's keyboard away
    void load(empty);
  }

  // Reads the next page when the end of the list comes into view.
  useEffect(() => {
    if (!history?.more || history.pages === 0 || loading || error || !end.current) return;
    const observer = new IntersectionObserver((seen) => {
      if (seen.some((s) => s.isIntersecting)) void load(history);
    });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [history, loading, error, load]);

  return (
    <section className="panel paper-check">
      <h2>Attendance</h2>
      <div className="paper-find">
        <StudentInput label="Student" placeholder="Type a name" students={students ?? []} value={name} inputRef={input} onType={setName} onPick={show} />
        {!students && !studentsError && <p className="radius-note" role="status">Loading the students…</p>}
        {studentsError && <p className="radius-error" role="alert">{studentsError} <button type="button" className="link-button" onClick={retry}>Try again</button></p>}
      </div>

      <details className="paper-photo">
        <summary>Check a paper workout plan</summary>
        <PaperCheck kind="workout" />
      </details>

      {history && (
        <div className="history">
          <h3>{history.student.name}</h3>
          <p className="radius-note">
            {history.pages > 0 && <>{history.total} {history.total === 1 ? "entry" : "entries"}, with no-shows and cancellations · </>}
            <a href={radiusLink(history.student.studentId)} target="_blank" rel="noreferrer">Open in Radius</a>
            {history.pages > 0 && <> · <button type="button" className="link-button" onClick={() => show(history.student)}>Refresh</button></>}
          </p>
          <ol>
            {history.entries.map((e) => (
              <li key={entryKey(e)} className={missed(e) ? "missed" : undefined}>
                <strong>{shortDate(e.date)}</strong>
                {/* A missed booking has no times of its own, so it shows the booked ones. */}
                <span>{e.arrival ? `${formatTime(e.arrival)} – ${e.departure ? formatTime(e.departure) : ""}` : (e.booked?.replace(" - ", " – ") ?? "No times")}</span>
                <small>
                  {!e.arrival && <em>{e.status}</em>}
                  {[
                    e.arrival && !e.departure && "Not signed out",
                    e.arrival && e.departure && e.minutes !== null && `${e.minutes} min`,
                    e.arrival && e.status !== "Attended" && e.status,
                    e.delivery !== "In-Center" && e.delivery,
                    e.enrollment,
                  ].filter(Boolean).join(" · ")}
                </small>
              </li>
            ))}
          </ol>
          {history.pages > 0 && history.total === 0 && <p className="radius-note">Radius has no attendance for this student.</p>}
          {loading && <p className="radius-note" role="status">{history.pages === 0 ? "Reading Radius…" : "Loading more…"}</p>}
          {error && <p className="radius-error" role="alert">{error} <button type="button" className="link-button" onClick={() => void load(history)}>Try again</button></p>}
          {!loading && !history.more && history.total > 0 && <p className="radius-note">That's everything.</p>}
          <div ref={end} className="history-end" />
        </div>
      )}
    </section>
  );
}
