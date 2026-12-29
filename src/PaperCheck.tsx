import { useCallback, useEffect, useId, useRef, useState } from "react";
import { api, formatDate, formatTime, type AttendanceCheck, type Paper, type PaperEnrollment, type PaperSession, type PaperStudent, type PaperVisit, type PlanItem } from "./api";

// The Mastery Checks tab, and the workout plan check in the Attendance tab
// (src/Attendance.tsx), for a phone: photograph a paper, or type a mastery
// check, and check it against Radius (server/paperCheck.ts). Papers stay on
// the page only until it's closed: nothing is stored.

type MasteryPaper = Extract<Paper, { kind: "mastery" }>;
type WorkoutPaper = Extract<Paper, { kind: "workout" }>;
type Card = { id: number; studentId: number | null; typed?: boolean } & Paper;

/** Handwriting stays readable at this size, and the photo is about 1 MB. */
const PHOTO_EDGE = 2400;

export const radiusLink = (studentId: number) => `https://radius.mathnasium.com/Student/Details/${studentId}`;
const thisYear = () => String(new Date().getFullYear());
/** With its year when that isn't this one: the paper has none, so a misread date can land in another. */
export const day = (date: string) => `${formatDate(date)}${date.startsWith(thisYear()) ? "" : `/${date.slice(0, 4)}`}`;
const visitText = (v: PaperVisit) => `${formatTime(v.arrival)}${v.minutes ? `, ${Math.round(v.minutes)} min` : ""}`;
export const message = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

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

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const MAX_SUGGESTIONS = 8;

/** The students whose names have a word starting with each word typed, active ones first. */
function suggest(typed: string, students: PaperStudent[]): PaperStudent[] {
  const words = plain(typed).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const fits = students.filter((s) => {
    const own = plain(s.name).split(/[\s-]+/);
    return words.every((w) => own.some((o) => o.startsWith(w)));
  });
  return [...fits.filter((s) => s.active), ...fits.filter((s) => !s.active)].slice(0, MAX_SUGGESTIONS);
}

/** Everyone in Radius, active or not, for the suggestions. Null until read. */
export function useStudents() {
  const [students, setStudents] = useState<PaperStudent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    api<{ students: PaperStudent[] }>("/api/paper/students")
      .then((r) => setStudents(r.students))
      .catch((err: unknown) => setError(message(err, "Couldn't read the students from Radius.")));
  }, [attempt]);
  const retry = () => {
    setError(null);
    setAttempt((n) => n + 1);
  };
  return { students, error, retry };
}

/** A student's name with suggestions while typing: arrow keys and Enter, or a tap. */
export function StudentInput({ label, placeholder, autoFocus, students, value, inputRef, onType, onPick }: {
  label: string;
  placeholder?: string;
  autoFocus?: boolean;
  students: PaperStudent[];
  value: string;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onType: (name: string) => void;
  onPick: (student: PaperStudent) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const found = open ? suggest(value, students) : [];
  const pick = (s: PaperStudent) => {
    setOpen(false);
    onPick(s);
  };

  return (
    <div className="name-input">
      <label htmlFor={id}>{label}</label>
      <input
        ref={inputRef}
        id={id}
        autoFocus={autoFocus}
        placeholder={placeholder}
        required
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={found.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={found[at] ? `${id}-${found[at].studentId}` : undefined}
        value={value}
        onChange={(e) => { onType(e.target.value); setOpen(true); setAt(0); }}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (found.length === 0) return;
          if (e.key === "ArrowDown") setAt((at + 1) % found.length);
          else if (e.key === "ArrowUp") setAt((at + found.length - 1) % found.length);
          else if (e.key === "Enter") pick(found[at]!);
          else if (e.key === "Escape") setOpen(false);
          else return;
          e.preventDefault();
        }}
      />
      {found.length > 0 && (
        <ul id={`${id}-list`} role="listbox" aria-label="Students">
          {found.map((s, i) => (
            <li
              key={s.studentId}
              id={`${id}-${s.studentId}`}
              role="option"
              aria-selected={i === at}
              onMouseDown={(e) => e.preventDefault()} // keeps the focus, so the list is still there for the click
              onMouseMove={() => setAt(i)}
              onClick={() => pick(s)}
            >
              {s.name}
              {!s.active && <small>No active enrollment</small>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A mastery check's student and PK number, typed. Stays open after each, for a pile of papers. */
function EnterMastery({ onEnter, onClose }: { onEnter: (name: string, code: string, studentId: number | null) => Promise<void>; onClose: () => void }) {
  // Without the suggestions, a whole name still works.
  const { students } = useStudents();
  const [name, setName] = useState("");
  /** The student picked from the suggestions: names can be shared. */
  const [picked, setPicked] = useState<number | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await onEnter(name.trim(), code.trim(), picked);
      setName("");
      setPicked(null);
      setCode("");
      nameInput.current?.focus();
    } catch (err) {
      setError(message(err, "Couldn't check that."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="paper-card" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <StudentInput
        label="Student"
        autoFocus
        students={students ?? []}
        value={name}
        inputRef={nameInput}
        onType={(typed) => { setName(typed); setPicked(null); }}
        onPick={(s) => { setName(s.name); setPicked(s.studentId); codeInput.current?.focus(); }}
      />
      <label>
        PK number
        <input ref={codeInput} required autoComplete="off" placeholder="3005 or PK-3005-00" value={code} onChange={(e) => setCode(e.target.value)} />
      </label>
      {error && <p className="radius-error" role="alert">{error}</p>}
      <div className="radius-actions">
        <button type="submit" className="radius-button" disabled={busy || !name.trim() || !code.trim()}>{busy ? "Checking…" : "Check"}</button>
        <button type="button" className="radius-secondary" onClick={onClose}>Close</button>
      </div>
    </form>
  );
}

const KINDS = { mastery: "mastery check", workout: "workout plan" } as const;

/** Checks photographed papers of one kind; mastery checks can be typed too. */
export function PaperCheck({ kind }: { kind: Paper["kind"] }) {
  const [cards, setCards] = useState<Card[]>([]);
  const [students, setStudents] = useState<PaperStudent[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nextId, setNextId] = useState(1);
  const [entering, setEntering] = useState(false);

  function addPapers(papers: Paper[], typed: boolean) {
    const added = papers.map((p, i): Card => ({ ...p, id: nextId + i, typed, studentId: p.studentIds.length === 1 ? p.studentIds[0]! : null }));
    setNextId(nextId + added.length);
    setCards((prev) => [...added, ...prev]);
  }

  async function enter(name: string, code: string, studentId: number | null) {
    const result = await api<{ papers: Paper[]; students: PaperStudent[] }>("/api/paper/enter", { method: "POST", body: { name, code, studentId } });
    setStudents(result.students);
    addPapers(result.papers, true);
  }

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
      const papers = result.papers.filter((p) => p.kind === kind);
      if (papers.length === 0) {
        throw new Error(
          result.papers.length === 0
            ? `No ${KINDS[kind]} was found in that photo.`
            : kind === "mastery"
              ? "That's a workout plan. Check it in the Attendance tab."
              : "That's a mastery check. Check it in the Mastery Checks tab.",
        );
      }
      addPapers(papers, false);
    } catch (err) {
      setError(message(err, "Couldn't read the photo."));
    } finally {
      setBusy(false);
    }
  }

  const update = (id: number, change: (card: Card) => Card) => setCards((prev) => prev.map((c) => (c.id === id ? change(c) : c)));

  return (
    <section className={kind === "mastery" ? "panel paper-check" : "paper-check"}>
      {kind === "mastery" && <h2>Mastery checks</h2>}
      <p className="radius-note">
        Photograph a {KINDS[kind]}, flat and filling the picture{kind === "mastery" && ", or type its student and PK number"}.
        Check that the student and what was read match the paper. Photos aren't saved.
      </p>
      <div className="radius-actions">
        <PhotoButton label={busy ? "Reading…" : "Take photo"} camera primary disabled={busy} onPhoto={(f) => void read(f)} />
        <PhotoButton label="Choose photo" camera={false} disabled={busy} onPhoto={(f) => void read(f)} />
        {kind === "mastery" && !entering && <button type="button" className="radius-secondary" onClick={() => setEntering(true)}>Type mastery check</button>}
      </div>
      {entering && <EnterMastery onEnter={enter} onClose={() => setEntering(false)} />}
      {busy && <p className="radius-note" role="status">Reading the photo. This can take up to a minute.</p>}
      {error && <p className="radius-error" role="alert">{error}</p>}

      {cards.map((card) => (
        <article key={card.id} className="paper-card">
          <header>
            <h3>{card.kind === "mastery" ? "Mastery check" : "Workout plan"}</h3>
            <button type="button" className="link-button" onClick={() => setCards((prev) => prev.filter((c) => c.id !== card.id))}>Remove</button>
          </header>
          <label>
            Student {card.typed ? null : card.name ? <small className="radius-note">(paper says “{card.name}”)</small> : <small className="radius-note">(no name read)</small>}
            <select value={card.studentId ?? ""} onChange={(e) => update(card.id, (c) => ({ ...c, studentId: Number(e.target.value) || null }))}>
              <option value="">Choose the student…</option>
              {card.studentIds.length > 1 && (
                <optgroup label="Fits the name">
                  {students.filter((s) => card.studentIds.includes(s.studentId)).map((s) => <option key={s.studentId} value={s.studentId}>{s.name}</option>)}
                </optgroup>
              )}
              {[true, false].map((active) => (
                <optgroup key={String(active)} label={active ? "Active students" : "No active enrollment"}>
                  {students
                    .filter((s) => s.active === active && (card.studentIds.length < 2 || !card.studentIds.includes(s.studentId)))
                    .map((s) => <option key={s.studentId} value={s.studentId}>{s.name}</option>)}
                </optgroup>
              ))}
            </select>
            {students.some((s) => s.studentId === card.studentId && !s.active) && <small className="radius-note">No active enrollment in Radius.</small>}
          </label>
          {card.kind === "mastery" ? (
            <Mastery
              paper={card}
              studentId={card.studentId}
              onCode={(code) => update(card.id, (c) => (c.kind === "mastery" ? { ...c, code, title: null } : c))}
            />
          ) : (
            <Workout
              paper={card}
              studentId={card.studentId}
              studentName={students.find((s) => s.studentId === card.studentId)?.name ?? ""}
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

function Mastery({ paper, studentId, onCode }: { paper: MasteryPaper; studentId: number | null; onCode: (code: string) => void }) {
  const { code } = paper;
  // The result, with what it's for: another student or code makes it out of date.
  const [result, setResult] = useState<{ code: string; studentId: number; items: PlanItem[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [marking, setMarking] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const request = useRef(0);

  const look = useCallback(async () => {
    const id = ++request.current;
    setError(null);
    if (!studentId || !code) return;
    try {
      const { items } = await api<{ items: PlanItem[] }>("/api/paper/mastery", { method: "POST", body: { studentId, code } });
      if (id === request.current) setResult({ code, studentId, items });
    } catch (err) {
      if (id === request.current) setError(message(err, "Couldn't read the learning plan from Radius."));
    }
  }, [studentId, code]);

  useEffect(() => {
    void look();
  }, [look]);

  async function mark(item: PlanItem) {
    if (!confirm(`Mark ${item.code} ${item.title} as mastered in Radius?`)) return;
    setMarking(true);
    try {
      await api("/api/paper/master", { method: "POST", body: { studentId, assignmentId: item.assignmentId } });
      await look();
    } catch (err) {
      setError(message(err, "Couldn't mark it as mastered."));
    } finally {
      setMarking(false);
    }
  }

  const items = result && result.code === code && result.studentId === studentId ? result.items : null;

  return (
    <>
      {editing === null ? (
        <p>
          <strong>{code ?? "PK number not read"}</strong>
          {paper.title && <> · {paper.title}</>}{" "}
          <button type="button" className="link-button" disabled={marking} onClick={() => setEditing(code ?? "")}>Correct number</button>
        </p>
      ) : (
        <form className="radius-actions" onSubmit={(e) => { e.preventDefault(); if (editing.trim()) { onCode(editing.trim().toUpperCase()); setEditing(null); } }}>
          <input aria-label="PK number" placeholder="PK-3005-00" value={editing} onChange={(e) => setEditing(e.target.value)} />
          <button type="submit" className="radius-button">Check this</button>
          <button type="button" className="radius-secondary" onClick={() => setEditing(null)}>Cancel</button>
        </form>
      )}
      {!studentId && <p className="radius-note">Choose the student to check mastery.</p>}
      {studentId && code && !items && !error && <p className="radius-note" role="status">Reading Radius…</p>}
      {items?.length === 0 && <p className="paper-warn">This PK isn't in the student's learning plans. Check the number and the student.</p>}
      {items?.map((item) => {
        const plan = `${item.plan}${item.active ? "" : " (inactive plan)"}`;
        if (item.mastered) return <p key={item.assignmentId} className="paper-ok">Mastered in Radius: {plan}.</p>;
        if (!item.completedOn) return <p key={item.assignmentId} className="paper-warn">Not completed in Radius yet: {plan}.</p>;
        return (
          <div key={item.assignmentId} className="paper-alert" role="alert">
            Completed {day(item.completedOn)} but not marked as mastered: {plan}.
            {item.canMaster ? (
              <div className="radius-actions">
                <button type="button" className="radius-button" disabled={marking} onClick={() => void mark(item)}>{marking ? "Marking…" : "Mark as mastered"}</button>
              </div>
            ) : " Radius doesn't allow marking it."}
          </div>
        );
      })}
      {error && (
        <p className="radius-error" role="alert">
          {error} <button type="button" className="link-button" onClick={() => void look()}>Read Radius again</button>
        </p>
      )}
      {studentId && <p className="radius-note"><a href={radiusLink(studentId)} target="_blank" rel="noreferrer">Open the student in Radius</a></p>}
    </>
  );
}

/** Adds one session of a workout plan to Radius, after showing exactly what will be added. */
function AddSession({ session, studentId, studentName, onAdded }: { session: PaperSession; studentId: number; studentName: string; onAdded: () => void }) {
  const [enrollments, setEnrollments] = useState<PaperEnrollment[] | null>(null);
  const [enrollmentId, setEnrollmentId] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { date, start, end } = session;

  if (!date || !start || !end || start >= end) return <small className="radius-note">To add it, enter both times with Correct reading.</small>;

  async function begin() {
    setOpen(true);
    setError(null);
    if (enrollments) return;
    try {
      const found = (await api<{ enrollments: PaperEnrollment[] }>("/api/paper/enrollments", { method: "POST", body: { studentId } })).enrollments;
      setEnrollments(found);
      if (found.length === 1) setEnrollmentId(found[0]!.id);
    } catch (err) {
      setError(message(err, "Couldn't read the student's enrollments from Radius."));
    }
  }

  async function add() {
    setBusy(true);
    setError(null);
    try {
      await api("/api/paper/session", { method: "POST", body: { studentId, enrollmentId, date, start, end } });
      onAdded();
    } catch (err) {
      setError(message(err, "Couldn't add the session."));
      setBusy(false);
    }
  }

  if (!open) return <button type="button" className="link-button" onClick={() => void begin()}>Add to Radius</button>;
  return (
    <div className="paper-add">
      <p>Add an attendance in Radius for <strong>{studentName}</strong>: {day(date)}, {formatTime(start)} – {formatTime(end)}?</p>
      {enrollments?.length === 0 && <p className="paper-warn">Radius has no enrollment for this student that a session can go on.</p>}
      {enrollments?.length === 1 && <p className="radius-note">On {enrollments[0]!.name}</p>}
      {enrollments && enrollments.length > 1 && (
        <select aria-label="Enrollment" value={enrollmentId ?? ""} onChange={(e) => setEnrollmentId(Number(e.target.value) || null)}>
          <option value="">Choose the enrollment…</option>
          {enrollments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
      )}
      {!enrollments && !error && <p className="radius-note" role="status">Reading Radius…</p>}
      {error && <p className="radius-error" role="alert">{error}</p>}
      <div className="radius-actions">
        <button type="button" className="radius-button" disabled={busy || !enrollmentId} onClick={() => void add()}>{busy ? "Adding…" : "Add attendance"}</button>
        <button type="button" className="radius-secondary" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </div>
  );
}

function Workout({ paper, studentId, studentName, onSessions, children }: {
  paper: WorkoutPaper;
  studentId: number | null;
  studentName: string;
  onSessions: (sessions: PaperSession[]) => void;
  children: React.ReactNode;
}) {
  const { sessions, blankSessions } = paper;
  // The result, with what it's for: a change to the sessions or student makes it out of date.
  const [result, setResult] = useState<{ sessions: PaperSession[]; studentId: number; check: AttendanceCheck } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<PaperSession[] | null>(null);
  const dated = sessions.some((s) => s.date);
  // Sessions added here, by student and date: not offered again, even if Radius' report shows them late.
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set());
  const isAdded = (s: PaperSession) => added.has(`${studentId}|${s.date}`);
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
  const missing = check ? sessions.filter((s, i) => s.date && !check.visits[i] && !isAdded(s)).length : 0;
  const unread = sessions.filter((s) => !s.date).length;
  const edit = (i: number, change: Partial<PaperSession>) => setEditing((prev) => prev && prev.map((s, j) => (j === i ? { ...s, ...change } : s)));

  return (
    <>
      {check && missing > 0 && (
        <p className="paper-alert" role="alert">
          {missing} {missing === 1 ? "session on the paper isn't" : "sessions on the paper aren't"} in Radius. Check the
          date and times were read right, then use Add to Radius, or{" "}
          <a href={radiusLink(studentId!)} target="_blank" rel="noreferrer">open the student in Radius</a>.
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
                  {check && s.date && (visit ? <span className="paper-ok">In Radius: {visitText(visit)}</span> : isAdded(s) ? <span className="paper-ok">Added to Radius</span> : <span className="paper-missing">Not in Radius</span>)}
                  {check && s.date && !visit && !isAdded(s) && (
                    <AddSession
                      key={`${studentId}|${s.date}|${s.start}|${s.end}`}
                      session={s}
                      studentId={studentId!}
                      studentName={studentName}
                      onAdded={() => { setAdded((prev) => new Set(prev).add(`${studentId}|${s.date}`)); void compare(true); }}
                    />
                  )}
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
