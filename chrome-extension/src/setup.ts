import { get, put, type EngineSetup } from './shared';
import { model, MODELS, recommend, TOO_SLOW_MS, type Computer } from './speech/models';

/** Once on each computer: is it strong enough, may the microphone be used, and the download of the speech engine, which stays in this browser. */
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const pick = $<HTMLSelectElement>('model'), button = $<HTMLButtonElement>('get'), bar = $<HTMLProgressElement>('bar');
let computer: Computer, busy = false;
const save = async (p: Partial<EngineSetup>) => put('engine', { status: 'NONE', model: null, percent: 0, error: null, testMs: null, mic: false, ...(await get<EngineSetup>('engine')), ...p, at: Date.now() } satisfies EngineSetup);

async function look(): Promise<Computer> {
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(o?: object): Promise<{ features: Set<string>; info?: { vendor?: string; architecture?: string; description?: string; isFallbackAdapter?: boolean }; isFallbackAdapter?: boolean } | null> } }).gpu;
  const a = await gpu?.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
  return { webgpu: !!a && !a.isFallbackAdapter && !a.info?.isFallbackAdapter, f16: !!a?.features.has('shader-f16'), adapter: a?.info ? [a.info.vendor, a.info.architecture].filter(Boolean).join(' ') || null : null,
    memory: (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? null, cores: navigator.hardwareConcurrency, chrome: 'AudioWorkletNode' in window };
}
function advice(): void {
  const m = model(pick.value), t = !m ? '' : m.only ? 'Trained for Hindi, Hinglish and English. Not for Marathi, Gujarati or other languages. We have not measured its accuracy yet: compare it on a test call.' : !m.hindi ? 'This engine understands English. Hindi, Hinglish, Marathi and Gujarati come out badly: use Google Meet\'s captions for them on this computer.' : m.device === 'webgpu' && !computer.webgpu ? 'This engine needs a graphics chip that Chrome can use. It will not run here.' : '';
  $('advice').hidden = !t; $('advice').textContent = t;
}
/** The test is the measure, not the name of the chip: a better choice is named when there is one. */
function tooSlow(e: EngineSetup): string {
  const better = recommend(computer, e.slow);
  return ` That is too slow for a live meeting: the text would run far behind.${better && better.id !== e.model ? ` Choose "${better.label}" above and press Download.` : ' Close other programs, plug in the charger and test it again.'}`;
}
/** The list, with the recommendation as it stands after the last test. */
function options(slow: string[] = []): void {
  const best = recommend(computer, slow);
  for (const o of pick.options) { const m = model(o.value)!; o.textContent = `${m.label}, about ${m.megabytes} MB${m === best ? ' (recommended)' : slow.includes(m.id) ? ' (too slow here)' : ''}`; }
}
async function show(): Promise<void> {
  const e = await get<EngineSetup>('engine'), m = model(e?.model);
  options(e?.slow);
  $('mic').textContent = e?.mic ? 'Allowed.' : 'Chrome asks once whether the extension may use it. Choose Allow.'; $('allow').hidden = !!e?.mic;
  $('engine').textContent = e?.status === 'READY' && m ? `Ready for transcription: ${m.label}. Its own test took ${((e.testMs ?? 0) / 1000).toFixed(1)} seconds.${(e.testMs ?? 0) > TOO_SLOW_MS ? tooSlow(e) : ''}`
    : e?.status === 'DOWNLOADING' ? `Downloading speech engine: ${e.percent}%. You can use other tabs, but keep this one open.` : e?.status === 'PREPARING' ? 'Preparing speech engine. This can take a minute.' : e?.status === 'FAILED' ? `Download failed. ${e.error ?? ''}` : `Not on this computer yet. The download is about ${model(pick.value)?.megabytes ?? '-'} MB, once.`;
  bar.hidden = e?.status !== 'DOWNLOADING' && e?.status !== 'PREPARING'; bar.value = e?.status === 'PREPARING' ? 100 : e?.percent ?? 0;
  button.disabled = busy || !pick.value; button.textContent = e?.status === 'FAILED' ? 'Retry download' : e?.status === 'READY' && e.model === pick.value ? 'Test it again' : 'Download';
}
$('allow').onclick = async () => {
  try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach(t => t.stop()); await save({ mic: true }); await show(); }
  catch (e) { $('mic').textContent = (e as Error).name === 'NotAllowedError' ? 'Chrome refused. Click the icon at the left of the address bar, set Microphone to Allow, and reload this page.' : 'No microphone was found.'; }
};
button.onclick = () => {
  if (busy) return; busy = true;
  const id = pick.value, w = new Worker(chrome.runtime.getURL('asr.js'), { type: 'module' });
  let said = -1;
  const over = async (p: Partial<EngineSetup>) => { busy = false; w.terminate(); await save(p); await show(); };
  void navigator.storage?.persist?.();
  void save({ status: 'DOWNLOADING', model: id, percent: 0, error: null }).then(show);
  w.onmessage = e => {
    const m = e.data;
    if (m.type === 'PROGRESS') { const percent = Math.min(99, Math.floor((m.loaded / m.total) * 100)); if (percent !== said) { said = percent; void save({ status: 'DOWNLOADING', percent }).then(show); } }
    if (m.type === 'PREPARING') void save({ status: 'PREPARING', percent: 100 }).then(show);
    if (m.type === 'READY') void get<EngineSetup>('engine').then(o => over({ status: 'READY', testMs: m.testMs, error: null, slow: [...(o?.slow ?? []).filter(x => x !== id), ...(m.testMs > TOO_SLOW_MS ? [id] : [])] }));
    if (m.type === 'FAILED') void over({ status: 'FAILED', error: /fetch|network|load failed/i.test(m.message) ? 'There was no connection to the download. Nothing is lost: Retry goes on with the parts that are here.' : m.message });
  };
  w.onerror = () => void over({ status: 'FAILED', error: 'The speech engine could not be started on this computer.' });
  w.postMessage({ type: 'LOAD', model: id, base: chrome.runtime.getURL(''), onlyCached: false });
};
void (async () => {
  computer = await look();
  const old = await get<EngineSetup>('engine'), best = recommend(computer, old?.slow);
  $('computer').textContent = best ? `This computer can do it. ${computer.webgpu ? `Graphics chip: ${computer.adapter ?? 'yes'}.` : 'Chrome cannot use a graphics chip here.'} ${computer.cores} processor cores${computer.memory ? `, ${computer.memory} GB memory or more` : ''}.`
    : 'Device compatibility issue: this computer is too weak for speech recognition. The Meeting Assistant uses Google Meet\'s captions here.';
  const list = MODELS.filter(m => m.device === 'wasm' || (computer.webgpu && (m.id === 'apex' || (m.id === 'turbo') !== computer.f16)));
  if (best) { pick.append(...list.map(m => Object.assign(document.createElement('option'), { value: m.id, textContent: m.label }))); pick.value = old?.model && list.some(m => m.id === old.model) ? old.model : best.id; pick.hidden = $('modelLabel').hidden = false; }
  pick.onchange = () => { advice(); void show(); };
  const p = await navigator.permissions.query({ name: 'microphone' as PermissionName }).catch(() => null);
  await save({ mic: p?.state === 'granted', ...(!best ? { status: 'UNSUITABLE' } : old?.status === 'DOWNLOADING' || old?.status === 'PREPARING' ? { status: 'FAILED', error: 'It was interrupted.' } : {}) });
  advice(); await show();
})();
