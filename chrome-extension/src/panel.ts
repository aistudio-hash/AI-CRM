import { languageLabel, MEETING_LANGUAGES } from '../../shared/meetAssistant/languages';
import type { MeetAppointment } from '../../shared/contracts';
import { duration, elapsed, type EngineState, type Run, type Sent } from './shared';

/** The small card in the Google Meet page: how to start, and the sign that a transcript is being written. It has no Start button: only a click on the toolbar's icon lets Chrome hand over the sound. Closed off from Meet's own styles. */
interface Actions { pause(): void; resume(): void; stop(): void; withdraw(): void; language(l: string): void; pick(demoId: string): void }
const CSS = `:host{all:initial}*{box-sizing:border-box;font-family:Inter,"Segoe UI",Roboto,Arial,sans-serif}
.card{position:fixed;left:16px;top:16px;z-index:2147483000;width:300px;background:#fff;color:#0f172a;border:1px solid #e2e8f0;border-radius:14px;box-shadow:0 10px 30px rgba(15,23,42,.25);padding:14px;font-size:13px;line-height:1.45}
.card.small{width:auto;padding:8px 12px;border-radius:999px;display:flex;gap:8px;align-items:center}
h2{margin:0 0 2px;font-size:14px;font-weight:700}p{margin:6px 0}.muted{color:#475569;font-size:12px}.warn{background:#fffbeb;color:#78350f;border-radius:8px;padding:8px}
select{width:100%;height:34px;border:1px solid #cbd5e1;border-radius:8px;padding:0 8px;background:#fff;color:#0f172a;font-size:13px}
button{height:34px;border-radius:8px;border:1px solid #cbd5e1;background:#fff;color:#0f172a;font-weight:600;font-size:13px;padding:0 12px;cursor:pointer}button:disabled{opacity:.5;cursor:not-allowed}button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid #2563eb;outline-offset:2px}
.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.dot{width:10px;height:10px;border-radius:50%;background:#94a3b8;display:inline-block;flex:none}.dot.on{background:#dc2626;animation:b 1.6s infinite}.dot.bad{background:#f59e0b}@keyframes b{50%{opacity:.35}}@media (prefers-reduced-motion:reduce){.dot.on{animation:none}}
.steps{background:#eff6ff;color:#1e3a8a;border-radius:8px;padding:8px 10px}.link{border:0;background:none;padding:0;height:auto;color:#475569;text-decoration:underline;font-weight:500;font-size:12px}`;
type Child = Node | string | null | false;
const el = <T extends HTMLElement = HTMLElement>(tag: string, props: Record<string, unknown> = {}, ...children: Child[]): T => { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter((c): c is Node | string => !!c)); return e as unknown as T; };

export class Panel {
  private host: HTMLElement | null = null;
  private root: ShadowRoot | null = null;
  private drawn = '';
  private open = true;
  /** the last word after a meeting stands a few seconds */
  closing = false;
  constructor(private readonly on: Actions) {}
  remove(): void { this.host?.remove(); this.host = null; this.drawn = ''; }
  /** Draws only when something changed, so that a button is never replaced under the pointer. */
  private draw(key: string, make: () => Node): void {
    if (!this.host) { this.host = el('div', { id: 'amuwa-meeting-assistant' }); this.root = this.host.attachShadow({ mode: 'open' }); document.documentElement.append(this.host); }
    if (key === this.drawn) return;
    this.drawn = key; this.root!.replaceChildren(el('style', { textContent: CSS }), make());
  }
  message(text: string): void { this.draw(`m${text}`, () => el('div', { className: 'card' }, el('h2', {}, 'Amuwa Meeting Assistant'), el('p', { className: 'muted' }, text))); }
  ended(): void { this.closing = true; this.message('The meeting has ended. Its summary is being written in the CRM.'); setTimeout(() => { this.closing = false; }, 8000); }
  choose(demos: MeetAppointment[]): void {
    this.draw(`c${demos.map(d => d.demoId).join()}`, () => el('div', { className: 'card' }, el('h2', {}, 'Which demo is this?'), el('p', { className: 'muted' }, 'More than one of your demos uses this Google Meet.'),
      el('div', { className: 'row' }, ...demos.map(d => el('button', { onclick: () => this.on.pick(d.demoId) }, `${d.businessName || d.clientName || 'Client'}, ${new Date(d.startsAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`)))));
  }
  private languages(r: Run): HTMLSelectElement {
    const known = MEETING_LANGUAGES.some(l => l.code === r.language);
    const s = el<HTMLSelectElement>('select', { ariaLabel: 'Change language' }, ...(known ? [] : [el('option', { value: r.language ?? '' }, languageLabel(r.language))]), ...MEETING_LANGUAGES.map(l => el('option', { value: l.code }, l.label)));
    s.value = r.language ?? ''; s.onchange = () => this.on.language(s.value);
    return s;
  }
  show(r: Run, sent: Sent | null, allowed: boolean, engine: EngineState | null): void {
    const who = r.businessName || r.clientName || 'Your demo', on = r.capture === 'CAPTURING', bad = !!r.note && on, off = r.capture === 'NOT_STARTED' || r.capture === 'STOPPED';
    const time = () => { const t = this.root?.getElementById('time'); if (t) t.textContent = duration(elapsed(r)); };
    const again = () => { this.drawn = ''; this.show(r, sent, allowed, engine); };
    if (!this.open && !bad) {
      this.draw(`s${r.capture}`, () => el('div', { className: 'card small', role: 'status' }, el('span', { className: `dot ${on ? 'on' : ''}` }), on ? 'Transcribing' : r.capture === 'PAUSED' ? 'Paused' : 'Amuwa', el('span', { id: 'time' }), el('button', { className: 'link', onclick: () => { this.open = true; again(); } }, 'Open')));
      return time();
    }
    this.draw(`f${r.capture}|${r.captions}|${r.note}|${r.language}|${sent?.state === 'FAILED'}|${allowed}|${engine?.state === 'LOADING'}`, () => {
      const card = el('div', { className: 'card', role: 'region', ariaLabel: 'Amuwa Meeting Assistant' }), hide = el('button', { className: 'link', onclick: () => { this.open = false; again(); } }, 'Minimise');
      const note = r.note ? el('p', { className: 'warn', role: 'alert' }, r.note) : '';
      if (off) card.append(el('h2', {}, who), el('p', { className: 'muted' }, r.capture === 'STOPPED' ? 'The transcription is stopped. ' : 'Nothing is being written down yet. ', el('span', { id: 'time' })), note,
        allowed ? el('p', { className: 'steps' }, el('b', {}, 'To start: '), 'click the ', el('b', {}, 'Amuwa icon at the top right of Chrome'), ', beside the address, and press Start Transcription there.') : el('p', { className: 'warn' }, 'Speech recognition is not switched on in this CRM.'), el('div', { className: 'row' }, hide));
      else card.append(el('h2', {}, el('span', { className: `dot ${bad ? 'bad' : on ? 'on' : ''}` }), ` ${on ? 'Transcribing' : 'Paused'} · ${who}`),
        el('p', { className: 'muted' }, engine?.state === 'LOADING' ? 'The speech engine is loading. What is said now is kept and written down in a moment. ' : `${r.captions} ${r.captions === 1 ? 'sentence' : 'sentences'} written down · `, 'In the meeting: ', el('span', { id: 'time' }), sent?.state === 'FAILED' ? ' · Synchronisation pending: it is kept here and tried again' : ''), note, this.languages(r),
        el('div', { className: 'row' }, on ? el('button', { onclick: () => this.on.pause() }, 'Pause') : null, el('button', { onclick: () => this.on.stop() }, 'Stop'), hide), el('p', {}, el('button', { className: 'link', onclick: () => this.on.withdraw() }, 'Someone no longer agrees: stop now')));
      return card;
    });
    time();
  }
}
