// Språk som mejl och meddelanden kan skrivas på. Svenska är standard.
export const EMAIL_LANGUAGES = ['Swedish', 'English'] as const;
export const DEFAULT_EMAIL_LANGUAGE = 'Swedish';
export const MAX_SEQUENCE_STEPS = 6;
export const MAX_DAYS_BETWEEN = 30;
export type EmailDefaults = { language: string; steps: number; daysBetween: number };
export type EmailInstruction = { id: string; contact_id: string | null; instruction: string; created_by: string | null; created_at: string };

export const cleanLanguage = (v: unknown) => {
  const s = String(v ?? '').trim();
  return (EMAIL_LANGUAGES as readonly string[]).includes(s) ? s : null;
};
export const cleanSteps = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= MAX_SEQUENCE_STEPS ? n : null;
};
export const cleanDays = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= MAX_DAYS_BETWEEN ? n : null;
};
