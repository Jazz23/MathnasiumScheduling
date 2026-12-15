import { Disclosure } from "./Disclosure";
import { useEffect, useState } from "react";
import { api, type CostDefinition, type Costs } from "./api";

// The costs drafts weigh against each other (server/costs.ts), in named
// profiles. The built-in profile is the defaults and can't be changed; the
// director saves a copy under a new name to change it, and chooses which
// profile drafts use.

/** Each cost's value in a profile, as typed (strings, so a half-typed number isn't lost). */
type Values = Record<string, string>;

const valuesOf = (data: Costs, id: number | null): Values => {
  const weights = data.profiles.find((p) => p.id === id)?.weights ?? {};
  return Object.fromEntries(data.definitions.map((c) => [c.key, String(weights[c.key] ?? c.default)]));
};

const weightsOf = (values: Values) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Number(v)]));

export function CostProfiles() {
  const [data, setData] = useState<Costs | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [values, setValues] = useState<Values>({});
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Costs>("/api/costs").then(
      (d) => {
        setData(d);
        setSelected(d.activeId);
        setValues(valuesOf(d, d.activeId));
      },
      (err: Error) => setError(err.message),
    );
  }, []);

  if (error && !data) return <p id="costs" tabIndex={-1} className="radius-error">{error}</p>;
  if (!data) return <p className="radius-note">Loading…</p>;

  const profile = data.profiles.find((p) => p.id === selected) ?? null;
  const saved = valuesOf(data, selected);
  const dirty = data.definitions.some((c) => Number(values[c.key]) !== Number(saved[c.key]));
  const nameOf = (id: number | null) => data.profiles.find((p) => p.id === id)?.name ?? data.defaultName;

  function select(id: number | null) {
    if (dirty && !confirm("Discard the changes to this profile?")) return;
    setSelected(id);
    setValues(valuesOf(data!, id));
    setStatus(null);
  }

  async function call(path: string, method: string, body: unknown, done: string, next?: (d: Costs) => number | null) {
    setBusy(true);
    setStatus(null);
    setError(null);
    try {
      const d = await api<Costs>(path, { method, body });
      setData(d);
      const id = next ? next(d) : selected;
      setSelected(id);
      setValues(valuesOf(d, id));
      setStatus(done);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function saveAs() {
    const name = prompt("Name for the new profile:", profile ? `${profile.name} copy` : "");
    if (!name?.trim()) return;
    void call("/api/costs/profiles", "POST", { name, weights: weightsOf(values) }, `Saved as ${name.trim()}.`, (d) => d.createdId ?? null);
  }

  function rename() {
    if (!profile) return;
    const name = prompt("New name:", profile.name);
    if (!name?.trim() || name.trim() === profile.name) return;
    void call(`/api/costs/profiles/${profile.id}`, "PUT", { name, weights: profile.weights }, "Renamed.");
  }

  function remove() {
    if (!profile || !confirm(`Delete the ${profile.name} profile?${profile.id === data!.activeId ? " Drafts will go back to the defaults." : ""}`)) return;
    void call(`/api/costs/profiles/${profile.id}`, "DELETE", undefined, "Deleted.", (d) => d.activeId);
  }

  const groups = [...new Set(data.definitions.map((c) => c.group))];

  return (
    <Disclosure id="costs" title="Costs" hint={<>
      Drafts use {nameOf(data.activeId)} {dirty && <span className="warn"> · Unsaved changes</span>}
      {error && <span className="critical"> · {error}</span>}
    </>}>
      <details className="guide"><summary>How costs affect drafts</summary>
      <p className="radius-note">
        Drafts choose shifts by adding up these costs and picking the schedule with the lowest total. Labor is 1 per person per
        15-minute block (4 per hour), so anything that costs more than that is worth adding time to the schedule for. A higher
        cost makes drafts try harder to avoid it. Save changes as a named profile, then choose which profile drafts use. Each draft
        keeps the costs it was made with.
      </p>

      </details>
      <div className="radius-actions">
        <label>
          Profile{" "}
          <select value={selected ?? ""} onChange={(e) => select(e.target.value ? Number(e.target.value) : null)} disabled={busy}>
            <option value="">
              {data.defaultName} (built in){data.activeId === null ? " · used for drafts" : ""}
            </option>
            {data.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.id === data.activeId ? " · used for drafts" : ""}
              </option>
            ))}
          </select>
        </label>
        {selected !== data.activeId && (
          <button
            type="button"
            className="radius-button"
            disabled={busy || dirty}
            title={dirty ? "Save or discard the changes first" : undefined}
            onClick={() => void call("/api/costs/active", "PUT", { id: selected }, `Drafts now use ${nameOf(selected)}.`)}
          >
            Use for drafts
          </button>
        )}
        {profile && (
          <button
            type="button"
            className="radius-button"
            disabled={busy || !dirty}
            onClick={() => void call(`/api/costs/profiles/${profile.id}`, "PUT", { name: profile.name, weights: weightsOf(values) }, "Saved.")}
          >
            Save
          </button>
        )}
        <button type="button" className="radius-secondary" disabled={busy} onClick={saveAs}>
          Save as new profile…
        </button>
        {dirty && (
          <button type="button" className="radius-secondary" disabled={busy} onClick={() => setValues(saved)}>
            Discard changes
          </button>
        )}
        {profile && (
          <>
            <button type="button" className="radius-secondary" disabled={busy} onClick={rename}>
              Rename…
            </button>
            <button type="button" className="radius-secondary" disabled={busy} onClick={remove}>
              Delete
            </button>
          </>
        )}
        {status && <span className="radius-note">{status}</span>}
      </div>
      {!profile && (
        <p className="radius-note">The built-in profile can't be changed. Edit the values and save them as a new profile.</p>
      )}
      {error && <p className="radius-error">{error}</p>}

      {groups.map((g) => (
        <Disclosure key={g} title={g} hint={data.definitions.some((c) => c.group === g && Number(values[c.key]) !== Number(saved[c.key]))
          ? <span className="warn">Edited</span> : undefined}>
          <div className="fields">
            {data.definitions
              .filter((c) => c.group === g)
              .map((c) => (
                <CostField key={c.key} cost={c} value={values[c.key] ?? ""} saved={saved[c.key] ?? ""} onChange={(v) => setValues({ ...values, [c.key]: v })} />
              ))}
          </div>
        </Disclosure>
      ))}
    </Disclosure>
  );
}

function CostField({ cost, value, saved, onChange }: { cost: CostDefinition; value: string; saved: string; onChange: (v: string) => void }) {
  const changed = Number(value) !== Number(saved);
  const offDefault = Number(value) !== cost.default;
  return (
    <label>
      <span>
        {cost.name}
        {changed && " •"}
      </span>
      <input type="number" step="any" min={cost.min} max={cost.max} value={value} onChange={(e) => onChange(e.target.value)} required />
      <small className="radius-note">
        {cost.unit}. Default {cost.default}
        {offDefault && (
          <>
            {" "}
            (
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                onChange(String(cost.default));
              }}
            >
              reset
            </a>
            )
          </>
        )}
        .
      </small>
      <small className="radius-note">{cost.description}</small>
    </label>
  );
}
