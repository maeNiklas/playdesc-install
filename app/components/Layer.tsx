'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

// Öppna lager i ordning – Esc stänger bara det översta.
const stack: symbol[] = [];

/** Ett lager ovanpå sidan (modal) för långa underlag. Stängs med ✕, Esc eller klick utanför. */
export function Layer({ title, subtitle, onClose, children, wide }: { title: ReactNode; subtitle?: ReactNode; wide?: boolean; onClose: () => void; children: ReactNode }) {
  const id = useRef(Symbol('layer'));
  useEffect(() => { const me = id.current; stack.push(me); return () => { stack.splice(stack.indexOf(me), 1); }; }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && stack[stack.length - 1] === id.current) { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey, true); document.body.style.overflow = prev; };
  }, [onClose]);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="layer-bg" onClick={onClose}>
      <div className={`layer ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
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
