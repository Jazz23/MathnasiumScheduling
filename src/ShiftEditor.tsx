import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatDate, type Draft } from "./api";
import type { Editing } from "./scheduleModel";

// Changes, adds or removes one of a draft's shifts, in a modal dialog over the
// page: Escape or a click on the backdrop cancels.
export function ShiftEditor({
  shift,
  draft,
  busy,
  error,
  onSave,
  onRemove,
  onCancel,
}: {
  shift: Editing;
  draft: Draft;
  busy: boolean;
  error: string | null;
  onSave: (e: Editing) => void;
  onRemove: (id: string) => void;
  onCancel: () => void;
}) {
  const [s, setS] = useState(shift);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  const dates = draft.coverage.map((c) => c.date).sort();
  const duration = clockMinutes(s.end) - clockMinutes(s.start);
  const place = s.where === "program" ? `program:${s.programId}` : s.where;
  const choosePlace = (value: string) =>
    value.startsWith("program:")
      ? setS({ ...s, where: "program", programId: Number(value.slice(8)) })
      : setS({ ...s, where: value as "center" | "remote", programId: null });

  function submit(e: FormEvent) {
    e.preventDefault();
    // An edited shift is locked, so generating again keeps it.
    onSave({ ...s, locked: s.locked || !sameShift(s, shift) });
  }

  return (
    <dialog
      ref={dialog}
      className="shift-dialog"
      aria-labelledby="shift-editor-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
      onClick={(e) => e.target === e.currentTarget && !busy && onCancel()}
    >
      <form className="shift-editor" onSubmit={submit}>
        <h4 id="shift-editor-title">{shift.isNew ? "Add a shift" : "Change shift"}</h4>
        <div className="fields">
          <label>
            Person{" "}
            <select value={s.slingUserId} onChange={(e) => setS({ ...s, slingUserId: Number(e.target.value) })}>
              {draft.choices.people.map((p) => (
                <option key={p.slingUserId} value={p.slingUserId}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Day{" "}
            <select value={s.date} onChange={(e) => setS({ ...s, date: e.target.value })}>
              {dates.map((d) => (
                <option key={d} value={d}>
                  {formatDate(d)}
                </option>
              ))}
            </select>
          </label>
          <label>
            From <input type="time" step={900} value={s.start} onChange={(e) => setS({ ...s, start: e.target.value })} required />
          </label>
          <label>
            To <input type="time" step={900} value={s.end === "24:00" ? "23:59" : s.end} onChange={(e) => setS({ ...s, end: e.target.value })} required />
          </label>
          <label>
            Where{" "}
            <select value={place} onChange={(e) => choosePlace(e.target.value)}>
              <option value="center">Center</option>
              <option value="remote">Remote</option>
              {draft.choices.programs.map((p) => (
                <option key={p.id} value={`program:${p.id}`}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={s.locked} onChange={(e) => setS({ ...s, locked: e.target.checked })} /> Locked
          </label>
        </div>
        <p className="radius-note" aria-live="polite">
          {duration > 0 && `Duration: ${Math.floor(duration / 60)}h ${duration % 60}m. `}
          {!sameShift(s, shift) && "Changing the person, time or location locks this shift when saved."}
          {shift.isNew && sameShift(s, shift) && s.locked && "Locked shifts are kept when generating again."}
        </p>
        <div className="radius-actions">
          <button type="submit" className="radius-button" disabled={busy}>
            {shift.isNew ? "Add" : "Save"}
          </button>
          {!shift.isNew && shift.id && (
            <button type="button" className="radius-secondary danger" onClick={() => onRemove(shift.id!)} disabled={busy}>
              Remove
            </button>
          )}
          <button type="button" className="radius-secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        </div>
        {error && (
          <p className="radius-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </dialog>
  );
}

function sameShift(a: Editing, b: Editing): boolean {
  return a.slingUserId === b.slingUserId && a.date === b.date && a.start === b.start && a.end === b.end && a.where === b.where && a.programId === b.programId;
}

function clockMinutes(value: string) {
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
}
