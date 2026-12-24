/**
 * The material behind each industry's scene, painted by the graphics card: molten gold, silk, city glass, holographic film, brushed steel...
 * One small WebGL surface is shared by every scene on the page; each scene copies its picture onto its own canvas and draws its particles
 * over it (proposalFx.ts). No library. Where WebGL is missing, lost or still compiling, paint() says no and the scene uses its drawn set pieces.
 *
 * Every material is a function paint(u, p, t): u is 0..1 across the picture (y up), p is centred and keeps its proportions, t is seconds.
 * A, B, C are the deep palette (dark, middle, bright), G the light, P the pointer (0..1): the light follows it.
 */
const HEAD = `
precision highp float;
uniform vec2 R,P;uniform float T;uniform vec3 A,B,C,G;
float h1(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y);}
float fb(vec2 p){float v=0.,a=.5;for(int i=0;i<4;i++){v+=a*ns(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=.5;}return v;}
vec2 rt(vec2 p,float a){float c=cos(a),s=sin(a);return vec2(c*p.x-s*p.y,s*p.x+c*p.y);}
// cloth or liquid: a field folded into itself, 0..1
float fold(vec2 s,float t){for(int i=1;i<6;i++){float n=float(i);s.x+=.62/n*sin(n*1.25*s.y+t*.33+n*.7);s.y+=.5/n*cos(n*1.15*s.x+t*.27+n*1.3);}return .5+.5*sin(s.x*1.35+s.y*1.1);}
// a beam from a lamp at o, aimed at angle a, half-width w
float beam(vec2 p,vec2 o,float a,float w){vec2 d=rt(p-o,-a);float y=max(-d.y,0.);return smoothstep(w,0.,abs(d.x)/(y+.08))*smoothstep(0.,.12,y)*exp(-y*1.1);}
`;
const TAIL = `
void main(){vec2 f=gl_FragCoord.xy;vec3 c=paint(f/R,(f-.5*R)/sqrt(R.x*R.y),T);float m=max(c.r,max(c.g,c.b));if(m>.92)c=mix(c*(.92/m),vec3(1.),1.-exp(-(m-.92)*.7));c+=(h1(f+fract(T))-.5)*.022;gl_FragColor=vec4(clamp(c,0.,1.),1.);}`;

const PAINT: Record<string, string> = {
  // folds of liquid gold on black, the highlight following the pointer
  jewellery: `vec3 paint(vec2 u,vec2 p,float t){vec2 q=p*2.1+vec2(.6,-.2);float v=fold(q,t),v2=fold(q+vec2(.022,-.03),t);float n=(v-v2)*16.;
vec3 c=mix(A,B,smoothstep(.12,.72,v));c=mix(c,C*.82,smoothstep(.62,.93,v)*.85);
float s=pow(clamp(.5+n*.5+(P.x-.5)*.3,0.,1.),5.);c+=C*s*.55*smoothstep(.25,.8,v);c+=G*pow(v,26.)*.65;
float w=u.x*1.3-u.y*.5-fract(t*.075)*2.6+.5;c+=G*exp(-w*w*46.)*(.08+.5*v*v);return c*(.55+.6*smoothstep(-.7,.7,p.x+p.y*.4));}`,
  // heavy violet cloth on a dark runway, two moving spotlights
  fashion: `vec3 paint(vec2 u,vec2 p,float t){float v=fold(p*vec2(1.5,.75)*1.7+vec2(2.,1.),t*.8);vec3 c=mix(A,B*.9,smoothstep(.1,.95,v));c+=B*pow(v,9.)*.5;
float a=beam(p,vec2(.12,.72),.38*sin(t*.33)+.1,.34),b=beam(p,vec2(.72,.74),-.42+.34*sin(t*.27+2.),.28);
c+=C*a*(.75+.7*v)+G*a*a*.55+C*b*(.7+.7*v)+G*b*b*.5;c+=C*pow(v,14.)*.35*smoothstep(-.5,.7,p.x);float g=exp(-abs(p.y+.3)*9.)*(a+b);return c+C*g*.25;}`,
  // candlelight: slow flame, a room of soft lamps out of focus
  restaurant: `vec3 paint(vec2 u,vec2 p,float t){float f=fb(p*1.7+vec2(fb(p*2.+t*.07)*1.2,-t*.11));vec3 c=mix(A,B*1.15,smoothstep(.15,.7,f+u.x*.25-.05));c=mix(c,C,smoothstep(.42,.85,f+.2*u.x-.05)*.75);
for(int i=0;i<11;i++){float n=float(i);vec2 o=vec2(h1(vec2(n,1.7))*2.1-1.05,h1(vec2(n,7.3))*1.2-.6);o+=vec2(sin(t*.13+n*1.7),cos(t*.11+n*2.3))*.07;o+=(P-.5)*.06*(h1(vec2(n,3.))-.3);
float r=mix(.045,.15,h1(vec2(n,5.1))),d=length(p-o);float k=smoothstep(r,r*.9,d)*(.5+.5*smoothstep(r*.45,r,d));c+=mix(C,G,h1(vec2(n,9.)))*k*(.26+.12*sin(t*.6+n*2.1));}
c+=C*exp(-length(p-vec2(.75,.5))*2.1)*.55;return c;}`,
  // layers of icing, each edge catching the light
  bakery: `vec3 paint(vec2 u,vec2 p,float t){vec3 c=mix(A*1.15,B,smoothstep(-.6,.7,p.x*.8+p.y*.5+.18*sin(t*.2)));c=mix(c,mix(C,G,.35),exp(-length(p-vec2(.75,.3))*1.7)*.9);
for(int i=0;i<6;i++){float n=float(i);float y=.42-n*.145+.3*max(p.x,0.)*(1.-n*.12)+.045*sin(p.x*(3.+n*.55)+t*(.34+n*.05)+n*1.9)+.02*sin(p.x*(8.-n)-t*.5+n);float d=y-p.y;
vec3 k=mix(mix(B,C,n/5.),G,.1+.09*n);float m=smoothstep(0.,.006,d);c=mix(c,k*(.86+.2*exp(-d*16.)),m*(.34+.05*n)*smoothstep(-.95,.5,p.x+.12*n));c-=.05*exp(-abs(d+.012)*60.)*(1.-m);}return c;}`,
  // rose-gold silk, slow and deep
  salon: `vec3 paint(vec2 u,vec2 p,float t){vec2 q=rt(p,.35)*vec2(1.25,2.);float v=fold(q,t*.85),w=fold(q+vec2(.03,.035),t*.85);float n=(v-w)*11.;
vec3 c=mix(A,B,smoothstep(.02,.62,v));c=mix(c,C,smoothstep(.5,1.,v)*.7);c+=G*pow(clamp(.5+n*.5+(P.x-.5)*.25,0.,1.),6.)*.42;c-=A*pow(1.-v,5.)*.5;
float s=u.x+u.y*.35-fract(t*.06)*2.4+.4;return c+G*exp(-s*s*40.)*.16*(.4+v);}`,
  // looking up between glass towers at dusk: lit windows, a reflection climbing the glass
  realestate: `vec3 paint(vec2 u,vec2 p,float t){vec2 o=vec2(.3,.1)+(P-.5)*vec2(.1,.06)+vec2(sin(t*.07),cos(t*.06))*.03;vec2 d=rt(p-o,.32+.03*sin(t*.05));vec2 a=abs(d);
float m=max(a.x,a.y)+1e-3;float z=.34/m;float s=a.x>a.y?d.y/m:d.x/m;float side=a.x>a.y?(d.x>0.?1.:2.):(d.y>0.?3.:4.);
vec3 sky=mix(C,G,.35);vec3 c=mix(B,A,smoothstep(.12,.95,m));float o1=smoothstep(.145,.13,m);
vec2 g=vec2(s*5.,z*5.2+t*.06);vec2 i=floor(g),f=fract(g);float e=min(min(f.x,1.-f.x)*1.4,min(f.y,1.-f.y));float px=.045+.05*z*.4;
float ln=smoothstep(px,0.,e);float lit=step(.8,h1(i+side*17.))*(.55+.45*sin(t*.5+h1(i+side)*40.));float wn=smoothstep(px,px+.12,e);
c+=B*.35*(side<2.5?.7:.25)*wn;c+=mix(C,G,h1(i+3.1))*lit*wn*.6;c+=mix(B*1.6,C,.45)*ln*.5*smoothstep(.1,.5,m);
float w=z-1.9*fract(t*.07+side*.27)*2.2;c+=G*exp(-w*w*5.)*(.26+.4*ln);c+=sky*exp(-m*5.5)*.55;return mix(c,mix(sky,G,smoothstep(.15,0.,length(d-vec2(.05,.06)))*.7)*(.75+.35*smoothstep(-.14,.14,d.y)),o1*.95);}`,
  // light moving through clear water
  healthcare: `vec3 paint(vec2 u,vec2 p,float t){vec3 c=mix(A,B,smoothstep(-.6,.7,p.x*.7+p.y*.6));
for(int i=0;i<7;i++){float n=float(i);float y=-.42+n*.125+.11*sin(p.x*(1.7+n*.22)+t*(.24+n*.03)+n*.9)+.045*sin(p.x*4.1-t*.31+n*2.);float d=p.y-y;float k=smoothstep(0.,.2,d+.2)*exp(-max(d,0.)*13.);
c+=mix(B,C,n/6.)*k*.17;c+=G*exp(-abs(d)*110.)*.13;}
c+=C*exp(-length(p-vec2(.65+.1*sin(t*.13),.38))*2.5)*.42;return c;}`,
  // a folded-paper sky of triangles, light running along its creases
  education: `vec3 paint(vec2 u,vec2 p,float t){vec2 q=p*5.2+vec2(t*.05,-t*.03);vec2 s=vec2(q.x-q.y*.577,q.y*1.155);vec2 i=floor(s),f=fract(s);float up=step(1.,f.x+f.y);vec2 id=i*2.+up;
float w=.5+.5*sin(id.x*.55+id.y*.8-t*.6)*cos(id.y*.37+t*.23);float r=h1(id);float k=clamp(w*.75+r*.35,0.,1.);
vec3 c=mix(A,B,smoothstep(.1,.85,k));c=mix(c,C,smoothstep(.62,1.05,k+.3*u.x-.1)*.7);
float e=min(min(f.x,f.y),abs(1.-f.x-f.y));e=min(e,min(1.-f.x,1.-f.y));c+=C*smoothstep(.045,0.,e)*.28;c+=G*smoothstep(.93,1.,r)*(.25+.25*sin(t*1.4+r*90.));
for(int j=0;j<4;j++){float n=float(j);float y=-.34+n*.23+.13*sin(p.x*(1.6+n*.3)+n*2.1+t*.1);float h=fract(t*(.1+.02*n)+n*.29)*3.2-1.5;float x=h-p.x;float tr=smoothstep(.9,.05,x)*smoothstep(-.01,.05,x);float d=abs(p.y-y);
c+=mix(G,C,n*.22)*tr*(exp(-d*210.)+.22*exp(-d*34.));}return c;}`,
  // a shop window at night: bold colour, two spotlights
  retail: `vec3 paint(vec2 u,vec2 p,float t){vec2 q=p+.28*vec2(sin(p.y*2.6+t*.27),cos(p.x*2.3-t*.22));float a=.5+.5*sin(q.x*2.3+t*.2),b=.5+.5*cos(q.y*3.-q.x*1.4+t*.17);
vec3 c=mix(A,B,smoothstep(.1,.9,a*.55+b*.5));c=mix(c,C,smoothstep(.5,1.25,b*.7+u.x*.6)*.85);c=mix(c,G,exp(-length(q-vec2(.72,.36))*3.3)*.6);
float s=beam(p,vec2(.3,.7),.33*sin(t*.36),.27),r=beam(p,vec2(.85,.72),-.35+.3*sin(t*.3+1.4),.24);return c+G*(s*.34+r*.3)+C*(s+r)*.16;}`,
  // holographic film over a digital sea
  technology: `vec3 paint(vec2 u,vec2 p,float t){float v=fold(rt(p,-.3)*1.55+vec2(1.3,.4),t*.9);vec3 h=.5+.5*cos(6.2831*(v*1.1+p.x*.3+t*.03+(P.x-.5)*.25)+vec3(0.,2.1,4.2));
vec3 c=mix(A,B,smoothstep(0.,1.,v)*.8);float k=smoothstep(.42,1.,v);c=mix(c,mix(C,h*vec3(.75,.85,1.15),.62),k*.62*smoothstep(-.75,.55,p.x+p.y*.7));c+=G*pow(v,22.)*.45;
float y=-.06-p.y;if(y>0.){float z=.16/(y+.012);vec2 g=vec2(p.x*z*4.4,z*3.2+t*.55);float wv=sin(g.x*.8+t*.7)*cos(g.y*.55-t*.4);g.y+=wv*.42;vec2 f=abs(fract(g)-.5);float wd=.035+.03*z;
float l=smoothstep(wd,0.,.5-max(f.x,f.y));c=mix(c,A,smoothstep(0.,.32,y)*.62);c+=mix(C,G,.5+.5*wv)*l*smoothstep(2.6,.3,z)*.75;}
c+=G*exp(-abs(p.y+.06)*46.)*.42*(.6+.4*sin(p.x*3.+t*.5));return c;}`,
  // brushed steel plates sliding under a sodium lamp
  manufacturing: `vec3 paint(vec2 u,vec2 p,float t){vec2 q=rt(p,-.22);vec2 g=vec2(q.x*2.1+t*.03,q.y*3.);vec2 i=floor(g);g.x+=mod(i.y,2.)*.5;i=floor(g);vec2 f=fract(g);
float br=ns(vec2(q.x*7.+i.y*9.,q.y*230.))*.6+ns(vec2(q.x*22.,q.y*520.+i.x*5.))*.4;float r=h1(i);
float lx=.75*sin(t*.23)+(P.x-.5)*.5;float an=exp(-pow((q.x-lx)*1.9+(r-.5)*.8+q.y*.7,2.)*2.6);vec3 c=mix(A,B,.32+.34*r+.24*(br-.5));c+=C*an*(.28+.5*br);
float e=min(min(f.x*1.43,(1.-f.x)*1.43),min(f.y,1.-f.y));c*=mix(.28,1.,smoothstep(0.,.035,e));c+=C*smoothstep(.06,.035,e)*smoothstep(.02,.035,e)*(.12+.6*an);
vec2 b=abs(f-.5)-vec2(.445,.4);float bo=length(vec2(b.x*1.43,b.y));c=mix(c,mix(B,C,.35+.6*an),smoothstep(.034,.026,bo)*.85);
c+=G*exp(-length(p-vec2(.8,.55))*1.9)*.55+G*beam(p,vec2(.55,.75),.2*sin(t*.3),.4)*.22;return c;}`,
  // heat and speed
  fitness: `vec3 paint(vec2 u,vec2 p,float t){vec2 q=rt(p,.42);float f=fb(vec2(q.x*1.1-t*.5,q.y*5.5));float s=pow(ns(vec2(q.x*1.6-t*1.7,q.y*42.)),7.);vec3 c=mix(A,B,smoothstep(.2,.75,f+.25*p.x));
c=mix(c,C,smoothstep(.52,.9,f+.22*u.x)*.75);c+=G*s*.75*smoothstep(-.7,.6,p.x);float w=length(p-vec2(.6,.05))-fract(t*.32)*1.5;return c+C*exp(-w*w*160.)*.35*(1.-fract(t*.32));}`,
  // studio strip lights sliding along a car's bodywork
  automobile: `vec3 paint(vec2 u,vec2 p,float t){float y=p.y+.17*sin(p.x*1.6+.7)+.03*sin(p.x*4.2+t*.25);vec3 c=mix(A,B,smoothstep(-.55,.55,y+.12*p.x));float s=p.x*.75-fract(t*.07)*3.4+1.7;
c+=C*exp(-pow((y-.1)*8.,2.))*(.16+.6*exp(-s*s*2.2));c+=G*exp(-pow((y-.17)*30.,2.))*(.12+.85*exp(-s*s*3.5));c+=C*exp(-pow((y+.24)*15.,2.))*(.1+.35*exp(-pow(s+.5,2.)*3.));
c+=mix(B,C,.5)*exp(-length(p-vec2(.75,.3))*2.2)*.45;float w=p.x-(P.x-.5)*1.7;return c+G*exp(-w*w*5.)*exp(-pow((y-.1)*6.,2.))*.16;}`,
  // evening light through palm leaves in a garden court
  hospitality: `vec3 paint(vec2 u,vec2 p,float t){vec2 o=p-vec2(.95,.55);float a=atan(o.y,o.x),r=length(o);float sway=.05*sin(t*.5+r*2.);float k=pow(abs(sin((a+sway)*8.+r*.5)),.55);float k2=pow(abs(sin((a-sway*1.4+.2)*13.)),.8);
vec3 c=mix(A,B,.25+.75*k*smoothstep(1.9,.1,r));c=mix(c,C,.34*k2*exp(-r*1.5));c+=G*exp(-r*2.6)*.5;float f=fb(p*1.8+vec2(t*.05,0.));c+=C*pow(f,3.)*.3*smoothstep(-.6,.6,p.x);float w=length(p-vec2((P.x-.5)*1.4,P.y-.5));return c+G*exp(-w*w*7.)*.06;}`,
  // night-blue silk with bronze light
  general: `vec3 paint(vec2 u,vec2 p,float t){float v=fold(rt(p,.25)*vec2(1.15,1.9)+vec2(.5,2.),t*.8);vec3 c=mix(A,B*1.25,smoothstep(.02,.7,v));c=mix(c,C,smoothstep(.55,1.,v)*.8*smoothstep(-.6,.4,p.x));
c+=G*pow(v,14.)*.5*smoothstep(-.6,.5,p.x);c+=C*exp(-length(p-vec2(.75,.42))*2.1)*.6;float s=u.x+u.y*.4-fract(t*.06)*2.6+.5;return c+G*exp(-s*s*50.)*.14;}`
};

interface Program { p: WebGLProgram; loc: Record<string, WebGLUniformLocation | null>; ready: boolean }
interface Surface { cv: HTMLCanvasElement; gl: WebGLRenderingContext; done: { COMPLETION_STATUS_KHR: number } | null; programs: Map<string, Program | null> }
let surface: Surface | null | undefined;

function shared(): Surface | null {
  if (surface !== undefined) return surface;
  const cv = document.createElement('canvas');
  const gl = cv.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
  if (!gl) return (surface = null);
  // a lost context (the phone took the graphics card back) ends the materials for this visit; the drawn set pieces take over
  cv.addEventListener('webglcontextlost', () => { surface = null; });
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  return (surface = { cv, gl, done: gl.getExtension('KHR_parallel_shader_compile'), programs: new Map() });
}

/** The material's program: null when it cannot be built, not ready while the driver still compiles it (never waited for where that can be asked). */
function program(s: Surface, key: string): Program | null {
  const { gl } = s;
  let e = s.programs.get(key);
  if (e === undefined) {
    const p = gl.createProgram(); const make = (type: number, src: string) => { const x = gl.createShader(type); if (x) { gl.shaderSource(x, src); gl.compileShader(x); } return x; };
    const v = make(gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'), f = make(gl.FRAGMENT_SHADER, HEAD + PAINT[key] + TAIL);
    if (!p || !v || !f) e = null; else { gl.attachShader(p, v); gl.attachShader(p, f); gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); e = { p, loc: {}, ready: false }; }
    s.programs.set(key, e);
  }
  if (e && !e.ready) {
    if (s.done && !gl.getProgramParameter(e.p, s.done.COMPLETION_STATUS_KHR)) return e;
    if (!gl.getProgramParameter(e.p, gl.LINK_STATUS)) { s.programs.set(key, null); return null; }
    for (const n of ['R', 'P', 'T', 'A', 'B', 'C', 'G']) e.loc[n] = gl.getUniformLocation(e.p, n);
    e.ready = true;
  }
  return e;
}

const rgb = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
export interface Material { preset: string; deep: [string, string, string]; glow: string }

/** 'no' for good: use the drawn scene. 'wait': still compiling. Otherwise the surface with the picture in its lower left corner, to be copied at once (the next scene reuses it). */
export function paint(m: Material, w: number, h: number, t: number, px: number, py: number): HTMLCanvasElement | 'no' | 'wait' {
  const s = shared();
  if (!s || s.gl.isContextLost()) return 'no';
  const e = program(s, PAINT[m.preset] ? m.preset : 'general');
  if (!e) return 'no';
  if (!e.ready) return 'wait';
  const { gl, cv } = s;
  // the surface only grows; each scene paints (and copies) its own corner of it
  if (cv.width < w || cv.height < h) { cv.width = Math.max(cv.width, w); cv.height = Math.max(cv.height, h); }
  gl.viewport(0, 0, w, h); gl.useProgram(e.p); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.uniform2f(e.loc.R, w, h); gl.uniform2f(e.loc.P, px, 1 - py); gl.uniform1f(e.loc.T, t);
  gl.uniform3f(e.loc.A, ...rgb(m.deep[0])); gl.uniform3f(e.loc.B, ...rgb(m.deep[1])); gl.uniform3f(e.loc.C, ...rgb(m.deep[2])); gl.uniform3f(e.loc.G, ...rgb(m.glow));
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  return cv;
}
