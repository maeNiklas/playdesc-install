'use client';

import { useActionState } from 'react';
import { EMAIL_LANGUAGES, MAX_DAYS_BETWEEN, MAX_SEQUENCE_STEPS, type EmailDefaults } from '@/lib/email-prefs';
import { addEmailInstruction, saveEmailDefaults } from './actions';

export function EmailDefaultsForm({ slug, defaults }: { slug: string; defaults: EmailDefaults }) {
  const [state, action, pending] = useActionState(saveEmailDefaults.bind(null, slug), null as null | { error?: string; ok?: string });
  return (
    <form action={action} className="form">
      <div className="row3">
        <label htmlFor="e-lang">Language
          <select id="e-lang" name="language" defaultValue={defaults.language}>
            {EMAIL_LANGUAGES.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </label>
        <label htmlFor="e-steps">Emails per sequence
          <select id="e-steps" name="steps" defaultValue={String(defaults.steps)}>
            {Array.from({ length: MAX_SEQUENCE_STEPS }, (_, i) => i + 1).map((k) => <option key={k} value={k}>{k} {k === 1 ? '(single email)' : 'emails'}</option>)}
          </select>
        </label>
        <label htmlFor="e-days">Days between emails
          <input id="e-days" name="days" type="number" min={1} max={MAX_DAYS_BETWEEN} defaultValue={defaults.daysBetween} required />
        </label>
      </div>
      <div><button className="btn-primary" disabled={pending}>{pending ? 'Saving…' : 'Save defaults'}</button></div>
      {state?.ok && <div className="notice">{state.ok}</div>}
      {state?.error && <div className="notice err">{state.error}</div>}
    </form>
  );
}

export function AddInstructionForm({ slug }: { slug: string }) {
  const [state, action, pending] = useActionState(addEmailInstruction.bind(null, slug), null as null | { error?: string; ok?: string });
  return (
    <form action={action} className="form">
      <label htmlFor="e-instr">New instruction
        <input id="e-instr" name="instruction" maxLength={1000} placeholder="e.g. Always use first names, never write 'I hope this finds you well'" />
      </label>
      <div><button className="btn" disabled={pending}>{pending ? 'Adding…' : 'Add instruction'}</button></div>
      {state?.error && <div className="notice err">{state.error}</div>}
    </form>
  );
}
