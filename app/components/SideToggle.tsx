'use client';

/** Fäller ihop/ut vänstermenyn. Läget sparas i webbläsaren och sätts innan sidan ritas (se app/layout.tsx). */
export function SideToggle() {
  function toggle() {
    const html = document.documentElement;
    const collapsed = html.dataset.side !== 'collapsed';
    if (collapsed) html.dataset.side = 'collapsed'; else delete html.dataset.side;
    try { localStorage.setItem('pd-side', collapsed ? 'collapsed' : 'open'); } catch { /* privat läge */ }
  }
  return (
    <button type="button" className="side-toggle" onClick={toggle} aria-label="Collapse or expand menu" title="Collapse / expand menu">
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="M6 2.5v11" stroke="currentColor" strokeWidth="1.4" /></svg>
    </button>
  );
}
