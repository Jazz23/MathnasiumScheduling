/** Local jumps keep the current form mounted, including any edits in progress. */
export function jumpTo(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  for (let section = target.closest("details"); section; section = section.parentElement?.closest("details") ?? null) {
    section.open = true;
  }
  const focus = target instanceof HTMLDetailsElement ? target.querySelector("summary") : target;
  focus?.focus({ preventScroll: true });
  target.scrollIntoView({ block: "start" });
}
