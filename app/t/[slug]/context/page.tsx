import { getTenantContext } from '@/lib/auth';
import { CONTEXT_FIELDS, getEmailGuide, getListeningBrief, getTenantContextDoc, listContextFiles } from '@/lib/context';
import { Sidebar } from '../../../components/Sidebar';
import { deleteContextFile } from './actions';
import { getEmailInstructions } from '@/lib/email-settings';
import { ContextForm, EmailGuideForm, ListeningForm, UploadForm } from './ContextForm';
import { InstructionList } from './InstructionList';

export const dynamic = 'force-dynamic';
// Skanning av webbplatsen (flera sidor + AI) kan ta en stund.
export const maxDuration = 120;

export default async function ContextPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await getTenantContext(slug);
  const [doc, files, listening, emailGuide, instructions] = await Promise.all([getTenantContextDoc(ctx.tenant.id), listContextFiles(ctx.tenant.id), getListeningBrief(ctx.tenant.id), getEmailGuide(ctx.tenant.id), getEmailInstructions(ctx.tenant.id)]);
  return (
    <div className="app">
      <Sidebar email={ctx.email} isPlatformAdmin={ctx.isPlatformAdmin} memberships={ctx.memberships} tenant={ctx.tenant} canManage={ctx.canManage} active="context" />
      <div className="main">
        <div className="topbar"><div className="crumb"><span className="av" style={{ background: '#7c3aed' }}>C</span>{ctx.tenant.name} · Context</div></div>
        <div className="page"><div className="page-inner">
          <div className="card">
            <h2>What to listen for</h2>
            <p className="muted" style={{ margin: 0 }}>
              A Markdown document that describes which signals matter for {ctx.tenant.name}: strong and weak signals, target companies and roles,
              and what to ignore. Systems and agents that send signals (Claude/ChatGPT, research agents) read it through MCP.
            </p>
            {listening.updated_at && <p className="muted" style={{ margin: 0, fontSize: 12 }}>Last updated {new Date(listening.updated_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm' })}{listening.updated_by ? ` by ${listening.updated_by}` : ''}</p>}
            <ListeningForm slug={slug} content={listening.content} name={listening.name} />
          </div>
          <div className="card">
            <h2>Email instructions</h2>
            <p className="muted" style={{ margin: 0 }}>
              How emails from {ctx.tenant.name} should be written: tone, length, structure, phrases to use or avoid, how to sign off.
              The AI follows these instructions every time anyone on the team drafts an email or sequence. Language and number of emails are set under Settings → Emails.
            </p>
            {emailGuide.updated_at && <p className="muted" style={{ margin: 0, fontSize: 12 }}>Last updated {new Date(emailGuide.updated_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm' })}{emailGuide.updated_by ? ` by ${emailGuide.updated_by}` : ''}</p>}
            <EmailGuideForm slug={slug} content={emailGuide.content} name={emailGuide.name} />
            <InstructionList slug={slug} items={instructions.map((i) => ({ id: i.id, instruction: i.instruction, created_by: i.created_by, created_at: i.created_at }))} />
          </div>
          <div className="card">
            <h2>Context files ({files.length})</h2>
            <p className="muted" style={{ margin: 0 }}>Upload Markdown documents – positioning, battlecards, case studies, playbooks. They are used together with the fields below.</p>
            {files.length > 0 && (
              <table className="plain">
                <thead><tr><th>File</th><th>Size</th><th>Uploaded</th><th></th></tr></thead>
                <tbody>
                  {files.map((f) => (
                    <tr key={f.id}>
                      <td>
                        <details>
                          <summary>{f.name}</summary>
                          <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, maxHeight: 320, overflow: 'auto', margin: '8px 0 0' }}>{f.content}</pre>
                        </details>
                      </td>
                      <td className="muted">{(f.content.length / 1000).toFixed(1)}k chars</td>
                      <td className="muted">{new Date(f.created_at).toLocaleDateString('en-GB', { timeZone: 'Europe/Stockholm' })}{f.uploaded_by ? ` · ${f.uploaded_by}` : ''}</td>
                      <td>
                        <form action={deleteContextFile.bind(null, slug)}>
                          <input type="hidden" name="id" value={f.id} />
                          <button className="btn">Remove</button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <UploadForm slug={slug} />
          </div>
          <div className="card">
            <h2>Context for {ctx.tenant.name}</h2>
            <p className="muted" style={{ margin: 0 }}>
              Describe the business, who you sell to and how you want to sound. The AI uses this when it drafts emails,
              and Claude/ChatGPT can read it through the MCP connector. Only people at {ctx.tenant.name} can see it.
            </p>
            {doc.updated_at && <p className="muted" style={{ margin: 0, fontSize: 12 }}>Last updated {new Date(doc.updated_at).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm' })}{doc.updated_by ? ` by ${doc.updated_by}` : ''}</p>}
            <ContextForm slug={slug} fields={CONTEXT_FIELDS} values={doc.fields} />
          </div>
        </div></div>
      </div>
    </div>
  );
}
