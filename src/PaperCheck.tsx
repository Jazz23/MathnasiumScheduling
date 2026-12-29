import { useCallback, useEffect, useRef, useState } from "react";
import { api, formatDate, formatTime, type AttendanceCheck, type Paper, type PaperSession, type PaperStudent, type PaperVisit } from "./api";

// The Paper Check tab, for a phone: photograph mastery checks and paper
// workout plans, and check them against Radius (server/paperCheck.ts). Papers
// stay on this page only until it's closed: nothing is stored.

type MasteryPaper = Extract<Paper, { kind: "mastery" }>;
type WorkoutPaper = Extract<Paper, { kind: "workout" }>;
type Card = { id: number; studentId: number | null } & Paper;

/** Handwriting stays readable at this size, and the photo is about 1 MB. */
const PHOTO_EDGE = 2400;

const radiusLink = (studentId: number) => `https://radius.mathnasium.com/Student/Details/${studentId}`;
const thisYear = () => String(new Date().getFullYear());
/** With its year when that isn't this one: the paper has none, so a misread date can land in another. */
const day = (date: string) => `${formatDate(date)}${date.startsWith(thisYear()) ? "" : `/${date.slice(0, 4)}`}`;
const visitText = (v: PaperVisit) => `${formatTime(v.arrival)}${v.minutes ? `, ${Math.round(v.minutes)} min` : ""}`;
const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

/** A photo made smaller, as base64 JPEG. */
async function shrink(file: File): Promise<string> {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, PHOTO_EDGE / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas.toDataURL("image/jpeg", 0.85).split(",")[1]!;
}

/** Both sides of a sheet as one plan, in order of date. A session photographed twice counts once. */
function joinSides(a: WorkoutPaper, b: WorkoutPaper): Pick<WorkoutPaper, "sessions" | "blankSessions"> {
  const key = (s: PaperSession) => `${s.date}|${s.start}`;
  const known = new Set(a.sessions.map(key));
  const sessions = [...a.sessions, ...b.sessions.filter((s) => !s.date || !known.has(key(s)))];
  sessions.sort((x, y) => (x.date ?? "9999").localeCompare(y.date ?? "9999") || (x.start ?? "").localeCompare(y.start ?? ""));
  return { sessions, blankSessions: a.blankSessions || b.blankSessions };
}

function PhotoButton({ label, camera, primary, disabled, onPhoto }: { label: string; camera: boolean; primary?: boolean; disabled: boolean; onPhoto: (file: File) => void }) {
  return (
    <label className={`photo-button ${primary ? "radius-button" : "radius-secondary"}`} aria-disabled={disabled}>
      {label}
      <input
        type="file"
        accept="image/*"
        capture={camera ? "environment" : undefined}
        disabled={disabled}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // so the same photo can be chosen again
          if (file) onPhoto(file);
        }}
      />
    </label>
  );
}

export function PaperCheck() {
  const [cards, setCards] = useState<Card[]>([]);
  const [students, setStudents] = useState<PaperStudent[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nextId, setNextId] = useState(1);

  /** Reads a photo. With `sideOf`, its workout plan is the other side of that card's. */
  async function read(file: File, sideOf?: Card & WorkoutPaper) {
    setBusy(true);
    setError(null);
    try {
      const data = await shrink(file).catch(() => {
        throw new Error("This browser can't open that photo. Try taking it with the camera button.");
      });
      const result = await api<{ papers: Paper[]; students: PaperStudent[] }>("/api/paper/read", { method: "POST", body: { mediaType: "image/jpeg", data } });
      setStudents(result.students);
      if (sideOf) {
        const side = result.papers.find((p) => p.kind === "workout");
        if (!side) throw new Error("No workout plan was found in that photo.");
        setCards((prev) => prev.map((c) => (c.id === sideOf.id && c.kind === "workout" ? { ...c, ...joinSides(c, side) } : c)));
        return;
      }
      if (result.papers.length === 0) throw new Error("No mastery check or workout plan was found in that photo.");
      const added = result.papers.map((p, i): Card => ({ ...p, id: nextId + i, studentId: p.studentIds.length === 1 ? p.studentIds[0]! : null }));
      setNextId(nextId + added.length);
      setCards((prev) => [...added, ...prev]);
    } catch (err) {
      setError(message(err, "Couldn't read the photo."));
    } finally {
      setBusy(false);
    }
  }

  const update = (id: number, change: (card: Card) => Card) => setCards((prev) => prev.map((c) => (c.id === id ? change(c) : c)));

  return (
    <section className="panel paper-check">
      <h2>Paper check</h2>
      <p className="radius-note">
        Photograph a mastery check or a paper workout plan, flat and filling the picture. Check that the student and
        what was read match the paper. Photos aren't saved.
      </p>
      <div className="radius-actions">
        <PhotoButton label={busy ? "Reading…" : "Take photo"} camera primary disabled={busy} onPhoto={(f) => void read(f)} />
        <PhotoButton label="Choose photo" camera={false} disabled={busy} onPhoto={(f) => void read(f)} />
      </div>
      {busy && <p className="radius-note" role="status">Reading the photo. This can take up to a minute.</p>}
      {error && <p className="radius-error" role="alert">{error}</p>}

      {cards.map((card) => (
        <article key={card.id} className="paper-card">
          <header>
            <h3>{card.kind === "mastery" ? "Mastery check" : "Workout plan"}</h3>
            <button type="button" className="link-button" onClick={() => setCards((prev) => prev.filter((c) => c.id !== card.id))}>Remove</button>
          </header>
          <label>
            Student {card.name ? <small className="radius-note">(paper says “{card.name}”)</small> : <small className="radius-note">(no name read)</small>}
            <select value={card.studentId ?? ""} onChange={(e) => update(card.id, (c) => ({ ...c, studentId: Number(e.target.value) || null }))}>
              <option value="">Choose the student…</option>
              {card.studentIds.length > 1 && (
                <optgroup label="Fits the name">
                  {students.filter((s) => card.studentIds.includes(s.studentId)).map((s) => <option key={s.studentId} value={s.studentId}>{s.name}</option>)}
                </optgroup>
              )}
              <optgroup label="Active students">
                {students.filter((s) => card.studentIds.length < 2 || !card.studentIds.includes(s.studentId)).map((s) => <option key={s.studentId} value={s.studentId}>{s.name}</option>)}
              </optgroup>
            </select>
          </label>
          {card.kind === "mastery" ? (
            <Mastery paper={card} studentId={card.studentId} />
          ) : (
            <Workout
              paper={card}
              studentId={card.studentId}
              onSessions={(sessions) => update(card.id, (c) => (c.kind === "workout" ? { ...c, sessions } : c))}
            >
              <PhotoButton label="Photograph other side" camera disabled={busy} onPhoto={(f) => void read(f, card)} />
            </Workout>
          )}
        </article>
      ))}
    </section>
  );
}

function Mastery({ paper, studentId }: { paper: MasteryPaper; studentId: number | null }) {
  return (
    <>
      <p>
        <strong>{paper.code ?? "PK number not read"}</strong>
        {paper.title && <> · {paper.title}</>}
      </p>
      {/* Radius' learning plan requests haven't been captured yet (docs/PLAN.md, "Paper check"). */}
      <p className="radius-note">
        The app can't look up mastery in Radius yet.{" "}
        {studentId && <a href={radiusLink(studentId)} target="_blank" rel="noreferrer">Open the student in Radius</a>}
      </p>
    </>
  );
}

function Workout({ paper, studentId, onSessions, children }: {
  paper: WorkoutPaper;
  studentId: number | null;
  onSessions: (sessions: PaperSession[]) => void;
  children: React.ReactNode;
}) {
  const { sessions, blankSessions } = paper;
  // The result, with what it's for: a change to the sessions or student makes it out of date.
  const [result, setResult] = useState<{ sessions: PaperSession[]; studentId: number; check: AttendanceCheck } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<PaperSession[] | null>(null);
  const dated = sessions.some((s) => s.date);
  // Only the latest request counts: an earlier one can answer after it.
  const request = useRef(0);

  const compare = useCallback(async (refresh: boolean) => {
    const id = ++request.current;
    if (!studentId || !dated) return;
    setError(null);
    try {
      const check = await api<AttendanceCheck>("/api/paper/attendance", { method: "POST", body: { studentId, sessions, blankSessions, refresh } });
      if (id === request.current) setResult({ sessions, studentId, check });
    } catch (err) {
      if (id === request.current) setError(message(err, "Couldn't read attendance from Radius."));
    }
  }, [studentId, sessions, blankSessions, dated]);

  useEffect(() => {
    void compare(false);
  }, [compare]);

  const check = result?.sessions === sessions && result.studentId === studentId ? result.check : null;
  const missing = check ? sessions.filter((s, i) => s.date && !check.visits[i]).length : 0;
  const unread = sessions.filter((s) => !s.date).length;
  const edit = (i: number, change: Partial<PaperSession>) => setEditing((prev) => prev && prev.map((s, j) => (j === i ? { ...s, ...change } : s)));

  return (
    <>
      {check && missing > 0 && (
        <p className="paper-alert" role="alert">
          {missing} {missing === 1 ? "session on the paper isn't" : "sessions on the paper aren't"} in Radius. Check the
          date was read right, then{" "}
          <a href={radiusLink(studentId!)} target="_blank" rel="noreferrer">add the attendance in Radius</a>.
        </p>
      )}
      {check && check.notOnPaper.length > 0 && (
        <p className="paper-alert" role="alert">
          In Radius but not on the paper: {check.notOnPaper.map((v) => `${day(v.date)} ${visitText(v)}`).join("; ")}.
        </p>
      )}
      {check && check.later.length > 0 && (
        <p className="paper-warn">
          The paper has empty blocks, but Radius has later sessions, which may be on a newer sheet:{" "}
          {check.later.map((v) => `${day(v.date)} ${visitText(v)}`).join("; ")}.
        </p>
      )}
      {unread > 0 && (
        <p className="paper-warn">
          {unread} {unread === 1 ? "session's date" : "sessions' dates"} couldn't be read, so {unread === 1 ? "it wasn't" : "they weren't"} checked. Use Correct reading to enter {unread === 1 ? "it" : "them"}.
        </p>
      )}
      {check && missing === 0 && unread === 0 && check.notOnPaper.length === 0 && <p className="paper-ok">{sessions.length === 1 ? "The session is" : `All ${sessions.length} sessions are`} in Radius.</p>}
      {sessions.length === 0 && <p className="paper-warn">No sessions were read.</p>}

      {editing ? (
        <>
          <ul className="paper-sessions">
            {editing.map((s, i) => (
              <li key={i} className="editing">
                <input type="date" aria-label={`Session ${i + 1} date`} value={s.date ?? ""} onChange={(e) => edit(i, { date: e.target.value || null })} />
                <input type="time" aria-label={`Session ${i + 1} time in`} value={s.start ?? ""} onChange={(e) => edit(i, { start: e.target.value || null })} />
                <input type="time" aria-label={`Session ${i + 1} time out`} value={s.end ?? ""} onChange={(e) => edit(i, { end: e.target.value || null })} />
                <button type="button" className="link-button" aria-label={`Remove session ${i + 1}`} onClick={() => setEditing(editing.filter((_, j) => j !== i))}>Remove</button>
              </li>
            ))}
          </ul>
          <div className="radius-actions">
            <button type="button" className="radius-button" onClick={() => { onSessions(editing); setEditing(null); }}>Check these</button>
            <button type="button" className="radius-secondary" onClick={() => setEditing([...editing, { date: null, start: null, end: null }])}>Add session</button>
            <button type="button" className="radius-secondary" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </>
      ) : (
        <>
          <ul className="paper-sessions">
            {sessions.map((s, i) => {
              const visit = check?.visits[i];
              return (
                <li key={i}>
                  <span>
                    <strong>{s.date ? day(s.date) : "Date not read"}</strong> {s.start ? formatTime(s.start) : "?"} – {s.end ? formatTime(s.end) : "?"}
                  </span>
                  {check && s.date && (visit ? <span className="paper-ok">In Radius: {visitText(visit)}</span> : <span className="paper-missing">Not in Radius</span>)}
                </li>
              );
            })}
          </ul>
          <div className="radius-actions">
            {children}
            <button type="button" className="radius-secondary" onClick={() => setEditing(sessions)}>Correct reading</button>
            {check && <button type="button" className="radius-secondary" onClick={() => void compare(true)}>Read Radius again</button>}
          </div>
        </>
      )}
      {!studentId && <p className="radius-note">Choose the student to check attendance.</p>}
      {studentId && dated && !check && !error && <p className="radius-note" role="status">Reading Radius…</p>}
      {error && (
        <p className="radius-error" role="alert">
          {error} <button type="button" className="link-button" onClick={() => void compare(false)}>Try again</button>
        </p>
      )}
    </>
  );
}
