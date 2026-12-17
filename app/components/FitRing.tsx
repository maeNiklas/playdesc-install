'use client';

import { useEffect, useState } from 'react';

export const FIT_COLOR: Record<string, string> = { A: '#16a34a', B: '#65a30d', C: '#d97706', D: '#dc2626' };
export const FIT_LABEL: Record<string, string> = { A: 'Strong fit', B: 'Good fit', C: 'Weak fit', D: 'Poor fit' };

/** ICP-matchningen som en ring i samma stil som poängringen på Opportunity Desk: procent i mitten, betyg bredvid. */
export function FitRing({ score, grade, size = 64, showGrade = true }: { score: number | null | undefined; grade: string | null | undefined; size?: number; showGrade?: boolean }) {
  const has = grade != null && score != null;
  const pct = has ? Math.max(0, Math.min(score!, 100)) : 0;
  const r = 26, c = 2 * Math.PI * r;
  const [offset, setOffset] = useState(c);
  useEffect(() => {
    const id = requestAnimationFrame(() => setOffset(c * (1 - pct / 100)));
    return () => cancelAnimationFrame(id);
  }, [pct, c]);
  const color = has ? FIT_COLOR[grade!] ?? '#94a3b8' : 'var(--line)';
  const compact = size < 52;
  return (
    <span className="fit-wrap" title={has ? `ICP fit ${pct}% · ${grade} – ${FIT_LABEL[grade!] ?? ''}` : 'ICP fit not evaluated'}>
      <svg className="ring fit-ring" width={size} height={size} viewBox="0 0 64 64" role="img"
        aria-label={has ? `ICP fit ${pct} percent, grade ${grade}` : 'ICP fit not evaluated'}>
        <circle cx={32} cy={32} r={r} fill="none" stroke="var(--line)" strokeWidth={6} />
        {has && <circle className="arc" cx={32} cy={32} r={r} fill="none" stroke={color} strokeWidth={6} strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={offset} transform="rotate(-90 32 32)" />}
        {has ? (
          compact ? <text x={32} y={37} textAnchor="middle" style={{ fontSize: 17 }}>{pct}%</text> : (
            <>
              <text x={32} y={33} textAnchor="middle">{pct}%</text>
              <text className="lbl" x={32} y={44} textAnchor="middle">icp fit</text>
            </>
          )
        ) : <text className="lbl" x={32} y={36} textAnchor="middle">{compact ? '–' : 'not rated'}</text>}
      </svg>
      {has && showGrade && (
        <span className={`fit-grade${compact ? ' sm' : ''}`} style={{ background: color }}>
          {grade}{!compact && <small>{FIT_LABEL[grade!]}</small>}
        </span>
      )}
    </span>
  );
}
