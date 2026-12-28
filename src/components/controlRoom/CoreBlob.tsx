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
  gl_FragColor = vec4(col, alpha);
}
`;

type Palette = { a: string; b: string; c: string; opacity: number };
/** The core's colours for the current theme (light: ink/teal on cream; dark: light wireframe on black). */
function readPalette(el: Element): Palette {
  const css = getComputedStyle(el);
  const v = (name: string) => css.getPropertyValue(name).trim() || css.color;
  return { a: v("--cr-core-a"), b: v("--cr-core-b"), c: v("--cr-core-c"), opacity: Number(css.getPropertyValue("--cr-core-opacity")) || 1 };
}
/** Per state: how far the surface moves, how fast time runs, how much it beats. Idle is a slow drift. */
const MOTION: Record<CoreState, { amp: number; speed: number; pulse: number }> = {
  idle: { amp: 0.16, speed: 0.35, pulse: 0 },
  attention: { amp: 0.2, speed: 0.45, pulse: 0 },
  working: { amp: 0.34, speed: 1.1, pulse: 1 },
};

export default function CoreBlob({ state, className, onFail }: { state: CoreState; className?: string; onFail?: () => void }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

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
      uOpacity: { value: pal.opacity },
      uColorA: { value: color(INK.a) },
      uColorB: { value: color(INK.b) },
      uColorC: { value: color(INK.c) },
    };
    const geo = new THREE.IcosahedronGeometry(1, 96);
    const coreMat = new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, transparent: true, depthWrite: false });
    const core = new THREE.Mesh(geo, coreMat);
    scene.add(core);

    const shellUniforms = { ...uniforms, uAmp: { value: 0.2 }, uFreq: { value: 1.1 }, uOpacity: { value: 0.22 } };
    const shellGeo = new THREE.IcosahedronGeometry(1.16, 24);
    const shellMat = new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: shellUniforms, transparent: true, wireframe: true, depthWrite: false });
    const shell = new THREE.Mesh(shellGeo, shellMat);
    scene.add(shell);

    const dotsGeo = new THREE.IcosahedronGeometry(1.45, 20);
    const dotsMat = new THREE.PointsMaterial({ color: color(INK.c), size: 0.012, transparent: true, opacity: 0.5, depthWrite: false });
    const dots = new THREE.Points(dotsGeo, dotsMat);
    scene.add(dots);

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
    const tint = { a: color(INK.a), b: color(INK.b), c: color(INK.c) };
    const target = { a: color(INK.a), b: color(INK.b), c: color(INK.c) };
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const m = MOTION[stateRef.current];
      t += dt * m.speed;
      const k = 1 - Math.pow(0.02, dt); // ease towards the state's targets
      uniforms.uAmp.value += (m.amp - uniforms.uAmp.value) * k;
      uniforms.uPulse.value += (m.pulse - uniforms.uPulse.value) * k;
      uniforms.uTime.value = t;
      shellUniforms.uAmp.value = uniforms.uAmp.value * 1.35;
      uniforms.uOpacity.value += (pal.opacity - uniforms.uOpacity.value) * k;
      shellUniforms.uOpacity.value = 0.22 * uniforms.uOpacity.value;
      dotsMat.opacity = 0.5 * uniforms.uOpacity.value;
      target.a.set(pal.a);
      target.b.set(pal.b);
      target.c.set(pal.c);
      tint.a.lerp(target.a, k);
      tint.b.lerp(target.b, k);
      tint.c.lerp(target.c, k);
      uniforms.uColorA.value.copy(tint.a);
      uniforms.uColorB.value.copy(tint.b);
      uniforms.uColorC.value.copy(tint.c);
      dotsMat.color.copy(tint.c);
      core.rotation.y = t * 0.5;
      core.rotation.x = Math.sin(t * 0.35) * 0.2;
      shell.rotation.y = -t * 0.35;
      shell.rotation.z = t * 0.15;
      dots.rotation.y = t * 0.18;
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
      shellGeo.dispose();
      dotsGeo.dispose();
      coreMat.dispose();
      shellMat.dispose();
      dotsMat.dispose();
      renderer.dispose();
      canvas.remove();
    };
  }, [onFail]);

  return <div ref={hostRef} className={className} aria-hidden="true" data-core-state={state} />;
}
