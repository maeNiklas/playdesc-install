'use client';

import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** Ett lager ovanpå sidan (modal) för långa underlag. Stängs med ✕, Esc eller klick utanför. */
export function Layer({ title, subtitle, onClose, children }: { title: ReactNode; subtitle?: ReactNode; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey, true); document.body.style.overflow = prev; };
  }, [onClose]);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="layer-bg" onClick={onClose}>
      <div className="layer" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <header className="layer-head">
          <div style={{ minWidth: 0 }}><h3>{title}</h3>{subtitle && <div className="muted" style={{ fontSize: 12 }}>{subtitle}</div>}</div>
          <button className="layer-x" onClick={onClose} aria-label="Close">✕</button>
        </header>
        <div className="layer-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
