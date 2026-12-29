"use client";
// The AI core (the Coordinator) for HR › AI Control Room: a noise-displaced wireframe blob in three.js.
// Loaded only on /hr/ai through next/dynamic (ssr: false) — see ControlCore.tsx — so three.js stays out of every
// other page's bundle. It shows real state only: calm drift when idle, a pulse while a run is actually in
// progress, livelier while urgent items wait (the red ring around it is drawn by ControlCore — the blob itself never
// turns red). Rendering stops while the tab is hidden or the core
// is off-screen. Reduced motion never loads this file (ControlCore shows a static drawing instead).
// Colours come from the theme (CSS variables --cr-core-* on .cr-panel, globals.css) — no hex here —
// and are read again whenever <html data-theme> changes, so the core follows the theme toggle without a reload.
import { useEffect, useRef } from "react";
import * as THREE from "three";
import type { CoreState } from "@/lib/controlRoom";

// Theme colours are display (sRGB) colours and the custom shaders output them as they are: no linear conversion,
// or a dark teal would come out near-black (and read as grey on the cream panel). three.js is only used here.
THREE.ColorManagement.enabled = false;

const noiseGLSL = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0); const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857; vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z);
  vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0; vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0); m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
float fbm(vec3 p){ return snoise(p)*0.6 + snoise(p*2.03)*0.28 + snoise(p*4.11)*0.12; }
`;

const vertexShader = /* glsl */ `
uniform float uTime; uniform float uAmp; uniform float uFreq; uniform float uPulse;
varying float vDisp; varying vec3 vNormalW; varying vec3 vPosW;
${noiseGLSL}
void main(){
  vec3 p = position;
  float d = fbm(p*uFreq + vec3(0.0, uTime*0.25, uTime*0.15));
  float tendril = fbm(p*2.15 + vec3(uTime*0.18, -uTime*0.12, uTime*0.08));
  float beat = sin(uTime*7.0 + p.y*4.0 + tendril*3.0) * uPulse * 0.05;
  vDisp = d;
  vec3 displaced = p + normal * (d*uAmp + tendril*0.03 + beat);
  vec4 world = modelMatrix * vec4(displaced,1.0);
  vPosW = world.xyz;
  vNormalW = normalize(mat3(modelMatrix)*normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const fragmentShader = /* glsl */ `
uniform vec3 uColorA; uniform vec3 uColorB; uniform vec3 uColorC; uniform float uTime; uniform float uOpacity; uniform float uPulse;
varying float vDisp; varying vec3 vNormalW; varying vec3 vPosW;
${noiseGLSL}
void main(){
  vec3 viewDir = normalize(cameraPosition - vPosW);
  float fres = pow(1.0 - clamp(dot(viewDir, normalize(vNormalW)),0.0,1.0), 2.1);
  float band = smoothstep(-0.5, 0.65, vDisp);
  vec3 col = mix(uColorA, uColorB, band);
  col = mix(col, uColorC, fres);
  float flow = fbm(vPosW*3.0 + vec3(-uTime*0.22, uTime*0.16, uTime*0.12));
  float veins = smoothstep(0.62, 0.78, abs(sin(flow*12.0 + uTime*1.7)));
  col = mix(col, uColorC, veins * (0.2 + fres*0.4 + uPulse*0.2));
  float alpha = clamp(0.28 + fres*1.1 + veins*0.16 + uPulse*0.08, 0.0, 1.0) * uOpacity;
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

/** A soft, solid inner core: brightest in the middle, fading to the rim (reads as a glowing "AI core"). */
const glowVertex = /* glsl */ `
varying vec3 vNormalW; varying vec3 vPosW;
void main(){ vec4 w = modelMatrix*vec4(position,1.0); vPosW=w.xyz; vNormalW=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }
`;
const glowFragment = /* glsl */ `
uniform vec3 uGlow; uniform float uGlowOpacity; uniform float uTime; uniform float uPulse;
varying vec3 vNormalW; varying vec3 vPosW;
void main(){
  vec3 viewDir = normalize(cameraPosition - vPosW);
  float facing = clamp(dot(viewDir, normalize(vNormalW)), 0.0, 1.0);
  float breathe = 0.88 + 0.12*sin(uTime*1.6) + uPulse*0.18*sin(uTime*7.0);
  float a = uGlowOpacity * pow(facing, 1.6) * breathe;
  gl_FragColor = vec4(uGlow * a, a); // premultiplied (the canvas is), so a soft teal stays teal, not washed-out white
}
`;
/** Thin wireframe strokes in one colour, a little stronger at the silhouette. */
const wireFragment = /* glsl */ `
uniform vec3 uWire; uniform float uWireOpacity;
varying float vDisp; varying vec3 vNormalW; varying vec3 vPosW;
void main(){
  vec3 viewDir = normalize(cameraPosition - vPosW);
  float fres = pow(1.0 - clamp(dot(viewDir, normalize(vNormalW)),0.0,1.0), 1.4);
  float a = uWireOpacity * (0.35 + 0.65*fres);
  gl_FragColor = vec4(uWire * a, a);
}
`;

type Palette = { a: string; b: string; c: string; opacity: number; mesh: number; wire: string; wireOpacity: number; detail: number; glow: string; glowOpacity: number; halo: string; haloOpacity: number; haloKind: "sparse" | "sphere" };
/** The core's look for the current theme, all from CSS variables on .cr-panel (globals.css). Light: a few thin teal
 *  lines, a soft teal inner core and a sparse particle halo. Dark: the dense light wireframe, plus the same inner core. */
function readPalette(el: Element): Palette {
  const css = getComputedStyle(el);
  const v = (name: string) => css.getPropertyValue(name).trim() || css.color;
  const n = (name: string, d: number) => {
    const x = Number(css.getPropertyValue(name).trim());
    return Number.isFinite(x) && css.getPropertyValue(name).trim() !== "" ? x : d;
  };
  return {
    a: v("--cr-core-a"),
    b: v("--cr-core-b"),
    c: v("--cr-core-c"),
    opacity: n("--cr-core-opacity", 1),
    mesh: n("--cr-core-mesh-opacity", 1),
    wire: v("--cr-core-wire"),
    wireOpacity: n("--cr-core-wire-opacity", 0.3),
    detail: Math.max(1, Math.min(32, Math.round(n("--cr-core-wire-detail", 24)))),
    glow: v("--cr-core-glow"),
    glowOpacity: n("--cr-core-glow-opacity", 0.25),
    halo: v("--cr-core-halo"),
    haloOpacity: n("--cr-core-halo-opacity", 0.5),
    haloKind: css.getPropertyValue("--cr-core-halo-kind").trim() === "sparse" ? "sparse" : "sphere",
  };
}

/** Halo points: a sparse random shell (light) or an even dot sphere (dark). Seeded, so it's the same every time. */
function haloGeometry(kind: "sparse" | "sphere"): THREE.BufferGeometry {
  if (kind === "sphere") return new THREE.IcosahedronGeometry(1.45, 20);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const N = 260;
  const pos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const u = rnd() * 2 - 1;
    const th = rnd() * Math.PI * 2;
    const r = 1.32 + rnd() * 0.34;
    const s = Math.sqrt(1 - u * u);
    pos.set([r * s * Math.cos(th), r * u, r * s * Math.sin(th)], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  return g;
}

/** Per state: how far the surface moves, how fast time runs, how much it beats. Idle is a slow drift. */
const MOTION: Record<CoreState, { amp: number; speed: number; pulse: number }> = {
  idle: { amp: 0.16, speed: 0.35, pulse: 0 },
  attention: { amp: 0.2, speed: 0.45, pulse: 0 },
  working: { amp: 0.34, speed: 1.1, pulse: 1 },
};

/**
 * `ripple`: change it to make the core squash and ripple once (a short spike of the surface's displacement — when the
 * team leaves or comes back). `calm`: the team is out, so the core moves a little less.
 */
export default function CoreBlob({ state, className, onFail, ripple = 0, calm = false }: { state: CoreState; className?: string; onFail?: () => void; ripple?: number; calm?: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef(state);
  const calmRef = useRef(calm);
  const rippleAt = useRef(-1e9);
  useEffect(() => {
    stateRef.current = state;
    calmRef.current = calm;
  }, [state, calm]);
  useEffect(() => {
    if (ripple) rippleAt.current = performance.now();
  }, [ripple]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      onFail?.(); // no WebGL: the caller shows the static drawing
      return;
    }
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(0, 0, 4.2);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // built-in materials (the halo points) output as-is too
    const canvas = renderer.domElement;
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    host.appendChild(canvas);

    const color = (css: string) => new THREE.Color(css);
    let pal = readPalette(host);
    const INK = pal;
    // Theme toggle: read the variables again; the frame loop eases to the new colours.
    const themeWatch = new MutationObserver(() => {
      pal = readPalette(host);
      ensureCore();
      if (!raf) frame(performance.now()); // paused (hidden/off-screen): still repaint once
      if (!playing()) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    });
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const uniforms = {
      uTime: { value: 0 },
      uAmp: { value: MOTION.idle.amp },
      uFreq: { value: 1.35 },
      uPulse: { value: 0 },
      uOpacity: { value: pal.opacity * pal.mesh },
      uColorA: { value: color(INK.a) },
      uColorB: { value: color(INK.b) },
      uColorC: { value: color(INK.c) },
    };
    // 1. The soft inner core (both themes).
    const glowUniforms = { uGlow: { value: color(pal.glow) }, uGlowOpacity: { value: pal.glowOpacity }, uTime: uniforms.uTime, uPulse: uniforms.uPulse };
    const glowGeo = new THREE.SphereGeometry(0.62, 48, 32);
    const glowMat = new THREE.ShaderMaterial({ vertexShader: glowVertex, fragmentShader: glowFragment, uniforms: glowUniforms, transparent: true, premultipliedAlpha: true, depthWrite: false });
    const glow = new THREE.Mesh(glowGeo, glowMat);
    glow.renderOrder = 0;
    scene.add(glow);

    // 2. The dense surface (dark mode's look; hidden in light mode, where --cr-core-mesh-opacity is 0). Its ~250k
    //    vertices are built only when a theme shows it, so light mode never pays for them on the main thread.
    let geo: THREE.BufferGeometry = new THREE.BufferGeometry();
    const coreMat = new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, transparent: true, premultipliedAlpha: true, depthWrite: false });
    const core = new THREE.Mesh(geo, coreMat);
    function ensureCore() {
      if (pal.mesh <= 0.01 || geo.getAttribute("position")) return;
      geo.dispose();
      geo = new THREE.IcosahedronGeometry(1, 64);
      core.geometry = geo;
    }
    ensureCore();
    core.renderOrder = 1;
    core.visible = pal.mesh > 0.01;
    scene.add(core);

    // 3. The wireframe shell — two variants built once, shown by theme: few thin strokes (light, low detail) or the
    //    dense dark-mode shell. Switching only changes visibility (no geometry is rebuilt on a theme toggle).
    const wireUniforms = { uTime: uniforms.uTime, uAmp: { value: 0.2 }, uFreq: { value: 1.1 }, uPulse: uniforms.uPulse, uWire: { value: color(pal.wire) }, uWireOpacity: { value: pal.wireOpacity } };
    const shellMat = new THREE.ShaderMaterial({ vertexShader, fragmentShader: wireFragment, uniforms: wireUniforms, transparent: true, premultipliedAlpha: true, wireframe: true, depthWrite: false });
    const shellGeos = new Map<number, THREE.BufferGeometry>();
    const shells = new Map<number, THREE.Mesh>();
    const shellFor = (detail: number) => {
      let m = shells.get(detail);
      if (!m) {
        const g = new THREE.IcosahedronGeometry(1.12, detail);
        shellGeos.set(detail, g);
        m = new THREE.Mesh(g, shellMat);
        m.renderOrder = 2;
        scene.add(m);
        shells.set(detail, m);
      }
      return m;
    };

    // 4. The particle halo — a sparse shell (light) or the dot sphere (dark), also both built once.
    const dotsMat = new THREE.PointsMaterial({ color: color(pal.halo), size: 0.02, transparent: true, premultipliedAlpha: true, opacity: pal.haloOpacity, depthWrite: false });
    const halos = { sparse: new THREE.Points(haloGeometry("sparse"), dotsMat), sphere: new THREE.Points(haloGeometry("sphere"), dotsMat) };
    scene.add(halos.sparse, halos.sphere);
    const reshape = () => {
      const current = shellFor(pal.detail);
      for (const m of shells.values()) m.visible = m === current;
      halos.sparse.visible = pal.haloKind === "sparse";
      halos.sphere.visible = pal.haloKind === "sphere";
      dotsMat.size = pal.haloKind === "sparse" ? 0.03 : 0.012;
    };
    reshape();

    const resize = () => {
      const { clientWidth: w, clientHeight: h } = host;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    // Time advances only while drawing, so pausing doesn't make it jump.
    let t = 0;
    let last = performance.now();
    let raf = 0;
    const keys = ["a", "b", "c", "wire", "glow", "halo"] as const;
    const tint = Object.fromEntries(keys.map((k) => [k, color(pal[k])])) as Record<(typeof keys)[number], THREE.Color>;
    const target = Object.fromEntries(keys.map((k) => [k, color(pal[k])])) as Record<(typeof keys)[number], THREE.Color>;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      // Never negative: the first frame after play() can carry a timestamp a little before `last`, and a negative
      // step would make the easing below run away (the core would blow up into a filled square).
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      reshape();
      const m0 = MOTION[stateRef.current];
      const quiet = calmRef.current ? 0.75 : 1;
      // Ripple: a ~350 ms spike of the displacement, then back to the state's own motion.
      const since = now - rippleAt.current;
      const spike = since >= 0 && since < 350 ? Math.sin((Math.PI * since) / 350) : 0;
      const m = { amp: m0.amp * quiet + spike * 0.32, speed: m0.speed * quiet + spike * 1.2, pulse: Math.max(m0.pulse, spike) };
      t += dt * m.speed;
      const k = 1 - Math.pow(0.02, dt); // ease towards the state's targets
      uniforms.uAmp.value += (m.amp - uniforms.uAmp.value) * (spike ? Math.min(1, k * 6) : k);
      uniforms.uPulse.value += (m.pulse - uniforms.uPulse.value) * k;
      uniforms.uTime.value = t;
      wireUniforms.uAmp.value = uniforms.uAmp.value * 1.2;
      uniforms.uOpacity.value += (pal.opacity * pal.mesh - uniforms.uOpacity.value) * k;
      core.visible = uniforms.uOpacity.value > 0.01;
      wireUniforms.uWireOpacity.value += (pal.wireOpacity - wireUniforms.uWireOpacity.value) * k;
      glowUniforms.uGlowOpacity.value += (pal.glowOpacity - glowUniforms.uGlowOpacity.value) * k;
      dotsMat.opacity += (pal.haloOpacity - dotsMat.opacity) * k;
      for (const key of keys) {
        target[key].set(pal[key]);
        tint[key].lerp(target[key], k);
      }
      uniforms.uColorA.value.copy(tint.a);
      uniforms.uColorB.value.copy(tint.b);
      uniforms.uColorC.value.copy(tint.c);
      wireUniforms.uWire.value.copy(tint.wire);
      glowUniforms.uGlow.value.copy(tint.glow);
      dotsMat.color.copy(tint.halo);
      core.rotation.y = t * 0.5;
      core.rotation.x = Math.sin(t * 0.35) * 0.2;
      for (const m of shells.values()) {
        m.rotation.y = -t * 0.3;
        m.rotation.z = t * 0.12;
      }
      halos.sparse.rotation.y = halos.sphere.rotation.y = t * 0.15;
      renderer.render(scene, camera);
    };

    // Draw only while the tab is visible and the core is on screen.
    let onScreen = true;
    const playing = () => document.visibilityState === "visible" && onScreen;
    const play = () => {
      if (raf || document.visibilityState !== "visible" || !onScreen) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const pause = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };
    const onVis = () => (document.visibilityState === "visible" ? play() : pause());
    document.addEventListener("visibilitychange", onVis);
    const io = new IntersectionObserver(([e]) => {
      onScreen = e.isIntersecting;
      if (onScreen) play();
      else pause();
    });
    io.observe(host);
    play();

    return () => {
      pause();
      themeWatch.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      io.disconnect();
      ro.disconnect();
      geo.dispose();
      glowGeo.dispose();
      glowMat.dispose();
      for (const g of shellGeos.values()) g.dispose();
      halos.sparse.geometry.dispose();
      halos.sphere.geometry.dispose();
      coreMat.dispose();
      shellMat.dispose();
      dotsMat.dispose();
      renderer.dispose();
      canvas.remove();
    };
  }, [onFail]);

  return <div ref={hostRef} className={className} aria-hidden="true" data-core-state={state} />;
}
