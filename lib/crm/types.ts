export type CrmCompany = {
  crmId: string; name: string; domain: string | null; industry: string | null; employees: number | null;
  ownerEmail: string | null; linkedin: string | null;
};
export type CrmContact = {
  crmId: string; companyCrmId: string | null; fullName: string; title: string | null;
  email: string | null; phone: string | null; linkedin: string | null;
};
export interface CrmClient {
  provider: 'hubspot' | 'attio';
  label: string;
  test(): Promise<{ account: string; config: Record<string, unknown> }>;
  listCompanies(max: number): Promise<CrmCompany[]>;
  listContacts(max: number): Promise<CrmContact[]>;
  findOrCreateCompany(c: { name: string; domain: string | null }): Promise<string>;
  upsertContact(p: { companyCrmId: string; fullName: string; title?: string | null; email?: string | null }): Promise<string | null>;
  addNote(companyCrmId: string, title: string, body: string): Promise<void>;
  companyUrl(crmId: string): string;
  /** Allt CRM:et vet om bolaget inför en kontakt: status, ägare, affärer, senaste anteckningar/aktiviteter. */
  companyInsight(crmId: string | null, domain: string | null): Promise<CrmInsight>;
  /** Raderar poster i CRM:et. Poster som redan är borta räknas som raderade. */
  deleteRecords(object: 'companies' | 'contacts', ids: string[]): Promise<CrmDeleteResult>;
  /** Ett enskilt bolag med dess personer – via CRM-id eller domän. null om det inte finns i CRM:et. */
  getCompany(crmId: string | null, domain: string | null): Promise<{ company: CrmCompany; contacts: CrmContact[] } | null>;
}

export type CrmDeleteResult = { deleted: string[]; failed: { id: string; error: string }[] };

export type CrmInsight = {
  found: boolean; crmId?: string; url?: string;
  facts: Record<string, string>;
  deals: { name: string; stage: string; amount: string | null; closeDate: string | null }[];
  timeline: { date: string; kind: string; text: string }[];
  warnings: string[];
};

export const firstInt = (s?: string | null) => {
  const m = String(s ?? '').replace(/\s/g, '').match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
};
export const splitName = (full: string) => {
  const parts = full.trim().split(/\s+/);
  return { first: parts[0] ?? '', last: parts.slice(1).join(' ') };
};
