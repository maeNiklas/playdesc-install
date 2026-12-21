/** Delade typer för "varför står det så här" – källorna bakom ett meddelande. */
export type SourceKind = 'signal' | 'email' | 'crm' | 'web' | 'linkedin' | 'activity' | 'record' | 'context' | 'research';
export type SourceItem = {
  id: string; kind: SourceKind; label: string; title: string; detail: string; at: string | null;
  /** Originalet utanför playdesc. */ url: string | null;
  /** Sida i playdesc. */ href: string | null;
  note: string | null; links?: { url: string; title: string | null }[];
};
export type MessageRef = { field: string; quote: string; explain: string; sources: { id: string; excerpt: string | null }[] };
export type MessageExplanation = { why: string; refs: MessageRef[]; sources: SourceItem[] };
