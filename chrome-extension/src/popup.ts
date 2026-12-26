import { CAPTION_LANGUAGES, captionLanguageName } from '../../shared/meetAssistant/languages';
import { CAPTURE_TEXT, CRM_URL, duration, elapsed, ENVIRONMENT, put, type Auth, type Command, type Message, type Run, type Sent } from './shared';

const main = document.getElementById('main')!, who = document.getElementById('who')!;
let drawn = '', agreed = false, retrying = false;
const el = <T extends HTMLElement = HTMLElement>(tag: string, props: Record<string, unknown> = {}, ...c: (Node | string)[]): T => { const e = Object.assign(document.createElement(tag), props); e.append(...c); return e as unknown as T; };
const button = (text: string, onclick: () => void, o: { main?: boolean; wide?: boolean; disabled?: boolean } = {}) => el<HTMLButtonElement>('button', { type: 'button', textContent: text, onclick, disabled: !!o.disabled, className: `${o.main ? 'main' : ''} ${o.wide ? 'wide' : ''}`.trim() });
const openCrm = () => window.open(`${CRM_URL}/`, '_blank', 'noopener');

async function draw(): Promise<void> {
  const all = await chrome.storage.local.get(null), auth = all.auth as Auth | undefined, problem = all.problem as string | undefined;
  const runs = Object.entries(all).filter(([k]) => k.startsWith('run|')).map(([, v]) => v as Run).sort((a, b) => Number(b.inCall) - Number(a.inCall) || b.aliveAt - a.aliveAt);
  const r = runs[0], sent = r ? all[`sent|${r.demoId}`] as Sent | undefined : undefined, waiting = Object.keys(all).filter(k => k.startsWith('cap|') || k.startsWith('ev|') || k.startsWith('end|')).length;
  who.textContent = auth ? auth.name : ENVIRONMENT;
  const time = document.getElementById('time');
  if (time && r) time.textContent = duration(elapsed(r));
  const failed = sent?.state === 'FAILED', key = JSON.stringify([auth?.name, problem, r && [r.demoId, r.inCall, r.capture, r.captionsOn, r.language, r.note, r.clientHere], sent && [sent.state, sent.error, sent.done, sent.awayAt, sent.summaryStatus], retrying, failed && waiting]);
  if (key === drawn) return;
  drawn = key;
  if (!auth) { main.replaceChildren(el('dl', {}, el('dt', {}, 'CRM'), el('dd', { className: 'bad' }, 'Not connected')), el('p', { className: 'note' }, problem ?? 'Open the CRM once and sign in as a Business Associate. This browser then connects by itself.'), el('div', { className: 'row' }, button('Open CRM', openCrm, { main: true, wide: true }))); return; }
  const list = el('dl'), row = (k: string, v: string, cls = '', id = '') => list.append(el('dt', {}, k), el('dd', { className: cls, id }, v));
  row('CRM', problem ? 'Problem' : `Connected (${ENVIRONMENT})`, problem ? 'bad' : 'good');
  const nodes: Node[] = [list], buttons = el('div', { className: 'row' });
  if (problem) nodes.push(el('p', { className: 'note' }, problem));
  if (!r) nodes.push(el('p', { className: 'empty' }, 'Open a demo with Join Google Meet in the CRM. Your other Google Meet meetings are left alone.'));
  else {
    const live = r.inCall && !sent?.awayAt, act = (action: Command['action'], language?: string) => () => void put('cmd', { demoId: r.demoId, action, language, at: Date.now() } satisfies Command);
    row('Client', r.clientName || '-'); row('Business', r.businessName || '-');
    row('Meeting', live ? (r.clientHere ? 'In progress' : 'Waiting for the client') : r.inCall ? 'Connection lost' : 'Ended', live ? 'good' : r.inCall ? 'bad' : '');
    row('Language', captionLanguageName(r.language)); row('Duration', duration(elapsed(r)), '', 'time');
    row('Transcript', r.capture === 'CAPTURING' && live ? (r.captionsOn ? '● Transcribing' : 'No captions') : CAPTURE_TEXT[r.capture === 'CAPTURING' ? 'STOPPED' : r.capture], r.capture === 'CAPTURING' && live ? (r.captionsOn ? 'live' : 'bad') : '');
    row('Saved in CRM', failed ? 'Failed, kept here' : sent?.done ? (sent.summaryStatus === 'GENERATED' ? 'Yes, summary ready' : 'Yes') : sent?.state === 'SAVED' ? 'Yes, up to now' : 'Sending', failed ? 'bad' : 'good');
    if (r.note || (failed && sent?.error)) nodes.push(el('p', { className: 'note', role: 'alert' }, [r.note, failed ? sent!.error : null].filter(Boolean).join(' ')));
    if (live) {
      const lang = el<HTMLSelectElement>('select', { ariaLabel: 'Change language' }, ...(r.language && CAPTION_LANGUAGES.some(l => l.code === r.language) ? [] : [el('option', { value: r.language ?? '' }, captionLanguageName(r.language))]), ...CAPTION_LANGUAGES.map(l => el('option', { value: l.code }, l.label === l.meet ? l.label : `${l.label} · ${l.meet}`)));
      lang.value = r.language ?? ''; lang.onchange = () => { if (r.capture === 'CAPTURING' || r.capture === 'PAUSED') act('LANGUAGE', lang.value)(); };
      nodes.push(lang);
      if (r.capture === 'NOT_STARTED' || r.capture === 'STOPPED') {
        const go = button('Start Transcription', () => { agreed = false; act('START', lang.value || undefined)(); }, { main: true, wide: true, disabled: !agreed });
        const box = el<HTMLInputElement>('input', { type: 'checkbox', checked: agreed }); box.onchange = () => { agreed = box.checked; go.disabled = !agreed; };
        nodes.push(el('label', {}, box, el('span', {}, 'I told everyone in this meeting that it is transcribed for our CRM, and they agree.'))); buttons.append(go);
      } else buttons.append(r.capture === 'CAPTURING' ? button('Pause Transcription', act('PAUSE')) : button('Resume Transcription', act('RESUME'), { main: true }), button('Stop Transcription', act('STOP')));
    }
  }
  if (failed || problem) buttons.append(button(retrying ? 'Trying...' : 'Retry Sync', () => { retrying = true; void chrome.runtime.sendMessage({ type: 'RETRY' } satisfies Message).catch(() => undefined).finally(() => { retrying = false; void draw(); }); }, { main: true, disabled: retrying }));
  buttons.append(button('Open CRM', openCrm, { wide: !(failed || problem) }));
  main.replaceChildren(...nodes, buttons);
}
void draw(); setInterval(() => void draw(), 1000); chrome.storage.onChanged.addListener(() => void draw());
