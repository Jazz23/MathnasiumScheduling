import { jumpTo } from "./jumpTo";
export function SectionLinks({ label, sections }: { label: string; sections: Record<string, string> }) {
  return (
    <nav className="section-links" aria-label={label}>
      {Object.entries(sections).map(([id, name]) => (
        <button key={id} type="button" onClick={() => jumpTo(id)}>{name}</button>
      ))}
    </nav>
  );
}
