import React from 'react';
import type { Dress } from './proposalPalette';

/**
 * The hero of seven trades (cafe, education, jewellery, retail, restaurant, fitness, salon): a picture of the client's own world instead of the painted
 * scene of the other industries. Every picture is original (path-traced or drawn for this page; the sources are in docs/assets/proposal-themes),
 * 25:6, with the objects on the right and the left kept free for the name. What moves is cut out of the same picture and laid back over its own
 * shadow, so at rest (reduced motion, no animation) the layers are simply the finished picture. Only transform and opacity move.
 * Positions are percentages of the picture: [left, top, width, height] of a cut-out.
 */
type Box = [number, number, number, number];
interface Layer { file: string; box: Box; move: string; delay?: number; /** where it turns */ at?: string }
interface Look { light?: boolean; /** the wash under the text */ wash: string; layers?: Layer[]; /** small cut-outs that drift: file, x, y, size (% of the height), seconds */ drift?: [string, number, number, number, number][];
  steam?: [number, number]; glints?: [number, number, number][]; sweep?: string }

const BACKDROPS: Record<string, Look> = {
  cafe: { wash: '#141110', steam: [75, 38], drift: [['bean0', 56, 62, 11, 13], ['bean1', 63, 12, 9, 17], ['bean2', 88, 70, 15, 15], ['bean0', 46, 24, 7, 19]] },
  restaurant: { wash: '#141311', steam: [81.7, 40], drift: [['leaf0', 60, 22, 15, 15], ['leaf1', 69, 62, 12, 18], ['leaf0', 93, 40, 18, 14], ['leaf1', 50, 70, 8, 20]] },
  jewellery: { light: true, wash: '#F6ECE3', sweep: 'rgba(255,226,178,.75)', glints: [[81, 44, 0], [69.7, 28, 0.9], [92.6, 88, 1.7], [62, 69, 2.3], [71, 45, 1.2], [79.4, 40, 2.9], [71.4, 33, 3.4]] },
  fitness: { wash: '#0B0D0E', sweep: 'rgba(120,232,255,.34)', layers: [
    { file: 'fitness-kettle', box: [61.67, 23.96, 10.5, 53.65], move: 'rock', delay: 0, at: '50% 20%' },
    { file: 'fitness-bell', box: [71.83, 4.51, 17.88, 58.85], move: 'rock', delay: -3.2, at: '50% 50%' }
  ] },
  salon: { wash: '#171415', sweep: 'rgba(255,214,180,.3)', glints: [[62.2, 41.5, 0.6], [81.3, 24.5, 1.9], [97, 14, 3.1]], layers: [
    { file: 'salon-sa', box: [60.33, 52.78, 20.79, 22.22], move: 'snip', delay: 0, at: '48.9% 55.0%' },
    { file: 'salon-sb', box: [61.71, 40.1, 17.0, 59.9], move: 'snip pp-bd-snipb', delay: 0, at: '51.7% 41.6%' },
    { file: 'salon-dryer', box: [78.58, 1.91, 21.42, 76.56], move: 'rock', delay: -2, at: '50% 50%' }
  ] },
  retail: { light: true, wash: '#BBD9EA', layers: [
    { file: 'retail-shop', box: [70.92, 2.43, 25.71, 84.38], move: 'shop', delay: 0, at: '50% 100%' },
    { file: 'retail-red', box: [74.46, 41.84, 8.42, 53.3], move: 'bag', delay: 0.75, at: '50% 100%' },
    { file: 'retail-blue', box: [68.88, 57.47, 6.42, 39.58], move: 'bag', delay: 0.95, at: '50% 100%' },
    { file: 'retail-yellow', box: [83.71, 53.99, 7.38, 42.36], move: 'bag', delay: 1.15, at: '50% 100%' }
  ] },
  education: { wash: '#0C3A2F', layers: ([
    ['stars', [34.54, 42.36, 39.0, 52.95]], ['sums', [44.75, 13.37, 9.75, 9.03]], ['ruler', [55.38, 12.5, 7.08, 29.34]],
    ['pencil', [54.12, 55.38, 9.58, 22.74]], ['cap', [63.54, 12.33, 10.38, 31.08]], ['book', [62.12, 60.59, 13.25, 35.07]],
    ['bulb', [75.12, 6.08, 6.88, 36.28]], ['flask', [77.21, 57.29, 6.46, 35.94]], ['globe', [82.25, 26.56, 9.12, 52.08]],
    ['pack', [92.08, 7.81, 7.92, 38.72]], ['atom', [91.29, 59.38, 8.42, 31.94]]
  ] as [string, Box][]).map(([k, box], i) => ({ file: `education-${k}`, box, move: 'chalk', delay: 0.3 + i * 0.28 })) }
};
export const backdropOf = (t: { preset: string }): Look | undefined => (Object.prototype.hasOwnProperty.call(BACKDROPS, t.preset) ? BACKDROPS[t.preset] : undefined);

const src = (file: string) => `/proposal-themes/${file}.webp`;
const place = ([l, t, w, h]: Box): React.CSSProperties => ({ left: `${l}%`, top: `${t}%`, width: `${w}%`, height: `${h}%` });

export const Backdrop: React.FC<{ theme: Dress }> = ({ theme }) => {
  const b = backdropOf(theme);
  if (!b) return null;
  return (
    <div aria-hidden="true" className="pp-bd pointer-events-none absolute inset-0 overflow-hidden" data-testid="pp-backdrop" data-trade={theme.preset}>
      <div className="pp-bd-in">
        <img src={src(theme.preset)} alt="" className="absolute inset-0 h-full w-full max-w-none" />
        {b.layers?.map(l => <img key={l.file} src={src(l.file)} alt="" className={`pp-bd-l pp-bd-${l.move}`} style={{ ...place(l.box), transformOrigin: l.at, ['--pp-at' as string]: `${l.delay ?? 0}s` }} />)}
        {b.drift?.map(([f, x, y, s, sec], i) => <img key={i} src={src(f)} alt="" className="pp-bd-drift" style={{ left: `${x}%`, top: `${y}%`, height: `${s}%`, animationDuration: `${sec}s`, animationDelay: `${-i * 4.3}s` }} />)}
        {b.steam && [0, 1, 2].map(i => <img key={i} src={src('steam')} alt="" className="pp-bd-steam" style={{ left: `${b.steam![0] + (i - 1) * 1.1}%`, top: `${b.steam![1]}%`, animationDelay: `${-i * 2.7}s` }} />)}
        {b.glints?.map(([x, y, d], i) => <svg key={i} viewBox="-10 -10 20 20" className="pp-bd-glint" style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${d}s` }}><path d="M0-10Q.6-.6 10 0 .6.6 0 10-.6.6-10 0-.6-.6 0-10Z" fill="#fff" /></svg>)}
      </div>
      {b.sweep && <i className="pp-bd-sweep" style={{ backgroundImage: `linear-gradient(105deg,transparent 40%,${b.sweep} 50%,transparent 60%)` }} />}
      <div className="pp-bd-wash absolute inset-0" style={{ ['--pp-wash' as string]: b.wash }} />
    </div>
  );
};
