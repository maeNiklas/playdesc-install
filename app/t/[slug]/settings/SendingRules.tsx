'use client';

import { useActionState, useState } from 'react';
import { saveSendingRules } from './actions';

const DAYS: [number, string][] = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export type SendingRulesView = {
  paused: boolean;
  email: { days: number[]; start: number; end: number; dailyLimit: number; minGap: number };
  queue: { mode: 'sequence' | 'separate'; linkedinAfterDays: number; channelRules: string };
  li: { days: number[]; start: number; end: number; dailyLimit: number; minGap: number; maxGap: number; followupsInWindow: boolean; queuePaused: boolean };
};

function DayPicker({ name, value }: { name: string; value: number[] }) {
  return (
    <div className="sr-days" role="group">
      {DAYS.map(([d, l]) => (
        <label key={d} className="sr-day"><input type="checkbox" name={`${name}_${d}`} defaultChecked={value.includes(d)} /><span>{l}</span></label>
      ))}
    </div>
  );
}

export function SendingRules({ slug, v, canManage, children }: { slug: string; v: SendingRulesView; canManage: boolean; children?: React.ReactNode }) {
  const [state, action, pending] = useActionState(saveSendingRules.bind(null, slug), null);
  const [paused, setPaused] = useState(v.paused);
  return (
    <form action={action} className="sr">
      <fieldset disabled={!canManage || pending} style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 16 }}>
        <div className={`card sr-master ${paused ? 'off' : ''}`}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
            <div>
              <h2 style={{ margin: 0 }}>{paused ? '⏸ All sending is paused' : '✓ Sending is on'}</h2>
              <p className="muted" style={{ margin: '4px 0 0' }}>{paused
                ? 'No emails or LinkedIn messages leave playdesc. Everything scheduled waits and goes out once you turn sending on again.'
                : 'Emails and LinkedIn messages go out within the days, times and limits below. All times are Swedish time.'}</p>
            </div>
            <label className="sr-switch"><input type="checkbox" name="paused" checked={paused} onChange={(e) => setPaused(e.target.checked)} /><span>Pause all sending</span></label>
          </div>
        </div>

        {children}

        <div className="card">
          <h2 style={{ margin: 0 }}>✉ Email</h2>
          <p className="muted" style={{ margin: '4px 0 12px' }}>When emails from your mailboxes may go out, and how many. Emails outside these times are queued and sent when the window opens; follow-ups go out at the start time on their day.</p>
          <div className="sr-grid">
            <div className="sr-row"><span className="sr-k">Days</span><DayPicker name="email_day" value={v.email.days} /></div>
            <div className="sr-row"><span className="sr-k">Between</span><span className="sr-time"><input type="time" name="email_start" defaultValue={hhmm(v.email.start)} /> – <input type="time" name="email_end" defaultValue={hhmm(v.email.end)} /></span></div>
            <div className="sr-row"><span className="sr-k">Max per day</span><span><input type="number" name="email_daily_limit" min={1} max={500} defaultValue={v.email.dailyLimit} className="sr-num" /> <span className="muted">emails per sender</span></span></div>
            <div className="sr-row"><span className="sr-k">Pause between emails</span><span><input type="number" name="email_min_gap" min={0} max={240} defaultValue={v.email.minGap} className="sr-num" /> <span className="muted">minutes (0 = no pause)</span></span></div>
          </div>
          <p className="muted sr-tip">Tip: new mailboxes should start low (20–40 a day) and increase slowly to protect your domain’s reputation.</p>
        </div>

        <div className="card">
          <h2 style={{ margin: 0 }}><span className="sr-li">in</span> LinkedIn</h2>
          <p className="muted" style={{ margin: '4px 0 12px' }}>Connection requests and messages from the queue go out one at a time, with a random pause in between, within these times and the daily limit.</p>
          <div className="sr-grid">
            <div className="sr-row"><span className="sr-k">Days</span><DayPicker name="li_day" value={v.li.days} /></div>
            <div className="sr-row"><span className="sr-k">Between</span><span className="sr-time"><input type="time" name="li_start" defaultValue={hhmm(v.li.start)} /> – <input type="time" name="li_end" defaultValue={hhmm(v.li.end)} /></span></div>
            <div className="sr-row"><span className="sr-k">Max per day</span><span><input type="number" name="li_daily_limit" min={1} max={80} defaultValue={v.li.dailyLimit} className="sr-num" /> <span className="muted">requests + messages (max 80)</span></span></div>
            <div className="sr-row"><span className="sr-k">Random pause</span><span><input type="number" name="li_min_gap" min={1} max={240} defaultValue={v.li.minGap} className="sr-num" /> – <input type="number" name="li_max_gap" min={1} max={480} defaultValue={v.li.maxGap} className="sr-num" /> <span className="muted">minutes between two sends</span></span></div>
            <div className="sr-row"><span className="sr-k">After acceptance</span>
              <label className="sr-check"><input type="checkbox" name="li_followups_in_window" defaultChecked={v.li.followupsInWindow} /> Messages sent after someone accepts also follow these days and times <span className="muted">(otherwise they go out at any time)</span></label>
            </div>
          </div>
          <p className="muted sr-tip">LinkedIn restricts accounts that send too much: keep it around 30 a day, and the pause long enough that the day’s sends spread over your sending hours.{v.li.queuePaused && ' The LinkedIn queue itself is paused right now – resume it under LinkedIn → Outreach.'}</p>
        </div>

        <div className="card">
          <h2 style={{ margin: 0 }}>⇄ Outreach queue – email and LinkedIn together</h2>
          <p className="muted" style={{ margin: '4px 0 12px' }}>How the Outreach queue sends to a person who has both an email address and a LinkedIn profile, and how the two messages relate to each other.</p>
          <div className="sr-grid">
            <div className="sr-row"><span className="sr-k">Channels</span>
              <div style={{ display: 'grid', gap: 6 }}>
                <label className="sr-check"><input type="radio" name="queue_mode" value="sequence" defaultChecked={v.queue.mode === 'sequence'} /> <span><b>One sequence</b> – the email first, then LinkedIn <input type="number" name="linkedin_after_days" min={0} max={30} defaultValue={v.queue.linkedinAfterDays} className="sr-num" style={{ width: 60 }} /> days later, started with one click</span></label>
                <label className="sr-check"><input type="radio" name="queue_mode" value="separate" defaultChecked={v.queue.mode === 'separate'} /> <span><b>Separate</b> – send the email and the LinkedIn outreach independently, each with its own button</span></label>
              </div>
            </div>
            <div className="sr-row" style={{ alignItems: 'start' }}><span className="sr-k">How they refer to each other</span>
              <div>
                <textarea name="channel_rules" rows={4} defaultValue={v.queue.channelRules} maxLength={1500} style={{ width: '100%', padding: 8, border: '1px solid var(--line)', borderRadius: 8, font: 'inherit' }}
                  placeholder={'E.g. The LinkedIn message may ask "Did you see my email?" – but only if the email has gone out first. The email never mentions LinkedIn.'} />
                <p className="muted" style={{ margin: '4px 0 0', fontSize: 12 }}>The AI follows this when it writes both messages. A LinkedIn text that mentions the email is only sent if the email has actually gone out by then – otherwise a version without the reference is sent automatically.</p>
              </div>
            </div>
          </div>
        </div>

        {canManage ? (
          <div className="sr-save">
            <button className="btn-primary" type="submit">{pending ? 'Saving…' : 'Save sending rules'}</button>
            {state?.ok && <span className="saved-rule">✓ {state.ok}</span>}
            {state?.error && <span className="notice err" style={{ margin: 0 }}>{state.error}</span>}
          </div>
        ) : <p className="muted">Only admins can change the sending rules.</p>}
      </fieldset>
    </form>
  );
}
