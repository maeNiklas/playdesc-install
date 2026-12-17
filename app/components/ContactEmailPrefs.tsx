'use client';

import { useState, useTransition } from 'react';
import { EMAIL_LANGUAGES, MAX_SEQUENCE_STEPS, type EmailDefaults } from '@/lib/email-prefs';
import { saveContactEmailPrefs } from '../t/[slug]/contact-actions';

export function ContactEmailPrefs({ slug, contactId, language, steps, defaults }: {
  slug: string; contactId: string; language: string | null; steps: number | null; defaults: EmailDefaults;
}) {
  const [lang, setLang] = useState(language ?? '');
  const [n, setN] = useState(steps ? String(steps) : '');
  const [state, setState] = useState<'' | 'saved' | 'error'>('');
  const [pending, start] = useTransition();
  const save = (l: string, s: string) => start(async () => {
    const r = await saveContactEmailPrefs(slug, contactId, l || null, s ? Number(s) : null);
    setState(r.error ? 'error' : 'saved');
    setTimeout(() => setState(''), 1500);
  });
  return (
    <div className="inline" style={{ flexWrap: 'wrap' }}>
      <select value={lang} aria-label="Email language" onChange={(e) => { setLang(e.target.value); save(e.target.value, n); }} disabled={pending}>
        <option value="">Default ({defaults.language})</option>
        {EMAIL_LANGUAGES.map((l) => <option key={l} value={l}>{l}</option>)}
      </select>
      <select value={n} aria-label="Emails in sequence" onChange={(e) => { setN(e.target.value); save(lang, e.target.value); }} disabled={pending}>
        <option value="">Default ({defaults.steps} {defaults.steps === 1 ? 'email' : 'emails'})</option>
        {Array.from({ length: MAX_SEQUENCE_STEPS }, (_, i) => i + 1).map((k) => <option key={k} value={k}>{k} {k === 1 ? 'email' : 'emails'}</option>)}
      </select>
      {state === 'saved' && <span className="muted" style={{ fontSize: 12 }}>✓ Saved</span>}
      {state === 'error' && <span className="err-text" style={{ fontSize: 12 }}>Could not save</span>}
    </div>
  );
}
