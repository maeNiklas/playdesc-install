import Link from 'next/link';

/** Flikar överst i vänstermenyn: växlar mellan Signals-ytan och LinkedIn-kanalen (som har en egen meny). */
export function ChannelTabs({ slug, active }: { slug: string; active: 'signals' | 'linkedin' }) {
  return (
    <div className="ch-tabs" role="tablist" aria-label="Channel">
      <Link href={`/t/${slug}/home`} role="tab" aria-selected={active === 'signals'} className={active === 'signals' ? 'on' : ''} title="Signals">
        <span className="ch-ico sig" aria-hidden="true">◉</span><span className="nav-text">Signals</span>
      </Link>
      <Link href={`/t/${slug}/linkedin`} role="tab" aria-selected={active === 'linkedin'} className={active === 'linkedin' ? 'on li' : ''} title="LinkedIn">
        <span className="ch-ico in" aria-hidden="true">in</span><span className="nav-text">LinkedIn</span>
      </Link>
      <style>{`
.ch-tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 3px; padding: 3px; border-radius: 9px; background: var(--hover); border: 1px solid var(--line); }
.ch-tabs a { display: flex; align-items: center; justify-content: center; gap: 6px; padding: 6px 4px; border-radius: 6px; font-size: 13px; font-weight: 600; color: var(--muted); text-decoration: none; }
.ch-tabs a:hover { color: var(--ink); }
.ch-tabs a.on { background: var(--bg); color: var(--ink); box-shadow: 0 1px 2px rgba(0,0,0,.08); }
.ch-tabs a.on.li { color: #0a66c2; }
.ch-ico { width: 18px; height: 18px; border-radius: 4px; display: grid; place-items: center; font-size: 10px; font-weight: 800; color: #fff; flex: none; }
.ch-ico.sig { background: #e5484d; }
.ch-ico.in { background: #0a66c2; font-family: Arial, sans-serif; }
html[data-side="collapsed"] .ch-tabs { grid-template-columns: 1fr; }
html[data-side="collapsed"] .ch-tabs a { padding: 6px 0; }
`}</style>
    </div>
  );
}
