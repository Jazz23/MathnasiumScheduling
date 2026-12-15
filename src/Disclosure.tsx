import { useState, type ReactNode } from "react";

// Keep children mounted so folding a section preserves unsaved edits.
export function Disclosure({ id, title, hint, children, initiallyOpen = false, preference }: {
  id?: string;
  title: string;
  hint?: ReactNode;
  children: ReactNode;
  initiallyOpen?: boolean;
  preference?: string;
}) {
  const [open, setOpen] = useState(() => {
    if (preference) {
      try {
        const saved = localStorage.getItem(`schedule.open.${preference}`);
        if (saved !== null) return saved === "true";
      } catch { /* Storage may be disabled. */ }
    }
    return initiallyOpen;
  });
  return (
    <details className="disclosure" id={id} open={open} onToggle={(event) => {
      const next = event.currentTarget.open;
      setOpen(next);
      if (preference) {
        try { localStorage.setItem(`schedule.open.${preference}`, String(next)); } catch { /* Session only. */ }
      }
    }}>
      <summary>
        <span>{title}</span>
        {hint && <span className="disclosure-hint">{hint}</span>}
      </summary>
      <div className="disclosure-body">{children}</div>
    </details>
  );
}
