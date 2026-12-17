'use client';

import { useState } from 'react';

export function CopyField({ value, secret }: { value: string; secret?: boolean }) {
  const [shown, setShown] = useState(!secret);
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy">
      <code>{shown ? value : '•'.repeat(24)}</code>
      {secret && <button type="button" className="btn" onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>}
      <button type="button" className="btn" onClick={async () => {
        try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch {}
      }}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
  );
}
