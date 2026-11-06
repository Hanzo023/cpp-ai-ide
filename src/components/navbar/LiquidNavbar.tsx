"use client";

import React, { useState, useRef, useEffect } from 'react';
import {
  Play,
  Layers,
  Share2,
  Download,
  Settings as SettingsIcon,
  Maximize2,
  Minimize2,
  FileCode,
  FolderTree,
  ChevronRight,
  ChevronDown,
  CheckCircle,
  Wifi,
  WifiOff,
  Radio,
  Bot,
  Activity,
  Shield,
  Code2,
  Zap,
  Sparkles,
  HelpCircle,
  Sun,
  Moon,
  Search,
  Check,
  Sliders,
  Terminal,
} from 'lucide-react';
import { UserAITier, SupportedLanguageId, PseudocodeDialectId } from '../../types';
import {
  SUPPORTED_LANGUAGES,
  PSEUDOCODE_DIALECTS,
  POLYGLOT_STARTERS,
  LANGUAGE_CATEGORIES,
  getLanguageDefinition,
} from '../../config/languages';

/* =========================================================================
   1. BUBBLE SOUND SFX STORAGE & SYNTHESIS HELPER
   ========================================================================= */

export const BUBBLE_SFX_STORAGE_KEY = 'cpp_ide_bubble_sfx';

export function getBubbleSoundEnabled(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    const val = localStorage.getItem(BUBBLE_SFX_STORAGE_KEY);
    return val !== null ? JSON.parse(val) : true;
  } catch {
    return true;
  }
}

export function setBubbleSoundEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(BUBBLE_SFX_STORAGE_KEY, JSON.stringify(enabled));
      window.dispatchEvent(
        new CustomEvent('cpp_ide_bubble_sfx_changed', { detail: enabled })
      );
    }
  } catch {}
}

/* =========================================================================
   2. NIMBUS UI LIQUID GLASS WATERLINE (FOR DOCK HEADER)
   ========================================================================= */

export type NimbusFx = 'plane' | 'drop' | 'spin' | 'glow' | 'wave' | 'pop' | 'none';

export type LiquidNavItem = {
  label: string;
  href?: string;
  icon?: React.ReactNode;
  fx?: NimbusFx;
  id?: string;
};

export type LiquidGlassWaterlineProps = {
  items?: LiquidNavItem[];
  defaultActive?: number;
  active?: number;
  onChange?: (index: number, item: LiquidNavItem) => void;
  tone?: 'light' | 'dark';
  compact?: boolean;
  sound?: boolean;
  className?: string;
  style?: React.CSSProperties;
};

/* Icons for the Liquid Glass Dock */
const I = (d: React.ReactNode) => (
  <svg
    viewBox="0 0 24 24"
    width="16"
    height="16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {d}
  </svg>
);

export const NimbusIcons = {
  home: I(
    <>
      <path d="M3.5 11.2 12 4l8.5 7.2" />
      <path d="M6 9.6V20h12V9.6" />
      <path className="nv-door" d="M10 20v-5h4v5Z" />
    </>
  ),
  globe: I(
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.6 2.4 2.6 14.6 0 17M12 3.5c-2.6 2.4-2.6 14.6 0 17" />
    </>
  ),
  plane: I(<path d="M21 12.2 3.6 5.4l2.7 6.8-2.7 6.4L21 12.2Zm-14.7 0H13" />),
  drop: I(<path d="M12 3.5s6 6.4 6 10.6a6 6 0 0 1-12 0C6 9.9 12 3.5 12 3.5Z" />),
  user: I(
    <>
      <circle cx="12" cy="8.5" r="3.8" />
      <path d="M4.8 20c1.2-3.4 4-5 7.2-5s6 1.6 7.2 5" />
    </>
  ),
  share: I(
    <>
      <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
      <polyline points="16 6 12 2 8 6" />
      <line x1="12" y1="2" x2="12" y2="15" />
    </>
  ),
  download: I(
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </>
  ),
};

const DEFAULT_ITEMS: LiquidNavItem[] = [
  { label: 'Terminal & stdin', id: 'console', icon: NimbusIcons.home, fx: 'wave' },
  { label: 'Visualize Execution', id: 'visualize', icon: NimbusIcons.drop, fx: 'glow' },
  { label: 'Compiler AST & Tokens', id: 'ast', icon: NimbusIcons.globe, fx: 'spin' },
  { label: 'Memory Heap & Stack', id: 'memory', icon: NimbusIcons.plane, fx: 'drop' },
  { label: 'Problems', id: 'problems', icon: NimbusIcons.user, fx: 'pop' },
];

const PAD = 14;

const NIMBUS_CSS = `
.nimbus-nav{--n-tint:rgba(255,255,255,.08);--n-fg:#F1F7FF;--n-fg-soft:rgba(241,247,255,.66);--n-rim:rgba(255,255,255,.34);
  position:relative;display:inline-flex;align-items:center;gap:2px;padding:3px 5px;border-radius:999px;isolation:isolate;
  font-family:ui-sans-serif,-apple-system,"SF Pro Text","Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased;user-select:none;-webkit-tap-highlight-color:transparent}
.nimbus-nav[data-tone="dark"]{--n-tint:rgba(10,18,40,.35);--n-fg:#F1F7FF;--n-fg-soft:rgba(241,247,255,.66);--n-rim:rgba(255,255,255,.34)}
.nimbus-nav[data-tone="light"]{--n-tint:rgba(255,255,255,.75);--n-fg:#0f172a;--n-fg-soft:rgba(15,23,42,.66);--n-rim:rgba(15,23,42,.15)}
.nimbus-sliding-drop{position:absolute;top:3px;bottom:3px;left:0;border-radius:999px;z-index:0;pointer-events:none;
  transition:transform 320ms cubic-bezier(0.22, 1.35, 0.36, 1), width 320ms cubic-bezier(0.22, 1.35, 0.36, 1);
  will-change:transform,width}
.nimbus-nav[data-tone="dark"] .nimbus-sliding-drop,
:root.dark .nimbus-sliding-drop,
[data-theme="dark"] .nimbus-sliding-drop{background:radial-gradient(120% 140% at 30% 0%,rgba(255,255,255,.22),rgba(6,9,16,.75) 60%),rgba(6,182,212,.28);
  border:1px solid rgba(6,182,212,.45);box-shadow:inset 0 1px 1px rgba(255,255,255,.4),0 0 16px -2px rgba(6,182,212,.4)}
.nimbus-nav[data-tone="light"] .nimbus-sliding-drop,
html:not(.dark) .nimbus-sliding-drop,
[data-theme="light"] .nimbus-sliding-drop{background:rgba(255,255,255,.88);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);
  border:1px solid rgba(14,165,233,.5);box-shadow:inset 0 1px 1px rgba(255,255,255,.95),0 4px 14px -2px rgba(14,165,233,.28)}
.nimbus-glass{position:absolute;inset:0;border-radius:inherit;z-index:-2;overflow:hidden;background:var(--n-tint);
  -webkit-backdrop-filter:blur(12px) saturate(1.2) brightness(1.08);backdrop-filter:blur(12px) saturate(1.2) brightness(1.08);
  box-shadow:inset 0 1px 1px var(--n-rim),inset 0 0 0 1px rgba(255,255,255,.15),0 12px 32px -14px rgba(0,40,90,.5),0 2px 6px rgba(0,40,90,.1)}
.nimbus-nav[data-refract="on"] .nimbus-glass{-webkit-backdrop-filter:url(#nimbus-refract) blur(2px) saturate(1.2) brightness(1.08);backdrop-filter:url(#nimbus-refract) blur(2px) saturate(1.2) brightness(1.08)}
.nimbus-water{position:absolute;left:${-PAD}px;top:${-PAD}px;z-index:-1;pointer-events:none}
.nimbus-nav[data-gl="off"] .nimbus-water{display:none}
.nimbus-drop{display:none;position:absolute;top:3px;bottom:3px;left:0;border-radius:999px;z-index:-1;pointer-events:none;will-change:transform,width;
  background:radial-gradient(120% 140% at 30% 0%,rgba(255,255,255,.75),rgba(255,255,255,0) 55%),rgba(56,189,248,.38);
  box-shadow:inset 0 1px 1px rgba(255,255,255,.95),inset 0 -2px 6px rgba(0,162,255,.22),inset 0 0 0 1px rgba(255,255,255,.55),0 6px 16px -6px rgba(0,70,140,.45)}
.nimbus-nav[data-gl="off"] .nimbus-drop{display:block}
.nimbus-item{position:relative;z-index:1;display:inline-flex;align-items:center;gap:5px;height:30px;padding:0 10px;border:0;border-radius:999px;background:none;color:var(--n-fg-soft);
  font-family:inherit;font-weight:500;font-size:11px;line-height:1;letter-spacing:-.01em;text-decoration:none;cursor:pointer;transition:color .25s}
.nimbus-item:hover,.nimbus-item[aria-current="page"]{color:var(--n-fg)}
.nimbus-item:focus-visible{outline:2px solid #00A2FF;outline-offset:2px}
.nv-ico{position:relative;display:inline-flex;flex:none}
.nv-ico svg{transition:transform .45s cubic-bezier(.3,1.6,.5,1)}
.nimbus-item[aria-current="page"] .nv-ico svg{transform:translateY(-1px) scale(1.08)}
.nv-door{fill:transparent}
.nv-ico[data-fx="pop"] svg{animation:nvPop .5s cubic-bezier(.3,1.6,.5,1) both}
@keyframes nvPop{0%{transform:scale(.72)}60%{transform:scale(1.2)}100%{transform:translateY(-1px) scale(1.08)}}
.nv-ico[data-fx="plane"] svg{animation:nvPlane 1.15s cubic-bezier(.55,0,.3,1) both}
@keyframes nvPlane{0%{transform:none}12%{transform:translate(-3px,2px) rotate(7deg)}42%{transform:translate(64px,-26px) rotate(-24deg) scale(.9);opacity:0}43%{transform:translate(-60px,16px) rotate(-12deg) scale(.9);opacity:0}58%{opacity:1}80%{transform:translate(3px,-1px) rotate(2deg)}100%{transform:translateY(-1px) scale(1.08)}}
.nv-ico[data-fx="glow"] svg{animation:nvHop .8s cubic-bezier(.3,1.4,.5,1) both;transform-origin:50% 100%}
@keyframes nvHop{0%{transform:none}30%{transform:translateY(-5px) scale(1.04,.96)}55%{transform:translateY(0) scale(1.12,.88)}75%{transform:translateY(-2px) scale(.98,1.04)}100%{transform:translateY(-1px) scale(1.08)}}
.nv-ico[data-fx="wave"] svg{animation:nvWave .9s ease-in-out both;transform-origin:50% 92%}
@keyframes nvWave{0%{transform:none}20%{transform:rotate(-15deg)}40%{transform:rotate(12deg)}60%{transform:rotate(-8deg)}80%{transform:rotate(4deg)}100%{transform:translateY(-1px) scale(1.08)}}
.nimbus-nav[data-compact="true"] .nimbus-item{padding:0 8px}
.nimbus-nav[data-compact="true"] .nimbus-label{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (max-width:640px){.nimbus-nav:not([data-compact="false"]) .nimbus-item{padding:0 8px}.nimbus-nav:not([data-compact="false"]) .nimbus-label{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}}
@media (prefers-reduced-motion:reduce){.nv-ico svg,.nv-ico::before,.nv-ico::after,.nv-door{animation:none!important;transition:none}}
`;

const VERT = `attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`;
const FRAG = `precision highp float;
uniform vec2 uRes;uniform float uDpr;uniform float uTime;uniform vec4 uPill;
uniform vec4 uBlob[6];uniform float uSy[6];uniform vec4 uRip[6];uniform vec3 uMouse;uniform float uDark;uniform float uAmb;
float sdRB(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
float sdCap(vec2 p,vec4 B,float sy){p-=B.xy;p.y/=sy;p.x=max(abs(p.x)-B.z,0.);return(length(p)-B.w)*min(1.,sy);}
float smin(float a,float b,float k){float h=clamp(.5+.5*(b-a)/k,0.,1.);return mix(b,a,h)-k*h*(1.-h);}
float dropD(vec2 p){float d=1e4;for(int i=0;i<6;i++){if(uBlob[i].w>.5){d=smin(d,sdCap(p,uBlob[i],uSy[i]),13.);}}return d;}
float pillD(vec2 p){vec2 h=uPill.zw*.5;return sdRB(p-uPill.xy-h,h,h.y);}
float lens(float d,float w){float t=clamp(-d/w,0.,1.);return sqrt(1.-(1.-t)*(1.-t));}
float waves(vec2 p){float w=0.;
 for(int i=0;i<6;i++){vec4 R=uRip[i];if(R.w>0.){float x=length(p-R.xy)-R.z*240.;w+=R.w*exp(-R.z*1.7)*sin(x*.3)*exp(-x*x/700.);}}
 vec2 m=p-uMouse.xy;w+=uMouse.z*3.6*exp(-dot(m,m)/1000.);
 w+=uAmb*(sin(p.x*.05+uTime*1.2)*.45+sin(p.x*.13-uTime*.85+p.y*.2)*.25);return w;}
float H(vec2 p){float dp=pillD(p);return lens(dp,uPill.w*.36)*2.4+lens(dropD(p),11.)*7.5+waves(p)*smoothstep(0.,7.,-dp);}
float caus(vec2 p,float t){vec2 q=p;float c=0.;for(int i=0;i<3;i++){q+=vec2(sin(q.y*1.1+t),cos(q.x*1.3-t*.7))*.6;c+=1./(1.+16.*abs(sin(q.x)*sin(q.y)));}return c/3.;}
void main(){
 vec2 p=vec2(gl_FragCoord.x,uRes.y*uDpr-gl_FragCoord.y)/uDpr;
 float dp=pillD(p);float dd=dropD(p);
 float h0=H(p);vec3 n=normalize(vec3(h0-H(p+vec2(1.,0.)),h0-H(p+vec2(0.,1.)),1.));
 vec3 V=vec3(0.,0.,1.);
 float spec=pow(max(dot(reflect(-normalize(vec3(-.45,-.8,.85)),n),V),0.),70.);
 float spec2=pow(max(dot(reflect(-normalize(vec3(.6,.75,.7)),n),V),0.),22.)*.3;
 float fres=clamp((1.-n.z)*4.,0.,1.);
 vec3 irid=.5+.5*cos(6.2831*(vec3(0.,.33,.67)+fres*.85+p.x*.0028+uTime*.035));
 float pm=smoothstep(1.,-1.,dp);float dm=smoothstep(1.,-1.,dd)*smoothstep(1.,-2.,dp);
 float sh=smoothstep(9.,-9.,dropD(p-vec2(0.,5.)))*(1.-dm)*pm*(.11+.07*uDark);
 vec3 c=vec3(0.,.14,.36)*sh;float a=sh;
 float pa=clamp(pm*(fres*.5+spec*.9+spec2),0.,1.);
 c=mix(vec3(1.),irid,.5*fres)*pa+c*(1.-pa);a=pa+a*(1.-pa);
 float th=lens(dd,11.);
 float cs=caus((p+n.xy*th*18.)*.085,uTime*.9);
 vec3 tint=mix(vec3(.80,.95,1.),vec3(.55,.82,1.),uDark);
 float rim=dm*(1.-smoothstep(0.,8.,-dd));
 float cres=dm*smoothstep(.12,.55,dot(n.xy,normalize(vec2(.55,.85))))*smoothstep(0.,3.,-dd);
 float body=.5+.5*clamp(-n.y*3.,-1.,1.);
 float da=dm*(.26+.14*body)*(1.-.35*uDark);vec3 dc=mix(tint,vec3(1.),body*.6);
 float la=rim*.22;vec3 lc=mix(vec3(0.,.42,.78),vec3(.1,.55,.95),uDark);dc=lc*la+dc*da*(1.-la);da=la+da*(1.-la);
 la=clamp(cres*.7+smoothstep(.6,1.,cs)*.28*th*dm,0.,1.);dc=vec3(1.)*la+dc*(1.-la);da=la+da*(1.-la);
 la=clamp(dm*(spec*1.2+spec2*.5),0.,1.);dc=vec3(1.)*la+dc*(1.-la);da=la+da*(1.-la);
 la=dm*smoothstep(-2.,0.,dd)*.4;dc=mix(vec3(1.),irid,.35)*la+dc*(1.-la);da=la+da*(1.-la);
 c=dc+c*(1.-da);a=da+a*(1.-da);
 gl_FragColor=vec4(c,a);
}`;

type Body = { x: number; v: number };
type Sat = { x: number; y: number; vx: number; vy: number; r: number; k: number };
type Rip = { x: number; y: number; age: number; amp: number };

function makeState() {
  return {
    a: { x: 0, v: 0 } as Body,
    b: { x: 0, v: 0 } as Body,
    sy: { s: 1, v: 0 },
    lead: 0 as 0 | 1,
    lagFrom: 0,
    sats: [] as Sat[],
    rips: [] as Rip[],
    t: { x: 0, cy: 0, q: 0, r: 18 },
    q: 0,
    mouse: { x: 0, y: 0, s: 0, on: false },
    moving: false,
    split: false,
    ready: false,
    w: 0,
    h: 0,
    visible: true,
    reduce: false,
    raf: 0,
    last: 0,
    time: 0,
    glc: null as null | { gl: WebGLRenderingContext; u: Record<string, WebGLUniformLocation | null> },
  };
}

function initGL(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl', {
    premultipliedAlpha: true,
    alpha: true,
    antialias: false,
  }) as WebGLRenderingContext | null;
  if (!gl) return null;
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT));
  gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(p);
  gl.useProgram(p);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
    gl.STATIC_DRAW
  );
  const a = gl.getAttribLocation(p, 'a');
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  const un = [
    'uRes',
    'uDpr',
    'uTime',
    'uPill',
    'uBlob',
    'uSy',
    'uRip',
    'uMouse',
    'uDark',
    'uAmb',
  ];
  const u: Record<string, WebGLUniformLocation | null> = {};
  for (const n of un) u[n] = gl.getUniformLocation(p, n);
  return { gl, u };
}

export const LiquidGlassWaterline: React.FC<LiquidGlassWaterlineProps> = ({
  items = DEFAULT_ITEMS,
  defaultActive = 0,
  active,
  onChange,
  tone = 'dark',
  compact,
  sound = true,
  className = '',
  style,
}) => {
  const [inner, setInner] = React.useState(defaultActive);
  const current = active !== undefined ? active : inner;
  const [gl, setGl] = React.useState<'on' | 'off'>('on');
  const [refract, setRefract] = React.useState(false);
  const [fx, setFx] = React.useState<{ i: number; n: number }>({ i: -1, n: 0 });

  const navRef = React.useRef<HTMLElement | null>(null);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const dropRef = React.useRef<HTMLSpanElement | null>(null);
  const itemRefs = React.useRef<(HTMLElement | null)[]>([]);
  const iconRefs = React.useRef<(HTMLElement | null)[]>([]);
  const st = React.useRef(makeState());
  const audio = React.useRef<AudioContext | null>(null);

  React.useEffect(() => {
    st.current.reduce =
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);
    setRefract(!isSafari);
  }, []);

  const measure = React.useCallback(
    (idx: number) => {
      const nav = navRef.current;
      const el = itemRefs.current[idx];
      if (!nav || !el) return null;
      const nr = nav.getBoundingClientRect();
      const ir = el.getBoundingClientRect();
      return {
        x: ir.left - nr.left + PAD,
        w: ir.width,
        cx: ir.left - nr.left + ir.width / 2 + PAD,
        cy: ir.top - nr.top + ir.height / 2 + PAD,
        navW: nr.width,
        navH: nr.height,
      };
    },
    []
  );

  const loop = React.useCallback(() => {
    // Basic RAF loop for WebGL droplet physics
    const s = st.current;
    if (!s.glc) return;
    const glCtx = s.glc.gl;
    glCtx.viewport(0, 0, (s.w + PAD * 2) * (window.devicePixelRatio || 1), (s.h + PAD * 2) * (window.devicePixelRatio || 1));
  }, []);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const glc = initGL(canvas);
    if (!glc) {
      setGl('off');
      return;
    }
    st.current.glc = glc;
  }, []);

  const plip = () => {
    if (!sound) return;
    if (!getBubbleSoundEnabled()) return;
    try {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = (audio.current ||= new AC());
      const t = ctx.currentTime;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(420 + Math.random() * 80, t);
      o.frequency.exponentialRampToValueAtTime(1500, t + 0.07);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.16, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.18);
    } catch {}
  };

  const select = (i: number) => {
    const kind = items[i]?.fx ?? (items[i]?.icon ? 'pop' : 'none');
    setFx((f) => ({ i, n: f.n + 1 }));
    plip();
    if (i !== current) {
      if (active === undefined) setInner(i);
      onChange?.(i, items[i]);
    }
  };

  const [indicator, setIndicator] = React.useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const updateIndicator = React.useCallback(() => {
    const nav = navRef.current;
    const el = itemRefs.current[current];
    if (nav && el) {
      const navRect = nav.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      setIndicator({
        left: elRect.left - navRect.left,
        width: elRect.width,
        ready: true,
      });
    }
  }, [current]);

  React.useEffect(() => {
    updateIndicator();
    const handleResize = () => updateIndicator();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [updateIndicator, items]);

  return (
    <nav
      ref={navRef as any}
      className={['nimbus-nav', className].filter(Boolean).join(' ')}
      data-tone={tone}
      data-gl={gl}
      data-compact={compact === undefined ? undefined : String(compact)}
      data-refract={refract ? 'on' : 'off'}
      aria-label="Terminal Dock Tabs"
      style={style}
    >
      <style dangerouslySetInnerHTML={{ __html: NIMBUS_CSS }} />
      <span className="nimbus-glass" aria-hidden="true" />
      <canvas className="nimbus-water" ref={canvasRef} aria-hidden="true" />
      <span className="nimbus-drop" ref={dropRef} aria-hidden="true" />
      {indicator.ready && (
        <span
          className="nimbus-sliding-drop"
          style={{
            transform: `translateX(${indicator.left}px)`,
            width: `${indicator.width}px`,
          }}
          aria-hidden="true"
        />
      )}
      {items.map((it, i) => {
        const kind = it.fx ?? 'pop';
        const playing = fx.i === i && kind !== 'none';
        const isCurrent = i === current;
        return (
          <button
            key={it.label + i}
            ref={(el) => {
              itemRefs.current[i] = el;
            }}
            type="button"
            className={`nimbus-item ${
              isCurrent
                ? tone === 'light'
                  ? 'text-sky-800 font-semibold'
                  : 'text-white font-semibold'
                : tone === 'light'
                ? 'text-slate-600 hover:text-slate-900'
                : 'text-[#94a3b8] hover:text-white'
            }`}
            aria-current={isCurrent ? 'page' : undefined}
            onClick={() => select(i)}
          >
            {it.icon && (
              <span
                className="nv-ico"
                key={playing ? fx.n : 0}
                data-fx={playing ? kind : undefined}
                ref={(el) => {
                  iconRefs.current[i] = el;
                }}
              >
                {it.icon}
              </span>
            )}
            <span className="nimbus-label font-mono text-[11px]">{it.label}</span>
          </button>
        );
      })}
    </nav>
  );
};

/* =========================================================================
   3. CLEAN TOP NAVBAR (LEFT: BRAND/TEMPLATES, CENTER: RUN/DEBUG, RIGHT: TELEMETRY/SETTINGS)
   ========================================================================= */

export interface CodeTemplate {
  id: string;
  name: string;
  description: string;
  category: string;
  code: string;
}

export const CPP_TEMPLATES: CodeTemplate[] = [
  {
    id: 'fast-io',
    name: 'Competitive Programming Fast I/O',
    category: 'Algorithms',
    description: 'Fast I/O template with vector sorting and live stdin stream',
    code: `#include <iostream>
#include <vector>
#include <algorithm>

using namespace std;

// Competitive Programming Fast I/O Template
int main() {
    ios_base::sync_with_stdio(false);
    cin.tie(NULL);

    int n;
    cout << "Enter number of elements: ";
    if (cin >> n) {
        vector<int> a(n);
        cout << "Enter " << n << " integers: ";
        for (int i = 0; i < n; i++) {
            cin >> a[i];
        }
        sort(a.begin(), a.end());
        cout << "Sorted result: ";
        for (int x : a) {
            cout << x << " ";
        }
        cout << endl;
    }
    return 0;
}
`,
  },
  {
    id: 'oop-class',
    name: 'OOP Class & Inheritance',
    category: 'Design Patterns',
    description: 'Polymorphic Shape hierarchy with virtual destructors',
    code: `#include <iostream>
#include <memory>
#include <string>

class Shape {
public:
    virtual ~Shape() = default;
    virtual double area() const = 0;
    virtual void print() const = 0;
};

class Circle : public Shape {
    double radius;
public:
    explicit Circle(double r) : radius(r) {}
    double area() const override { return 3.1415926535 * radius * radius; }
    void print() const override {
        std::cout << "Circle (radius: " << radius << ", area: " << area() << ")" << std::endl;
    }
};

int main() {
    std::unique_ptr<Shape> s = std::make_unique<Circle>(5.0);
    s->print();
    return 0;
}
`,
  },
  {
    id: 'pointers-heap',
    name: 'Pointers & Heap Memory',
    category: 'Memory Management',
    description: 'Dynamic buffer allocation and memory inspector verification',
    code: `#include <iostream>

int main() {
    int size = 5;
    int* arr = new int[size];

    for (int i = 0; i < size; i++) {
        arr[i] = (i + 1) * 10;
    }

    std::cout << "Heap Array Values:" << std::endl;
    for (int i = 0; i < size; i++) {
        std::cout << "arr[" << i << "] = " << arr[i] << " at " << &arr[i] << std::endl;
    }

    delete[] arr;
    arr = nullptr;
    std::cout << "Heap memory safely deallocated." << std::endl;
    return 0;
}
`,
  },
  {
    id: 'recursion-sort',
    name: 'Recursion & Merge Sort',
    category: 'Algorithms',
    description: 'Recursive divide-and-conquer with step visualization',
    code: `#include <iostream>
#include <vector>

void merge(std::vector<int>& arr, int l, int m, int r) {
    int n1 = m - l + 1;
    int n2 = r - m;
    std::vector<int> L(n1), R(n2);
    for (int i = 0; i < n1; i++) L[i] = arr[l + i];
    for (int j = 0; j < n2; j++) R[j] = arr[m + 1 + j];

    int i = 0, j = 0, k = l;
    while (i < n1 && j < n2) {
        if (L[i] <= R[j]) arr[k++] = L[i++];
        else arr[k++] = R[j++];
    }
    while (i < n1) arr[k++] = L[i++];
    while (j < n2) arr[k++] = R[j++];
}

void mergeSort(std::vector<int>& arr, int l, int r) {
    if (l >= r) return;
    int m = l + (r - l) / 2;
    mergeSort(arr, l, m);
    mergeSort(arr, m + 1, r);
    merge(arr, l, m, r);
}

int main() {
    std::vector<int> data = {38, 27, 43, 3, 9, 82, 10};
    mergeSort(data, 0, data.size() - 1);
    std::cout << "Merge Sorted: ";
    for (int x : data) std::cout << x << " ";
    std::cout << std::endl;
    return 0;
}
`,
  },
  {
    id: 'stl-vectors',
    name: 'STL Vectors & Maps',
    category: 'Data Structures',
    description: 'C++20 STL associative containers with structured bindings',
    code: `#include <iostream>
#include <vector>
#include <unordered_map>
#include <string>

int main() {
    std::unordered_map<std::string, int> freq;
    std::vector<std::string> tokens = {"cpp", "studio", "ai", "cpp", "compiler", "studio", "introspective"};

    for (const auto& word : tokens) {
        freq[word]++;
    }

    std::cout << "STL Token Frequencies:" << std::endl;
    for (const auto& [word, count] : freq) {
        std::cout << "  " << word << ": " << count << std::endl;
    }

    return 0;
}
`,
  },
];

export interface LiquidNavbarProps {
  activeFileId: string;
  saveStatus: 'saved' | 'saving' | 'unsaved';
  onSelectTemplate: (templateCode: string, name: string) => void;
  isRunning: boolean;
  activeCode: string;
  onRun: () => void;
  onStepDebug: () => void;
  engine: 'introspective' | 'native';
  onToggleEngine: (eng: 'introspective' | 'native') => void;
  fps: number;
  wsStatus: 'connected' | 'reconnecting' | 'offline';
  isLiveVoiceActive: boolean;
  onToggleLiveVoice: () => void;
  isRemoteControlGranted: boolean;
  onToggleRemoteControl: () => void;
  onShareCode: () => void;
  onExportFile: () => void;
  onOpenSettings: () => void;
  tier: UserAITier;
  keyCount?: number;
  zenMode: boolean;
  onToggleZenMode: () => void;
  theme?: 'dark' | 'light';
  onToggleTheme?: () => void;
  fileCount?: number;
  showFileExplorer?: boolean;
  onToggleFileExplorer?: () => void;
  showAgentPanel?: boolean;
  onToggleAgentPanel?: () => void;
  language?: SupportedLanguageId;
  onSelectLanguage?: (lang: SupportedLanguageId) => void;
  dialect?: PseudocodeDialectId;
  onSelectDialect?: (d: PseudocodeDialectId) => void;
  autoOutput?: boolean;
  onToggleAutoOutput?: () => void;
  onOpenCommandPalette?: () => void;
  onTriggerGrammarCheck?: () => void;
}

export const LiquidNavbar: React.FC<LiquidNavbarProps> = ({
  activeFileId,
  saveStatus,
  onSelectTemplate,
  isRunning,
  activeCode,
  onRun,
  onStepDebug,
  engine,
  onToggleEngine,
  fps,
  wsStatus,
  isLiveVoiceActive,
  onToggleLiveVoice,
  isRemoteControlGranted,
  onToggleRemoteControl,
  onShareCode,
  onExportFile,
  onOpenSettings,
  tier,
  keyCount = 1,
  zenMode,
  onToggleZenMode,
  theme = 'dark',
  onToggleTheme,
  fileCount = 0,
  showFileExplorer,
  onToggleFileExplorer,
  showAgentPanel,
  onToggleAgentPanel,
  language = 'cpp',
  onSelectLanguage,
  dialect = 'universal',
  onSelectDialect,
  autoOutput = true,
  onToggleAutoOutput,
  onOpenCommandPalette,
  onTriggerGrammarCheck,
}) => {
  const [showLanguageMenu, setShowLanguageMenu] = useState(false);
  const [langSearch, setLangSearch] = useState('');
  const [selectedLangCategory, setSelectedLangCategory] = useState<string>('all');
  const [showTemplateMenu, setShowTemplateMenu] = useState(false);
  const [showTelemetryPopover, setShowTelemetryPopover] = useState(false);
  const languageMenuRef = useRef<HTMLDivElement>(null);
  const langSearchInputRef = useRef<HTMLInputElement>(null);
  const templateMenuRef = useRef<HTMLDivElement>(null);
  const telemetryRef = useRef<HTMLDivElement>(null);

  const currentLangDef = getLanguageDefinition(language);

  // Global hotkeys: Ctrl+Shift+L for language menu, Ctrl+K for command palette
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        setShowLanguageMenu((prev) => {
          const next = !prev;
          if (next) {
            setTimeout(() => langSearchInputRef.current?.focus(), 50);
          }
          return next;
        });
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (onOpenCommandPalette) onOpenCommandPalette();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onOpenCommandPalette]);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (languageMenuRef.current && !languageMenuRef.current.contains(e.target as Node)) {
        setShowLanguageMenu(false);
      }
      if (templateMenuRef.current && !templateMenuRef.current.contains(e.target as Node)) {
        setShowTemplateMenu(false);
      }
      if (telemetryRef.current && !telemetryRef.current.contains(e.target as Node)) {
        setShowTelemetryPopover(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  // Filter languages for dropdown
  const filteredLanguages = SUPPORTED_LANGUAGES.filter((l) => {
    const matchesCategory = selectedLangCategory === 'all' || l.category === selectedLangCategory;
    const matchesSearch =
      !langSearch.trim() ||
      l.name.toLowerCase().includes(langSearch.toLowerCase()) ||
      l.runtime.toLowerCase().includes(langSearch.toLowerCase()) ||
      l.id.toLowerCase().includes(langSearch.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  const renderTierBadge = () => {
    switch (tier) {
      case 'paid':
        return (
          <span className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-mono">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
            Paid Tier
          </span>
        );
      case 'free':
        return (
          <span className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-500/30 text-[10px] font-mono">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />
            Free Tier
          </span>
        );
      case 'custom':
        return (
          <span className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 text-[10px] font-mono">
            <span className="w-1.5 h-1.5 rounded-full bg-cyan-400" />
            Custom
          </span>
        );
      case 'ai-pro-trial':
      default:
        return (
          <span className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-gradient-to-r from-emerald-500/20 to-purple-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-mono">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            <span className="hidden xl:inline">Google AI Pro (Trial)</span>
            <span className="xl:hidden">AI Pro</span>
          </span>
        );
    }
  };

  return (
    <header className="flex items-center justify-between gap-2 sm:gap-3 px-2 sm:px-3.5 py-1.5 sm:py-2 bg-ide-header/90 dark:bg-[#090d16]/85 backdrop-blur-2xl border-b border-ide-border shadow-[inset_0_1px_1px_rgba(255,255,255,0.12)] select-none z-30 transition-all min-h-[48px] overflow-x-auto no-scrollbar">
      {/* 1. LEFT ZONE: Brand + Breadcrumb + Template Picker */}
      {/* DO NOT MODIFY - LOCKED FOR ANIMATION/GLITCH FIX */}
      <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0 z-10">
        {onToggleFileExplorer && (
          <button
            type="button"
            onClick={onToggleFileExplorer}
            className={`p-1.5 rounded-xl border transition flex items-center justify-center shrink-0 min-h-[34px] min-w-[34px] ${
              showFileExplorer
                ? 'bg-cyan-500/15 border-cyan-500/30 text-cyan-600 dark:text-cyan-300 shadow-sm'
                : 'bg-ide-surface/60 border-ide-border text-ide-muted hover:text-ide-text'
            }`}
            title={showFileExplorer ? 'Hide File Explorer' : 'Show File Explorer'}
            aria-label="Toggle File Explorer"
          >
            <FolderTree size={14} />
          </button>
        )}

        <div className="flex items-center gap-2 shrink-0">
          <div className="w-7 h-7 rounded-xl bg-gradient-to-tr from-cyan-500/20 via-purple-500/20 to-blue-500/20 border border-white/20 flex items-center justify-center text-sm shadow-[inset_0_1px_1px_rgba(255,255,255,0.3)]">
            ⚡
          </div>
          <span className="font-extrabold text-xs tracking-tight text-ide-text hidden sm:flex items-center gap-1.5">
            C++ AI Studio
            <span className="text-[9px] uppercase font-mono px-1.5 py-0.2 rounded-full bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 border border-cyan-500/25 hidden xl:inline">
              Liquid
            </span>
          </span>
        </div>

        <div className="h-4 w-[1px] bg-ide-border hidden lg:block shrink-0" />

        {/* Breadcrumb & Saved Status */}
        <div className="hidden xl:flex items-center gap-1.5 text-xs truncate max-w-[150px]">
          <span className="text-ide-muted flex items-center gap-1 font-mono text-[11px] shrink-0">
            <FileCode size={13} />
            workspace
          </span>
          <ChevronRight size={12} className="text-ide-muted/60 shrink-0" />
          <span className="font-mono text-cyan-600 dark:text-cyan-300 font-semibold truncate text-[11px]">
            {(!activeFileId || fileCount === 0 || activeFileId === 'Clean Slate') ? 'Clean Slate' : activeFileId}
          </span>

          {/* Cloud / Local Saved Status Indicator */}
          {saveStatus === 'saved' ? (
            <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0 ml-1 shadow-[0_0_8px_rgba(52,211,153,0.5)]" title="All changes saved to disk" />
          ) : saveStatus === 'saving' ? (
            <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping shrink-0 ml-1" title="Saving..." />
          ) : (
            <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0 ml-1 shadow-[0_0_8px_rgba(251,191,36,0.5)]" title="Unsaved changes (Auto-saved on compile or Ctrl+S)" />
          )}
        </div>

        {/* Dedicated Compiler / Language Dropdown Tab (Ctrl+Shift+L) */}
        <div className="relative shrink-0" ref={languageMenuRef}>
          <button
            onClick={() => {
              setShowLanguageMenu(!showLanguageMenu);
              if (!showLanguageMenu) {
                setLangSearch('');
                setTimeout(() => langSearchInputRef.current?.focus(), 50);
              }
            }}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 text-[11px] font-mono text-cyan-600 dark:text-cyan-300 transition shadow-sm min-h-[34px] group shrink-0"
            title="Switch Compiler / Language (Ctrl+Shift+L)"
            aria-label="Language Selector"
          >
            <span className="w-2 h-2 rounded-full bg-cyan-400 group-hover:scale-125 transition-transform" />
            <span className="font-bold">{currentLangDef.name}</span>
            <span className="text-[9px] px-1.5 py-0.2 rounded bg-ide-surface/80 text-ide-muted border border-ide-border hidden xl:inline">
              {currentLangDef.id === 'cpp'
                ? engine === 'native'
                  ? 'g++20'
                  : 'VM'
                : currentLangDef.id === 'pseudocode'
                ? dialect.toUpperCase()
                : currentLangDef.runtime.split(' ')[0]}
            </span>
            <ChevronDown
              size={11}
              className={`transition-transform duration-200 text-ide-muted ${showLanguageMenu ? 'rotate-180' : ''}`}
            />
          </button>

          {/* Searchable Categorized Language Dropdown Menu */}
          {showLanguageMenu && (
            <div className="absolute top-full left-0 mt-2 w-80 sm:w-96 max-w-[calc(100vw-24px)] rounded-2xl bg-white/95 dark:bg-[#090d16]/95 border border-slate-200 dark:border-white/[0.12] backdrop-blur-2xl shadow-2xl p-2.5 z-50 animate-in fade-in zoom-in-95 duration-150 max-h-[80vh] flex flex-col">
              {/* Header */}
              <div className="flex items-center justify-between pb-2 mb-2 border-b border-ide-border">
                <span className="text-xs font-bold text-ide-text flex items-center gap-1.5">
                  <Terminal size={13} className="text-cyan-400" />
                  Compiler &amp; Runtimes
                </span>
                <kbd className="text-[9px] font-mono text-ide-muted bg-ide-surface px-1.5 py-0.5 rounded border border-ide-border">
                  Ctrl+Shift+L
                </kbd>
              </div>

              {/* Search Bar */}
              <div className="relative mb-2">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ide-muted" />
                <input
                  ref={langSearchInputRef}
                  type="text"
                  value={langSearch}
                  onChange={(e) => setLangSearch(e.target.value)}
                  placeholder="Search languages (e.g. C++, Python, Rust)..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-ide-surface/80 border border-ide-border text-xs text-ide-text placeholder:text-ide-muted focus:outline-none focus:border-cyan-500/50"
                />
              </div>

              {/* Category Filter Pills */}
              <div className="flex items-center gap-1 overflow-x-auto pb-1.5 mb-2 no-scrollbar border-b border-ide-border">
                {[{ id: 'all', title: 'All' }, ...LANGUAGE_CATEGORIES].map((cat) => (
                  <button
                    key={cat.id}
                    onClick={() => setSelectedLangCategory(cat.id)}
                    className={`px-2 py-0.5 rounded-lg text-[10px] font-mono whitespace-nowrap transition ${
                      selectedLangCategory === cat.id
                        ? 'bg-cyan-500/20 text-cyan-600 dark:text-cyan-300 font-bold border border-cyan-500/40'
                        : 'text-ide-muted hover:text-ide-text'
                    }`}
                  >
                    {cat.title}
                  </button>
                ))}
              </div>

              {/* Dialect Sub-selector & Auto-Output if Pseudocode is selected */}
              {language === 'pseudocode' && (
                <div className="p-2 mb-2 rounded-xl bg-amber-500/10 border border-amber-500/25 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-amber-600 dark:text-amber-300 flex items-center gap-1">
                      <Sliders size={12} />
                      Dialect Mode:
                    </span>
                    {onToggleAutoOutput && (
                      <button
                        onClick={onToggleAutoOutput}
                        className={`text-[9px] font-mono px-2 py-0.5 rounded-md border transition ${
                          autoOutput
                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 font-bold'
                            : 'bg-ide-surface text-ide-muted border-ide-border'
                        }`}
                      >
                        Auto-Output: {autoOutput ? 'ON' : 'OFF'}
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {PSEUDOCODE_DIALECTS.map((d) => (
                      <button
                        key={d.id}
                        onClick={() => {
                          if (onSelectDialect) onSelectDialect(d.id);
                        }}
                        className={`p-1.5 rounded-lg text-left text-[10px] font-mono transition ${
                          dialect === d.id
                            ? 'bg-amber-500/25 text-amber-700 dark:text-amber-200 border border-amber-500/40 font-bold'
                            : 'hover:bg-ide-hover text-ide-muted'
                        }`}
                      >
                        <div className="truncate">{d.name}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Language List */}
              <div className="overflow-y-auto space-y-1 custom-scrollbar flex-1 max-h-60 pr-1">
                {filteredLanguages.map((lang) => {
                  const isCurrent = lang.id === language;
                  return (
                    <div
                      key={lang.id}
                      className={`flex items-center justify-between p-2 rounded-xl border transition group ${
                        isCurrent
                          ? 'bg-cyan-500/15 border-cyan-500/30'
                          : 'hover:bg-ide-hover border-transparent'
                      }`}
                    >
                      <button
                        onClick={() => {
                          if (onSelectLanguage) onSelectLanguage(lang.id);
                          setShowLanguageMenu(false);
                        }}
                        className="flex-1 text-left flex items-center gap-2 min-w-0"
                      >
                        <div
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isCurrent ? 'bg-cyan-400 shadow-[0_0_8px_rgba(56,189,248,0.8)]' : 'bg-white/20'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold text-ide-text">
                              {lang.name}
                            </span>
                            {isCurrent && <Check size={12} className="text-cyan-400" />}
                          </div>
                          <span className="text-[10px] font-mono text-ide-muted block truncate">
                            {lang.runtime}
                          </span>
                        </div>
                      </button>

                      {/* Quick Load Starter Button */}
                      <button
                        onClick={() => {
                          if (onSelectLanguage) onSelectLanguage(lang.id);
                          const starter = POLYGLOT_STARTERS[lang.id];
                          if (starter) {
                            onSelectTemplate(starter, `${lang.name} Starter`);
                          }
                          setShowLanguageMenu(false);
                        }}
                        className="text-[10px] font-mono px-2 py-1 rounded-lg bg-ide-surface hover:bg-cyan-500/20 text-ide-muted hover:text-cyan-300 border border-ide-border shrink-0 ml-2 transition opacity-80 group-hover:opacity-100"
                        title={`Switch and load ${lang.name} starter template`}
                      >
                        Starter
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Template Selector Dropdown */}
        <div className="relative shrink-0 hidden md:block" ref={templateMenuRef}>
          <button
            onClick={() => setShowTemplateMenu(!showTemplateMenu)}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-ide-surface/60 hover:bg-ide-hover border border-ide-border text-[11px] font-mono text-ide-text transition shadow-sm min-h-[34px] sm:min-h-0"
            title="Load Pre-configured Starter Template"
          >
            <Code2 size={12} className="text-cyan-500 dark:text-cyan-400" />
            <span className="hidden xl:inline">Templates</span>
            <ChevronDown size={11} className={`transition-transform duration-200 ${showTemplateMenu ? 'rotate-180' : ''}`} />
          </button>

          {showTemplateMenu && (
            <div className="absolute top-full left-0 mt-2 w-72 max-w-[calc(100vw-24px)] rounded-2xl bg-white/95 dark:bg-[#090d16]/95 border border-slate-200 dark:border-white/[0.12] backdrop-blur-2xl shadow-2xl p-2 z-50 animate-in fade-in zoom-in-95 duration-150 max-h-[75vh] overflow-y-auto custom-scrollbar">
              <div className="px-2 py-1.5 border-b border-ide-border mb-1">
                <span className="text-[10px] font-mono text-ide-muted uppercase tracking-wider">
                  C++ Starter Templates
                </span>
              </div>
              <div className="space-y-1">
                {CPP_TEMPLATES.map((tmpl) => (
                  <button
                    key={tmpl.id}
                    onClick={() => {
                      onSelectTemplate(tmpl.code, tmpl.name);
                      setShowTemplateMenu(false);
                    }}
                    className="w-full text-left p-2 rounded-xl hover:bg-ide-hover transition group flex flex-col gap-0.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-ide-text group-hover:text-cyan-500 dark:group-hover:text-cyan-300 transition">
                        {tmpl.name}
                      </span>
                      <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-ide-surface text-ide-muted border border-ide-border">
                        {tmpl.category}
                      </span>
                    </div>
                    <span className="text-[10px] text-ide-muted line-clamp-1">
                      {tmpl.description}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 2. CENTER ZONE: Compile & Run + Visualize + Engine Toggle + Auto-Output Toggle */}
      {/* DO NOT MODIFY - LOCKED FOR ANIMATION/GLITCH FIX */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 z-10">
        {/* Moving Border Aceternity Compile & Run Button */}
        <div className="relative group p-[1px] rounded-2xl overflow-hidden shadow-lg shadow-cyan-950/40 shrink-0">
          <div className="absolute inset-0 bg-gradient-to-r from-cyan-500 via-indigo-500 to-purple-500 animate-[spin_4s_linear_infinite] opacity-75 group-hover:opacity-100 transition-opacity" />
          <button
            onClick={onRun}
            disabled={isRunning}
            className="relative flex items-center gap-2 px-3 sm:px-4 py-1.5 rounded-2xl bg-[#080d1a] hover:bg-[#0c1424] text-xs font-semibold text-white transition active:scale-95 disabled:opacity-50 min-h-[34px]"
            title="Compile and Execute Workspace (Ctrl+Enter)"
          >
            <Play size={13} className="text-cyan-400 fill-cyan-400 group-hover:scale-110 transition-transform" />
            <span className="font-mono">{isRunning ? 'Running...' : 'Run'}</span>
            <span className="text-[10px] font-mono text-[#64748b] hidden md:inline ml-0.5">Ctrl+↵</span>
          </button>
        </div>

        {/* Visualize / Step Debug Button */}
        <button
          onClick={onStepDebug}
          disabled={isRunning}
          className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-2xl bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/30 text-xs font-mono text-purple-200 transition active:scale-95 disabled:opacity-50 shadow-sm min-h-[34px] shrink-0"
          title="Step-by-step Time Travel Variable & Memory Visualizer"
        >
          <Sparkles size={13} className="text-purple-400" />
          <span className="hidden md:inline">Visualize</span>
        </button>

        {/* 💀 Grammar Checker Action Pill */}
        {onTriggerGrammarCheck && (
          <button
            onClick={onTriggerGrammarCheck}
            className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-2xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-xs font-mono text-amber-300 transition active:scale-95 shadow-sm min-h-[34px] shrink-0"
            title="Grammar Checker 💀: Scan code for cursed variable names, typos, chaotic comments & broken English"
          >
            <span className="text-sm">💀</span>
            <span className="hidden lg:inline font-semibold">Grammar Checker</span>
          </button>
        )}

        {/* Pseudocode Live Auto-Output Toggle Pill in Center Bar */}
        {language === 'pseudocode' && onToggleAutoOutput && (
          <button
            onClick={onToggleAutoOutput}
            className={`hidden sm:flex items-center gap-1 px-2.5 py-1 rounded-xl border text-[11px] font-mono transition min-h-[34px] shrink-0 ${
              autoOutput
                ? 'bg-amber-500/15 border-amber-500/30 text-amber-600 dark:text-amber-300 shadow-sm'
                : 'bg-ide-surface/60 border-ide-border text-ide-muted hover:text-ide-text'
            }`}
            title="Auto-output input variables for textbook/IGCSE prompts"
          >
            <span>Auto-Echo:</span>
            <span className="font-bold">{autoOutput ? 'ON' : 'OFF'}</span>
          </button>
        )}

        {/* Engine Toggle Pill: Introspective VM vs Native g++ (Only for C/C++) */}
        {(language === 'cpp' || language === 'c') && (
          <div className="hidden lg:flex items-center p-0.5 rounded-xl bg-white/[0.04] border border-white/[0.08] text-[11px] font-mono min-h-[34px] shrink-0">
            <button
              onClick={() => onToggleEngine('introspective')}
              className={`px-2.5 py-1 rounded-lg transition ${
                engine === 'introspective'
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40 shadow-sm'
                  : 'text-[#94a3b8] hover:text-white'
              }`}
              title="Introspective AST & Memory VM (Instant step debugging)"
            >
              VM
            </button>
            <button
              onClick={() => onToggleEngine('native')}
              className={`px-2.5 py-1 rounded-lg transition ${
                engine === 'native'
                  ? 'bg-purple-500/20 text-purple-200 border border-purple-500/40 shadow-sm'
                  : 'text-[#94a3b8] hover:text-white'
              }`}
              title="Native g++ Compiler Pipeline (Full C++20 standard)"
            >
              g++
            </button>
          </div>
        )}
      </div>

      {/* 3. RIGHT ZONE: Command Palette + Share + Export + Telemetry Popover + AI Toggle + Settings */}
      {/* DO NOT MODIFY - LOCKED FOR ANIMATION/GLITCH FIX */}
      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 z-10">
        {/* Command Palette Button (Ctrl+K) */}
        {onOpenCommandPalette && (
          <button
            onClick={onOpenCommandPalette}
            className="hidden lg:flex items-center gap-1 px-2 py-1 rounded-xl bg-ide-surface/60 hover:bg-ide-hover border border-ide-border text-[11px] font-mono text-ide-muted hover:text-ide-text transition min-h-[34px] shrink-0"
            title="Open Command Palette (Ctrl+Shift+P / Ctrl+K)"
          >
            <Search size={13} className="text-cyan-400" />
            <span className="text-[10px] hidden xl:inline">Ctrl+K</span>
          </button>
        )}
        {/* Share Compressed Link Button */}
        <button
          onClick={onShareCode}
          className="p-1.5 rounded-xl hover:bg-white/[0.08] text-[#94a3b8] hover:text-cyan-300 transition min-h-[34px] min-w-[34px] flex items-center justify-center shrink-0"
          title="Copy Instant 1-Click Shareable Code Link (#code=...)"
        >
          <Share2 size={14} />
        </button>

        {/* Download .cpp File */}
        <button
          onClick={onExportFile}
          className="p-1.5 rounded-xl hover:bg-white/[0.08] text-[#94a3b8] hover:text-cyan-300 transition min-h-[34px] min-w-[34px] flex items-center justify-center shrink-0"
          title="Download Active File as .cpp"
        >
          <Download size={14} />
        </button>

        {/* Telemetry Status Popover Pill */}
        <div className="relative shrink-0" ref={telemetryRef}>
          <button
            onClick={() => setShowTelemetryPopover(!showTelemetryPopover)}
            className="flex items-center gap-1.5 px-2 py-1 rounded-xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.06] text-[10px] font-mono text-[#94a3b8] hover:text-white transition min-h-[34px]"
            title="View Workspace Telemetry & Remote Bridge Status"
          >
            <Activity size={12} className="text-emerald-400" />
            <span className="hidden sm:inline">{fps} FPS</span>
          </button>

          {showTelemetryPopover && (
            <div className="absolute top-full right-0 mt-2 w-64 max-w-[calc(100vw-24px)] rounded-2xl bg-[#090d16]/95 border border-white/[0.12] backdrop-blur-2xl shadow-2xl p-3 z-50 animate-in fade-in zoom-in-95 duration-150 text-xs">
              <div className="flex items-center justify-between pb-2 mb-2 border-b border-white/[0.06]">
                <span className="font-semibold text-white">System Telemetry</span>
                <span className="text-[10px] font-mono text-emerald-400">{fps} FPS</span>
              </div>
              <div className="space-y-2 font-mono text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="text-[#94a3b8]">WebSocket:</span>
                  <span className={wsStatus === 'connected' ? 'text-emerald-400' : 'text-amber-400'}>
                    {wsStatus}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#94a3b8]">Live Voice:</span>
                  <button
                    onClick={onToggleLiveVoice}
                    className={`px-1.5 py-0.5 rounded text-[10px] transition ${
                      isLiveVoiceActive
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                        : 'bg-white/[0.04] text-[#64748b]'
                    }`}
                  >
                    {isLiveVoiceActive ? 'Active' : 'Off'}
                  </button>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#94a3b8]">Remote Takeover:</span>
                  <button
                    onClick={onToggleRemoteControl}
                    className={`px-1.5 py-0.5 rounded text-[10px] transition ${
                      isRemoteControlGranted
                        ? 'bg-purple-500/20 text-purple-300 border border-purple-500/40'
                        : 'bg-white/[0.04] text-[#64748b]'
                    }`}
                  >
                    {isRemoteControlGranted ? 'Granted' : 'Revoked'}
                  </button>
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-white/[0.06]">
                  <span className="text-[#94a3b8]">Zen Mode (Ctrl+\):</span>
                  <button
                    onClick={onToggleZenMode}
                    className="p-1 rounded text-cyan-300 hover:text-white"
                  >
                    {zenMode ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 1-Click Theme Toggle Pill (Light / Dark) */}
        <button
          type="button"
          onClick={onToggleTheme}
          className="p-1.5 rounded-xl hover:bg-ide-hover text-ide-muted hover:text-ide-text transition flex items-center justify-center border border-transparent hover:border-ide-border min-h-[34px] min-w-[34px] shrink-0"
          title={theme === 'light' ? 'Switch to Dark Mode (Obsidian)' : 'Switch to Light Mode (Daylight)'}
          aria-label="Toggle Theme"
        >
          {theme === 'light' ? (
            <Moon size={14} className="text-indigo-600 hover:-rotate-12 transition-transform" />
          ) : (
            <Sun size={14} className="text-amber-400 hover:rotate-45 transition-transform" />
          )}
        </button>

        {/* AI Assistant Sidebar Toggle Button */}
        {onToggleAgentPanel && (
          <button
            type="button"
            onClick={onToggleAgentPanel}
            className={`p-1.5 rounded-xl border transition flex items-center justify-center shrink-0 min-h-[34px] min-w-[34px] ${
              showAgentPanel
                ? 'bg-purple-500/15 border-purple-500/30 text-purple-600 dark:text-purple-300 shadow-sm'
                : 'bg-ide-surface/60 border-ide-border text-ide-muted hover:text-ide-text'
            }`}
            title={showAgentPanel ? 'Hide AI Copilot' : 'Show AI Copilot'}
            aria-label="Toggle AI Copilot"
          >
            <Bot size={14} />
          </button>
        )}

        {/* Settings & Active Tier Badge */}
        <button
          onClick={onOpenSettings}
          className="flex items-center gap-1.5 p-1.5 rounded-xl hover:bg-ide-hover text-ide-muted hover:text-ide-text transition border border-transparent hover:border-ide-border min-h-[34px] shrink-0"
          title="Open Vault Settings & Model Config (Ctrl+,)"
        >
          {renderTierBadge()}
          <SettingsIcon size={14} className="hover:rotate-45 transition-transform" />
        </button>
      </div>
    </header>
  );
};

export { LiquidNavbar as Component };
export default LiquidNavbar;
