'use client';

import { useActionState } from 'react';
import { deleteAllSignals } from './actions';

export function DeleteSignalsForm({ slug, tenantName, count }: { slug: string; tenantName: string; count: number }) {
  const [state, action, pending] = useActionState(deleteAllSignals.bind(null, slug), null as null | { error?: string; ok?: string });
  return (
    <form action={action} className="form" onSubmit={(e) => { if (!window.confirm(`Permanently delete all ${count} signals for ${tenantName}? This cannot be undone.`)) e.preventDefault(); }}>
      <label htmlFor="del-confirm">Type <b>{tenantName}</b> to confirm
        <input id="del-confirm" name="confirm" autoComplete="off" placeholder={tenantName} />
      </label>
      <div><button className="btn danger-btn" disabled={pending || count === 0}>{pending ? 'Deleting…' : `Delete all ${count} signals`}</button></div>
      {state?.ok && <div className="notice">{state.ok}</div>}
      {state?.error && <div className="notice err">{state.error}</div>}
    </form>
  );
}
