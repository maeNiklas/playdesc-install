import Link from 'next/link';
import { SideToggle } from './SideToggle';
import type { TenantRef } from '@/lib/auth';
import { signOut } from '../session-actions';
import { BrandLogo } from './BrandLogo';

export type LinkedInSection = 'overview' | 'outreach' | 'contacts';

/** Vänstermenyn i LinkedIn-kanalen: ersätter huvudmenyn så länge man är i LinkedIn-ytan. */
export function LinkedInSidebar({ email, tenant, canManage, active }: { email: string; tenant: TenantRef; canManage?: boolean; active: LinkedInSection }) {
  const base = `/t/${tenant.slug}`;
  const li = `${base}/linkedin`;
  const item = (key: LinkedInSection | null, href: string, letter: string, label: string, color = '#0a66c2') => (
    <Link className="nav" href={href} aria-current={active === key ? 'page' : undefined} title={label}>
      <span className="ico" style={{ background: color }}>{letter}</span><span className="nav-text">{label}</span>
    </Link>
  );
  return (
    <aside className="side li-side">
      <div className="ws"><span className="ws-brand"><BrandLogo height={30} /></span><SideToggle /></div>
      <Link href={`${base}/home`} className="nav li-back" title="Back to playdesc">
        <span className="ico" style={{ background: '#111827' }}>←</span><span className="nav-text">Back to playdesc</span>
      </Link>
      <div className="li-channel"><span className="li-logo" aria-hidden="true">in</span><span className="nav-text">LinkedIn</span></div>
      <nav className="navgroup" aria-label="LinkedIn">
        {item('overview', li, '◎', 'Overview')}
        {item('outreach', `${li}/outreach`, '✉', 'Outreach')}
        {item('contacts', `${li}/contacts`, '👤', 'Contacts on LinkedIn')}
      </nav>
      <nav className="navgroup" aria-label="Find people">
        <div className="navlabel">Find people</div>
        {item(null, `${base}/companies`, 'B', 'Companies', '#0f766e')}
        {item(null, `${base}/source`, 'S', 'Source', '#c2410c')}
      </nav>
      <div className="side-foot">
        {canManage && item(null, `${base}/settings#linkupapi`, '⚙', 'LinkedIn connection', '#6b7280')}
        <div className="muted side-email" style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis' }}>{email}</div>
        <form action={signOut}><button className="btn side-signout" style={{ width: '100%' }} title="Sign out"><span className="nav-text">Sign out</span><span className="side-mini" aria-hidden="true">⎋</span></button></form>
      </div>
      <style>{`
.li-side .li-back { margin-bottom: 4px; }
.li-channel { display: flex; align-items: center; gap: 8px; margin: 6px 0 2px; padding: 8px 10px; border-radius: 8px; background: #e8f1fb; color: #0a66c2; font-weight: 700; font-size: 14px; }
.li-logo { width: 22px; height: 22px; border-radius: 5px; background: #0a66c2; color: #fff; display: grid; place-items: center; font-size: 12px; font-weight: 800; font-family: Arial, sans-serif; flex: none; }
`}</style>
    </aside>
  );
}
