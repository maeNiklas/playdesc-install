'use client';

import { useEffect, useState } from 'react';

/** Kryssar i/ur alla personer i formuläret och visar hur många som är valda. */
export function SelectAll({ formId }: { formId: string }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const form = document.getElementById(formId);
    if (!form) return;
    const count = () => setN(form.querySelectorAll('input[name="ids"]:checked').length);
    form.addEventListener('change', count);
    return () => form.removeEventListener('change', count);
  }, [formId]);
  return (
    <label className="inline" style={{ gap: 6, fontSize: 13, cursor: 'pointer' }}>
      <input type="checkbox" onChange={(e) => {
        document.querySelectorAll<HTMLInputElement>(`#${formId} input[name="ids"]:not(:disabled)`).forEach((b) => { b.checked = e.target.checked; });
        setN(document.querySelectorAll(`#${formId} input[name="ids"]:checked`).length);
      }} />
      <span>{n ? <b>{n} selected</b> : 'Select all on this page'}</span>
    </label>
  );
}
