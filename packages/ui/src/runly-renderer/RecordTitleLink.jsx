import { isNewTabClick } from "./row-open.js";

// A record's name: a real link when the record has its own URL (new tabs work),
// otherwise a button.
export function RecordTitleLink({ row, href = null, onView, className, title, children }) {
  if (!href) {
    return (
      <button type="button" onClick={onView ? () => onView(row) : undefined} className={className} title={title}>
        {children}
      </button>
    );
  }
  return (
    <a
      href={href}
      onClick={(event) => {
        if (isNewTabClick(event) || !onView) return;
        event.preventDefault();
        onView(row);
      }}
      className={className}
      title={title}
    >
      {children}
    </a>
  );
}
