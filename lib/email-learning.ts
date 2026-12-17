import 'server-only';
import type { AiClient } from './ai';
import type { EmailInstruction } from './email-prefs';

const jsonFrom = (out: string, open: '{' | '[') => {
  const close = open === '{' ? '}' : ']';
  return JSON.parse(out.slice(out.indexOf(open), out.lastIndexOf(close) + 1));
};

/**
 * Gör om en ändringsförfrågan ("kortare", "ta bort sista stycket") till en varaktig skrivregel som går att
 * tillämpa på framtida mejl, och avgör om den redan täcks av – eller ersätter – befintliga regler.
 */
export async function distillInstruction(ai: AiClient, feedback: string, existing: EmailInstruction[], drafts: { subject: string; body: string }[]) {
  const list = existing.map((i) => ({ id: i.id, rule: i.instruction }));
  const prompt = `A sales rep reviewed AI-written sales emails and asked for this change:
"${feedback}"

The drafts they were looking at (for context only):
${JSON.stringify(drafts.slice(0, 3).map((d) => ({ subject: d.subject, body: d.body })))}

Existing saved writing rules:
${JSON.stringify(list)}

Turn the requested change into ONE short, concrete, durable writing rule that can be applied to FUTURE emails to other people and companies.
- Make vague feedback concrete using the drafts (e.g. "shorter" → "Keep each email under 60 words"; "remove the last paragraph" → describe what that paragraph was, e.g. "Do not end with a paragraph summarising our offering").
- Keep it general – no names of this particular company or person unless the feedback is clearly about all emails.
- Write the rule in the same language as the feedback.
- If an existing rule already says the same thing, set status "duplicate".
- List ids of existing rules that this new rule contradicts or makes obsolete in "replaces" (they will be deleted).
Reply ONLY with JSON: {"status": "new" | "duplicate", "rule": "...", "replaces": ["id", ...]}`;
  try {
    const out = jsonFrom(await ai.complete(prompt, 400), '{');
    const rule = String(out.rule ?? '').trim().slice(0, 500);
    const ids = new Set(existing.map((i) => i.id));
    return {
      status: out.status === 'duplicate' ? 'duplicate' as const : 'new' as const,
      rule: rule || feedback,
      replaces: (Array.isArray(out.replaces) ? out.replaces : []).map(String).filter((id: string) => ids.has(id)),
    };
  } catch {
    return { status: 'new' as const, rule: feedback, replaces: [] as string[] };
  }
}

/** Andra passet: kontrollerar att mejlen följer de sparade reglerna och rättar det som bryter mot dem. */
export async function enforceRules<T extends { step: number; subject: string; body: string }>(ai: AiClient, emails: T[], rulesText: string, language: string): Promise<T[]> {
  if (!rulesText.trim() || !emails.length) return emails;
  const prompt = `You are checking sales emails against the writing rules a team has saved. These rules are mandatory.

${rulesText}
Emails (JSON):
${JSON.stringify(emails.map((e) => ({ step: e.step, subject: e.subject, body: e.body })))}

Go through every rule for every email. Where an email breaks a rule, fix it with as small an edit as possible. Keep everything else, keep the language (${language}), never add facts that are not already in the emails.
Reply ONLY with the corrected JSON array in the same format: [{"step": 1, "subject": "...", "body": "..."}, ...]`;
  try {
    const fixed = jsonFrom(await ai.complete(prompt, 900 + emails.length * 450), '[') as { step: number; subject: string; body: string }[];
    return emails.map((e, i) => {
      const f = fixed.find((x) => Number(x?.step) === e.step) ?? fixed[i];
      return f?.body ? { ...e, subject: String(f.subject ?? e.subject), body: String(f.body) } : e;
    });
  } catch {
    return emails;
  }
}
