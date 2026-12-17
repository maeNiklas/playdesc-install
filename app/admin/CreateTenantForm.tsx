'use client';

import { useActionState, useState } from 'react';
import { createTenant } from './actions';

const slugify = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

export function CreateTenantForm() {
  const [state, action, pending] = useActionState(createTenant, null as null | { error?: string; ok?: string });
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [touched, setTouched] = useState(false);
  return (
    <form action={action} className="form">
      <div className="row2">
        <label htmlFor="t-name">Customer name *<input id="t-name" name="name" required value={name}
          onChange={(e) => { setName(e.target.value); if (!touched) setSlug(slugify(e.target.value)); }} placeholder="e.g. Acme" /></label>
        <label htmlFor="t-slug">Short name in URL<input id="t-slug" name="slug" value={slug}
          onChange={(e) => { setTouched(true); setSlug(slugify(e.target.value)); }} placeholder="acme" /></label>
      </div>
      <div className="row2">
        <label htmlFor="t-email">Superadmin email *<input id="t-email" name="email" type="email" required placeholder="anna@acme.com" /></label>
        <label htmlFor="t-fname">Superadmin name<input id="t-fname" name="full_name" /></label>
      </div>
      <div><button className="btn-primary" disabled={pending}>{pending ? 'Creating…' : 'Create customer'}</button></div>
      {state?.ok && <div className="notice">{state.ok}</div>}
      {state?.error && <div className="notice err">{state.error}</div>}
    </form>
  );
}
