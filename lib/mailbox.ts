import 'server-only';
import { decrypt, encrypt } from './crypto';
import { createAdminClient } from './supabase/admin';

export type MailProvider = 'google' | 'microsoft';
export const MAIL_PROVIDERS: Record<MailProvider, { label: string }> = {
  google: { label: 'Gmail / Google Workspace' },
  microsoft: { label: 'Outlook / Microsoft 365' },
};

const cfg = {
  google: () => ({
    clientId: process.env.GOOGLE_OAUTH_CLIENT_ID, clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: 'openid email https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly',
  }),
  microsoft: () => {
    const tenant = process.env.MICROSOFT_OAUTH_TENANT || 'common';
    return {
      clientId: process.env.MICROSOFT_OAUTH_CLIENT_ID, clientSecret: process.env.MICROSOFT_OAUTH_CLIENT_SECRET,
      authUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
      tokenUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
      scope: 'openid email offline_access User.Read Mail.Send Mail.Read',
    };
  },
};

export const isMailProvider = (p: string): p is MailProvider => p === 'google' || p === 'microsoft';
export const providerConfigured = (p: MailProvider) => { const c = cfg[p](); return Boolean(c.clientId && c.clientSecret); };
export const configuredProviders = () => (Object.keys(cfg) as MailProvider[]).filter(providerConfigured);

export function authorizeUrl(p: MailProvider, redirectUri: string, state: string, loginHint?: string) {
  const c = cfg[p]();
  const q = new URLSearchParams({ client_id: c.clientId!, redirect_uri: redirectUri, response_type: 'code', scope: c.scope, state });
  if (p === 'google') { q.set('access_type', 'offline'); q.set('prompt', 'consent select_account'); q.set('include_granted_scopes', 'true'); }
  if (p === 'microsoft') q.set('prompt', 'select_account');
  if (loginHint) q.set('login_hint', loginHint);
  return `${c.authUrl}?${q}`;
}

async function tokenRequest(p: MailProvider, body: Record<string, string>) {
  const c = cfg[p]();
  const r = await fetch(c.tokenUrl, {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: c.clientId!, client_secret: c.clientSecret!, ...body }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error_description || d.error || `Token request failed (${r.status})`);
  return d as { access_token: string; refresh_token?: string; expires_in: number; id_token?: string };
}

function emailFromIdToken(idToken?: string) {
  if (!idToken) return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8'));
    return (payload.email || payload.preferred_username || payload.upn || null) as string | null;
  } catch { return null; }
}

/** Byter OAuth-kod mot token och sparar kontot för användaren. */
export async function connectMailbox(p: MailProvider, userEmail: string, code: string, redirectUri: string) {
  const t = await tokenRequest(p, { grant_type: 'authorization_code', code, redirect_uri: redirectUri });
  if (!t.refresh_token) throw new Error('No refresh token was returned. Remove playdesc from your account permissions and connect again.');
  let address = emailFromIdToken(t.id_token);
  if (!address && p === 'microsoft') {
    const me = await fetch('https://graph.microsoft.com/v1.0/me', { headers: { Authorization: `Bearer ${t.access_token}` } }).then((r) => r.json()).catch(() => ({}));
    address = me.mail || me.userPrincipalName || null;
  }
  if (!address) throw new Error('Could not read the email address of the connected account.');
  const db = createAdminClient();
  const user = userEmail.toLowerCase();
  const { data: existing } = await db.from('user_mailboxes').select('id').eq('user_email', user).eq('is_default', true).limit(1);
  const { error } = await db.from('user_mailboxes').upsert({
    user_email: user, provider: p, mailbox_address: address.toLowerCase(),
    refresh_token_enc: encrypt(t.refresh_token), access_token_enc: encrypt(t.access_token),
    access_expires_at: new Date(Date.now() + (t.expires_in - 60) * 1000).toISOString(), connected_at: new Date().toISOString(), last_error: null,
    ...(existing?.length ? {} : { is_default: true }),
  }, { onConflict: 'user_email,mailbox_address' });
  if (error) throw new Error(error.message);
  return address;
}

export type Mailbox = { id: string; provider: MailProvider; mailbox_address: string; is_default: boolean; connected_at: string; last_error: string | null };

/** Användarens anslutna konton, standardkontot först. */
export async function listMailboxes(userEmail: string): Promise<Mailbox[]> {
  const { data } = await createAdminClient().from('user_mailboxes')
    .select('id, provider, mailbox_address, is_default, connected_at, last_error').eq('user_email', userEmail.toLowerCase())
    .order('is_default', { ascending: false }).order('connected_at');
  return (data ?? []) as Mailbox[];
}

export async function setDefaultMailbox(userEmail: string, id: string) {
  const db = createAdminClient();
  const user = userEmail.toLowerCase();
  const { data } = await db.from('user_mailboxes').select('id').eq('user_email', user).eq('id', id).maybeSingle();
  if (!data) return;
  await db.from('user_mailboxes').update({ is_default: false }).eq('user_email', user);
  await db.from('user_mailboxes').update({ is_default: true }).eq('user_email', user).eq('id', id);
}

export async function disconnectMailbox(userEmail: string, id: string) {
  const db = createAdminClient();
  const user = userEmail.toLowerCase();
  await db.from('user_mailboxes').delete().eq('user_email', user).eq('id', id);
  const rest = await listMailboxes(user);
  if (rest.length && !rest.some((m) => m.is_default)) await setDefaultMailbox(user, rest[0].id);
}

async function accessToken(userEmail: string, mailboxId?: string | null) {
  const db = createAdminClient();
  let q = db.from('user_mailboxes').select('*').eq('user_email', userEmail.toLowerCase());
  q = mailboxId ? q.eq('id', mailboxId) : q.order('is_default', { ascending: false });
  const { data: m } = await q.limit(1).maybeSingle();
  if (!m) throw new Error(mailboxId ? 'That mailbox is no longer connected.' : 'No mailbox connected. Connect Gmail or Outlook under "My mailbox".');
  if (m.access_token_enc && m.access_expires_at && new Date(m.access_expires_at).getTime() > Date.now()) {
    return { provider: m.provider as MailProvider, token: decrypt(m.access_token_enc), address: m.mailbox_address as string };
  }
  try {
    const t = await tokenRequest(m.provider, { grant_type: 'refresh_token', refresh_token: decrypt(m.refresh_token_enc) });
    await db.from('user_mailboxes').update({
      access_token_enc: encrypt(t.access_token), access_expires_at: new Date(Date.now() + (t.expires_in - 60) * 1000).toISOString(),
      ...(t.refresh_token ? { refresh_token_enc: encrypt(t.refresh_token) } : {}), last_error: null,
    }).eq('id', m.id);
    return { provider: m.provider as MailProvider, token: t.access_token, address: m.mailbox_address as string };
  } catch (e: any) {
    await db.from('user_mailboxes').update({ last_error: String(e?.message ?? e).slice(0, 300) }).eq('id', m.id);
    throw new Error('Your mailbox connection has expired. Reconnect it under "My mailbox".');
  }
}

const encHeader = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);

/** Skickar ett textmejl från användarens anslutna konto. */
export async function sendMail(userEmail: string, msg: { to: string; toName?: string | null; subject: string; body: string }, mailboxId?: string | null) {
  const { provider, token, address } = await accessToken(userEmail, mailboxId);
  if (provider === 'google') {
    const to = msg.toName ? `${encHeader(msg.toName)} <${msg.to}>` : msg.to;
    const raw = [
      `From: ${address}`, `To: ${to}`, `Subject: ${encHeader(msg.subject)}`, 'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', Buffer.from(msg.body, 'utf8').toString('base64'),
    ].join('\r\n');
    const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url') }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Gmail: ${d.error?.message ?? r.status}`);
    return { provider, from: address, id: String(d.id ?? '') };
  }
  const r = await fetch('https://graph.microsoft.com/v1.0/me/sendMail', {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: { subject: msg.subject, body: { contentType: 'Text', content: msg.body }, toRecipients: [{ emailAddress: { address: msg.to, name: msg.toName ?? undefined } }] },
      saveToSentItems: true,
    }),
  });
  if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(`Outlook: ${d.error?.message ?? r.status}`); }
  return { provider, from: address, id: '' };
}

export type MailHit = { date: string; from: string; to: string; subject: string; snippet: string; mailbox: string; url?: string | null };

/**
 * Söker i användarens anslutna inkorgar efter mejl med bolagets domän eller kontakternas adresser.
 * Kräver läsbehörighet (gmail.readonly / Mail.Read) – äldre anslutningar har bara skickbehörighet och måste anslutas om.
 */
export async function searchMail(userEmail: string, terms: { domain?: string | null; emails?: string[] }, max = 15): Promise<{ hits: MailHit[]; errors: string[]; mailboxes: number }> {
  const boxes = await listMailboxes(userEmail);
  const hits: MailHit[] = [];
  const errors: string[] = [];
  const emails = [...new Set((terms.emails ?? []).map((e) => e.toLowerCase()).filter(Boolean))].slice(0, 10);
  const domain = terms.domain?.toLowerCase().replace(/^www\./, '') || null;
  if (!domain && !emails.length) return { hits, errors: ['No domain or email addresses to search for.'], mailboxes: boxes.length };
  for (const b of boxes) {
    try {
      const { provider, token, address } = await accessToken(userEmail, b.id);
      if (provider === 'google') {
        const parts = [...(domain ? [`from:${domain}`, `to:${domain}`, `cc:${domain}`] : []), ...emails.flatMap((e) => [`from:${e}`, `to:${e}`])];
        const q = `(${parts.join(' OR ')}) newer_than:3y`;
        const r = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${max}&q=${encodeURIComponent(q)}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
        if (r.status === 403) throw new Error('No read access – reconnect the mailbox under “My mailbox” to allow playdesc to read email history.');
        if (!r.ok) throw new Error(`Gmail ${r.status}`);
        const d = await r.json();
        await Promise.all((d.messages ?? []).slice(0, max).map(async (m: any) => {
          const mr = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
          if (!mr.ok) return;
          const md = await mr.json();
          const h = (n: string) => String((md.payload?.headers ?? []).find((x: any) => String(x.name).toLowerCase() === n.toLowerCase())?.value ?? '');
          const dt = new Date(Number(md.internalDate) || h('Date'));
          hits.push({ date: isNaN(dt.getTime()) ? '' : dt.toISOString(), from: h('From'), to: h('To'), subject: h('Subject'), snippet: String(md.snippet ?? '').slice(0, 300), mailbox: address,
            url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(address)}#all/${m.id}` });
        }));
      } else {
        const kql = [...(domain ? [`"${domain}"`] : []), ...emails.map((e) => `"${e}"`)].join(' OR ');
        const url = `https://graph.microsoft.com/v1.0/me/messages?$search=${encodeURIComponent(`"participants:${domain ?? emails[0]}"`)}&$top=${max}&$select=subject,from,toRecipients,receivedDateTime,bodyPreview,webLink`;
        let r = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
        if (r.status === 400) r = await fetch(`https://graph.microsoft.com/v1.0/me/messages?$search=${encodeURIComponent(kql)}&$top=${max}&$select=subject,from,toRecipients,receivedDateTime,bodyPreview,webLink`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
        if (r.status === 403 || r.status === 401) throw new Error('No read access – reconnect the mailbox under “My mailbox” to allow playdesc to read email history.');
        if (!r.ok) throw new Error(`Outlook ${r.status}`);
        const d = await r.json();
        for (const m of d.value ?? []) {
          hits.push({
            date: String(m.receivedDateTime ?? ''), from: String(m.from?.emailAddress?.address ?? ''),
            to: (m.toRecipients ?? []).map((t: any) => t.emailAddress?.address).filter(Boolean).join(', '),
            subject: String(m.subject ?? ''), snippet: String(m.bodyPreview ?? '').slice(0, 300), mailbox: address, url: m.webLink ?? null,
          });
        }
      }
    } catch (e: any) { errors.push(`${b.mailbox_address}: ${String(e?.message ?? e).slice(0, 200)}`); }
  }
  hits.sort((a, b) => b.date.localeCompare(a.date));
  return { hits: hits.slice(0, max), errors, mailboxes: boxes.length };
}

type GmailPart = { mimeType?: string; body?: { data?: string }; parts?: GmailPart[] };
const gmailPart = (p: GmailPart | undefined, mime: string): string | null => {
  if (!p) return null;
  if (p.mimeType === mime && p.body?.data) return Buffer.from(p.body.data, 'base64url').toString('utf8');
  for (const c of p.parts ?? []) { const t = gmailPart(c, mime); if (t) return t; }
  return null;
};
const htmlToText = (h: string) => h.replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/(p|div|li|tr)>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/** Hämtar texten i ett mejl som skickats härifrån, ur användarens egen Skickat-mapp. Texten sparas aldrig hos oss. */
export async function readSentMail(userEmail: string, m: { from: string | null; to: string; subject: string | null; sentAt: string; provider: string; id: string | null }): Promise<{ text: string; url: string | null }> {
  const boxes = (await listMailboxes(userEmail)).filter((b) => b.provider === m.provider && (!m.from || b.mailbox_address.toLowerCase() === m.from.toLowerCase()));
  if (!boxes.length) throw new Error(`The mailbox ${m.from ?? 'this email was sent from'} is no longer connected. Connect it again under “My mailbox” to read the email here.`);
  const denied = 'No read access – reconnect the mailbox under “My mailbox” to read sent emails here.';
  const gone = 'The email is no longer in the mailbox it was sent from.';
  let problem = gone;
  for (const b of boxes) {
    const { provider, token, address } = await accessToken(userEmail, b.id);
    const headers = { Authorization: `Bearer ${token}`, Prefer: 'outlook.body-content-type="text"' };
    if (provider === 'google') {
      if (!m.id) continue;
      const r = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=full`, { headers: { Authorization: headers.Authorization }, cache: 'no-store' });
      if (r.status === 403) { problem = denied; continue; }
      if (r.status === 404) continue;
      if (!r.ok) throw new Error(`Gmail ${r.status}`);
      const d = await r.json();
      const html = gmailPart(d.payload, 'text/html');
      return { text: (gmailPart(d.payload, 'text/plain') ?? (html ? htmlToText(html) : '')).trim(), url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(address)}#all/${m.id}` };
    }
    // Outlook ger inget id vid utskick – hitta mejlet på tid, mottagare och ämne.
    const at = Date.parse(m.sentAt), iso = (ms: number) => new Date(ms).toISOString();
    const q = new URLSearchParams({ $filter: `sentDateTime ge ${iso(at - 15 * 60_000)} and sentDateTime le ${iso(at + 15 * 60_000)}`, $top: '50', $select: 'subject,toRecipients,sentDateTime,body,webLink' });
    const r = await fetch(`https://graph.microsoft.com/v1.0/me/mailFolders/sentitems/messages?${q}`, { headers, cache: 'no-store' });
    if (r.status === 401 || r.status === 403) { problem = denied; continue; }
    if (!r.ok) throw new Error(`Outlook ${r.status}`);
    const d = await r.json();
    const hit = (d.value ?? []).filter((x: any) => (x.toRecipients ?? []).some((t: any) => String(t.emailAddress?.address ?? '').toLowerCase() === m.to.toLowerCase())
      && String(x.subject ?? '').trim() === (m.subject ?? '').trim())
      .sort((a: any, c: any) => Math.abs(Date.parse(a.sentDateTime) - at) - Math.abs(Date.parse(c.sentDateTime) - at))[0];
    if (hit) return { text: String(hit.body?.content ?? '').trim(), url: hit.webLink ?? null };
  }
  throw new Error(problem);
}
