'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { deleteEmailInstruction } from '../actions';

type Item = { id: string; instruction: string; created_by: string | null; created_at: string };

/** Instruktioner som sparats från "What should change?" när någon skrivit mejl. */
export function InstructionList({ slug, items }: { slug: string; items: Item[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  if (!items.length) return null;
  return (
    <details>
      <summary style={{ fontSize: 13, cursor: 'pointer' }}>{items.length} instruction{items.length > 1 ? 's' : ''} learned from feedback on drafts</summary>
      <p className="muted" style={{ fontSize: 12, margin: '6px 0' }}>Saved when someone used “What should change?” and chose to remember it. They apply on top of the instructions above.</p>
      <ul className="instr">
        {items.slice().reverse().map((i) => (
          <li key={i.id}>
            <span>{i.instruction} <span className="muted" style={{ fontSize: 12 }}>· {new Date(i.created_at).toLocaleDateString('en-GB', { timeZone: 'Europe/Stockholm' })}{i.created_by ? ` · ${i.created_by}` : ''}</span></span>
            <button className="x" title="Remove" aria-label="Remove instruction" disabled={busy === i.id}
              onClick={async () => { setBusy(i.id); await deleteEmailInstruction(slug, i.id); setBusy(null); router.refresh(); }}>×</button>
          </li>
        ))}
      </ul>
    </details>
  );
}
