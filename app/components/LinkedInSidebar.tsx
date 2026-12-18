import Link from 'next/link';
import { SideToggle } from './SideToggle';
import type { Membership, TenantRef } from '@/lib/auth';
import { ChannelTabs } from './ChannelTabs';
import { signOut } from '../session-actions';
import { BrandLogo } from './BrandLogo';

export type LinkedInSection = 'overview' | 'inbox' | 'outreach' | 'templates' | 'contacts';

/** Vänstermenyn i LinkedIn-kanalen: ersätter huvudmenyn så länge man är i LinkedIn-ytan. */
export function LinkedInSidebar({ email, tenant, canManage, active, memberships = [], isPlatformAdmin = false }: { email: string; tenant: TenantRef; canManage?: boolean; active: LinkedInSection; memberships?: Membership[]; isPlatformAdmin?: boolean }) {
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
      <details className="switcher">
        <summary title={tenant.name}><span className="av" style={{ background: '#4b5563' }}>{tenant.name.charAt(0).toUpperCase()}</span><span className="nav-text">{tenant.name}</span></summary>
        <div className="switch-list">
          {memberships.map((m) => <Link key={m.tenant_id} href={`/t/${m.tenant.slug}/linkedin`} className="nav">{m.tenant.name}</Link>)}
          {isPlatformAdmin && <Link href="/admin" className="nav">All customers (admin)</Link>}
        </div>
      </details>
      <ChannelTabs slug={tenant.slug} active="linkedin" />
      <nav className="navgroup" aria-label="LinkedIn">
        {item('overview', li, '◎', 'Overview')}
        {item('inbox', `${li}/inbox`, '✉', 'Inbox')}
        {item('outreach', `${li}/outreach`, '➤', 'Outreach & queue')}
        {item('templates', `${li}/templates`, '✎', 'Message templates')}
        {item('contacts', `${li}/contacts`, '👤', 'Contacts in playdesc')}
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
    </aside>
  );
}
