import React from 'react';
import type { Dress } from './proposalPalette';

/**
 * The industry's emblem in the hero: one line drawing of something from the client's own trade. It draws itself as the page opens, then one
 * part of it keeps moving (steam rises, wheels turn, the stone glints). Inline SVG: nothing to load, and a still, finished drawing when the
 * visitor asked for less motion. `L` lines draw themselves; `A` is the accent; the pp-em-* classes (ProposalMotion.tsx STYLE) move the live part.
 */
const L: React.FC<{ d: string; at?: number; a?: boolean; w?: number; className?: string }> = ({ d, at = 0, a, w = 1.6, className = '' }) => (
  <path d={d} pathLength={1} className={`pp-em-l ${className}`} style={{ animationDelay: `${300 + at * 130}ms` }} stroke={a ? 'var(--pp-light)' : 'currentColor'} strokeWidth={w} />
);
const G: React.FC<{ m: string; at?: string; delay?: number; children: React.ReactNode }> = ({ m, at, delay = 0, children }) => (
  <g className={`pp-em-${m}`} style={{ transformOrigin: at, animationDelay: delay ? `${delay}ms` : undefined }}>{children}</g>
);
const Glint: React.FC<{ x: number; y: number; s?: number; delay?: number }> = ({ x, y, s = 9, delay = 0 }) => (
  <G m="glint" at={`${x}px ${y}px`} delay={delay}><path d={`M${x} ${y - s}Q${x} ${y} ${x + s} ${y}Q${x} ${y} ${x} ${y + s}Q${x} ${y} ${x - s} ${y}Q${x} ${y} ${x} ${y - s}Z`} fill="var(--pp-light)" /></G>
);
/** A gear's outline: `n` teeth between the two radii. */
const gear = (x: number, y: number, outer: number, inner: number, n: number) => 'M' + Array.from({ length: n }, (_, i) =>
  ([[-0.3, inner], [-0.17, outer], [0.17, outer], [0.3, inner]] as const).map(([o, r]) => {
    const a = ((i + o) / n) * Math.PI * 2;
    return `${(x + r * Math.cos(a)).toFixed(1)} ${(y + r * Math.sin(a)).toFixed(1)}`;
  }).join('L')).join('L') + 'Z';
const circle = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0`;

const ART: Record<string, React.ReactNode> = {
  // a solitaire ring
  jewellery: <><L d={circle(80, 104, 38)} /><L d={circle(80, 104, 32)} at={1} w={1} /><L d="M58 40L68 26H92L102 40L80 68Z" at={2} a /><L d="M58 40H102M68 26L74 40L80 26L86 40L92 26M74 40L80 68L86 40" at={3} a w={1.1} /><L d="M70 58L66 70M90 58L94 70" at={4} /><Glint x={104} y={26} /><Glint x={54} y={54} s={6} delay={1300} /></>,
  // a dress form and its tape
  fashion: <><L d="M66 30C66 42 52 44 52 56C52 72 64 78 64 90C64 104 56 110 56 122H104C104 110 96 104 96 90C96 78 108 72 108 56C108 44 94 42 94 30Z" /><L d="M66 30Q80 38 94 30M80 36V122" at={1} w={1} /><L d="M64 90Q80 96 96 90" at={2} w={1} /><L d="M80 122V144M62 146H98" at={2} /><G m="sway" at="80px 40px"><L d="M60 44C54 70 74 74 72 98S104 104 110 132" at={3} a w={2} /></G><Glint x={106} y={34} /></>,
  // a cloche with steam
  restaurant: <><L d="M30 108A50 50 0 0 1 130 108Z" /><L d="M22 116H138Q134 126 122 126H38Q26 126 22 116Z" at={1} /><L d={circle(80, 53, 5)} at={2} /><L d="M46 98A38 38 0 0 1 68 72" at={3} a /><G m="rise"><L d="M62 40q-7 -8 0 -16t0 -14" at={4} a /></G><G m="rise" delay={700}><L d="M80 38q-7 -8 0 -16t0 -16" at={4} a /></G><G m="rise" delay={1400}><L d="M98 40q-7 -8 0 -16t0 -14" at={4} a /></G></>,
  // a cupcake with a cherry
  bakery: <><L d="M48 88H112L104 134H56Z" /><L d="M62 88L67 134M80 88V134M98 88L93 134" at={1} w={1} /><L d="M44 88C34 74 50 66 54 66C52 52 68 48 72 50C76 38 90 40 92 50C104 48 110 58 106 66C122 68 124 82 116 88Z" at={2} /><G m="sway" at="82px 42px"><L d={circle(82, 32, 7)} at={3} a /><L d="M83 25Q88 14 98 14" at={4} a /></G><Glint x={118} y={44} /><Glint x={42} y={54} s={6} delay={1200} /></>,
  // a lotus on water
  salon: <><L d="M80 40C98 60 98 90 80 108C62 90 62 60 80 40Z" at={1} a /><L d="M62 62C44 64 40 84 44 94C52 106 68 110 80 108M98 62C116 64 120 84 116 94C108 106 92 110 80 108" at={2} /><L d="M44 84C28 88 24 98 24 102C38 116 62 114 80 108M116 84C132 88 136 98 136 102C122 116 98 114 80 108" at={3} /><G m="ripple"><L d="M44 128Q80 120 116 128" at={4} a w={1.2} /></G><G m="ripple" delay={900}><L d="M58 138Q80 132 102 138" at={4} a w={1.2} /></G><Glint x={108} y={44} /></>,
  // an elevation: tower, setback, trees
  realestate: <><L d="M20 134H140" /><L d="M58 134V34L90 22V134" at={1} /><L d="M90 60H120V134M34 134V84H58" at={2} /><L d="M66 48H82M66 62H82M66 76H82M66 90H82M66 104H82M66 118H82" at={3} w={1.1} /><G m="lamp"><L d="M98 74H112M98 90H112" at={4} a w={2} /></G><G m="lamp" delay={900}><L d="M98 106H112M40 98H52M40 112H52" at={4} a w={2} /></G><Glint x={90} y={20} s={8} delay={600} /></>,
  // a heart and its beat
  healthcare: <><G m="beat" at="80px 84px"><L d="M80 128C34 98 30 70 42 54C54 40 74 46 80 62C86 46 106 40 118 54C130 70 126 98 80 128Z" /></G><L d="M22 88H56L64 72L74 106L86 64L94 88H138" at={2} a w={2.2} className="pp-em-run" /><L d="M118 24V40M110 32H126" at={3} /></>,
  // an open book and an orbit of ideas
  education: <><L d="M80 122C66 110 44 108 26 112V62C44 58 66 60 80 72C94 60 116 58 134 62V112C116 108 94 110 80 122Z" /><L d="M80 72V122" at={1} /><L d="M38 76Q56 74 68 82M38 90Q56 88 68 96M122 76Q104 74 92 82M122 90Q104 88 92 96" at={2} w={1.1} /><G m="turn" at="80px 38px"><L d={circle(80, 38, 20)} at={3} w={1} /><circle cx="100" cy="38" r="3.6" fill="var(--pp-light)" /></G><L d="M80 28L83 35L90 38L83 41L80 48L77 41L70 38L77 35Z" at={4} a /></>,
  // a chip with signals leaving it
  technology: <><L d="M54 54H106V106H54Z" /><L d="M66 66H94V94H66Z" at={1} a /><L d="M66 54V36M80 54V28M94 54V36M66 106V124M80 106V132M94 106V124M54 66H36M54 80H28M54 94H36M106 66H124M106 80H132M106 94H124" at={2} /><G m="turn" at="80px 80px"><path d={circle(80, 80, 60)} stroke="currentColor" strokeOpacity=".3" strokeWidth="1" strokeDasharray="3 7" /><circle cx="140" cy="80" r="3.4" fill="var(--pp-light)" /></G><G m="lamp"><circle cx="80" cy="80" r="5" fill="var(--pp-light)" /></G></>,
  // two gears in mesh
  manufacturing: <><G m="turn" at="64px 90px"><L d={gear(64, 90, 37, 29, 12)} /><L d={circle(64, 90, 12)} at={1} /></G><G m="turnback" at="113px 46px"><L d={gear(113, 46, 25, 18, 8)} at={2} a /><L d={circle(113, 46, 7)} at={3} a /></G></>,
  // a shopping bag and its tag
  retail: <><L d="M40 60H120L126 136H34Z" /><L d="M60 74V50A20 20 0 0 1 100 50V74" at={1} /><G m="sway" at="100px 74px"><L d="M100 74L112 88L106 112H86L92 88Z" at={2} a /><L d={circle(100, 86, 2.5)} at={3} a /></G><L d="M42 122H88" at={3} w={1.1} /><Glint x={46} y={40} /><Glint x={130} y={52} s={6} delay={1100} /></>,
  // a kettlebell and a pulse of effort
  fitness: <><G m="lift"><L d="M58 66C52 40 60 28 80 28S108 40 102 66" /><L d="M66 64C62 46 68 38 80 38S98 46 94 64" at={1} w={1.1} /><L d="M58 66C38 78 38 112 56 126H104C122 112 122 78 102 66Q80 58 58 66Z" at={2} /><L d="M66 96H94M72 86V106M88 86V106" at={3} a w={2.4} /></G><L d="M40 138H120" at={4} w={1.1} /><G m="ripple"><L d="M54 146H106" at={4} a w={1.2} /></G></>,
  // a car in profile, wheels turning
  automobile: <><L d="M18 104C16 92 22 86 38 82L56 62C60 58 66 56 74 56H96C104 56 110 58 116 64L130 80C142 82 146 90 144 104H132M100 104H62M30 104H18" /><L d="M52 80L62 66H78V80ZM86 80V66H100L112 80Z" at={1} w={1.2} /><G m="turn" at="46px 106px"><L d={circle(46, 106, 14)} at={2} a /><L d="M46 97V115M37 106H55" at={3} a w={1.1} /></G><G m="turn" at="116px 106px"><L d={circle(116, 106, 14)} at={2} a /><L d="M116 97V115M107 106H125" at={3} a w={1.1} /></G><L d="M12 122H148" at={4} w={1} /><G m="speed"><path d="M4 74H26M0 88H14M10 60H36" stroke="var(--pp-light)" strokeWidth="1.6" /></G></>,
  // an arched court with a palm
  hospitality: <><L d="M34 136V74A46 46 0 0 1 126 74V136" /><L d="M46 136V76A34 34 0 0 1 114 76V136M24 136H136" at={1} w={1.1} /><L d="M80 136C78 116 80 100 82 88" at={2} /><G m="sway" at="82px 88px"><L d="M82 88C70 74 58 78 54 86M82 88C74 68 62 64 56 68M82 88C84 66 78 58 72 54M82 88C92 70 100 66 108 70M82 88C94 76 106 80 110 88" at={3} a w={1.9} /></G><Glint x={122} y={34} /></>,
  // a compass
  general: <><L d={circle(80, 82, 50)} /><L d={circle(80, 82, 42)} at={1} w={1} /><L d="M80 26V38M80 126V138M24 82H36M124 82H136" at={2} /><G m="seek" at="80px 82px"><L d="M80 50L90 82L80 114L70 82Z" at={3} a /><L d="M70 82H90" at={4} a w={1.1} /></G><Glint x={122} y={40} /></>
};

export const Emblem: React.FC<{ theme: Dress; className?: string }> = ({ theme: t, className = '' }) => (
  <svg viewBox="0 0 160 160" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-testid="pp-emblem" className={`overflow-visible ${className}`}>{ART[t.preset] ?? ART.general}</svg>
);
