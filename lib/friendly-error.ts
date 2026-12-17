/** Gör om råa felmeddelanden från AI-leverantörer (JSON, statuskoder) till klartext för inställningssidan. */
export type FriendlyError = { kind: 'credits' | 'busy' | 'key' | 'other'; badge: string; title: string; text: string; when: string | null };

const BILLING: Record<string, { name: string; url: string }> = {
  anthropic: { name: 'Anthropic', url: 'https://console.anthropic.com/settings/billing' },
  openai: { name: 'OpenAI', url: 'https://platform.openai.com/settings/organization/billing' },
};

export function billingUrl(provider: string) {
  return BILLING[provider]?.url ?? null;
}

export function friendlyError(provider: string, raw: string): FriendlyError {
  const name = BILLING[provider]?.name ?? provider;
  // "… – used ChatGPT (OpenAI) instead (2026-12-17 17:06 UTC)." läggs till när den andra AI:n tog över.
  const fb = raw.match(/used (.+?) instead \((\d{4}-\d{2}-\d{2} \d{2}:\d{2}) UTC\)/);
  const other = fb?.[1] ?? null;
  const when = fb ? new Date(`${fb[2].replace(' ', 'T')}:00Z`).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : null;
  const meanwhile = other ? ` Meanwhile playdesc automatically uses ${other} instead, so nothing stops.` : '';

  if (/credit balance|insufficient_quota|exceeded your current quota|billing|payment required|\b402\b/i.test(raw)) {
    return {
      kind: 'credits', badge: 'Out of credits', when,
      title: `Your ${name} account is out of credits`,
      text: `${name} turned down the last request because there is no credit left on the account.${meanwhile} Top up under Plans & Billing at ${name} – it starts working again by itself on the next request.`,
    };
  }
  if (/rate.?limit|overloaded|\b429\b|\b529\b|too many requests/i.test(raw)) {
    return {
      kind: 'busy', badge: 'Temporarily busy', when,
      title: `${name} was busy`,
      text: `${name} asked us to slow down (too many requests at once, or their service was overloaded). This usually passes within minutes.${meanwhile}`,
    };
  }
  if (/\b401\b|\b403\b|invalid.{0,10}(api.?key|x-api-key)|incorrect api key|authentication/i.test(raw)) {
    return {
      kind: 'key', badge: 'Key not accepted', when,
      title: `${name} did not accept the API key`,
      text: `The key may have been deleted or revoked at ${name}. Create a new key there and use Replace key below.${meanwhile}`,
    };
  }
  // Övrigt: plocka ut "message" ur JSON om det finns.
  const msg = raw.match(/"message"\s*:\s*"([^"]+)"/)?.[1];
  return { kind: 'other', badge: 'Error on last run', when, title: 'The last request failed', text: `${msg ?? raw.replace(/ – used .+$/, '')}${meanwhile}` };
}
