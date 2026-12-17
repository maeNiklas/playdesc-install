'use client';

import { useActionState } from 'react';
import { EVENT_TYPES, TYPE_LABELS } from '@/lib/scoring';
import { createWebhookAction } from './actions';

export function WebhookForm({ slug }: { slug: string }) {
  const [state, action, pending] = useActionState(createWebhookAction.bind(null, slug), null as null | { error?: string; ok?: string });
  return (
    <form action={action} className="form">
      <div className="row3">
        <label htmlFor="w-name">Name / purpose *<input id="w-name" name="name" required maxLength={80} placeholder="e.g. Clay – funding signals" /></label>
        <label htmlFor="w-type">Default signal type
          <select id="w-type" name="default_type" defaultValue="">
            <option value="">Detect from payload</option>
            {EVENT_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
          </select></label>
        <label htmlFor="w-rel">Default relevance
          <select id="w-rel" name="default_relevance" defaultValue="">
            <option value="">None</option><option value="strong">Strong</option><option value="medium">Medium</option><option value="weak">Weak</option>
          </select></label>
      </div>
      <label htmlFor="w-desc">Description (optional)<input id="w-desc" name="description" maxLength={500} placeholder="What sends to this URL and why" /></label>
      <div><button className="btn-primary" disabled={pending}>{pending ? 'Creating…' : 'Create webhook URL'}</button></div>
      {state?.ok && <div className="notice">{state.ok}</div>}
      {state?.error && <div className="notice err">{state.error}</div>}
    </form>
  );
}
