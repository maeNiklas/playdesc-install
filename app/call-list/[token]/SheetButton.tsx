'use client';

import { useState } from 'react';

/** Öppnar ett nytt Google Sheet och kopierar en IMPORTDATA-formel som hämtar listan (uppdateras automatiskt). */
export function SheetButton({ csvUrl }: { csvUrl: string }) {
  const [done, setDone] = useState(false);
  const formula = `=IMPORTDATA("${csvUrl}")`;
  async function open() {
    try { await navigator.clipboard.writeText(formula); } catch { /* visas nedan */ }
    window.open('https://sheets.new', '_blank', 'noopener');
    setDone(true);
  }
  return (
    <>
      <button type="button" className="cl-btn" onClick={open}>
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="#0f9d58" d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path fill="#87ceac" d="M14 2v6h6z" /><path fill="#fff" d="M8 11h8v7H8zm1 1v2h2.5v-2zm3.5 0v2H15v-2zM9 15v2h2.5v-2zm3.5 0v2H15v-2z" /></svg>
        Open in Google Sheets
      </button>
      {done && (
        <div className="cl-hint">
          A new Google Sheet opened in a new tab. Click cell <b>A1</b> and paste (<kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>V</kbd>) – the list loads and stays up to date.
          <code>{formula}</code>
        </div>
      )}
    </>
  );
}
