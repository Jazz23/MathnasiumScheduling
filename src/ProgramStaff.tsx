import { useState } from "react";
import { api, type Employee } from "./api";
import { Disclosure } from "./Disclosure";

// A program's staff: everyone on the roster with their priority tier there.
// Tiers are stored on each employee (Roster tab); a change here saves that
// employee's details right away.

type Choice = "" | "1" | "2" | "3" | "avoid";

const choiceOf = (e: Employee, programId: number): Choice =>
  e.avoidProgramIds.includes(programId)
    ? "avoid"
    : (String(e.programTiers.find((t) => t.programId === programId)?.tier ?? "") as Choice);

// Ranked first (1st to 3rd), then not ranked, then avoid.
const ORDER: Record<Choice, number> = { "1": 0, "2": 1, "3": 2, "": 3, avoid: 4 };

export function ProgramStaff({
  programId,
  employees,
  onSaved,
}: {
  programId: number;
  employees: Employee[];
  onSaved: (employees: Employee[]) => void;
}) {
  const [saving, setSaving] = useState<number | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const shown = employees
    .filter((e) => e.active)
    .sort((a, b) => ORDER[choiceOf(a, programId)] - ORDER[choiceOf(b, programId)] || a.name.localeCompare(b.name));
  const ranked = shown.filter((e) => e.programTiers.some((t) => t.programId === programId)).length;
  const avoid = shown.filter((e) => e.avoidProgramIds.includes(programId)).length;

  async function setChoice(e: Employee, choice: Choice) {
    setSaving(e.slingUserId);
    setStatus(null);
    try {
      const body: Employee = {
        ...e,
        programTiers: [
          ...e.programTiers.filter((t) => t.programId !== programId),
          ...(choice && choice !== "avoid" ? [{ programId, tier: Number(choice) }] : []),
        ],
        avoidProgramIds: [...e.avoidProgramIds.filter((x) => x !== programId), ...(choice === "avoid" ? [programId] : [])],
      };
      const r = await api<{ employees: Employee[] }>(`/api/roster/${e.slingUserId}`, { method: "PUT", body });
      onSaved(r.employees);
      setStatus(`Saved ${e.name}.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Couldn't save.");
    } finally {
      setSaving(null);
    }
  }

  return (
    <Disclosure title="Staff priority" hint={`${ranked} ranked · ${avoid} to avoid`}>
      {shown.length === 0 ? (
        <p className="radius-note">No one on the roster yet. Sync it from Sling on the Roster tab.</p>
      ) : (
        <div className="fields">
          {shown.map((e) => (
            <label key={e.slingUserId} className={e.schedulable ? "" : "muted"}>
              {e.name}
              {!e.schedulable && " (not scheduled)"}
              <select
                value={choiceOf(e, programId)}
                disabled={saving === e.slingUserId}
                onChange={(x) => void setChoice(e, x.target.value as Choice)}
              >
                <option value="">Not ranked</option>
                <option value="1">1st choice</option>
                <option value="2">2nd choice</option>
                <option value="3">3rd choice</option>
                <option value="avoid">Would rather avoid</option>
              </select>
            </label>
          ))}
        </div>
      )}
      <small className="radius-note">
        Drafts send this program's 1st choices first, then 2nd, then 3rd, then anyone not ranked. Avoid is a preference:
        drafts send them only when no one else can cover the session. Changes save right away.
      </small>
      {status && <p className="radius-note">{status}</p>}
    </Disclosure>
  );
}
