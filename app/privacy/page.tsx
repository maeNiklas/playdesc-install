import type { Metadata } from 'next';
import Link from 'next/link';
import { BrandLogo } from '../components/BrandLogo';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Privacy Policy – playdesc',
  description: 'How personal data is processed in playdesc.',
};

// Personuppgiftsansvarig sätts med miljövariabler (se .env.example). Tomma fält visas inte.
const CONTROLLER = {
  name: process.env.PRIVACY_CONTROLLER_NAME || '[Your company]',
  orgNo: process.env.PRIVACY_CONTROLLER_ORG_NO || '',
  address: (process.env.PRIVACY_CONTROLLER_ADDRESS || '').split(',').map((l) => l.trim()).filter(Boolean),
  phone: process.env.PRIVACY_CONTROLLER_PHONE || '',
  email: process.env.PRIVACY_CONTROLLER_EMAIL || '[privacy@your-company.com]',
};
const UPDATED = process.env.PRIVACY_UPDATED || '1 January 2027';

const CSS = `.policy{max-width:780px;margin:0 auto;padding:40px 20px 80px;line-height:1.6;font-size:15px}
.policy h1{font-size:28px;margin:18px 0 4px}
.policy h2{font-size:18px;margin:34px 0 8px;padding-top:6px;border-top:1px solid var(--line)}
.policy h3{font-size:15px;margin:18px 0 4px}
.policy p,.policy li{color:var(--ink)}
.policy ul{padding-left:20px;margin:6px 0}
.policy li{margin:3px 0}
.policy table{border-collapse:collapse;width:100%;font-size:13px;margin:8px 0}
.policy th,.policy td{border:1px solid var(--line);padding:7px 9px;text-align:left;vertical-align:top}
.policy th{background:var(--panel);font-weight:600}
.policy .box{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.policy nav.toc{columns:2;font-size:14px}
.policy nav.toc a{display:block;padding:1px 0}
@media (max-width:640px){.policy nav.toc{columns:1}.policy table{font-size:12px}}`;

export default function PrivacyPage() {
  const mail = <a href={`mailto:${CONTROLLER.email}`}>{CONTROLLER.email}</a>;
  return (
    <main className="policy">
      <style>{CSS}</style>
      <Link href="/" className="ws" style={{ padding: 0, textDecoration: 'none', color: 'inherit' }}><BrandLogo height={36} /></Link>
      <h1>Privacy Policy</h1>
      <p className="muted" style={{ margin: 0 }}>Last updated: {UPDATED}</p>

      <p>
        This policy explains how {CONTROLLER.name} (“we”, “us”) processes personal data in connection with playdesc, a web application that helps sales teams find and act on buying signals. We process personal data in
        accordance with the EU General Data Protection Regulation (GDPR, Regulation (EU) 2016/679), the Swedish Data Protection Act
        (lag (2018:218)) and the Swedish Electronic Communications Act (lag (2022:482)).
      </p>

      <nav className="toc box" aria-label="Contents">
        <a href="#controller">1. Who is responsible</a>
        <a href="#roles">2. Our two roles</a>
        <a href="#users">3. Data about users</a>
        <a href="#prospects">4. Data about prospects and contacts</a>
        <a href="#mailbox">5. Connected mailboxes (Google and Microsoft)</a>
        <a href="#google">6. Google API Services – Limited Use</a>
        <a href="#ai">7. AI features</a>
        <a href="#integrations">8. Integrations you choose to connect</a>
        <a href="#recipients">9. Service providers and recipients</a>
        <a href="#transfers">10. Transfers outside the EU/EEA</a>
        <a href="#retention">11. How long we keep data</a>
        <a href="#security">12. Security</a>
        <a href="#cookies">13. Cookies</a>
        <a href="#rights">14. Your rights</a>
        <a href="#automated">15. Automated decision-making</a>
        <a href="#children">16. Children</a>
        <a href="#changes">17. Changes to this policy</a>
        <a href="#contact">18. Contact and complaints</a>
      </nav>

      <h2 id="controller">1. Who is responsible for your personal data</h2>
      <div className="box">
        <b>{CONTROLLER.name}</b>{CONTROLLER.orgNo && <> (corporate identity number {CONTROLLER.orgNo})</>}<br />
        {CONTROLLER.address.map((l) => <span key={l}>{l}<br /></span>)}
        {CONTROLLER.phone && <>Phone: {CONTROLLER.phone}<br /></>}
        Email for privacy matters: {mail}
      </div>
      <p>We have not appointed a Data Protection Officer, as we are not required to do so. Privacy questions are handled by the contact above.</p>

      <h2 id="roles">2. Our two roles: controller and processor</h2>
      <ul>
        <li>
          <b>Controller.</b> {CONTROLLER.name} is the controller for personal data about the people who use playdesc (“users”), for example
          their account, sign-in and connected mailboxes, and for data needed to operate, secure and improve the service.
        </li>
        <li>
          <b>Processor.</b> Our business customers (“customers”) use playdesc to store and work with information about companies and
          business contacts (prospects), buying signals and their own sales context. For that data the customer is the controller and
          {CONTROLLER.name} processes it on the customer’s behalf, under a data processing agreement and only on the customer’s documented
          instructions (Article 28 GDPR). If you are a business contact whose data is held in playdesc by one of our customers, please
          also see section 4.
        </li>
      </ul>

      <h2 id="users">3. Personal data about users</h2>
      <table>
        <thead><tr><th>What we process</th><th>Purpose</th><th>Legal basis</th></tr></thead>
        <tbody>
          <tr>
            <td>Name, work email address, role and customer account membership; password (stored only as a one-way hash) or sign-in via Google or Microsoft</td>
            <td>Create and manage your account, authenticate you, give you access to the right customer workspace</td>
            <td>Performance of a contract (Art. 6(1)(b)); where you use playdesc as an employee of a customer: our and the customer’s legitimate interest in providing the service (Art. 6(1)(f))</td>
          </tr>
          <tr>
            <td>Actions you take in playdesc, e.g. marking a signal as emailed or called, saved email instructions, settings</td>
            <td>Provide the service, show history to your team, log activities to a CRM if your organisation has connected one</td>
            <td>Contract / legitimate interest (Art. 6(1)(b) and (f))</td>
          </tr>
          <tr>
            <td>Connected mailbox address and access tokens; a log of emails you send through playdesc (sender, recipient, subject, time, and whether and when you got a reply); short excerpts of emails as described in section 5</td>
            <td>Send emails from your own mailbox when you send or schedule them, show you what has been sent and who has replied, and take earlier contact into account when you write</td>
            <td>Contract (Art. 6(1)(b)) – you choose to connect a mailbox and can disconnect at any time</td>
          </tr>
          <tr>
            <td>Personal MCP connector links (stored hashed and encrypted) and usage counters</td>
            <td>Let you connect playdesc to Claude or ChatGPT at your own initiative</td>
            <td>Contract (Art. 6(1)(b))</td>
          </tr>
          <tr>
            <td>Technical data such as IP address, browser type and request logs from our hosting provider</td>
            <td>Operate the service, prevent abuse, investigate errors and security incidents</td>
            <td>Legitimate interest in a secure, working service (Art. 6(1)(f))</td>
          </tr>
          <tr>
            <td>Contact and invoicing details for customer representatives</td>
            <td>Manage the customer relationship and comply with accounting law</td>
            <td>Contract and legal obligation (Art. 6(1)(b) and (c), Swedish Bookkeeping Act)</td>
          </tr>
        </tbody>
      </table>
      <p>We do not sell personal data, and we do not use your data for advertising.</p>

      <h2 id="prospects">4. Personal data about prospects and business contacts</h2>
      <p>
        Customers use playdesc to manage information about companies and the people who work there. This may include a person’s name,
        job title, employer, work email address, phone number, LinkedIn profile URL, and “signals” – business events such as a new role,
        a funding round or a job posting, often from public sources or the customer’s own systems (e.g. Clay, a CRM or research tools).
        Customers may also store notes on preferred email language and draft emails to these contacts.
      </p>
      <ul>
        <li>The <b>customer</b> decides what data to store and why, is responsible for having a legal basis (typically legitimate interest in business-to-business sales) and for informing the people concerned (Article 14 GDPR).</li>
        <li><b>{CONTROLLER.name}</b> processes this data only to provide playdesc to that customer. We do not use one customer’s data for another customer, and we do not combine it into our own databases.</li>
        <li>If you want to exercise your rights regarding such data, contact the company that holds it. You may also contact us at {mail}; we will forward your request to the right customer without undue delay and help them respond.</li>
      </ul>

      <h2 id="mailbox">5. Connected mailboxes (Google Gmail and Microsoft 365)</h2>
      <p>Users can choose to connect one or more mailboxes to send emails they have written in playdesc from their own address, and to let playdesc look up earlier email contact with a company and see who has replied.</p>
      <ul>
        <li><b>Permissions requested:</b> Google <code>gmail.send</code> (send email on your behalf) and <code>gmail.readonly</code> (look up earlier emails with a company, find replies and open emails you have sent), plus your basic profile and email address (<code>openid</code>, <code>email</code>); Microsoft <code>Mail.Send</code>, <code>Mail.Read</code>, <code>User.Read</code>, <code>offline_access</code>, <code>openid</code> and <code>email</code>.</li>
        <li>
          <b>Reading:</b> playdesc reads your mailbox only in these three cases:
          <ul>
            <li><b>Research before contact.</b> When you click “Check everything before contact”, sync a person in the Outreach queue, or ask playdesc to write an email or LinkedIn message, we search for messages to or from that company’s domain or its saved contacts. Sender, recipient, date, subject and a short excerpt of up to 15 matching messages are used.</li>
            <li><b>Replies.</b> For 30 days after you send an email through playdesc, we automatically check your mailbox, at most every three hours per email, for a reply from the person you wrote to.</li>
            <li><b>Opening a sent email.</b> When you open an email under “Sent emails”, its text is read from your mailbox and shown to you. We do not save it.</li>
          </ul>
          playdesc never deletes or changes messages and does not access your contacts or calendar.
        </li>
        <li><b>AI:</b> the information found in the research step is sent to an AI provider (see section 7) to write a summary, draft your message and show which source each statement comes from. Replies and emails you open under “Sent emails” are not sent to AI providers.</li>
        <li><b>When we send:</b> only emails that you have chosen to send or schedule. Scheduled emails and the follow-ups in a sequence you have started are sent automatically at the planned time, and you can cancel them until then. Emails are sent to the recipient you chose and appear in your own Sent folder.</li>
        <li>
          <b>What we store:</b>
          <ul>
            <li>the connected email address and encrypted OAuth tokens;</li>
            <li>a log of sent emails (sender, recipient, subject and time), which your colleagues in the same workspace can see;</li>
            <li>the text of scheduled emails until they are sent. It is then deleted from our database. If an email is cancelled or cannot be sent, the text is deleted within 30 days after the planned time;</li>
            <li>the research summary, which is saved on the company so that your team can see it;</li>
            <li>sender, recipient, date, subject and a short excerpt (up to 300 characters) of the emails used in the research, so that you can see where a statement comes from. Only you can see these in playdesc, not your colleagues;</li>
            <li>the time, subject and a short excerpt (up to 300 characters in total) of the first reply to an email. Only you can see the excerpt in playdesc, but your colleagues can see that and when a reply came.</li>
          </ul>
          We do not store complete emails from your mailbox.
        </li>
        <li><b>Disconnecting:</b> you can disconnect a mailbox at any time under “My mailbox”, which immediately deletes its tokens from our database and stops all reading. Summaries, excerpts and the log that are already saved are kept as described in section 11; contact us if you want them deleted earlier. You can also revoke access in your Google Account (myaccount.google.com/permissions) or Microsoft account settings.</li>
      </ul>

      <h2 id="google">6. Google API Services – Limited Use disclosure</h2>
      <div className="box">
        playdesc’s use and transfer to any other app of information received from Google APIs will adhere to the{' '}
        <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">Google API Services User Data Policy</a>,
        including the Limited Use requirements.
      </div>
      <p>Specifically, data obtained through Google APIs:</p>
      <ul>
        <li>is used only to provide the user-facing features described in section 5 – sending your emails, researching earlier contact with a company before you write, showing replies and letting you open emails you have sent;</li>
        <li>is not transferred to others except as necessary to provide those features (including sending excerpts to the AI provider that writes your research summary and drafts, see section 7), to comply with law, or as part of a merger or acquisition with your notice;</li>
        <li>is not used for advertising, is not sold, and is not used to determine credit-worthiness or for lending purposes;</li>
        <li>is not used to develop, improve or train generalised or non-personalised AI or machine-learning models;</li>
        <li>is not read by humans, unless you give explicit consent for specific messages, it is necessary for security purposes (such as investigating abuse), or it is required by law.</li>
      </ul>

      <h2 id="ai">7. AI features</h2>
      <p>
        playdesc can draft sales emails and email sequences. When you use these features, the relevant information – for example the
        company name and description, recent signals, the recipient’s name and job title, your organisation’s sales context, saved writing instructions, and what the research has
        found in your CRM, your mailbox (short excerpts, see section 5), LinkedIn profiles and web searches – is sent to an AI provider to generate the text. Depending on your organisation’s settings this is
        OpenAI (ChatGPT) or Anthropic (Claude), either through the customer’s own API account or through ours. If both are connected, the
        other one is used when the first has run out of credits.
      </p>
      <ul>
        <li>AI output is a draft. Nothing is sent until a user has chosen to send or schedule it.</li>
        <li>We use the providers’ business API services, under which submitted data is not used to train their models according to their terms.</li>
        <li>Excerpts of emails from a connected Gmail or Microsoft mailbox are sent to the AI provider only for the research and drafting described in section 5, never to train AI models.</li>
      </ul>

      <h2 id="integrations">8. Integrations you choose to connect</h2>
      <p>
        Customers can connect a CRM (HubSpot or Attio), Clay (to receive signals and look up contact details), LinkedIn through LinkupAPI (to
        read profiles, send connection requests and messages, and show the LinkedIn inbox), Slack (to post new signals in a channel), send
        data to playdesc via webhooks or our API, and connect playdesc to Claude or ChatGPT through an MCP connector. When an integration is connected, data flows between playdesc and that service as
        needed for the feature, for example syncing companies and contacts or logging an “emailed” activity in the CRM. For LinkedIn we save the messages
        you send through playdesc and a short excerpt of the first reply; the rest of the inbox is shown directly from LinkedIn. The customer
        decides which integrations to use, and the processing in those services is governed by the customer’s agreement with that provider.
      </p>

      <h2 id="recipients">9. Service providers and other recipients</h2>
      <p>We use the following sub-processors to run playdesc. They process personal data only on our instructions and under data processing agreements.</p>
      <table>
        <thead><tr><th>Provider</th><th>Purpose</th><th>Location / safeguards</th></tr></thead>
        <tbody>
          <tr><td>Vercel Inc.</td><td>Hosting and running the application</td><td>Application functions run in Stockholm, Sweden (EU); Vercel is a US company – see section 10</td></tr>
          <tr><td>Supabase Inc.</td><td>Database and user authentication</td><td>US company – see section 10</td></tr>
          <tr><td>OpenAI, L.L.C. / Anthropic, PBC</td><td>Research summaries, web searches, message drafts and source references (only when AI features are used)</td><td>US – see section 10</td></tr>
          <tr><td>Google LLC / Microsoft Corporation</td><td>Sign-in with Google/Microsoft, and sending and reading email in a mailbox you connect</td><td>US – see section 10</td></tr>
        </tbody>
      </table>
      <p>
        We may also disclose personal data if required by law or a decision by a public authority, to protect our legal rights, or to a
        buyer in connection with a sale or reorganisation of our business, in which case this policy will continue to apply.
      </p>

      <h2 id="transfers">10. Transfers outside the EU/EEA</h2>
      <p>
        Some of our service providers are based in, or may access data from, the United States. When personal data is transferred outside
        the EU/EEA we ensure a lawful transfer mechanism under Chapter V GDPR – primarily the EU–US Data Privacy Framework for certified
        providers, and otherwise the European Commission’s Standard Contractual Clauses, together with supplementary measures such as
        encryption in transit and at rest. You can request a copy of the relevant safeguards by contacting {mail}.
      </p>

      <h2 id="retention">11. How long we keep personal data</h2>
      <ul>
        <li><b>User accounts:</b> for as long as you have access to playdesc. When a user is removed or a customer agreement ends, account data is deleted or anonymised within 90 days, unless we must keep it longer by law.</li>
        <li><b>Connected mailboxes:</b> until you disconnect them (tokens are deleted immediately) or your account is removed.</li>
        <li><b>Text of scheduled emails:</b> until the email has been sent, or at most 30 days after the planned time if it is cancelled or cannot be sent.</li>
        <li><b>Research summaries and email excerpts (section 5):</b> until the company is deleted in playdesc or the customer account ends, then deleted within 90 days.</li>
        <li><b>Log of sent emails and activity history:</b> for as long as the customer account is active, then deleted within 90 days.</li>
        <li><b>Customer data (companies, contacts, signals, context files):</b> according to the customer’s instructions; it can be deleted by the customer at any time and is deleted within 90 days after the customer agreement ends.</li>
        <li><b>Technical logs:</b> kept by our hosting provider for a limited period, normally no longer than 30 days.</li>
        <li><b>Accounting records:</b> seven years, as required by the Swedish Bookkeeping Act (bokföringslagen).</li>
      </ul>

      <h2 id="security">12. Security</h2>
      <p>We take appropriate technical and organisational measures to protect personal data (Article 32 GDPR), including:</p>
      <ul>
        <li>encryption in transit (HTTPS/TLS) and encryption at rest for the database;</li>
        <li>additional AES-256-GCM encryption of OAuth tokens, CRM keys and AI API keys, readable only by our servers;</li>
        <li>strict separation between customers, enforced in the database (row-level security), so that no customer can see another customer’s data;</li>
        <li>passwords stored only as salted one-way hashes; role-based access within each customer workspace;</li>
        <li>least-privilege access for our own staff, who access customer data only when needed to provide support or investigate incidents.</li>
      </ul>
      <p>If a personal data breach occurs we will notify the Swedish Authority for Privacy Protection (IMY) within 72 hours where required, inform affected customers without undue delay, and inform affected individuals where the breach is likely to result in a high risk to them.</p>

      <h2 id="cookies">13. Cookies</h2>
      <p>
        playdesc uses only cookies that are strictly necessary for the service to work: a session cookie that keeps you signed in, and a
        short-lived security cookie (maximum 10 minutes) used while you connect a mailbox. Under the Swedish Electronic Communications Act,
        strictly necessary cookies do not require consent. We do not use analytics, advertising or tracking cookies, and we do not load
        third-party trackers. Fonts are served from our own domain.
      </p>

      <h2 id="rights">14. Your rights</h2>
      <p>Under the GDPR you have the right to:</p>
      <ul>
        <li><b>access</b> the personal data we hold about you and receive a copy (Art. 15);</li>
        <li>have inaccurate data <b>corrected</b> (Art. 16);</li>
        <li>have your data <b>erased</b> (“right to be forgotten”) (Art. 17);</li>
        <li><b>restrict</b> our processing in certain situations (Art. 18);</li>
        <li><b>data portability</b> – receive data you provided in a structured, machine-readable format (Art. 20);</li>
        <li><b>object</b> to processing based on legitimate interest (Art. 21), and always object to direct marketing;</li>
        <li><b>withdraw consent</b> at any time where processing is based on consent, without affecting earlier processing (Art. 7(3)).</li>
      </ul>
      <p>
        To exercise your rights, email {mail}. We will respond within one month, which can be extended by two further months for complex
        requests, in which case we will tell you why. We may need to verify your identity before acting on a request. Exercising your
        rights is free of charge. Where we process data as a processor (section 4), we will forward your request to the relevant customer.
      </p>

      <h2 id="automated">15. Automated decision-making</h2>
      <p>
        playdesc calculates a score for companies based on signals to help sales teams prioritise. This is a support tool for people at our
        customers and does not produce decisions with legal or similarly significant effects on individuals within the meaning of Article 22 GDPR.
      </p>

      <h2 id="children">16. Children</h2>
      <p>playdesc is a business service and is not directed to children. We do not knowingly process personal data about children under 16.</p>

      <h2 id="changes">17. Changes to this policy</h2>
      <p>We may update this policy, for example when we add features or service providers. The date at the top shows when it was last changed. We will inform customers and users of material changes in the service or by email before they take effect.</p>

      <h2 id="contact">18. Contact and complaints</h2>
      <p>
        If you have questions about this policy or how we process personal data, contact us at {mail}{CONTROLLER.phone && <>, by phone {CONTROLLER.phone}</>}{CONTROLLER.address.length > 0 && <>, or by post to
        {' '}{CONTROLLER.name}, {CONTROLLER.address.join(', ')}</>}.
      </p>
      <p>
        If you believe we process your personal data in breach of the law, you have the right to lodge a complaint with the Swedish Authority
        for Privacy Protection (Integritetsskyddsmyndigheten, IMY), Box 8114, 104 20 Stockholm,{' '}
        <a href="https://www.imy.se" target="_blank" rel="noreferrer">www.imy.se</a>, or with the supervisory authority in the EU/EEA country where you live or work.
      </p>
    </main>
  );
}
