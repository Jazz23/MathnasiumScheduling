/** Local jumps keep the current form mounted, including any edits in progress. */
export function jumpTo(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  if (target instanceof HTMLDetailsElement) target.open = true;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "start" });
}
