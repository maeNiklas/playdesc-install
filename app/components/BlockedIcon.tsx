/** Block-ikon för personer som inte ska kontaktas. Anledningen visas när man håller muspekaren över ikonen. */
export function BlockedIcon({ reason }: { reason?: string | null }) {
  if (!reason) return null;
  const text = `Do not contact: ${reason}`;
  return (
    <span className="blocked-ico" tabIndex={0} aria-label={text} onClick={(e) => e.stopPropagation()}>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="M3.4 12.6 12.6 3.4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      <span className="blocked-tip" role="tooltip">{text}</span>
    </span>
  );
}
