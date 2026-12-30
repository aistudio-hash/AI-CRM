import React, { useState } from 'react';
import type { Dress } from './proposalPalette';
import { Reveal, deepWash } from './ProposalMotion';
import { punch } from './proposalHooks';
import { fixFor } from './proposalStory';
import type { Problem } from './proposalStory';

const FLIP_STYLE = `
.ppq{display:grid;width:100%;height:100%;perspective:900px;text-align:left}
.ppq>span{display:grid;transform-style:preserve-3d}
.ppq>span>span{grid-area:1/1;display:flex;flex-direction:column;backface-visibility:hidden;-webkit-backface-visibility:hidden}
.ppq .ppq-back{transform:rotateY(180deg);visibility:hidden}
.ppq .ppq-front{visibility:visible}
.ppq[aria-pressed=true]>span{transform:rotateY(180deg)}
.ppq[aria-pressed=true] .ppq-back{visibility:visible}
.ppq[aria-pressed=true] .ppq-front{visibility:hidden}
@media (prefers-reduced-motion:no-preference){
.ppq>span{transition:transform .55s cubic-bezier(.2,.8,.2,1)}
.ppq>span>span{transition:visibility 0s .2s}
.ppq-poke{display:inline-block;animation:ppq-poke 1.4s ease-in-out infinite}
@keyframes ppq-poke{0%,60%,100%{transform:none}70%{transform:translateY(-5px) rotate(-12deg)}80%{transform:translateY(0) scale(.85)}90%{transform:translateY(-2px)}}
}
`;

/** The nudge to tap, a different one on each card. */
const NUDGES = ['Psst… tap for the fix', 'Tap me, I have a cure', 'Flip me before a rival does', 'Tap and watch it vanish'];

/** The business's problems: a card each, which turns over to the Amuwa service that solves it. */
export const ProblemCards: React.FC<{ problems: Problem[]; theme: Dress; services: string[]; trade: string; ba: string; display: React.CSSProperties; face: React.CSSProperties; highlight: string }> = ({ problems, theme: t, services, trade, ba, display, face, highlight }) => {
  const [turned, setTurned] = useState<string[]>([]);
  const used = new Set<string>();
  const back = { backgroundColor: t.surface, borderColor: t.primary, color: t.text };
  return (
    <>
      <style>{FLIP_STYLE}</style>
      <ul className={`grid gap-2 sm:grid-cols-2 sm:gap-3 ${problems.length === 3 ? 'lg:grid-cols-3' : problems.length > 3 ? 'lg:grid-cols-4' : ''}`} data-testid="problems">
        {problems.map((p, i) => {
          const [setup, joke] = punch(p.line); const fix = fixFor(p, services, trade, used); const on = turned.includes(p.line);
          return (
            <Reveal tag="li" fx="flip" delay={i * 90} key={p.line} className="flex">
              <button type="button" className="ppq" aria-pressed={on} onClick={() => setTurned(x => (on ? x.filter(y => y !== p.line) : [...x, p.line]))}>
                <span>
                  <span className="ppq-front pp-card rounded-[14px] px-3.5 py-2 text-white sm:p-4" style={face}>
                    <span className="pp-display text-[17px] leading-[1.25] sm:text-[20px]" style={display} title={p.detail} data-testid="hook">{setup}{joke && <> <span className="pp-pt inline-block" style={{ ...display, color: highlight, transitionDelay: `${i * 90 + 500}ms` }}>{joke}</span></>}</span>
                    {p.found && <span className="mt-0.5 text-[13px] leading-snug opacity-85">{p.found}</span>}
                    <span className="mt-auto flex items-center justify-between gap-2 pt-1 text-[13px] font-semibold">{NUDGES[i % NUDGES.length]}<span className="ppq-poke text-[15px] leading-none" aria-hidden="true">👆</span></span>
                  </span>
                  <span className="ppq-back pp-card rounded-[14px] border-2 px-3.5 py-2 sm:p-4" style={back}>
                    <span className="text-[13px] font-semibold" style={{ color: t.muted }}>{fix ? 'Problem, meet your fix ✨' : 'We are on it 🤝'}</span>
                    <span className="pp-display mt-1 text-[18px] leading-snug sm:text-[20px]" style={{ ...display, color: t.primary }}>{fix ? fix.service : `${ba} will suggest the right fix`}</span>
                    {fix?.gain && <span className="mt-1 text-[13px] leading-snug" style={{ color: t.text }}>{fix.gain}</span>}
                    <span className="mt-auto pt-1 text-xs" style={{ color: t.muted }}>Tap to flip back</span>
                  </span>
                </span>
              </button>
            </Reveal>);
        })}
      </ul>
    </>
  );
};
