'use client';

import { useActionState, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { signInWithPassword } from './actions';
import { BrandLogo } from '../components/BrandLogo';

const ERRORS: Record<string, string> = {
  not_invited: 'This account has not been invited to playdesc. Ask your administrator to add your email address.',
  auth: 'Sign-in failed. Please try again.',
};

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
function MicrosoftIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 23 23" aria-hidden="true">
      <path fill="#f25022" d="M1 1h10v10H1z" /><path fill="#7fba00" d="M12 1h10v10H12z" />
      <path fill="#00a4ef" d="M1 12h10v10H1z" /><path fill="#ffb900" d="M12 12h10v10H12z" />
    </svg>
  );
}

export default function LoginPage() {
  const [state, action, pending] = useActionState(signInWithPassword, null as null | { error?: string });
  const [oauthError, setOauthError] = useState('');
  const [busy, setBusy] = useState<'' | 'google' | 'azure'>('');

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('error');
    if (code) setOauthError(ERRORS[code] ?? ERRORS.auth);
  }, []);

  async function oauth(provider: 'google' | 'azure') {
    setBusy(provider); setOauthError('');
    const { error } = await createClient().auth.signInWithOAuth({
      provider,
      options: { redirectTo: `${window.location.origin}/auth/callback`, scopes: provider === 'azure' ? 'email openid profile' : undefined },
    });
    if (error) {
      setBusy('');
      setOauthError(/not enabled|unsupported provider/i.test(error.message)
        ? `Sign-in with ${provider === 'google' ? 'Google' : 'Microsoft'} isn't enabled yet. Use your email and password instead.`
        : error.message);
    }
  }

  return (
    <main className="login">
      <div className="ws" style={{ padding: 0, marginBottom: 22 }}><BrandLogo height={40} /></div>
      <h1>Sign in</h1>
      <p className="muted">Use your work account or your email and password.</p>
      <div className="oauth">
        <button type="button" className="oauth-btn" onClick={() => oauth('google')} disabled={!!busy}>
          <GoogleIcon />{busy === 'google' ? 'Redirecting…' : 'Continue with Google'}
        </button>
        <button type="button" className="oauth-btn" onClick={() => oauth('azure')} disabled={!!busy}>
          <MicrosoftIcon />{busy === 'azure' ? 'Redirecting…' : 'Continue with Microsoft'}
        </button>
      </div>
      {oauthError && <div className="notice err" style={{ marginTop: 12 }}>{oauthError}</div>}
      <div className="divider"><span>or</span></div>
      <form action={action} className="form">
        <label htmlFor="email">Email<input id="email" type="email" name="email" required autoComplete="username" placeholder="you@company.com" /></label>
        <label htmlFor="password">Password<input id="password" type="password" name="password" required autoComplete="current-password" /></label>
        <button className="btn-primary" disabled={pending}>{pending ? 'Signing in…' : 'Sign in'}</button>
        {state?.error && <div className="notice err">{state.error}</div>}
        <p className="muted" style={{ margin: 0, fontSize: 12 }}>No password or forgot it? Ask your administrator to set one for you.</p>
      </form>
      <p className="muted" style={{ fontSize: 12, marginTop: 24 }}><a href="/privacy">Privacy Policy</a></p>
      <style>{`.oauth{display:grid;gap:8px;margin-top:16px}
.oauth-btn{display:flex;align-items:center;justify-content:center;gap:10px;padding:9px 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink);font-weight:500;cursor:pointer}
.oauth-btn:hover{background:var(--hover)}
.oauth-btn:disabled{opacity:.6;cursor:default}
.divider{display:flex;align-items:center;gap:10px;color:var(--muted);font-size:12px;margin:18px 0 12px}
.divider::before,.divider::after{content:'';flex:1;height:1px;background:var(--line)}`}</style>
    </main>
  );
}
