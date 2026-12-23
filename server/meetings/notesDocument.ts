/**
 * Reads the Google document Gemini writes a meeting's notes in. Pure and deterministic: no AI, no network. The text is taken as it is; the parts
 * the CRM shows are the document's own sections (found by their headings), never rewritten.
 */
export interface NoteLine { text: string; /** 1-6 for a heading, 0 for text */ level: number; bullet: boolean }
export interface ExtractedNotes {
  summary: string | null;
  requirements: string | null;
  discussion: string | null;
  actionItems: string | null;
  followUp: string | null;
  /** Gemini's own words when it made no summary (too short, or a language it does not support) */
  none?: string;
}
type Json = Record<string, any>;

function lineOf(p: Json): NoteLine | null {
  const text = ((p.elements ?? []) as Json[]).map(e => e.textRun?.content ?? e.person?.personProperties?.name ?? e.richLink?.richLinkProperties?.title
    ?? e.dateElement?.dateElementProperties?.displayText ?? '').join('').replace(/[\u000b\n]+/g, ' ').replace(/[\ue000-\uf8ff]/g, '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const style = String(p.paragraphStyle?.namedStyleType ?? '');
  const level = style === 'TITLE' || style === 'SUBTITLE' ? 1 : Number(/^HEADING_(\d)$/.exec(style)?.[1] ?? 0);
  return { text, level, bullet: !!p.bullet };
}

function linesOf(content: Json[] | undefined): NoteLine[] {
  return (content ?? []).flatMap(el => {
    if (el.paragraph) { const l = lineOf(el.paragraph); return l ? [l] : []; }
    if (el.table) return ((el.table.tableRows ?? []) as Json[]).flatMap(r => ((r.tableCells ?? []) as Json[]).flatMap(c => linesOf(c.content)));
    return [];
  });
}

/** The document's text without its transcript tab (the CRM keeps the notes only). */
export function notesDocument(doc: Json): { text: string; lines: NoteLine[] } {
  const flat = (tabs: Json[]): Json[] => tabs.flatMap(t => [t, ...flat(t.childTabs ?? [])]);
  const tabs = flat(doc.tabs ?? []).filter(t => !/transcript/i.test(String(t.tabProperties?.title ?? '')));
  const lines = tabs.length ? tabs.flatMap(t => linesOf(t.documentTab?.body?.content)) : linesOf(doc.body?.content);
  return { lines, text: lines.map(l => (l.level ? `\n${l.text}` : l.bullet ? `• ${l.text}` : l.text)).join('\n').trim() };
}

type Part = 'summary' | 'requirements' | 'discussion' | 'actionItems';
const HEADINGS: [Part, RegExp][] = [
  ['actionItems', /^(suggested |recommended )?(next steps?|action items?|follow[- ]?ups?|to[- ]?dos?)$/i],
  ['requirements', /^(client |customer |key |business )?(requirements?|needs)$/i],
  ['summary', /^(meeting |executive |quick )?(summary|overview|recap)$/i],
  ['discussion', /^((meeting |discussion )?details|discussion( points)?|key (points|topics|takeaways)|topics( discussed)?|decisions|notes)$/i]
];
const partOf = (text: string): Part | null => { const t = text.replace(/[:\s]+$/, ''); return t.length > 40 ? null : HEADINGS.find(([, rx]) => rx.test(t))?.[0] ?? null; };

// Gemini's own footer and header, not part of the meeting
const FURNITURE = /^(you should review gemini|please provide feedback|get tips and learn how gemini|how is the quality of|invited\b|attachments\b|meeting records\b)/i;
const NO_SUMMARY = /(summary|notes) (wasn.t|was not|weren.t|were not|couldn.t be|could not be) (produced|generated|created)|not enough (conversation|speech)|wasn.t enough conversation/i;
const NEED = /\b(needs?|needed|requires?|required|requirements?|wants?|wanted|looking for|asked for|requested|interested in|would like|expects?)\b/i;
const FOLLOW = /\b(follow[- ]?up|call back|reconnect|check in|schedule|next (call|meeting|demo)|(another|second) (call|meeting|demo))\b/i;

const clean = (t: string) => t.replace(/\s*\(\d{1,2}:\d{2}(:\d{2})?\)/g, '').trim();
const join = (lines: NoteLine[], cap = 8000): string | null => {
  const s = lines.map(l => (l.bullet ? `• ${clean(l.text)}` : clean(l.text))).join('\n').trim();
  return s ? s.slice(0, cap) : null;
};

/**
 * The document's sections. "Client requirements": the document's own section when it has one, else the sentences of the notes that state a need,
 * word for word. "Follow-up": the next steps that name a follow-up. A document without any known heading gives its opening text as the summary.
 */
export function extractNotes(lines: NoteLine[]): ExtractedNotes {
  const parts: Record<Part, NoteLine[]> = { summary: [], requirements: [], discussion: [], actionItems: [] };
  const body = lines.filter(l => !FURNITURE.test(l.text));
  const none = body.find(l => !l.level && NO_SUMMARY.test(l.text));
  let part: Part | null = null;
  let level = 0;
  for (const l of body) {
    const p = l.bullet ? null : partOf(l.text);
    if (p) { part = p; level = l.level || 6; continue; }
    // a heading of the same or a higher rank that is not one of ours ends the section; a smaller one belongs to it
    if (l.level && l.level <= level) { part = null; continue; }
    if (part) parts[part].push(l);
  }
  if (none && !parts.discussion.length && !parts.actionItems.length) return { summary: null, requirements: null, discussion: null, actionItems: null, followUp: null, none: none.text.slice(0, 300) };
  const known = Object.values(parts).some(p => p.length);
  const sentences = [...parts.summary, ...parts.discussion].flatMap(l => clean(l.text).split(/(?<=[.!?])\s+(?=[A-Z0-9"“])/)).map(s => s.trim()).filter(s => NEED.test(s));
  return {
    summary: join(parts.summary) ?? (known ? join(parts.discussion.slice(0, 3), 1500) : join(body.filter(l => !l.level), 1500)),
    requirements: join(parts.requirements) ?? join([...new Set(sentences)].slice(0, 10).map(text => ({ text, level: 0, bullet: true })), 4000),
    discussion: join(parts.discussion),
    actionItems: join(parts.actionItems),
    followUp: join(parts.actionItems.filter(l => FOLLOW.test(l.text)))
  };
}
