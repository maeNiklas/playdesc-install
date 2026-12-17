import Link from 'next/link';

/** Bläddring för långa listor. Behåller övriga sökparametrar (q, sort …). */
export function Pager({ basePath, params, page, pageSize, total }: { basePath: string; params: Record<string, string | undefined>; page: number; pageSize: number; total: number }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  const href = (p: number) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) sp.set(k, v);
    if (p > 1) sp.set('page', String(p));
    const s = sp.toString();
    return s ? `${basePath}?${s}` : basePath;
  };
  const from = (page - 1) * pageSize + 1, to = Math.min(total, page * pageSize);
  return (
    <div className="pager">
      <span className="muted">Showing {from.toLocaleString('sv-SE')}–{to.toLocaleString('sv-SE')} of {total.toLocaleString('sv-SE')}</span>
      <span className="acts">
        {page > 1 ? <Link className="btn" href={href(page - 1)}>← Previous</Link> : <span className="btn" aria-disabled style={{ opacity: .4 }}>← Previous</span>}
        <span className="muted">Page {page} of {pages}</span>
        {page < pages ? <Link className="btn" href={href(page + 1)}>Next →</Link> : <span className="btn" aria-disabled style={{ opacity: .4 }}>Next →</span>}
      </span>
    </div>
  );
}
