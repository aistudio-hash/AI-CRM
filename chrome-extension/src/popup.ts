import { CAPTION_LANGUAGES, captionLanguageName } from '../../shared/meetAssistant/languages';
import { model } from './speech/models';
import { CAPTURE_TEXT, CRM_URL, duration, elapsed, ENVIRONMENT, get, put, type Appointments, type Auth, type Command, type EngineSetup, type EngineState, type LiveView, type Method, type Message, type Run, type Sent } from './shared';

const main = document.getElementById('main')!, who = document.getElementById('who')!;
let drawn = '', agreed = false, retrying = false, starting = false, problemNow = '', useCaptions = false, view: LiveView | null = null;
const el = <T extends HTMLElement = HTMLElement>(tag: string, props: Record<string, unknown> = {}, ...c: (Node | string)[]): T => { const e = Object.assign(document.createElement(tag), props); e.append(...c); return e as unknown as T; };
const button = (text: string, onclick: () => void, o: { main?: boolean; wide?: boolean; disabled?: boolean; link?: boolean } = {}) => el<HTMLButtonElement>('button', { type: 'button', textContent: text, onclick, disabled: !!o.disabled, className: `${o.link ? 'link' : ''} ${o.main ? 'main' : ''} ${o.wide ? 'wide' : ''}`.trim() });
const openCrm = () => window.open(`${CRM_URL}/`, '_blank', 'noopener');

const setUp = () => window.open(chrome.runtime.getURL('setup.html'), '_blank');
const ENGINE: Record<EngineSetup['status'], string> = { NONE: 'Not set up', DOWNLOADING: 'Downloading', PREPARING: 'Preparing', READY: 'Ready', FAILED: 'Download failed', UNSUITABLE: 'Not for this computer' };
/** The click on Start is what lets Chrome hand over the sound of the tab: it is asked for before anything else. */
async function startSpeech(r: Run, resume: boolean, language?: string): Promise<void> {
  if (starting) return;
  starting = true; problemNow = ''; void draw();
  try {
    if (r.tabId === null) throw new Error('Reload the Google Meet tab and join again.');
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: r.tabId }).catch(() => { throw new Error('Open the Google Meet tab, click the Amuwa icon there and press Start again.'); });
    const a = await chrome.runtime.sendMessage({ type: 'SPEECH_START', demoId: r.demoId, streamId }) as { ok: boolean; error?: string } | undefined;
    if (!a?.ok) throw new Error(a?.error ?? 'The speech engine did not answer. Try again.');
    await put('cmd', { demoId: r.demoId, action: resume ? 'RESUME' : 'START', method: 'SPEECH', language, at: Date.now() } satisfies Command); agreed = false;
  } catch (e) { problemNow = (e as Error).message; } finally { starting = false; void draw(); }
}
/** The two bars, twice a second: is the microphone heard, is the client heard? */
async function meters(): Promise<void> {
  const box = document.getElementById('meters'), demoId = box?.dataset.demo;
  if (!box || !demoId) return;
  view = await chrome.runtime.sendMessage({ to: 'offscreen', type: 'LIVE', demoId }).catch(() => null) as LiveView | null;
  if (!view) return;
  const set = (id: string, level: number, text: string) => { (document.getElementById(`${id}Bar`) as HTMLElement).style.width = `${Math.round(level * 100)}%`; document.getElementById(`${id}Text`)!.textContent = text; };
  set('mic', view.muted ? 0 : view.mic, view.engine?.mic !== 'ON' ? 'No access' : view.muted ? 'Muted' : view.muted === null ? 'Not known' : view.micSpeech ? 'Speaking' : 'Quiet');
  set('tab', view.tab, view.engine?.tab === 'LOST' ? 'Lost' : view.tabSpeech ? 'Speaking' : 'Quiet');
  document.getElementById('count')!.textContent = String(view.count);
  const p = document.getElementById('preview')!, text = view.preview.map(l => `${l.self ? 'You' : 'Client'}: ${l.text}`);
  if (p.dataset.t !== text.join('\n')) { p.dataset.t = text.join('\n'); p.replaceChildren(...(text.length ? text : ['The first sentences appear here a few seconds after they are spoken.']).map(t => el('p', {}, t))); p.scrollTop = p.scrollHeight; }
}
async function draw(): Promise<void> {
  const all = await chrome.storage.local.get(null), auth = all.auth as Auth | undefined, problem = all.problem as string | undefined;
  const runs = Object.entries(all).filter(([k]) => k.startsWith('run|')).map(([, v]) => v as Run).sort((a, b) => Number(b.inCall) - Number(a.inCall) || b.aliveAt - a.aliveAt);
  const r = runs[0], sent = r ? all[`sent|${r.demoId}`] as Sent | undefined : undefined, waiting = Object.keys(all).filter(k => k.startsWith('cap|') || k.startsWith('ev|') || k.startsWith('end|')).length;
  const setup = all.engine as EngineSetup | undefined, allowed = !!(all.appointments as Appointments | undefined)?.speech, engine = r ? all[`eng|${r.demoId}`] as EngineState | undefined : undefined;
  const speech = allowed && setup?.status === 'READY', method: Method = speech && !useCaptions ? 'SPEECH' : 'CAPTIONS';
  who.textContent = auth ? auth.name : ENVIRONMENT;
  const time = document.getElementById('time');
  if (time && r) time.textContent = duration(elapsed(r));
  const failed = sent?.state === 'FAILED', key = JSON.stringify([auth?.name, problem, r && [r.demoId, r.inCall, r.capture, r.captionsOn, r.language, r.note, r.clientHere], sent && [sent.state, sent.error, sent.done, sent.awayAt, sent.summaryStatus], retrying, failed && waiting, allowed, setup?.status, setup?.percent, setup?.mic, r?.method, useCaptions, starting, problemNow, engine?.state, engine?.warning]);
  if (key === drawn) return;
  drawn = key;
  if (!auth) { main.replaceChildren(el('dl', {}, el('dt', {}, 'CRM'), el('dd', { className: 'bad' }, 'Not connected')), el('p', { className: 'note' }, problem ?? 'Open the CRM once and sign in as a Business Associate. This browser then connects by itself.'), el('div', { className: 'row' }, button('Open CRM', openCrm, { main: true, wide: true }))); return; }
  const list = el('dl'), row = (k: string, v: string, cls = '', id = '') => list.append(el('dt', {}, k), el('dd', { className: cls, id }, v));
  row('CRM', problem ? 'Problem' : `Connected (${ENVIRONMENT})`, problem ? 'bad' : 'good');
  if (allowed) row('Speech engine', setup?.status === 'DOWNLOADING' ? `Downloading ${setup.percent}%` : setup?.status === 'READY' ? `Ready (${model(setup.model)?.label ?? ''})` : ENGINE[setup?.status ?? 'NONE'], setup?.status === 'READY' ? 'good' : 'bad');
  const nodes: Node[] = [list], buttons = el('div', { className: 'row' });
  if (problem) nodes.push(el('p', { className: 'note' }, problem));
  if (!r) nodes.push(el('p', { className: 'empty' }, 'Open a demo with Join Google Meet in the CRM. Your other Google Meet meetings are left alone.'));
  else {
    const live = r.inCall && !sent?.awayAt, act = (action: Command['action'], language?: string) => () => void put('cmd', { demoId: r.demoId, action, language, at: Date.now() } satisfies Command);
    row('Client', r.clientName || '-'); row('Business', r.businessName || '-');
    row('Meeting', live ? (r.clientHere ? 'In progress' : 'Waiting for the client') : r.inCall ? 'Connection lost' : 'Ended', live ? 'good' : r.inCall ? 'bad' : '');
    row('Language', captionLanguageName(r.language)); row('Duration', duration(elapsed(r)), '', 'time');
    if (r.method === 'SPEECH' && live && (r.capture === 'CAPTURING' || r.capture === 'PAUSED')) list.append(el('dt', {}, 'Sentences'), el('dd', { id: 'count' }, String(r.captions)));
    row('Transcript', r.capture === 'CAPTURING' && live ? (r.method === 'SPEECH' ? (engine?.state === 'BEHIND' ? '● Transcribing, behind' : '● Transcribing') : r.captionsOn ? '● Transcribing' : 'No captions') : CAPTURE_TEXT[r.capture === 'CAPTURING' ? 'STOPPED' : r.capture], r.capture === 'CAPTURING' && live ? (r.captionsOn || r.method === 'SPEECH' ? 'live' : 'bad') : '');
    row('Saved in CRM', failed ? 'Failed, kept here' : engine?.state === 'FINISHING' && !sent?.done ? 'Writing the last sentences' : sent?.done ? (sent.summaryStatus === 'GENERATED' ? 'Yes, summary ready' : 'Yes') : sent?.state === 'SAVED' ? 'Yes, up to now' : 'Sending', failed ? 'bad' : 'good');
    if (problemNow) nodes.push(el('p', { className: 'note', role: 'alert' }, problemNow));
    if (r.note || (failed && sent?.error)) nodes.push(el('p', { className: 'note', role: 'alert' }, [r.note, failed ? sent!.error : null].filter(Boolean).join(' ')));
    if (live) {
      const lang = el<HTMLSelectElement>('select', { ariaLabel: 'Change language' }, ...(r.language && CAPTION_LANGUAGES.some(l => l.code === r.language) ? [] : [el('option', { value: r.language ?? '' }, captionLanguageName(r.language))]), ...CAPTION_LANGUAGES.map(l => el('option', { value: l.code }, l.label === l.meet ? l.label : `${l.label} · ${l.meet}`)));
      lang.value = r.language ?? ''; lang.onchange = () => { if (r.capture === 'CAPTURING' || r.capture === 'PAUSED') act('LANGUAGE', lang.value)(); };
      nodes.push(lang);
      if (r.capture === 'NOT_STARTED' || r.capture === 'STOPPED') {
        const go = button(starting ? 'Starting...' : 'Start Transcription', () => { if (method === 'SPEECH') void startSpeech(r, false, lang.value || undefined); else { agreed = false; act('START', lang.value || undefined)(); } }, { main: true, wide: true, disabled: !agreed || starting });
        const box = el<HTMLInputElement>('input', { type: 'checkbox', checked: agreed }); box.onchange = () => { agreed = box.checked; go.disabled = !agreed; };
        nodes.push(el('label', {}, box, el('span', {}, 'I told everyone in this meeting that both sides are transcribed for our CRM, and they agree.')));
        if (speech) nodes.push(el('p', {}, button(useCaptions ? 'Use the speech engine instead' : 'Use Google Meet\'s captions instead', () => { useCaptions = !useCaptions; void draw(); }, { link: true })));
        buttons.append(go);
      } else {
        if (r.method === 'SPEECH') {
          const meter = (id: string, name: string) => el('div', { className: 'meter' }, el('span', {}, name), el('div', { className: 'track' }, el('i', { id: `${id}Bar` })), el('span', { id: `${id}Text` }, '-')), box = el('div', { className: 'meters', id: 'meters' }, meter('mic', 'You'), meter('tab', 'Client'));
          box.dataset.demo = r.demoId; nodes.push(box, el('div', { className: 'preview', id: 'preview', tabIndex: 0, ariaLabel: 'The last sentences' }));
        }
        const resume = () => { if (r.method === 'SPEECH' && !view?.attached) void startSpeech(r, true); else act('RESUME')(); };
        buttons.append(r.capture === 'CAPTURING' ? button('Pause Transcription', act('PAUSE')) : button(starting ? 'Starting...' : 'Resume Transcription', resume, { main: true, disabled: starting }), button('Stop Transcription', act('STOP')));
      }
    }
  }
  if (allowed && setup?.status !== 'READY' && setup?.status !== 'UNSUITABLE') buttons.append(button(setup?.status === 'DOWNLOADING' || setup?.status === 'PREPARING' ? 'Show the download' : setup?.status === 'FAILED' ? 'Retry download' : 'Set up speech recognition', setUp, { main: !r?.inCall, wide: true }));
  else if (allowed && setup?.status === 'READY' && !setup.mic) buttons.append(button('Allow the microphone', setUp, { main: true, wide: true }));
  if (failed || problem) buttons.append(button(retrying ? 'Trying...' : 'Retry Sync', () => { retrying = true; void chrome.runtime.sendMessage({ type: 'RETRY' } satisfies Message).catch(() => undefined).finally(() => { retrying = false; void draw(); }); }, { main: true, disabled: retrying }));
  buttons.append(button('Open CRM', openCrm, { wide: !(failed || problem) }));
  main.replaceChildren(...nodes, buttons);
  void meters();
}
void get<Auth>('auth').then(a => (a ? chrome.runtime.sendMessage({ type: 'REFRESH' } satisfies Message).catch(() => undefined) : undefined));
void draw(); setInterval(() => void draw(), 1000); setInterval(() => void meters(), 300); chrome.storage.onChanged.addListener(() => void draw());
