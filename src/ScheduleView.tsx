import { jumpTo } from "./jumpTo";
import { Disclosure } from "./Disclosure";
import { SectionLinks } from "./SectionLinks";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  addDays,
  api,
  formatDate,
  formatTime,
  gradeLabel,
  localToday,
  mondayOf,
  type Demand,
  type Draft,
  type EventKind,
  type GenerationState,
  type LiveAttendance,
  type PublishResult,
  type PublishState,
  type RunningGenerations,
  type ShiftEdit,
  type SlingMode,
  type WeekDraft,
} from "./api";
import { PredictionPanel } from "./PredictionPanel";
import { DayChart } from "./ScheduleDay";
import { blockCells, dayClosures, endLabel, newShift, predictedShown, shownShifts, shownTimeOff, toEdit, type DayClosure, type Editing, type ShiftSource, type ShownShift, type StudentMode } from "./scheduleModel";
import { CoverageWeek, DraftDetails, ShiftsWeek } from "./ScheduleWeek";
import { ShiftEditor } from "./ShiftEditor";

const SLING_MODES: { value: SlingMode; label: string }[] = [
  { value: "around", label: "Work around them" },
  { value: "ignore", label: "Ignore them" },
];

type PredictedMode = "likely" | "all" | "none";
type BusyKind = "generate" | "save" | "publish";
/** What the Schedule tab is doing in the background, for the tab bar: generating a draft, or one finished elsewhere. */
export type ScheduleActivity = "generating" | "ready" | null;

const clockAfter = (start: string, minutes: number) => {
  const [h, m] = start.split(":").map(Number) as [number, number];
  const t = Math.min(h * 60 + m + minutes, 23 * 60 + 45);
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};

function useLiveAttendance(enabled: boolean) {
  const [result, setResult] = useState<LiveAttendance | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let loading = false;
    async function refresh() {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const data = await api<LiveAttendance>("/api/demand?live=1");
        if (!cancelled) {
          setResult(data);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Couldn't read attendance.");
      } finally {
        loading = false;
      }
    }
    void refresh();
    const timer = setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      setResult(null);
      setError(null);
    };
  }, [enabled]);
  return { result, error };
}

// The Schedule tab: a week (Monday to Sunday, like Sling and drafts) of
// demand, predicted attendance and shifts, as a week or one day at a time.
// Shifts are the week's draft (features 6–8: generated, edited, then sent to
// Sling unpublished), marked ✓ where Sling has the same shift published, or
// Sling's schedule alone.
export function ScheduleView({ active, onActivity }: { active: boolean; onActivity?: (activity: ScheduleActivity) => void }) {
  const [week, setWeek] = useState(() => mondayOf(localToday()));
  // The shown week, for requests that finish after the director has moved to another one.
  const weekRef = useRef(week);
  useEffect(() => {
    weekRef.current = week;
  }, [week]);
  const [view, setView] = useState<"week" | "day">(() => window.matchMedia("(max-width: 640px)").matches ? "day" : "week");
  const planner = useRef<HTMLDivElement>(null);
  const [day, setDay] = useState(() => localToday());
  const [source, setSource] = useState<ShiftSource>("draft");
  const [historyMode, setHistoryMode] = useState<"scheduled" | "actual">("scheduled");
  const [now, setNow] = useState(() => new Date());
  const [mode, setMode] = useState<StudentMode>("expected");
  const [predictedMode, setPredictedMode] = useState<PredictedMode>("likely");
  const dates = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);

  // Demand, from Radius and Sling, read fresh for the week.
  const [demand, setDemand] = useState<Demand | null>(null);
  const [demandFailure, setDemandFailure] = useState<{ week: string; message: string } | null>(null);
  const [demandReload, setDemandReload] = useState(0);
  const demandError = demandFailure?.week === week ? demandFailure.message : null;
  const shownDemand = demand?.start === week ? demand : null;
  useEffect(() => {
    let cancelled = false;
    api<Demand>(`/api/demand?start=${week}&days=7`).then(
      (d) => !cancelled && setDemand(d),
      (err: Error) => !cancelled && setDemandFailure({ week, message: err.message }),
    );
    return () => {
      cancelled = true;
    };
  }, [week, demandReload]);
  const reloadDemand = () => {
    setDemandFailure(null);
    setDemand(null);
    setDemandReload((n) => n + 1);
  };

  // Ignoring a student not active in Radius takes their appointments out of demand (all weeks).
  const [ignoring, setIgnoring] = useState<number | null>(null);
  const [ignoreError, setIgnoreError] = useState<string | null>(null);
  const setIgnored = (studentId: number, ignored: boolean) => {
    setIgnoring(studentId);
    setIgnoreError(null);
    api(`/api/prediction/ignored/${studentId}`, { method: ignored ? "PUT" : "DELETE" }).then(
      () => {
        setIgnoring(null);
        reloadDemand();
      },
      (err: Error) => {
        setIgnoring(null);
        setIgnoreError(err.message);
      },
    );
  };

  // The week's draft and what the app has in Sling for it.
  const [draft, setDraft] = useState<Draft | null>(null);
  const [published, setPublished] = useState<PublishState | null>(null);
  const [publishResult, setPublishResult] = useState<{ week: string; result: PublishResult } | null>(null);
  const [loadedWeek, setLoadedWeek] = useState<string | null>(null);
  // What's being done to each week's draft. Requests and generations are tied to their week,
  // so the director can move to other weeks (and tabs) while one runs.
  const [busyWeeks, setBusyWeeks] = useState<Record<string, BusyKind>>({});
  const setBusy = (forWeek: string, kind: BusyKind | null) =>
    setBusyWeeks((prev) => {
      const next = { ...prev };
      if (kind) next[forWeek] = kind;
      else delete next[forWeek];
      return next;
    });
  // Each week's latest draft generation, as last seen. It runs in the background on the server;
  // while it runs, the tab checks on it every few seconds, and that week's draft counts as busy.
  const [jobs, setJobs] = useState<Record<string, GenerationState>>({});
  // Generations of other weeks that finished while the director was elsewhere.
  const [finished, setFinished] = useState<{ week: string; failed: boolean }[]>([]);
  // Follow every week generating when the page opens (started before a reload, or on another device).
  useEffect(() => {
    let cancelled = false;
    api<RunningGenerations>("/api/drafts/generating").then(
      ({ generating }) =>
        !cancelled &&
        setJobs((prev) => {
          const next = { ...prev };
          for (const { weekStart, ...state } of generating) next[weekStart] ??= state;
          return next;
        }),
      () => {}, // the shown week's own generation is still read with its draft
    );
    return () => {
      cancelled = true;
    };
  }, []);
  const generatingNow = jobs[week]?.state === "running";
  const busy = busyWeeks[week] ?? (generatingNow ? "generate" : null);
  const [failure, setFailure] = useState<{ week: string; message: string } | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  // What generating does with the shifts already in Sling; null follows the shown draft's choice.
  const [slingMode, setSlingMode] = useState<SlingMode | null>(null);
  // Whether sending a draft that ignored the shifts already in Sling deletes them there.
  const [deleteSling, setDeleteSling] = useState(false);
  const error = failure?.week === week ? failure.message : null;
  const draftLoading = loadedWeek !== week && !error;

  // Shows a week as the server has it: its draft, what's in Sling, and its generation.
  // A failed generation is shown when it's newer than the draft.
  function showLoaded(forWeek: string, { draft, published, generating }: WeekDraft) {
    setDraft(draft);
    setPublished(published);
    setLoadedWeek(forWeek);
    setJobs((prev) => {
      const next = { ...prev };
      if (generating) next[forWeek] = generating;
      else delete next[forWeek];
      return next;
    });
    if (generating?.state === "failed" && (!draft || generating.startedAt > draft.generatedAt * 1000)) {
      setFailure({ week: forWeek, message: `The draft couldn't be generated: ${generating.message ?? "something went wrong."}` });
    }
  }

  useEffect(() => {
    let cancelled = false;
    api<WeekDraft>(`/api/drafts/${week}`).then(
      (loaded) => !cancelled && showLoaded(week, loaded),
      (err: Error) => !cancelled && setFailure({ week, message: err.message }),
    );
    return () => {
      cancelled = true;
    };
  }, [week]);

  // While any week's draft is generating, check on it every 3 seconds. The shown week's is shown
  // when it finishes; another week's is announced, with a link to it.
  const runningWeeks = Object.keys(jobs).filter((w) => jobs[w]!.state === "running").sort();
  const runningKey = runningWeeks.join(",");
  useEffect(() => {
    if (!runningKey) return;
    let cancelled = false;
    const timer = setInterval(() => {
      for (const w of runningKey.split(",")) {
        api<WeekDraft>(`/api/drafts/${w}`).then(
          (loaded) => {
            if (cancelled || loaded.generating?.state === "running") return;
            if (w === weekRef.current) return showLoaded(w, loaded);
            setJobs((prev) => {
              const next = { ...prev };
              if (loaded.generating) next[w] = loaded.generating;
              else delete next[w];
              return next;
            });
            setFinished((prev) => [...prev.filter((f) => f.week !== w), { week: w, failed: loaded.generating?.state === "failed" }]);
          },
          () => {}, // a missed check is retried on the next one
        );
      }
    }, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [runningKey]);
  // A finished generation is announced until its week is shown (where the draft, or why it failed, is).
  useEffect(() => {
    setFinished((prev) => (prev.some((f) => f.week === week) ? prev.filter((f) => f.week !== week) : prev));
  }, [week]);
  // Tell the tab bar, so it can show the Schedule tab is busy or has news while another tab is open.
  useEffect(() => {
    onActivity?.(runningWeeks.length > 0 ? "generating" : finished.length > 0 ? "ready" : null);
  }, [onActivity, runningWeeks.length, finished.length]);

  // The prediction's details, opened below; a click on a predicted student opens their correction there.
  const [predictionOpen, setPredictionOpen] = useState(false);
  // Once opened, the panel stays mounted, keeping what it read.
  const [predictionSeen, setPredictionSeen] = useState(false);
  if (predictionOpen && !predictionSeen) setPredictionSeen(true);
  const [correct, setCorrect] = useState<{ studentId: number; at: number } | null>(null);

  function changeWeek(next: string) {
    setEditing(null);
    setSlingMode(null);
    setDeleteSling(false);
    // Keep the same weekday in the day view.
    setDay(addDays(next, Math.round((Date.parse(day) - Date.parse(week)) / 86400000)));
    setWeek(next);
  }
  function showDay(date: string) {
    planner.current?.scrollTo({ top: 0 });
    setDay(date);
    setView("day");
  }
  const shownDay = dates.includes(day) ? day : dates[0]!;

  useEffect(() => {
    if (view !== "day") return;
    const tick = () => setNow(new Date());
    tick();
    const timer = setInterval(tick, 15000);
    return () => clearInterval(timer);
  }, [view]);
  const timeZone = shownDemand?.timezone;
  const today = now.toLocaleDateString("sv-SE", { timeZone });
  const currentTime = now.toLocaleTimeString("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" });
  const past = view === "day" && shownDay < today;
  const isToday = view === "day" && shownDay === today;
  const liveMode = isToday && historyMode === "actual";
  const displayMode = past || liveMode ? historyMode : mode;
  const attendance = useLiveAttendance(active && liveMode && !!shownDemand);
  const live = liveMode && attendance.result?.date === shownDay ? attendance.result : null;
  // Refresh the attendance report when a day finishes while the chart is open.
  const refreshedOn = useRef("");
  useEffect(() => {
    if (shownDemand && past && shownDay >= shownDemand.centerToday && refreshedOn.current !== today) {
      refreshedOn.current = today;
      setDemand(null);
      setDemandReload((n) => n + 1);
    }
  }, [shownDemand, past, shownDay, today]);

  async function run(kind: "save", request: () => Promise<{ draft: Draft }>): Promise<boolean> {
    const forWeek = week;
    setBusy(forWeek, kind);
    setFailure(null);
    try {
      const { draft } = await request();
      // Moved to another week meanwhile: the draft is saved, and read again on coming back.
      if (weekRef.current !== forWeek) return false;
      setDraft(draft);
      setLoadedWeek(forWeek);
      return true;
    } catch (err) {
      setFailure({ week: forWeek, message: (err as Error).message });
      return false;
    } finally {
      setBusy(forWeek, null);
    }
  }

  const shown = loadedWeek === week ? draft : null;
  const sling = loadedWeek === week ? published : null;
  const changedSince = !!shown && !!sling?.draftUpdatedAt && shown.updatedAt > sling.draftUpdatedAt;
  const result = publishResult?.week === week ? publishResult.result : null;
  const lockedCount = shown?.shifts.filter((s) => s.locked).length ?? 0;
  const removed = useMemo(() => new Set(sling?.removedSlingIds ?? []), [sling]);
  const stillInSling = shown?.existing.filter((s) => !removed.has(s.slingId)) ?? [];
  const chosenMode: SlingMode = slingMode ?? shown?.slingMode ?? "around";
  // Only a draft that ignored them can delete them: one built around them relies on them.
  const canDelete = shown?.slingMode === "ignore" && stillInSling.length > 0;
  const deletingOnSend = canDelete && deleteSling;

  async function generate() {
    const forWeek = week;
    setBusy(forWeek, "generate");
    setFailure(null);
    try {
      const { generating } = await api<{ generating: GenerationState }>(`/api/drafts/${forWeek}/generate`, { method: "POST", body: { slingMode: chosenMode } });
      setJobs((prev) => ({ ...prev, [forWeek]: generating }));
    } catch (err) {
      setFailure({ week: forWeek, message: (err as Error).message });
    } finally {
      setBusy(forWeek, null);
    }
  }
  const saveShifts = (shifts: ShiftEdit[]) => run("save", () => api(`/api/drafts/${week}/shifts`, { method: "PUT", body: { shifts } }));
  const setEventKind = (uid: string, date: string, kind: EventKind) =>
    void run("save", () => api(`/api/drafts/${week}/events`, { method: "PUT", body: { uid, date, kind } }));

  async function publish(remove: boolean) {
    const replacing = !remove && deletingOnSend ? stillInSling : [];
    const question = remove
      ? `Delete the ${published?.count ?? 0} shifts this app put in Sling for the week of ${formatDate(week)}? Shifts made by hand in Sling aren't touched.`
      : replacing.length > 0
        ? `Send this draft to Sling? Its shifts go in unpublished, for you to publish in Sling. Shifts sent before are updated or deleted to match.\n\nYou chose to delete the shifts made in Sling that this draft ignored, so these ${replacing.length} are deleted from Sling, which can't be undone:\n${replacing.map((s) => `• ${s.name}, ${formatDate(s.date)} ${formatTime(s.start)}–${endLabel(s.end)}${s.published ? " (published)" : ""}`).join("\n")}`
        : `Send this draft to Sling? Its shifts go in unpublished, for you to publish in Sling. Shifts sent before are updated or deleted to match; shifts made by hand in Sling aren't touched.`;
    if (!confirm(question)) return;
    const forWeek = week;
    const stillShown = () => weekRef.current === forWeek;
    setBusy(forWeek, "publish");
    setFailure(null);
    setPublishResult(null);
    try {
      const { result } = await api<{ result: PublishResult }>(
        `/api/drafts/${forWeek}/publish`,
        remove ? { method: "DELETE" } : { method: "POST", body: { deleteSling: replacing.length > 0 } },
      );
      if (stillShown()) setPublished(result);
      setPublishResult({ week: forWeek, result });
    } catch (err) {
      setFailure({ week: forWeek, message: (err as Error).message });
      // Some shifts may have gone through before it failed.
      api<{ published: PublishState }>(`/api/drafts/${forWeek}`).then(({ published }) => stillShown() && setPublished(published), () => {});
    } finally {
      setBusy(forWeek, null);
      // Sling's shifts changed: read them again for the Sling view and the ✓ marks.
      reloadDemand();
    }
  }

  async function saveEdit(edit: Editing) {
    if (!shown) return;
    const { isNew: _isNew, ...shift } = edit; // a new shift has no id; the server gives it one
    const others = shown.shifts.filter((s) => s.id !== shift.id).map(toEdit);
    if (await saveShifts([...others, shift])) setEditing(null);
  }
  async function removeShift(id: string) {
    if (!shown) return;
    if (await saveShifts(shown.shifts.filter((s) => s.id !== id).map(toEdit))) setEditing(null);
  }
  const lockAll = (locked: boolean) => shown && saveShifts(shown.shifts.map((s) => ({ ...toEdit(s), locked })));

  // What the views show.
  const shifts = useMemo(
    () => shownShifts(source, shownDemand, shown, { removed, deletingOnSend }),
    [source, shownDemand, shown, removed, deletingOnSend],
  );
  const timeOff = useMemo(() => (shownDemand ? shownTimeOff(shownDemand.timeOff) : []), [shownDemand]);
  const closures = useMemo(() => (shownDemand ? dayClosures(shownDemand) : new Map<string, DayClosure>()), [shownDemand]);
  const cells = useMemo(
    () => (shownDemand ? blockCells(shownDemand, source, source === "draft" ? shown : null, displayMode, live) : null),
    [shownDemand, source, shown, displayMode, live],
  );
  const expected = displayMode === "expected" && !!shownDemand && !shownDemand.prediction.error;
  const canEdit = source === "draft" && !!shown;

  // People in the shifts grid. The draft's: everyone with a shift, hours or notes. Sling's: everyone with a shift.
  // Either way, then everyone else with time off that week.
  const people = useMemo(() => {
    const names = new Map<number, string>();
    for (const p of shown?.choices.people ?? []) names.set(p.slingUserId, p.name);
    for (const s of shifts) if (!names.has(s.slingUserId)) names.set(s.slingUserId, s.name);
    for (const t of shownDemand?.timeOff ?? []) if (t.slingUserId !== null && !names.has(t.slingUserId)) names.set(t.slingUserId, t.name);
    const name = (id: number) => names.get(id) ?? `Sling user ${id}`;
    const byName = (ids: Iterable<number>) => [...new Set(ids)].sort((a, b) => name(a).localeCompare(name(b)));
    const ids: number[] = [];
    if (source === "draft" && shown) {
      for (const e of shown.employees) if (e.draftedHours > 0 || e.existingHours > 0 || e.notes.length > 0) ids.push(e.slingUserId);
      for (const s of shifts) ids.push(s.slingUserId);
    } else {
      ids.push(...byName(shifts.map((s) => s.slingUserId)));
    }
    const listed = new Set(ids);
    ids.push(...byName(timeOff.map((t) => t.slingUserId).filter((id) => !listed.has(id))));
    return [...new Set(ids)].map((id) => ({ slingUserId: id, name: name(id) }));
  }, [shifts, shown, source, shownDemand, timeOff]);
  const others = canEdit ? shown!.choices.people.filter((p) => !people.some((x) => x.slingUserId === p.slingUserId)) : [];

  const edit = (s: ShownShift) => s.draft && setEditing({ ...toEdit(s.draft), isNew: false });
  const add = (slingUserId: number | null, date: string, start = "15:00") => {
    const person = slingUserId ?? people[0]?.slingUserId ?? shown?.choices.people[0]?.slingUserId;
    if (person !== undefined) setEditing(newShift(person, date, start, clockAfter(start, 180)));
  };

  const dayPredicted = shownDemand ? predictedShown(shownDemand.predicted, shownDay, predictedMode) : [];
  const dayAllPredicted = shownDemand?.predicted.filter((v) => v.date === shownDay) ?? [];
  const dayExpectedUnbooked = dayAllPredicted.reduce((s, v) => s + v.chance, 0);

  const statuses = shownDemand
    ? Object.entries(shownDemand.appointmentsByStatus)
        .map(([s, n]) => `${n} ${s.toLowerCase()}`)
        .join(", ")
    : "";
  const p = shownDemand?.prediction;
  const issues = shifts.filter((s) => s.warn && s.draft);
  const shortBlocks = cells?.flatMap((d) => d.blocks.filter((b) => b.short).map((b) => ({
    date: d.date, time: b.time, mild: b.mild,
  }))) ?? [];
  const firstGap = shortBlocks.find((block) => !block.mild) ?? shortBlocks[0];
  const gaps = shortBlocks.length;
  const severe = shortBlocks.filter((b) => !b.mild).length;
  const staffKnown = cells?.some((d) => d.blocks.some((b) => b.staff)) && !(source === "sling" && shownDemand?.slingError);
  const coverageStatus = !staffKnown ? "Staffing unavailable" : !firstGap ? "No shortages" :
    [
      severe && `${severe} short ${severe === 1 ? "block" : "blocks"}`,
      gaps > severe && `${gaps - severe} ratio ${gaps - severe === 1 ? "gap" : "gaps"}`,
    ].filter(Boolean).join(" · ");
  const sentAt = sling?.publishedAt ? new Date(sling.publishedAt * 1000).toLocaleString() : null;
  const draftHours = shown?.employees.reduce((total, employee) => total + employee.draftedHours, 0) ?? 0;
  const hasSchedule = source === "draft" ? !!shown : !!shownDemand;
  const start = new Date(week + "T12:00:00");
  const end = new Date(dates[6]! + "T12:00:00");

  return (
    <div ref={planner} className="page planner">
      <div className="toolbar planner-head" id="week-controls" tabIndex={-1}>
        <div className="date-controls">
          <button type="button" className="radius-secondary" aria-label="Previous week" onClick={() => changeWeek(addDays(week, -7))}>‹</button>
          <label className="date-range">
            {start.toLocaleDateString("en-US", { month: "short", day: "numeric" })} – {end.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
            <input type="date" aria-label="Choose date" value={shownDay} onChange={(e) => {
              const value = e.target.value;
              if (!value || !e.target.validity.valid) return;
              const next = mondayOf(value);
              if (week !== next) changeWeek(next);
              setDay(value);
            }} />
          </label>
          <button type="button" className="radius-secondary" aria-label="Next week" onClick={() => changeWeek(addDays(week, 7))}>›</button>
          <button type="button" className="radius-secondary" onClick={() => {
            changeWeek(mondayOf(localToday()));
            setDay(localToday());
          }}>{view === "day" ? "Today" : "This week"}</button>
        </div>
        <Segmented
          label="View"
          value={view}
          options={[
            { value: "week", label: "Week" },
            { value: "day", label: "Day" },
          ]}
          onChange={setView}
        />
        <Segmented
          label="Shifts"
          value={source}
          options={[
            { value: "draft", label: "Draft" },
            { value: "sling", label: "Sling schedule" },
          ]}
          onChange={(v) => {
            setEditing(null);
            setSource(v);
          }}
        />
        {source === "draft" && (
          <div className="primary-actions">
            <button type="button" className={shown?.shifts.length ? "radius-secondary" : "radius-button"} onClick={() => void generate()} disabled={!!busy || draftLoading}>
              {busy === "generate"
                ? "Generating…"
                : !shown
                  ? "Generate draft"
                  : lockedCount
                    ? `Regenerate · keep ${lockedCount} locked`
                    : "Generate again"}
            </button>
            {shown && shown.shifts.length > 0 && (
              <button type="button" className="radius-button" onClick={() => void publish(false)} disabled={!!busy}>
                {busy === "publish" ? "Sending…" : sling?.count ? "Send changes to Sling" : "Send to Sling"}
              </button>
            )}
          </div>
        )}
        {(past || isToday) && (
          <Segmented
            label="Student attendance"
            value={historyMode}
            options={[
              { value: "scheduled", label: "Scheduled" },
              { value: "actual", label: "Actual" },
            ]}
            onChange={setHistoryMode}
          />
        )}
        {!shownDemand && !demandError && <span className="radius-note">Reading Radius and Sling…</span>}
      </div>

      {view === "day" && (
        <div className="toolbar">
          <div className="segmented" role="group" aria-label="Day">
            {dates.map((d) => (
              <button key={d} type="button" aria-pressed={d === shownDay} onClick={() => setDay(d)}
                className={closures.get(d)?.allDay ? "closed-day" : undefined} title={closures.get(d)?.title}>
                {formatDate(d).split(" ").map((part, index) => <span key={index}>{part} </span>)}
                {closures.get(d) && <small className="closed-tag">{closures.get(d)!.allDay ? "Closed" : "Part closed"}</small>}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="planner-options">
        {!past && !liveMode && (
          <details>
            <summary>Students <span>{mode === "expected" && !p?.error ? "Expected" : "Booked"}
              {view === "day" && ` · ${predictedMode === "likely" ? "Likely predictions" : predictedMode === "all" ? "All predictions" : "Predictions hidden"}`}
            </span></summary>
            <div className="toolbar">
              <label>
                Students{" "}
                <select value={mode} onChange={(e) => setMode(e.target.value as StudentMode)}>
                  <option value="expected">Expected (booked + predicted)</option>
                  <option value="booked">Booked only</option>
                </select>
              </label>
              {view === "day" && (
                <label>
                  Predicted students{" "}
                  <select value={predictedMode} onChange={(e) => setPredictedMode(e.target.value as PredictedMode)}>
                    <option value="likely">Most likely (as many as expected)</option>
                    <option value="all">All predicted</option>
                    <option value="none">None</option>
                  </select>
                </label>
              )}
            </div>
          </details>
        )}
        {source === "draft" && (
          <details>
            <summary>{shown ? "Draft actions" : "Generation options"} <span className={chosenMode === "ignore" ? "warn" : ""}>
              {chosenMode === "ignore" ? "Ignore Sling shifts" : "Work around Sling shifts"}
            </span></summary>
            <div className="toolbar">
              <label className="radius-note">
                Shifts already in Sling:{" "}
                <select value={chosenMode} onChange={(e) => setSlingMode(e.target.value as SlingMode)} disabled={!!busy || draftLoading}>
                  {SLING_MODES.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
              {shown && shown.shifts.length > 0 && (
                <>
                  <button type="button" className="radius-secondary" onClick={() => lockAll(true)} disabled={!!busy}>
                    Lock all
                  </button>
                  <button type="button" className="radius-secondary" onClick={() => lockAll(false)} disabled={!!busy || lockedCount === 0}>
                    Unlock all
                  </button>
                </>
              )}
              {!!sling?.count && (
                <button type="button" className="radius-secondary danger" onClick={() => void publish(true)} disabled={!!busy}>
                  Take out of Sling
                </button>
              )}
            </div>
          </details>
        )}
        {canEdit && shown.shifts.length > 0 && canDelete && (
          <label className="radius-note">
            On sending, the {stillInSling.length} ignored Sling {stillInSling.length === 1 ? "shift" : "shifts"}:{" "}
            <select value={deleteSling ? "delete" : "leave"} onChange={(e) => setDeleteSling(e.target.value === "delete")} disabled={!!busy}>
              <option value="leave">Leave in Sling</option>
              <option value="delete">Delete from Sling</option>
            </select>
          </label>
        )}
        {(canEdit || shownDemand) && (
          <details>
            <summary>Week details <span>
              {canEdit && `${shown.shifts.length} shifts · ${+draftHours.toFixed(2)} h`}
              {canEdit && shownDemand && " · "}
              {shownDemand && `${shownDemand.appointments.length} appointments`}
              {p && !p.error && ` · ~${((p.bookedExpected ?? 0) + (p.unbookedExpected ?? 0)).toFixed(1)} visits`}
            </span></summary>
            {canEdit && (
              <>
                <strong>Draft · {shown.status.toLowerCase()} · {lockedCount} locked</strong>
                <p>Radius and Sling read {new Date(shown.generatedAt * 1000).toLocaleString()}
                  {shown.updatedAt !== shown.generatedAt && `, edited ${new Date(shown.updatedAt * 1000).toLocaleString()}`}.
                  {" "}Solver finished in {shown.solveSeconds} s. <a href={`/api/drafts/${week}/download`} download>Download data</a>
                </p>
              </>
            )}
            {shownDemand && p && (
              <p className="radius-note">
                Appointments this week: {statuses || "none"}. Counted as demand: scheduled, attended and drop-in, except ones of
                inactive students you marked to ignore.
                {shownDemand.onlineAppointments > 0 && ` ${shownDemand.onlineAppointments} online.`}
                {shownDemand.unknownGrades > 0 && ` ${shownDemand.unknownGrades} with a grade the app doesn't recognize (not counted).`}
                {!p.error &&
                  ` Expected: about ${(p.bookedExpected ?? 0).toFixed(1)} visits from booked appointments (by the chance each student comes) and ${(p.unbookedExpected ?? 0).toFixed(1)} unbooked.`}
                {p.notes.map((n) => ` ${n}`)}
              </p>
            )}
          </details>
        )}
      </div>
      {source === "draft" && busy && (
        <div className="toolbar" role="status">
          {busy === "generate" && (
            <span className="radius-note">
              Reading Radius and Sling, then solving. This takes a few minutes. Meanwhile you can look at other weeks and
              tabs, or generate another week; it carries on even if you leave the page.
            </span>
          )}
          {busy === "publish" && <span className="radius-note">Writing the shifts to Sling, one at a time…</span>}
          {busy === "save" && <span className="radius-note">Checking the changes…</span>}
        </div>
      )}
      {(runningWeeks.some((w) => w !== week) || finished.length > 0) && (
        <div className="toolbar" role="status">
          {runningWeeks.filter((w) => w !== week).map((w) => (
            <span key={w} className="radius-note">
              Generating the draft for the week of {formatDate(w)}…{" "}
              <button type="button" className="link-button" onClick={() => changeWeek(w)}>Show</button>
            </span>
          ))}
          {finished.map((f) => (
            <span key={f.week} className={f.failed ? "warn" : "radius-note"}>
              {f.failed ? `The draft for the week of ${formatDate(f.week)} couldn't be generated.` : `The draft for the week of ${formatDate(f.week)} is ready.`}{" "}
              <button type="button" className="link-button" onClick={() => changeWeek(f.week)}>Show</button>{" "}
              <button type="button" className="link-button" aria-label={`Dismiss the week of ${formatDate(f.week)}`}
                onClick={() => setFinished((prev) => prev.filter((x) => x.week !== f.week))}>Dismiss</button>
            </span>
          ))}
        </div>
      )}
      {demandError && (
        <p className="radius-error" role="alert">
          {demandError} <button type="button" className="link-button" onClick={reloadDemand}>Retry</button>
        </p>
      )}
      {error && (
        <p className="radius-error" role="alert">
          {error}
        </p>
      )}

      {source === "draft" && (
        <>
          {deletingOnSend && <p className="warn">Sending this draft will delete the ignored shifts from Sling.</p>}
          {draftLoading && <p className="radius-note">Loading the draft…</p>}
          {sling && (sling.count > 0 || sling.publishedAt) && (
            <p className={changedSince ? "warn" : "radius-note"}>
              {sling.count > 0
                ? `${sling.count} ${sling.count === 1 ? "shift" : "shifts"} from this app in Sling this week${sentAt ? ` · Sent ${sentAt}` : ""}. Publish in Sling when ready.`
                : `No shifts from this app in Sling this week. Last change ${sentAt}.`}
              {changedSince && " Draft changed since sending. Send again to update Sling."}
            </p>
          )}
          {result && (
            <p className="radius-note">
              Sling: {result.created} created, {result.updated} updated, {result.deleted} deleted, {result.unchanged} unchanged.
              {result.notes.map((n) => ` ${n}`)}
            </p>
          )}
          {!draftLoading && !shown && !error && (
            <p className="radius-note">
              No draft for this week yet. Generating one reads this week's appointments from Radius and the shifts and time off
              already in Sling, and uses the Center and Roster tabs. Nothing is sent to Sling until you send it. Choose{" "}
              <b>Sling schedule</b> to see the shifts already in Sling.
            </p>
          )}
          {shown && (
            <div className="brief">
              {issues.length > 0 && (
                <details className="issue-list" open={issues.length <= 3}>
                  <summary>{issues.length} {issues.length === 1 ? "shift needs" : "shifts need"} attention</summary>
                  {issues.map((s) => (
                    <button key={s.key} type="button" className="link-button" disabled={!!busy} onClick={() => edit(s)}>
                      {s.name} · {formatDate(s.date)} {formatTime(s.start)} — {s.notes.join(", ")}
                    </button>
                  ))}
                </details>
              )}
              {shown.warnings.length > 0 && (
                <details className="draft-notes">
                  <summary className="warn">Warnings and notes ({shown.warnings.length})</summary>
                  <ul className="plain-list">{shown.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
                </details>
              )}
            </div>
          )}
        </>
      )}

      {shownDemand && p && (
        <>
          {shownDemand.unknownGrades > 0 && <p className="warn">{shownDemand.unknownGrades} appointments with unknown grades excluded from demand.</p>}
          {p.error && <p className="radius-error">Prediction: {p.error} Showing booked demand only.</p>}
          {shownDemand.leftovers.note && (
            <p className="warn">
              {shownDemand.leftovers.count > 0 && <span className="leftover-mark">!</span>}
              {shownDemand.leftovers.note}
              {shownDemand.leftovers.count > 0 &&
                ` ${shownDemand.leftovers.count === 1 ? "It's" : "They're"} marked in the appointments list below, where you can ignore a student's.`}
            </p>
          )}
          {shownDemand.slingError && <p className="radius-error">Sling: {shownDemand.slingError}</p>}
          {source === "sling" && !shownDemand.centerLocationMapped && !shownDemand.slingError && (
            <p className="radius-note">Choose the center's Sling location in the Center tab to count who's at the center.</p>
          )}
          {source === "sling" && !shownDemand.slingError && (
            <p className="radius-note">
              Sling's schedule: {shownDemand.shifts.length} shifts, {shownDemand.shifts.filter((s) => s.status !== "published").length}{" "}
              not published yet. Change them in Sling.
            </p>
          )}
        </>
      )}

      <SectionLinks label="Schedule sections" sections={{
        "week-controls": "↑ Dates",
        ...(view === "week" ? {
          shifts: "Shifts", coverage: gaps ? `Coverage (${gaps})` : "Coverage",
          ...(canEdit ? { events: "Events & programs", hours: "Hours" } : {}),
        } : {}),
        ...(shownDemand ? { appointments: "Appointments", absences: "Time off" } : {}),
        predictions: "Predictions",
      }} />
      {view === "week" && (
        <>
          <div className="shift-heading">
            <h3 id="shifts" tabIndex={-1}>Shifts</h3>
            {cells && <button className={`coverage-link ${severe ? "critical" : gaps ? "warn" : ""}`} type="button"
              onClick={() => jumpTo("coverage")}>{coverageStatus}
              {staffKnown && firstGap && ` · ${formatDate(firstGap.date)} at ${formatTime(firstGap.time)}`} ↓</button>}
            {source === "draft" && shown && (
              <details className="guide">
                <summary>Shift key & help</summary>
                Click a shift to change, lock or remove it, or + to add one. Your edits and added shifts are locked, so generating
                again keeps them. ✓: published in Sling as it is. ↻: a recurring shift from the Roster tab. Dashed shifts marked{" "}
                <span className="sling-tag">Sling</span> were made in Sling and are changed there.{" "}
                {shown.slingMode === "around"
                  ? "This draft fills in around them."
                  : `This draft ignores them (crossed out). Sending it ${deletingOnSend ? "deletes them from Sling" : "leaves them in Sling"}.`}
              </details>
            )}
          </div>
          {hasSchedule && (
            <ShiftsWeek
              dates={dates}
              employees={source === "draft" ? shown?.employees : undefined}
              people={people}
              shifts={shifts}
              timeOff={timeOff}
              source={source}
              canAdd={canEdit}
              busy={!!busy}
              selectedId={editing?.id ?? null}
              closures={closures}
              onEdit={edit}
              onAdd={(id, d) => add(id, d)}
            />
          )}
          {others.length > 0 && (
            <p className="radius-note">
              Add a shift for someone else:{" "}
              <select value="" onChange={(e) => e.target.value && add(Number(e.target.value), dates[0]!)} disabled={!!busy}>
                <option value="">Choose a person</option>
                {others.map((o) => (
                  <option key={o.slingUserId} value={o.slingUserId}>
                    {o.name}
                  </option>
                ))}
              </select>
            </p>
          )}
          <Disclosure id="coverage" title="Coverage by time" preference="coverage"
            hint={cells ? <span className={severe ? "critical" : gaps ? "warn" : ""}>{coverageStatus}</span> : "Waiting for demand"}>
            {cells ? (
              <CoverageWeek days={cells} source={source} expected={expected} closures={closures} onDay={showDay} />
            ) : (
              !demandError && <p className="radius-note">Loading…</p>
            )}
          </Disclosure>
          {source === "draft" && shown && <DraftDetails draft={shown} onEventKind={setEventKind} busy={!!busy} />}
        </>
      )}

      {liveMode && attendance.error && (
        <p className="radius-error">Couldn’t refresh attendance. {attendance.error} Retrying in a minute.</p>
      )}
      {view === "day" &&
        (shownDemand && cells ? (
          liveMode && !live ? (
            !attendance.error && <p className="radius-note">Reading today’s Radius attendance…</p>
          ) : past && historyMode === "actual" && shownDemand.attendanceError ? (
            <p className="radius-error">Radius attendance unavailable. {shownDemand.attendanceError}</p>
          ) : (
            <DayChart
              date={shownDay}
              window={shownDemand.window}
              blocks={cells.find((c) => c.date === shownDay)?.blocks ?? []}
              shifts={shifts.filter((s) => s.date === shownDay)}
              timeOff={timeOff.filter((t) => t.date === shownDay)}
              names={people}
              source={source}
              expected={expected}
              now={shownDay === today ? currentTime : null}
              history={past || liveMode ? historyMode : null}
              updatedAt={live?.time}
              actual={live?.visits ?? (displayMode === "actual" ? shownDemand.actual.filter((v) => v.date === shownDay) : [])}
              appointments={displayMode === "actual" ? [] : shownDemand.appointments.filter((a) =>
                a.date === shownDay && (!past || a.wasScheduled)
              )}
              predicted={past || liveMode ? [] : dayPredicted}
              predictedNote={
                dayAllPredicted.length === 0
                  ? "none predicted without a booking"
                  : `about ${dayExpectedUnbooked.toFixed(1)} expected without a booking (${dayPredicted.length} of ${dayAllPredicted.length} predicted shown)`
              }
              events={source === "draft" ? (shown?.events ?? []).filter((ev) => ev.date === shownDay && ev.kind !== "other") : []}
              canAdd={canEdit}
              busy={!!busy}
              onEditShift={edit}
              onAddShift={(id, start) => add(id, shownDay, start)}
              onCorrect={(studentId) => {
                setPredictionOpen(true);
                setCorrect({ studentId, at: Date.now() });
              }}
            />
          )
        ) : (
          !demandError && <p className="radius-note">Loading…</p>
        ))}

      {editing && shown && (
        <ShiftEditor
          key={editing.id ?? "new"}
          shift={editing}
          draft={shown}
          busy={!!busy}
          error={error}
          onSave={saveEdit}
          onRemove={removeShift}
          onCancel={() => setEditing(null)}
        />
      )}

      {shownDemand && (
        <>
          <details id="appointments" tabIndex={-1} open={shownDemand.leftovers.count > 0}>
            <summary>
              Appointments ({shownDemand.appointments.length}
              {shownDemand.leftovers.count > 0 && `, ${shownDemand.leftovers.count} of students not active in Radius`}
              {shownDemand.leftovers.ignored > 0 && `, ${shownDemand.leftovers.ignored} ignored`})
            </summary>
            {ignoreError && <p className="radius-error">{ignoreError}</p>}
            <ul className="plain-list appointments">
              {shownDemand.appointments.map((a, i) => (
                <li key={i} className={a.ignored ? "leftover" : ""}>
                  {a.leftover && (
                    <span
                      className="leftover-mark"
                      title={
                        a.ignored
                          ? "The student isn't active in Radius and you marked them to ignore, so this isn't counted in demand. Remove it in Radius if it's left over."
                          : "The student isn't active in Radius: this may be left over from an ended enrollment. It's still counted in demand until you ignore it."
                      }
                    >
                      !
                    </span>
                  )}
                  {formatDate(a.date)} {formatTime(a.start)}, {a.minutes} min: {a.name ?? `Student ${a.studentId}`}
                  {a.grade !== null && ` (${gradeLabel(a.grade)})`}
                  {a.online && ", online"}, {a.status.toLowerCase()}
                  {a.leftover && (
                    <>
                      {a.ignored ? " (ignored) " : " (not active in Radius) "}
                      <button
                        type="button"
                        className="link-button"
                        disabled={ignoring === a.studentId}
                        onClick={() => setIgnored(a.studentId, !a.ignored)}
                        title={a.ignored ? "Count this student's appointments in demand again." : "Stop counting this student's appointments while they aren't active in Radius."}
                      >
                        {a.ignored ? "Count again" : "Ignore"}
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </details>
          <details id="absences" tabIndex={-1}>
            <summary>Time off ({shownDemand.timeOff.length})</summary>
            <ul className="plain-list">
              {shownDemand.timeOff.map((t, i) => (
                <li key={i}>
                  {t.name}: {formatDate(t.startDate)}
                  {t.startTime ? ` ${formatTime(t.startTime)}` : ""} – {formatDate(t.endDate)}
                  {t.endTime ? ` ${formatTime(t.endTime)}` : ""}
                  {!t.approved && " (not approved yet)"}
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
      <details id="predictions" tabIndex={-1} open={predictionOpen} onToggle={(e) => setPredictionOpen(e.currentTarget.open)}>
        <summary>Predictions & corrections</summary>
        {predictionSeen && <PredictionPanel start={week} correct={correct} onChanged={reloadDemand} />}
      </details>
    </div>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
