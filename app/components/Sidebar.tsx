import Link from 'next/link';
import { SideToggle } from './SideToggle';
import type { Membership, TenantRef } from '@/lib/auth';
import { signOut } from '../session-actions';
import { BrandLogo } from './BrandLogo';
import { ChannelTabs } from './ChannelTabs';

type Props = {
  email: string;
  isPlatformAdmin: boolean;
  memberships: Membership[];
  tenant?: TenantRef;
  canManage?: boolean;
  active: 'home' | 'desk' | 'hot' | 'handled' | 'companies' | 'contacts' | 'context' | 'source' | 'mailbox' | 'settings' | 'admin' | 'setup' | 'signal-log' | 'incoming' | 'signal-sourcing' | 'queue' | 'emails';
};

export function Sidebar({ email, isPlatformAdmin, memberships, tenant, canManage, active }: Props) {
  const base = tenant ? `/t/${tenant.slug}` : '';
  const item = (key: Props['active'], href: string, color: string, letter: string, label: string) => (
    <Link className="nav" href={href} aria-current={active === key ? 'page' : undefined} title={label}>
      <span className="ico" style={{ background: color }}>{letter}</span><span className="nav-text">{label}</span>
    </Link>
  );
  return (
    <aside className="side">
      <div className="ws"><span className="ws-brand"><BrandLogo height={30} /></span><SideToggle /></div>
      {tenant && (
        <details className="switcher">
          <summary title={tenant.name}><span className="av" style={{ background: '#4b5563' }}>{tenant.name.charAt(0).toUpperCase()}</span><span className="nav-text">{tenant.name}</span></summary>
          <div className="switch-list">
            {memberships.map((m) => (
              <Link key={m.tenant_id} href={`/t/${m.tenant.slug}/home`} className="nav">{m.tenant.name}</Link>
            ))}
            {isPlatformAdmin && <Link href="/admin" className="nav">All customers (admin)</Link>}
          </div>
        </details>
      )}
      {tenant && <ChannelTabs slug={tenant.slug} active="signals" />}
      {tenant && (
        <>
          <nav className="navgroup" aria-label="Signals">
            {item('home', `${base}/home`, '#111827', 'H', 'Home')}
            <div className="navlabel" style={{ paddingTop: 10 }}>Signals</div>
            {item('desk', base, '#e5484d', 'O', 'Opportunity Desk')}
            {item('queue', `${base}/queue`, '#db2777', 'Q', 'Outreach queue')}
            {item('emails', `${base}/emails`, '#be185d', '✉', 'Sent emails')}
            {item('hot', `${base}?view=hot`, '#f59e0b', 'H', 'Hot companies')}
            {item('handled', `${base}?view=handled`, '#22a06b', '✓', 'Handled')}
            {item('incoming', `${base}/incoming`, '#2563eb', 'I', 'Incoming signals')}
            {item('signal-log', `${base}/signal-log`, '#7c3aed', 'L', 'Signal log')}
            {item('signal-sourcing', `${base}/signal-sourcing`, '#0d9488', 'S', 'Signal Sourcing')}
          </nav>
          <nav className="navgroup" aria-label="Research">
            <div className="navlabel">Research</div>
            {item('source', `${base}/source`, '#c2410c', 'S', 'Source')}
          </nav>
          <nav className="navgroup" aria-label="Database">
            <div className="navlabel">Database</div>
            {item('companies', `${base}/companies`, '#0f766e', 'B', 'Companies')}
            {item('contacts', `${base}/contacts`, '#0369a1', 'K', 'Contacts')}
          </nav>
          <nav className="navgroup" aria-label="Configuration">
            <div className="navlabel">Configuration</div>
            {item('context', `${base}/context`, '#7c3aed', 'C', 'Context')}
          </nav>
        </>
      )}
      {isPlatformAdmin && (
        <nav className="navgroup">
          <div className="navlabel">Administration</div>
          {item('admin', '/admin', '#111827', 'A', 'Admin – customers')}
          {item('setup', '/setup', '#0f766e', 'S', 'Setup check')}
        </nav>
      )}
      <div className="side-foot">
        {tenant && item('mailbox', `${base}/mailbox`, '#475569', '@', 'My mailbox')}
        {tenant && canManage && item('settings', `${base}/settings`, '#6b7280', '⚙', 'Settings')}
        <div className="muted side-email" style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis' }}>{email}</div>
        <form action={signOut}><button className="btn side-signout" style={{ width: '100%' }} title="Sign out"><span className="nav-text">Sign out</span><span className="side-mini" aria-hidden="true">⎋</span></button></form>
      </div>
    </aside>
  );
}
