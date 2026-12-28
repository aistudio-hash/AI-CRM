import type { ReportDemo } from './contracts.js';

/**
 * A demo's meeting notes (the CRM's own summary, or older notes of Google Meet) as short points, for the screen and the PDF. Pure and deterministic, no AI: every word shown is a word of the notes. Long
 * paragraphs become points (one per topic), what is said twice is shown once, and Google's own footer is left out. The stored notes are never changed.
 */
export interface NotePoint { /** the topic the notes name, when they name one */ topic: string | null; text: string; /** the rest of the paragraph */ more: string | null }
export interface NoteSection { key: 'summary' | 'discussion' | 'requirements' | 'actions'; label: string; points: NotePoint[] }

const LABEL: Record<NoteSection['key'], string> = { summary: 'Meeting summary', discussion: 'Discussion points', requirements: 'Client requirements', actions: 'Action items' };

// what Google adds around the notes, wherever it stands in the text
const FURNITURE = [
  /^(you should )?review gemini'?s notes/i, /^you should review gemini/i, /\bgemini('s)? (notes|takes notes|to take notes|can make mistakes)\b/i, /^please (provide|give|share) (your )?feedback\b/i,
  /^get tips\b/i, /^how is the quality of\b/i, /\bshort survey\b/i, /^(invited|attachments|meeting records|transcript|recording)\b\s*:?/i, /^no (suggested )?next steps (were|was) (found|identified)/i,
  /^(suggested |recommended )?next steps:?$/i, /^(meeting )?(summary|details|notes|discussion points|action items|client requirements|follow-?ups?):?$/i, /^-{3,}$/
];
const ABBREVIATION = /(?:^|[\s(])(?:Rs|Mr|Mrs|Ms|Dr|Sr|Jr|No|Nos|vs|approx|e\.g|i\.e|etc|St|Pvt|Ltd|Co|Inc|a\.m|p\.m|[A-Z])\.$/i;

const tidy = (t: string) => t.replace(/\*\*|__/g, '').replace(/\s*[([]\d{1,2}:\d{2}(?::\d{2})?[)\]]/g, '').replace(/\s+/g, ' ').trim();
const isFurniture = (t: string) => FURNITURE.some(rx => rx.test(t));

/** Sentences, word for word; "Rs. 5,000" and "Mr. Shah" are not the end of one. */
export function sentencesOf(text: string): string[] {
  const out: string[] = [];
  // (no look-behind: older iPhones cannot parse it)
  for (const part of text.replace(/([.!?]["')\]]?)\s+(?=["'([]?[A-Z0-9])/g, '$1\n').split('\n')) {
    const last = out[out.length - 1];
    if (last && ABBREVIATION.test(last)) out[out.length - 1] = `${last} ${part}`;
    else out.push(part);
  }
  return out.map(s => s.trim()).filter(Boolean);
}

const words = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
/** The same thing said again: the same words, or one inside the other, or nearly all words shared. */
export function sameWords(a: string, b: string): boolean {
  const x = words(a), y = words(b);
  if (!x.length || !y.length) return false;
  const s = x.join(' '), t = y.join(' ');
  if (s === t) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (short.length >= 4 && ` ${long.join(' ')} `.includes(` ${short.join(' ')} `)) return true;
  if (short.length < 5) return false;
  const sx = new Set(x), sy = new Set(y), shared = [...sx].filter(w => sy.has(w)).length;
  return shared / (sx.size + sy.size - shared) >= 0.8;
}

/** "Pricing: They asked ..." -> the topic and the text; a time ("5:30") or a long clause is no topic. */
function topicOf(line: string): { topic: string | null; text: string } {
  const m = /^((?:\[[^\]]{1,40}\]\s*)?[^\s:.!?][^:.!?]{1,58}):\s+(\S.*)$/.exec(line);
  return m && words(m[1]).length <= 8 ? { topic: m[1].trim(), text: m[2].trim() } : { topic: null, text: line };
}

/** One part of the notes: one entry per paragraph or bullet, each a topic (if any) and its sentences. */
function paragraphs(text: string | null | undefined): { topic: string | null; sentences: string[] }[] {
  const out: { topic: string | null; sentences: string[] }[] = [];
  let heading: string | null = null;
  const lines = (text ?? '').split(/\n+/).map(l => ({ bullet: /^\s*([•*\-–]|\d{1,2}[.)])\s+/.test(l), text: tidy(l.replace(/^\s*([•*\-–]|\d{1,2}[.)])\s+/, '')) })).filter(l => l.text && !isFurniture(l.text));
  lines.forEach((l, i) => {
    // a short line without a full stop above a paragraph is that paragraph's heading
    if (!l.bullet && l.text.length <= 70 && !/[.!?:;,]$/.test(l.text) && lines[i + 1] && !lines[i + 1].bullet && /[.!?]$/.test(lines[i + 1].text)) { heading = l.text; return; }
    const t = topicOf(l.text);
    out.push({ topic: heading ?? t.topic, sentences: sentencesOf(heading ? l.text : t.text).filter(s => !isFurniture(s)) });
    heading = null;
  });
  return out.filter(p => p.sentences.length);
}

/** The parts of one demo's notes. Requirements and action items keep their sentences; the summary and the discussion do not repeat them. */
export function noteSections(d: Pick<ReportDemo, 'summary' | 'discussion' | 'requirements' | 'actionItems' | 'followUp'>): NoteSection[] {
  const seen: string[] = [];
  const take = (key: NoteSection['key'], text: string | null | undefined, keepOne = false): NoteSection => {
    const all = paragraphs(text);
    // the summary's own paragraph reads better sentence by sentence; a topic's paragraph stays one point
    const items = key === 'summary' ? all.flatMap(p => (p.topic ? [p] : p.sentences.map(s => ({ topic: null, sentences: [s] })))) : all;
    const points: NotePoint[] = [];
    for (const p of items) {
      const fresh: string[] = [];
      for (const s of p.sentences) if (!seen.some(x => sameWords(x, s))) { seen.push(s); fresh.push(s); }
      if (fresh.length) points.push({ topic: p.topic, text: fresh[0], more: fresh.slice(1).join(' ') || null });
    }
    // never an empty summary only because its words are used further down
    if (keepOne && !points.length && all.length) points.push({ topic: all[0].topic, text: all[0].sentences[0], more: null });
    return { key, label: LABEL[key], points };
  };
  const requirements = take('requirements', d.requirements);
  const actions = take('actions', [d.actionItems, d.followUp].filter(Boolean).join('\n'));
  const summary = take('summary', d.summary, true);
  const discussion = take('discussion', d.discussion);
  return [summary, discussion, requirements, actions].filter(s => s.points.length);
}

/** The short list a report opens with: what was discussed, then a requirement and the next step. "Show all notes" has the rest, part by part. */
export function mainPoints(sections: NoteSection[]): NotePoint[] {
  const of = (key: NoteSection['key'], n: number) => sections.find(s => s.key === key)?.points.slice(0, n) ?? [];
  const talked = of('summary', 3);
  return [...talked, ...of('discussion', 3 - talked.length), ...of('requirements', 1), ...of('actions', 1)];
}
export const allPoints = (sections: NoteSection[]): NotePoint[] => sections.flatMap(s => s.points);

export interface DemoClient { key: string; name: string; person: string | null; demos: ReportDemo[] }
export interface DemoDay { day: string; clients: DemoClient[] }
const istDay = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 10);
export const dayOf = (d: ReportDemo): string => d.day ?? istDay(d.scheduledStart);
export const heldAt = (d: ReportDemo): string => d.heldAt ?? d.actualStart ?? d.scheduledStart;

/** Longest meeting first; a demo whose length Google did not record goes last; equal lengths in the order they were met. */
export const longestFirst = (a: ReportDemo, b: ReportDemo): number => (b.durationSeconds ?? -1) - (a.durationSeconds ?? -1) || heldAt(a).localeCompare(heldAt(b));
/** The latest day first, and within a day the longest meeting first: HR's demo reports and their PDFs. */
export const latestDayLongestFirst = (a: ReportDemo, b: ReportDemo): number => dayOf(b).localeCompare(dayOf(a)) || longestFirst(a, b);

/**
 * Date by date (the latest first), and within a day client by client in the order they were met. Each demo once.
 * `order: 'duration'` (HR > Business Associate Demo Reports): within a day the client with the longest meeting first, and a client's demos longest first.
 */
export function demosByDay(list: ReportDemo[], { order = 'time' }: { order?: 'time' | 'duration' } = {}): DemoDay[] {
  const days = new Map<string, Map<string, DemoClient>>();
  for (const d of new Map(list.map(x => [x.demoId, x])).values()) {
    const clients = days.get(dayOf(d)) ?? new Map<string, DemoClient>();
    days.set(dayOf(d), clients);
    // the same client met by two Business Associates on one day stays apart: they are two people's reports
    const key = `${d.leadId}|${d.businessAssociate?.id ?? ''}`;
    const c = clients.get(key) ?? { key, name: d.businessName || d.clientName || 'Client', person: d.businessName ? d.clientName : null, demos: [] };
    c.demos.push(d);
    clients.set(key, c);
  }
  const demoOrder = order === 'duration' ? longestFirst : (a: ReportDemo, b: ReportDemo) => heldAt(a).localeCompare(heldAt(b));
  return [...days].sort((a, b) => b[0].localeCompare(a[0])).map(([day, clients]) => ({
    day, clients: [...clients.values()].map(c => ({ ...c, demos: c.demos.sort(demoOrder) })).sort((a, b) => demoOrder(a.demos[0], b.demos[0]))
  }));
}
