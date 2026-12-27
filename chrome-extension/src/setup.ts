import { languageLabel, MEETING_LANGUAGES } from '../../shared/meetAssistant/languages';
import { enginesFor, readCatalogue, runs, TOO_SLOW_MS, type Computer, type SpeechPack } from '../../shared/meetAssistant/packs';
import { get, put, type Appointments, type EngineSetup, type Message, type Packs, type PackState } from './shared';

/** The computer, the microphone, and the language packs: which are here, how fast they are, download, engine, remove. What is shown is what is on this computer, never a promise. */
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const el = <T extends HTMLElement = HTMLElement>(tag: string, props: Record<string, unknown> = {}, ...c: (Node | string)[]): T => { const e = Object.assign(document.createElement(tag), props); e.append(...c); return e as unknown as T; };
const send = (m: Message) => chrome.runtime.sendMessage(m).catch(() => undefined);
const save = async (p: Partial<EngineSetup>) => put('engine', { mic: false, ...(await get<EngineSetup>('engine')), ...p, at: Date.now() } satisfies EngineSetup);
let more = false, open: string | null = null, drawn = '';

async function look(): Promise<Computer> {
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<{ features: Set<string>; info?: { vendor?: string; architecture?: string; isFallbackAdapter?: boolean }; isFallbackAdapter?: boolean } | null> } }).gpu;
  const a = await gpu?.requestAdapter().catch(() => null);
  return { webgpu: !!a && !a.isFallbackAdapter && !a.info?.isFallbackAdapter, f16: !!a?.features.has('shader-f16'), adapter: a?.info ? [a.info.vendor, a.info.architecture].filter(Boolean).join(' ') || null : null,
    memory: (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? null, cores: navigator.hardwareConcurrency, chrome: 'AudioWorkletNode' in window };
}
const EVIDENCE = { REAL_CALL: 'Used in a real call', TEST_VOICES: 'Tested with computer voices', PUBLISHER: 'Not tested by Amuwa yet' } as const;
const STATUS: Record<PackState['status'], string> = { NONE: 'Available', DOWNLOADING: 'Downloading', PREPARING: 'Preparing', READY: 'Ready', FAILED: 'Failed' };
const slowText = (s: PackState | undefined) => (s?.testMs ? ` Its own test took ${(s.testMs / 1000).toFixed(1)} seconds.${s.testMs > TOO_SLOW_MS ? ' That is too slow for a live meeting: choose another engine, or close other programs, plug in the charger and test it again.' : ''}` : '');

async function show(): Promise<void> {
  const [e, packs, a] = [await get<EngineSetup>('engine'), await get<Packs>('packs') ?? {}, await get<Appointments>('appointments')], list = readCatalogue(a?.packs).packs, ctx = { computer: e?.computer ?? null, slow: e?.slow, choice: e?.choice };
  const next = JSON.stringify([e, packs, list.length, more, open]); if (next === drawn) return; drawn = next;
  $('mic').textContent = e?.mic ? 'Allowed.' : 'Chrome asks once whether the extension may use it. Choose Allow.'; $('allow').hidden = !!e?.mic; $<HTMLInputElement>('auto').checked = e?.auto !== false;
  const soon = new Set((a?.demos ?? []).filter(d => Date.parse(d.endsAt) > Date.now()).map(d => d.language));
  const usage = await navigator.storage?.estimate?.().catch(() => null); if (usage?.quota) $('space').textContent = `Free space for languages in this browser: about ${Math.max(0, Math.floor((usage.quota - (usage.usage ?? 0)) / 1e9))} GB.`;
  const body = $('languages').querySelector('tbody')!, had = document.activeElement?.id;
  body.replaceChildren(...MEETING_LANGUAGES.filter(l => l.main || more || soon.has(l.code)).flatMap(l => {
    const fit = enginesFor(l.code, list, ctx), ready = fit.find(p => packs[p.id]?.status === 'READY'), best = ready ?? fit[0], s = best && packs[best.id];
    const status = !best ? 'Not for this computer' : s?.status === 'DOWNLOADING' ? `Downloading ${s.percent}%` : STATUS[s?.status ?? 'NONE'];
    const act = !best ? '' : ready || open === l.code ? el('button', { id: `m-${l.code}`, type: 'button', ariaExpanded: String(open === l.code), onclick: () => { open = open === l.code ? null : l.code; void show(); } }, open === l.code ? 'Close' : 'Manage')
      : el('button', { id: `d-${l.code}`, type: 'button', className: 'main', disabled: s?.status === 'DOWNLOADING' || s?.status === 'PREPARING', onclick: () => void send({ type: 'PACK_GET', id: best.id }) }, s?.status === 'FAILED' ? 'Retry' : `Download (${best.megabytes} MB)`);
    const row = el('tr', {}, el('th', { scope: 'row' }, l.label, ...(soon.has(l.code) ? [el('span', { className: 'soon' }, 'Coming demo')] : [])), el('td', { className: ready ? 'good' : s?.status === 'FAILED' || !best ? 'bad' : '' }, status, el('small', {}, !best ? 'It needs more memory or a graphics chip.' : s?.status === 'FAILED' ? s.error ?? '' : `${best.label}. ${EVIDENCE[best.evidence]}.${ready ? slowText(s) : ''}`)), el('td', {}, act, ...(!ready && best && open !== l.code && fit.length > 1 ? [el('button', { type: 'button', className: 'link', onclick: () => { open = l.code; void show(); } }, 'Other engines')] : [])));
    return open === l.code && best ? [row, el('tr', {}, el('td', { colSpan: 3 }, manage(l.code, fit, packs, best.id)))] : [row];
  }));
  if (had) document.getElementById(had)?.focus();
}
function manage(code: string, fit: SpeechPack[], packs: Packs, best: string): HTMLElement {
  return el('div', { className: 'manage' }, ...fit.map(p => {
    const s = packs[p.id], busy = s?.status === 'DOWNLOADING' || s?.status === 'PREPARING', others = p.languages.filter(x => x !== code).map(languageLabel);
    return el('div', { className: 'engine' }, el('p', {}, el('b', {}, p.label), ` · ${p.megabytes} MB · ${s?.status === 'DOWNLOADING' ? `Downloading ${s.percent}%` : STATUS[s?.status ?? 'NONE']}${p.id === best && s?.status === 'READY' ? ', used for ' + languageLabel(code) : ''}`),
      el('p', { className: 'small' }, `${p.note} ${p.mixes ? 'English words are written in English.' : 'English words may be written in the letters of the language.'}${others.length ? ` The same download also covers ${others.slice(0, 6).join(', ')}${others.length > 6 ? ' and more' : ''}.` : ''}${s?.status === 'READY' ? slowText(s) : ''} By ${p.author}, ${p.licence}.`),
      ...(s?.status === 'FAILED' && s.error ? [el('p', { className: 'note' }, s.error)] : []),
      el('div', { className: 'acts' }, ...(s?.status === 'READY' ? [
        ...(p.id !== best ? [el('button', { type: 'button', onclick: async () => { const e = await get<EngineSetup>('engine'); await save({ choice: { ...e?.choice, [code]: p.id } }); void send({ type: 'PACK_CHECK' }); void show(); } }, `Use for ${languageLabel(code)}`)] : []),
        el('button', { type: 'button', onclick: () => void send({ type: 'PACK_GET', id: p.id }) }, 'Test again'), el('button', { type: 'button', onclick: () => { if (confirm(`Remove ${p.label} from this computer? It can be downloaded again.`)) void send({ type: 'PACK_REMOVE', id: p.id }); } }, 'Remove')
      ] : [el('button', { type: 'button', className: 'main', disabled: busy, onclick: () => void send({ type: 'PACK_GET', id: p.id }) }, s?.status === 'FAILED' ? 'Retry' : 'Download')])));
  }));
}
$('allow').onclick = async () => {
  try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach(t => t.stop()); await save({ mic: true }); void send({ type: 'PACK_CHECK' }); await show(); }
  catch (e) { $('mic').textContent = (e as Error).name === 'NotAllowedError' ? 'Chrome refused. Click the icon at the left of the address bar, set Microphone to Allow, and reload this page.' : 'No microphone was found.'; }
};
$('auto').onchange = async () => { await save({ auto: $<HTMLInputElement>('auto').checked }); void send({ type: 'PACK_CHECK' }); };
$('more').onclick = () => { more = !more; $('more').textContent = more ? 'Show fewer languages' : 'Show more languages'; void show(); };
chrome.storage.onChanged.addListener(() => void show());
void (async () => {
  void navigator.storage?.persist?.();
  const computer = await look(), able = readCatalogue((await get<Appointments>('appointments'))?.packs).packs.some(p => runs(p, computer));
  $('computer').textContent = able ? `This computer can do it. ${computer.webgpu ? `Graphics chip: ${computer.adapter ?? 'yes'}.` : 'Chrome cannot use a graphics chip here; the processor does the work.'} ${computer.cores} processor cores${computer.memory ? `, ${computer.memory} GB memory or more` : ''}.`
    : 'Device compatibility issue: this computer is too weak for speech recognition, or this Chrome is too old. Chrome 116 or newer, two processor cores and 4 GB of memory are needed.';
  const p = await navigator.permissions.query({ name: 'microphone' as PermissionName }).catch(() => null);
  await save({ mic: p?.state === 'granted', computer }); await send({ type: 'PACK_CHECK' }); await show();
})();
