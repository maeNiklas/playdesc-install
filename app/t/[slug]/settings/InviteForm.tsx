'use client';

import { useActionState } from 'react';
import { inviteMember } from './actions';

export function InviteForm({ slug }: { slug: string }) {
  const [state, action, pending] = useActionState(inviteMember.bind(null, slug), null as null | { error?: string; ok?: string });
  return (
    <form action={action} className="form">
      <div className="row3">
        <label htmlFor="i-email">Email *<input id="i-email" name="email" type="email" required placeholder="name@company.com" /></label>
        <label htmlFor="i-name">Name<input id="i-name" name="full_name" /></label>
        <label htmlFor="i-role">Role
          <select id="i-role" name="role" defaultValue="user"><option value="user">User</option><option value="superadmin">Superadmin</option></select></label>
      </div>
      <div><button className="btn-primary" disabled={pending}>{pending ? 'Adding…' : 'Add user'}</button></div>
      {state?.ok && <div className="notice">{state.ok}</div>}
      {state?.error && <div className="notice err">{state.error}</div>}
    </form>
  );
}
