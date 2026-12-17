'use client';

import { useActionState } from 'react';
import { CopyField } from './CopyField';
import { createApiKeyAction } from './actions';

export function ApiKeyForm({ slug }: { slug: string }) {
  const [state, action, pending] = useActionState(createApiKeyAction.bind(null, slug), null as null | { error?: string; ok?: string; key?: string });
  return (
    <form action={action} className="form">
      <label htmlFor="ak-name">System name *<input id="ak-name" name="name" required maxLength={80} placeholder="e.g. Our CRM, ERP, Data warehouse" /></label>
      <div><button className="btn-primary" disabled={pending}>{pending ? 'Creating…' : 'Create API key'}</button></div>
      {state?.ok && <div className="notice">{state.ok}</div>}
      {state?.key && <CopyField value={state.key} />}
      {state?.error && <div className="notice err">{state.error}</div>}
    </form>
  );
}
