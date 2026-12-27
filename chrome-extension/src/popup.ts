import { languageLabel, MEETING_LANGUAGES } from '../../shared/meetAssistant/languages';
import { enginesFor, readCatalogue, type SpeechPack } from '../../shared/meetAssistant/packs';
import { CAPTURE_TEXT, CRM_URL, duration, elapsed, ENVIRONMENT, get, put, transcribed, type Appointments, type Auth, type Command, type EngineSetup, type EngineState, type LiveView, type Message, type Packs, type Run, type Sent } from './shared';

const main = document.getElementById('main')!, who = document.getElementById('who')!;
let drawn = '', agreed = false, retrying = false, starting = false, problemNow = '', view: LiveView | null = null, chosen: string | null = null, second: string | null = null, chosenFor = '';
const el = <T extends HTMLElement = HTMLElement>(tag: string, props: Record<string, unknown> = {}, ...c: (Node | string)[]): T => { const e = Object.assign(document.createElement(tag), props); e.append(...c); return e as unknown as T; };
const button = (text: string, onclick: () => void, o: { main?: boolean; wide?: boolean; disabled?: boolean; link?: boolean } = {}) => el<HTMLButtonElement>('button', { type: 'button', textContent: text, onclick, disabled: !!o.disabled, className: `${o.link ? 'link' : ''} ${o.main ? 'main' : ''} ${o.wide ? 'wide' : ''}`.trim() });
const openCrm = () => window.open(`${CRM_URL}/`, '_blank', 'noopener'), setUp = () => window.open(chrome.runtime.getURL('setup.html'), '_blank');
const send = (m: Message) => chrome.runtime.sendMessage(m).catch(() => undefined);
/** The click on Start is what lets Chrome hand over the sound of the tab: it is asked for before anything else. */
async function startSpeech(r: Run, resume: boolean): Promise<void> {
  if (starting) return;
  starting = true; problemNow = ''; void draw();
  try {
    if (r.tabId === null) throw new Error('Reload the Google Meet tab and join again.');
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: r.tabId }).catch(() => { throw new Error('Open the Google Meet tab, click the Amuwa icon there and press Start again.'); });
    if (!resume) await put(`run|${r.demoId}`, { ...(await get<Run>(`run|${r.demoId}`))!, language: chosen ?? r.language, also: second } satisfies Run);
    const a = await chrome.runtime.sendMessage({ type: 'SPEECH_START', demoId: r.demoId, streamId }) as { ok: boolean; error?: string } | undefined;
    if (!a?.ok) throw new Error(a?.error ?? 'The speech engine did not answer. Try again.');
    await put('cmd', { demoId: r.demoId, action: resume ? 'RESUME' : 'START', ...(resume ? {} : { language: chosen ?? r.language ?? undefined, also: second }), at: Date.now() } satisfies Command); agreed = false;
  } catch (e) { problemNow = (e as Error).message; } finally { starting = false; void draw(); }
}
const MIC = (v: LiveView) => (v.engine?.mic !== 'ON' ? 'Unavailable' : v.muted ? 'Muted' : v.muted === null ? 'Not known' : v.micSpeech ? 'Speaking' : 'Quiet');
/** The two bars, three times a second: is the microphone heard, is the client heard? */
async function meters(): Promise<void> {
  const box = document.getElementById('meters'), demoId = box?.dataset.demo;
  if (!box || !demoId) return;
  view = await chrome.runtime.sendMessage({ to: 'offscreen', type: 'LIVE', demoId }).catch(() => null) as LiveView | null;
  if (!view) return;
  const set = (id: string, level: number, text: string) => { const bar = document.getElementById(`${id}Bar`) as HTMLElement | null; if (!bar) return; bar.style.width = `${Math.round(level * 100)}%`; document.getElementById(`${id}Text`)!.textContent = text; };
  set('mic', view.muted ? 0 : view.mic, MIC(view)); set('tab', view.tab, view.engine?.tab === 'LOST' ? 'Unavailable' : view.tabSpeech ? 'Speaking' : 'Quiet');
  const count = document.getElementById('count'); if (count) count.textContent = String(view.count);
  const p = document.getElementById('preview'), text = view.preview.map(l => `${l.self ? 'You' : 'Client'}: ${l.text}`);
  if (p && p.dataset.t !== text.join('\n')) { p.dataset.t = text.join('\n'); p.replaceChildren(...(text.length ? text : ['The first sentences appear here a few seconds after they are spoken.']).map(t => el('p', { dir: 'auto' }, t))); p.scrollTop = p.scrollHeight; }
}
const options = (none?: string) => [...(none ? [el('option', { value: '' }, none)] : []), ...MEETING_LANGUAGES.filter(l => l.main).map(l => el('option', { value: l.code }, l.label)), el('optgroup', { label: 'More languages' }, ...MEETING_LANGUAGES.filter(l => !l.main).map(l => el('option', { value: l.code }, l.label)))];

async function draw(): Promise<void> {
  const all = await chrome.storage.local.get(null), auth = all.auth as Auth | undefined, problem = all.problem as string | undefined, setup = all.engine as EngineSetup | undefined, packs = all.packs as Packs | undefined, a = all.appointments as Appointments | undefined;
  const runs = Object.entries(all).filter(([k]) => k.startsWith('run|')).map(([, v]) => v as Run).sort((x, y) => Number(y.inCall) - Number(x.inCall) || y.aliveAt - x.aliveAt);
  const r = runs[0], sent = r ? all[`sent|${r.demoId}`] as Sent | undefined : undefined, waiting = Object.keys(all).filter(k => /^(?:cap|ev|end)\|/.test(k)).length, engine = r ? all[`eng|${r.demoId}`] as EngineState | undefined : undefined;
  if (r && chosenFor !== r.demoId) { chosenFor = r.demoId; chosen = r.language; second = r.also ?? null; }
  const allowed = !!a?.speech, list = readCatalogue(a?.packs).packs, ctx = { computer: setup?.computer ?? null, slow: setup?.slow, choice: setup?.choice };
  const running = !!r && (r.capture === 'CAPTURING' || r.capture === 'PAUSED'), language = (running ? r!.language : chosen ?? r?.language) ?? 'hinglish';
  const fit = enginesFor(language, list, ctx), here: SpeechPack | undefined = fit.find(p => packs?.[p.id]?.status === 'READY'), offer = fit[0], get1 = offer && packs?.[offer.id];
  who.textContent = auth ? auth.name : ENVIRONMENT;
  const tick = (id: string, v: number) => { const e = document.getElementById(id); if (e) e.textContent = duration(v); };
  if (r) { tick('time', elapsed(r)); tick('heard', transcribed(r)); }
  const failed = sent?.state === 'FAILED', key = JSON.stringify([auth?.name, problem, r && [r.demoId, r.inCall, r.capture, r.language, r.also, r.note, r.clientHere], sent && [sent.state, sent.error, sent.done, sent.awayAt, sent.summaryStatus], retrying, failed && waiting, allowed, setup?.mic, !!setup?.computer, here?.id, get1?.status, get1?.percent, starting, problemNow, engine && [engine.state, engine.warning, engine.failed, engine.maybe, engine.model], chosen, second]);
  if (key === drawn) return;
  drawn = key;
  if (!auth) { main.replaceChildren(el('dl', {}, el('dt', {}, 'CRM'), el('dd', { className: 'bad' }, 'Not connected')), el('p', { className: 'note' }, problem ?? 'Open the CRM once and sign in as a Business Associate. This browser then connects by itself.'), el('div', { className: 'row' }, button('Open CRM', openCrm, { main: true, wide: true }))); return; }
  const rows = el('dl'), row = (k: string, v: string, cls = '', id = '') => rows.append(el('dt', {}, k), el('dd', { className: cls, id }, v));
  row('CRM', problem ? 'Problem' : `Connected (${ENVIRONMENT})`, problem ? 'bad' : 'good');
  const nodes: Node[] = [rows], buttons = el('div', { className: 'row' });
  if (problem) nodes.push(el('p', { className: 'note' }, problem));
  if (!allowed && a) nodes.push(el('p', { className: 'note' }, 'Speech recognition is not switched on in this CRM.'));
  const ready = !!setup?.mic && !!here, live = !!r?.inCall && !sent?.awayAt;
  if (!r) nodes.push(el('p', { className: 'empty' }, 'Open a demo with Join Google Meet in the CRM. Your other Google Meet meetings are left alone.'));
  else {
    const act = (action: Command['action'], o: Partial<Command> = {}) => void put('cmd', { demoId: r.demoId, action, ...o, at: Date.now() } satisfies Command);
    row('Client', r.clientName || '-'); row('Business', r.businessName || '-');
    row('Meeting', live ? (r.clientHere ? 'In progress' : 'Waiting for the client') : r.inCall ? 'Connection lost' : 'Ended', live ? 'good' : r.inCall ? 'bad' : '');
    const booked = a?.demos.find(d => d.demoId === r.demoId)?.language; if (booked) row('Preferred language', languageLabel(booked));
    if (running) row('Recognising', languageLabel(r.language) + (r.also ? ` and ${languageLabel(r.also)}` : ''));
    if (allowed) row('Speech engine', here ? `${running && engine?.state === 'LOADING' ? 'Loading' : 'Ready'} (${here.label})` : 'Not on this computer', here ? 'good' : 'bad');
    if (running) row('Other language heard', engine?.maybe ? `${languageLabel(engine.maybe)}?` : here?.kind === 'ctc' ? 'No' : 'Not checked by this engine', engine?.maybe ? 'bad' : '');
    row('In the meeting', duration(elapsed(r)), '', 'time'); if (r.heard || r.heardSince) row('Transcribed', duration(transcribed(r)), '', 'heard');
    if (running) row('Sentences', String(r.captions), '', 'count');
    row('Transcript', running && live && r.capture === 'CAPTURING' ? (engine?.state === 'LOADING' ? 'Speech engine loading' : engine?.state === 'BEHIND' ? '● Transcribing, delayed' : '● Transcribing') : CAPTURE_TEXT[r.capture === 'CAPTURING' ? 'STOPPED' : r.capture], running && live && r.capture === 'CAPTURING' ? 'live' : '');
    row('Saved in CRM', failed ? 'Synchronisation pending' : engine?.state === 'FINISHING' && !sent?.done ? 'Writing the last sentences' : sent?.done ? (sent.summaryStatus === 'GENERATED' ? 'Yes, summary ready' : 'Yes') : sent?.state === 'SAVED' ? 'Yes, up to now' : 'Sending', failed ? 'bad' : 'good');
    if (problemNow) nodes.push(el('p', { className: 'note', role: 'alert' }, problemNow));
    const say = [running ? engine?.warning ?? r.note : r.note, failed ? sent?.error : null].filter(Boolean).join(' ');
    if (say) nodes.push(el('p', { className: 'note', role: 'alert' }, say));
    if (live && allowed) {
      const lang = el<HTMLSelectElement>('select', { id: 'language', ariaLabel: 'Language of the meeting' }, ...options()); lang.value = language;
      lang.onchange = () => { chosen = lang.value; if (second === chosen) second = null; if (running) act('LANGUAGE', { language: chosen, also: second }); void draw(); };
      nodes.push(el('div', { className: 'field' }, el('label', { htmlFor: 'language' }, running ? 'Change language' : 'Language of the meeting'), lang));
      // two engines are only compared where both say how sure they are
      if (here && here.kind !== 'whisper') {
        const also = el<HTMLSelectElement>('select', { id: 'also', ariaLabel: 'Also spoken' }, ...options('No second language')); also.value = second ?? '';
        also.onchange = () => { second = also.value || null; if (running) act('LANGUAGE', { language, also: second }); void draw(); };
        nodes.push(el('div', { className: 'field' }, el('label', { htmlFor: 'also' }, 'Also spoken, besides English (trial)'), also));
      }
      if (!running) {
        const go = button(starting ? 'Starting...' : 'Start Transcription', () => void startSpeech(r, false), { main: ready, wide: true, disabled: !agreed || starting || !ready });
        const box = el<HTMLInputElement>('input', { type: 'checkbox', checked: agreed }); box.onchange = () => { agreed = box.checked; go.disabled = !agreed || starting || !ready; };
        nodes.push(el('label', { className: 'ok' }, box, el('span', {}, 'I told everyone in this meeting that both sides are transcribed for our CRM, and they agree.')));
        buttons.append(go);
      } else {
        const meter = (id: string, name: string) => el('div', { className: 'meter' }, el('span', {}, name), el('div', { className: 'track' }, el('i', { id: `${id}Bar` })), el('span', { id: `${id}Text` }, '-')), box = el('div', { className: 'meters', id: 'meters' }, meter('mic', 'You'), meter('tab', 'Client'));
        box.dataset.demo = r.demoId; nodes.push(box, el('div', { className: 'preview', id: 'preview', tabIndex: 0, ariaLabel: 'The last sentences' }));
        const resume = () => { if (!view?.attached) void startSpeech(r, true); else act('RESUME'); };
        buttons.append(r.capture === 'CAPTURING' ? button('Pause', () => act('PAUSE')) : button(starting ? 'Starting...' : 'Resume', resume, { main: true, disabled: starting }), button('Stop Transcription', () => act('STOP')));
        if (engine?.failed) buttons.append(button('Retry Recognition', () => void send({ type: 'RETRY_SPEECH', demoId: r.demoId }), { wide: true }));
      }
    }
  }
  if (allowed && (!setup?.mic || !setup.computer)) buttons.append(button('Set up speech recognition', setUp, { main: true, wide: true }));
  else if (allowed && live && !here && offer) {
    const busy = get1?.status === 'DOWNLOADING' || get1?.status === 'PREPARING';
    if (get1?.status === 'FAILED') nodes.push(el('p', { className: 'note', role: 'alert' }, get1.error ?? 'The download failed.'));
    buttons.append(button(busy ? (get1?.status === 'PREPARING' ? `Preparing ${languageLabel(language)}...` : `Downloading ${languageLabel(language)}: ${get1?.percent ?? 0}%`) : `${get1?.status === 'FAILED' ? 'Retry' : 'Download'} ${languageLabel(language)} (${offer.megabytes} MB)`, () => void send({ type: 'PACK_GET', id: offer.id }), { main: true, wide: true, disabled: busy }));
  } else if (allowed && live && !here) nodes.push(el('p', { className: 'note' }, `No speech engine for ${languageLabel(language)} runs on this computer.`));
  if (failed || problem) buttons.append(button(retrying ? 'Trying...' : 'Retry Sync', () => { retrying = true; void send({ type: 'RETRY' }).finally(() => { retrying = false; void draw(); }); }, { wide: true, disabled: retrying }));
  buttons.append(button('Languages', setUp), button('Open CRM', openCrm));
  main.replaceChildren(...nodes, buttons);
  void meters();
}
void get<Auth>('auth').then(a => (a ? send({ type: 'REFRESH' }) : undefined));
void draw(); setInterval(() => void draw(), 1000); setInterval(() => void meters(), 300); chrome.storage.onChanged.addListener(() => void draw());
