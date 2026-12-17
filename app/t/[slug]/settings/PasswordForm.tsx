'use client';

import { useActionState } from 'react';
import { setMemberPassword } from './actions';

export function PasswordForm({ slug, id, email }: { slug: string; id: string; email: string }) {
  const [state, action, pending] = useActionState(setMemberPassword.bind(null, slug), null as null | { error?: string; ok?: string });
  return (
    <form action={action} className="inline">
      <input type="hidden" name="id" value={id} />
      <input name="password" type="password" minLength={8} required placeholder="New password" autoComplete="new-password" aria-label={`New password for ${email}`} style={{ width: 130 }} />
      <button className="btn" disabled={pending}>{pending ? '…' : 'Set'}</button>
      {state?.ok && <span className="muted" style={{ fontSize: 12 }}> ✓</span>}
      {state?.error && <span className="err-text" style={{ fontSize: 12 }}> {state.error}</span>}
    </form>
  );
}
