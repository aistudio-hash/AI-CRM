import React, { useState } from 'react';
import { Check, MessageCircle, Pointer } from 'lucide-react';
import { ICON } from './ProposalSolutions';
import { mix, type Dress } from './proposalPalette';
import { Reveal, deepWash } from './ProposalMotion';
import { punch } from './proposalHooks';
import { fixFor } from './proposalStory';
import type { Problem } from './proposalStory';

const FLIP_STYLE = `
.ppq{display:grid;width:100%;height:100%;perspective:1000px;text-align:left;-webkit-tap-highlight-color:transparent}
.ppq>span{display:grid;transform-style:preserve-3d}
.ppq>span>span{grid-area:1/1;position:relative;overflow:hidden;display:flex;flex-direction:column;border-radius:18px;backface-visibility:hidden;-webkit-backface-visibility:hidden;box-shadow:inset 0 0 0 1px var(--edge),0 16px 30px -18px rgba(8,12,28,.6)}
.ppq .ppq-back{transform:rotateY(180deg);visibility:hidden}
/* a fine second frame, like the lid of a jewel box */
.ppq-front::before{content:'';position:absolute;inset:5px;border-radius:13px;border:1px solid var(--edge);pointer-events:none}
.ppq .ppq-front{visibility:visible}
.ppq[aria-pressed=true]>span{transform:rotateY(180deg)}
.ppq[aria-pressed=true] .ppq-back{visibility:visible}
.ppq[aria-pressed=true] .ppq-front{visibility:hidden}
.ppq-glow{position:absolute;width:9rem;height:9rem;right:-3rem;top:-3.5rem;border-radius:999px;filter:blur(26px);opacity:.45;pointer-events:none}
.ppq-spark{position:absolute;right:1.9rem;top:1.2rem;font-size:14px;opacity:0;pointer-events:none}
@media (prefers-reduced-motion:no-preference){
.ppq>span{transition:transform .7s cubic-bezier(.34,1.45,.5,1)}
.ppq>span>span{transition:visibility 0s .22s}
.ppq:active{transform:scale(.97)}.ppq{transition:transform .18s ease}
@media (hover:hover){.ppq:hover>span>span{box-shadow:0 22px 36px -18px rgba(0,0,0,.6)}}
/* the first card half-turns once, to show that the cards turn */
.ppq-peek[aria-pressed=false]>span{animation:ppq-peek 1.5s 1.6s cubic-bezier(.4,0,.2,1) 2}
@keyframes ppq-peek{0%,100%{transform:none}35%{transform:rotateY(22deg)}60%{transform:rotateY(-7deg)}80%{transform:rotateY(3deg)}}
.ppq-front::after{content:'';position:absolute;inset:0;background:linear-gradient(105deg,transparent 35%,var(--shine) 50%,transparent 65%);transform:translateX(-120%);animation:ppq-shine 4.5s ease-in-out infinite;animation-delay:var(--d,0s);pointer-events:none}
@keyframes ppq-shine{0%{transform:translateX(-120%)}30%,100%{transform:translateX(120%)}}
.ppq-pill{animation:ppq-ring 1.8s ease-out infinite;animation-delay:var(--d,0s)}
@keyframes ppq-ring{0%{box-shadow:0 0 0 0 var(--edge)}70%,100%{box-shadow:0 0 0 9px transparent}}
.ppq-poke{display:inline-block;animation:ppq-poke 1.4s ease-in-out infinite}
@keyframes ppq-poke{0%,60%,100%{transform:none}70%{transform:translateY(-3px) rotate(-14deg)}80%{transform:translateY(0) scale(.82)}90%{transform:translateY(-1px)}}
/* the answer arrives piece by piece once the card has turned */
.ppq[aria-pressed=true] .ppq-in{animation:ppq-rise .45s calc(.22s + var(--i)*.09s) cubic-bezier(.2,.8,.2,1) both}
@keyframes ppq-rise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
.ppq[aria-pressed=true] .ppq-pop{animation:ppq-pop .6s .3s cubic-bezier(.34,1.7,.5,1) both}
@keyframes ppq-pop{from{transform:scale(0) rotate(-50deg)}to{transform:none}}
.ppq[aria-pressed=true] .ppq-spark{animation:ppq-burst .9s calc(.35s + var(--i)*.06s) ease-out both}
@keyframes ppq-burst{0%{opacity:0;transform:none}30%{opacity:1}100%{opacity:0;transform:translate(var(--x),var(--y)) scale(1.4) rotate(90deg)}}
}
`;

/** Where the sparks of a turned card fly. */
const SPARKS = [['-70px', '-18px'], ['-46px', '30px'], ['14px', '-26px'], ['18px', '28px'], ['-10px', '46px']];

/** The nudge to tap, a different one on each card. */
const NUDGES = ['Tap to see the solution', 'Tap me, I have a cure', 'Tap before a rival does', 'Tap and watch it vanish'];

/** The business's problems: a card each, which turns over to the Amuwa service that solves it. */
export const ProblemCards: React.FC<{ problems: Problem[]; theme: Dress; services: string[]; trade: string; ba: string; display: React.CSSProperties; face: React.CSSProperties; highlight: string }> = ({ problems, theme: t, services, trade, ba, display, face, highlight }) => {
  const [turned, setTurned] = useState<string[]>([]);
  const used = new Set<string>();
  // light (ivory) cards carry dark words and a button in the brand colour; deep cards carry white words and a gold button
  const front: React.CSSProperties = t.ivory
    ? { backgroundColor: t.surface, backgroundImage: `linear-gradient(140deg, ${t.surface} 35%, ${t.tints[0]})`, color: t.text }
    : { ...face, backgroundImage: deepWash(t), backgroundSize: 'auto', color: '#FFFFFF' };
  const pill: React.CSSProperties = t.ivory
    ? { backgroundImage: `linear-gradient(120deg, ${t.btn[0]}, ${t.btn[1]})`, color: '#FFFFFF' }
    : { backgroundImage: `linear-gradient(120deg, ${mix(t.accent, '#FFFFFF', 0.62)}, ${mix(t.accent, '#FFFFFF', 0.12)} 55%, ${mix(t.accent, '#FFFFFF', 0.5)})`, color: t.deep[0] };
  const back = { backgroundColor: t.surface, color: t.text, border: `2px solid ${t.accent}` };
  return (
    <>
      <style>{FLIP_STYLE}</style>
      <ul className={`grid gap-2 sm:grid-cols-2 sm:gap-3 ${problems.length === 3 ? 'lg:grid-cols-3' : problems.length > 3 ? 'lg:grid-cols-4' : ''}`} data-testid="problems">
        {problems.map((p, i) => {
          const [setup, joke] = punch(p.line); const fix = fixFor(p, services, trade, used); const on = turned.includes(p.line);
          const I = fix ? ICON[fix.family] : MessageCircle;
          return (
            <Reveal tag="li" fx="flip" delay={i * 90} key={p.line} className="flex">
              <button type="button" className={`ppq${i === 0 ? ' ppq-peek' : ''}`} aria-pressed={on} onClick={() => setTurned(x => (on ? x.filter(y => y !== p.line) : [...x, p.line]))} style={{ ['--d' as string]: `${i * 0.5}s`, ['--edge' as string]: `${t.accent}${t.ivory ? 'cc' : '8c'}`, ['--shine' as string]: t.ivory ? `${t.accent}30` : 'rgba(255,232,180,.22)' }}>
                <span>
                  <span className="ppq-front px-3.5 py-2 sm:p-4" style={front}>
                    <i aria-hidden="true" className="ppq-glow" style={{ background: t.ivory ? t.glow : t.deep[2] }} />
                    <span className="pp-display text-[17px] leading-[1.25] sm:text-[20px]" style={display} title={p.detail} data-testid="hook">{setup}{joke && <> <span className="pp-pt inline-block" style={{ ...display, color: t.ivory ? t.primary : highlight, transitionDelay: `${i * 90 + 500}ms` }}>{joke}</span></>}</span>
                    {p.found && <span className="mt-1 text-[13px] leading-snug opacity-85">{p.found}</span>}
                    <span className="mt-auto pt-1">
                      <span className="ppq-pill inline-flex items-center gap-1.5 rounded-full px-3 py-0.5 text-[12.5px] font-bold" style={pill}>{NUDGES[i % NUDGES.length]}<span className="ppq-poke leading-none" aria-hidden="true"><Pointer className="h-3.5 w-3.5" /></span></span>
                    </span>
                  </span>
                  <span className="ppq-back px-3.5 py-1.5 sm:p-4" style={back}>
                    {SPARKS.map(([x, y], k) => <i key={k} aria-hidden="true" className="ppq-spark not-italic" style={{ color: t.accent, ['--x' as string]: x, ['--y' as string]: y, ['--i' as string]: k }}>✦</i>)}
                    <span className="flex items-start justify-between gap-3">
                      <span className="ppq-in text-[13px] font-semibold" style={{ color: t.muted, ['--i' as string]: 0 }}>{fix ? 'Problem, meet your fix' : 'We are on it'}</span>
                      <span className="ppq-pop inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white" style={{ background: t.primary }} aria-hidden="true"><I className="h-4 w-4" /></span>
                    </span>
                    <span className="ppq-in pp-display -mt-2.5 pr-10 text-[19px] leading-snug sm:text-[21px]" style={{ ...display, color: t.primary, ['--i' as string]: 1 }}>{fix ? fix.service : `${ba} will suggest the right fix`}</span>
                    {fix?.gain && <span className="ppq-in mt-0.5 inline-flex items-center gap-1.5 text-[13px] font-medium leading-snug" style={{ ['--i' as string]: 2 }}><Check className="h-4 w-4 shrink-0" style={{ color: t.primary }} aria-hidden="true" />{fix.gain}</span>}
                    <span className="ppq-in mt-auto pt-0.5 text-xs" style={{ color: t.muted, ['--i' as string]: 3 }}>↺ Tap to flip back</span>
                  </span>
                </span>
              </button>
            </Reveal>);
        })}
      </ul>
    </>
  );
};
