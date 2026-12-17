'use client';

import { useCallback, useEffect, useState } from 'react';
import { ClayFind } from './ClayFind';

/** LinkedIn-länk för en person, eller en Clay-knapp som hämtar den när den saknas. */
export function ContactLinkedInField({ slug, contactId, url, label = 'Profile', clay = false, lookupStatus = null, lookupAt = null }: {
  slug: string; contactId: string; url: string | null; label?: string;
  clay?: boolean; lookupStatus?: string | null; lookupAt?: string | null;
}) {
  const [current, setCurrent] = useState(url);
  useEffect(() => setCurrent(url), [url]);
  const onFound = useCallback((v: string) => setCurrent(v), []);
  if (current) return <a href={current} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{label}</a>;
  return <ClayFind slug={slug} contactId={contactId} kind="linkedin" clay={clay} status={lookupStatus} at={lookupAt} onFound={onFound} />;
}
