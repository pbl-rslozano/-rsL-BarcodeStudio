/**
 * Signature 3D: the rsL Barcode Studio logo extruded with Three.js (vendored, pinned
 * three@0.169.0). Used ONLY on the splash, the About dialog and empty states —
 * never in working views. It turns into a barcode and back when it is clicked, and by itself when asked. Slow swing to both sides, pointer tilt ≤ 8°, paused when
 * off-screen or the tab is hidden, disposed on unmount. Without WebGL the
 * static SVG is shown; under reduced motion it renders once, without motion.
 */
import * as THREE from 'three';
import { LOGO_LABEL, logoHtml } from './brand';
import { LOGO_DISC, LOGO_SIZE, logoPlay, logoShapes, type LogoPoint, type LogoShape } from '../../shared/logo';

export interface Mono3D { dispose(): void }

/** Live WebGL renderers (leak check in acceptance tests). */
let live = 0;
(window as unknown as { __rsl3dLive?: () => number }).__rsl3dLive = () => live;

let webglOk: boolean | null = null;
export function hasWebGL(): boolean {
  if (webglOk !== null) return webglOk;
  try {
    const c = document.createElement('canvas');
    webglOk = !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch { webglOk = false; }
  return webglOk;
}

const DEPTH = { line: [1, 9], nucleus: [1, 12], dot: [1, 16], scan: [18, 21] } as const;
const CORNER = 6; // points per rounded corner

/** One part of the logo as a solid that can change shape on every frame. */
function solid(first: LogoShape): { mesh: THREE.Mesh; update(shape: LogoShape): void } {
  const line = first.kind === 'line';
  const ring = line ? first.points.length * 2 : CORNER * 4; // points round the outline
  const positions = new Float32Array((ring * 2 + 2) * 3);
  const index: number[] = [];
  const back = ring, front = 0, middle = ring * 2;
  for (let i = 0; i < ring; i++) {
    const j = (i + 1) % ring;
    index.push(front + i, front + j, back + i, front + j, back + j, back + i); // side
    if (!line) index.push(middle, front + i, front + j, middle + 1, back + i, back + j);
  }
  if (line) for (let i = 0, last = ring - 1; i < ring / 2 - 1; i++) for (const o of [front, back]) index.push(o + i, o + i + 1, o + last - i, o + i + 1, o + last - i - 1, o + last - i);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(index);
  const mat = new THREE.MeshPhysicalMaterial({ metalness: 0, roughness: 0.6, clearcoat: 0.15, clearcoatRoughness: 0.5, flatShading: true, side: THREE.DoubleSide, transparent: first.kind === 'scan' });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false; // its bounds change all the time
  const [low, high] = DEPTH[first.kind];
  const put = (i: number, x: number, y: number) => {
    y = LOGO_SIZE - y; // the artwork counts downwards, Three.js upwards
    positions.set([x, y, high], i * 3);
    positions.set([x, y, low], (i < ring ? i + ring : i + 1) * 3);
  };
  const update = (s: LogoShape) => {
    if (s.kind === 'line') {
      const p: LogoPoint[] = s.points;
      p.forEach(([x, y], i) => {
        const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const dx = (b[1] - a[1]) / len * s.width / 2, dy = (a[0] - b[0]) / len * s.width / 2;
        put(i, x + dx, y + dy);
        put(ring - 1 - i, x - dx, y - dy);
      });
    } else {
      for (let i = 0; i < ring; i++) {
        const corner = Math.floor(i / CORNER), a = (corner + (i % CORNER) / (CORNER - 1)) * Math.PI / 2;
        const sx = corner === 0 || corner === 3 ? 1 : -1, sy = corner < 2 ? 1 : -1;
        put(i, s.x + sx * (s.w / 2 - s.r) + s.r * Math.cos(a), s.y + sy * (s.h / 2 - s.r) + s.r * Math.sin(a));
      }
      put(middle, s.x, s.y);
      mat.opacity = s.opacity;
      mesh.visible = s.opacity > 0;
    }
    mat.color.set(s.color);
    geo.attributes.position.needsUpdate = true;
  };
  update(first);
  return { mesh, update };
}

export function mountMono3D(host: HTMLElement, opts: { reducedMotion: boolean; play?: 'once' | 'to-bars' }): Mono3D {
  host.textContent = '';
  if (!hasWebGL() || (window as unknown as { __rslNoWebGL?: boolean }).__rslNoWebGL) {
    host.innerHTML = logoHtml('rsl-mono-static');
    host.dataset.mode = 'static';
    return { dispose() { if (host.dataset.mode === 'static') host.textContent = ''; } };
  }
  host.dataset.mode = 'webgl';
  live++;
  const w = host.clientWidth || 200;
  const h = host.clientHeight || 160;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping; // the logo keeps its own colours
  host.appendChild(renderer.domElement);
  renderer.domElement.setAttribute('role', 'img');
  renderer.domElement.setAttribute('aria-label', LOGO_LABEL);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, w / h, 1, 5000);
  camera.position.set(0, 0, 780);

  // Studio lighting.
  scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x1a1030, 1.2));
  const key = new THREE.DirectionalLight(0xffffff, 3); key.position.set(300, 400, 600); scene.add(key);
  const rim = new THREE.DirectionalLight(0x9a7bff, 1.4); rim.position.set(-500, -200, -300); scene.add(rim);
  const fill = new THREE.PointLight(0x00d9f5, 0.3, 0, 0); fill.position.set(-300, 200, 400); scene.add(fill);

  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const add = (shape: THREE.Shape, color: string, depth: number, z: number): void => {
    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 1, bevelSize: 0.6, bevelOffset: -0.6, bevelSegments: 3, curveSegments: 48 });
    const mat = new THREE.MeshPhysicalMaterial({ color, metalness: 0, roughness: 0.6, clearcoat: 0.15, clearcoatRoughness: 0.5 });
    geometries.push(geo);
    materials.push(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.z = z;
    group.add(mesh);
  };
  const S = LOGO_SIZE;
  const { c, r, rim: edge, color: discColor, rimColor } = LOGO_DISC;
  const disc = new THREE.Shape();
  disc.absarc(c, S - c, r - edge, 0, Math.PI * 2, false);
  add(disc, discColor, 20, -20);
  const border = new THREE.Shape();
  border.absarc(c, S - c, r, 0, Math.PI * 2, false);
  border.holes.push(new THREE.Path().absarc(c, S - c, r - edge, 0, Math.PI * 2, true) as THREE.Path);
  add(border, rimColor, 22, -20);
  const parts = logoShapes().map(solid);
  for (const { mesh } of parts) {
    geometries.push(mesh.geometry);
    materials.push(mesh.material as THREE.Material);
    group.add(mesh);
  }
  // Centre it, and bring it to the height the camera is set up for.
  const scale = 350 / S;
  group.scale.setScalar(scale);
  group.position.set(-S * scale / 2, -S * scale / 2, 0);
  const pivot = new THREE.Group();
  pivot.add(group);
  scene.add(pivot);

  let raf = 0;
  let running = false;
  let visible = true;
  let last = performance.now();
  let swing = 0;
  let turn = 0; // added by dragging, eases back when let go
  let drag: { x: number; turn: number; moved: boolean } | null = null;
  let play = opts.play && !opts.reducedMotion ? 0 : -1; // 0..1 through the animation, -1 = at rest
  const toBars = opts.play === 'to-bars'; // the splash is short: fold quickly and stay a barcode
  let targetX = 0, targetY = 0;
  const maxTilt = (8 * Math.PI) / 180;

  const frame = (t: number) => {
    const dt = Math.min(0.05, (t - last) / 1000);
    const real = Math.max(0, Math.min(0.5, (t - last) / 1000)); // a slow PC skips frames instead of playing slowly
    last = t;
    if (!opts.reducedMotion) {
      swing += dt;
      if (!drag) turn *= Math.exp(-2.5 * dt);
      pivot.rotation.y = -0.35 * Math.cos(swing * 0.5) + turn;
      if (play >= 0) {
        play = Math.min(toBars ? 0.67 : 1, play + real / (toBars ? 2.6 : 4.5));
        const shapes = logoShapes(play < 1 ? logoPlay(play) : undefined);
        parts.forEach((p, i) => p.update(shapes[i]));
        if (play === 1) play = -1;
      }
      group.rotation.x += (targetX - group.rotation.x) * 0.08;
      group.rotation.y += (targetY - group.rotation.y) * 0.08;
    }
    renderer.render(scene, camera);
    if (running) raf = requestAnimationFrame(frame);
  };
  const start = () => {
    if (running || opts.reducedMotion || !visible || document.hidden) return;
    running = true; last = performance.now(); raf = requestAnimationFrame(frame);
  };
  const stop = () => { running = false; cancelAnimationFrame(raf); };

  // Gentle initial pose, then a first render (also the only one in reduced motion).
  pivot.rotation.y = -0.35;
  renderer.render(scene, camera);

  const onPointer = (e: PointerEvent) => {
    const r = host.getBoundingClientRect();
    const nx = ((e.clientX - r.left) / r.width) * 2 - 1;
    const ny = ((e.clientY - r.top) / r.height) * 2 - 1;
    targetY = Math.max(-1, Math.min(1, nx)) * maxTilt;
    targetX = Math.max(-1, Math.min(1, ny)) * maxTilt;
  };
  const onVis = () => (document.hidden ? stop() : start());
  const io = new IntersectionObserver((entries) => {
    visible = entries.some((e) => e.isIntersecting);
    if (visible) start(); else stop();
  });
  io.observe(host);
  // Drag turns the logo, a click turns the atom into a barcode and back.
  const canvas = renderer.domElement;
  const onDown = (e: PointerEvent) => { canvas.setPointerCapture(e.pointerId); drag = { x: e.clientX, turn, moved: false }; };
  const onDrag = (e: PointerEvent) => {
    if (!drag) return;
    if (Math.abs(e.clientX - drag.x) > 4) drag.moved = true;
    if (drag.moved) turn = drag.turn + (e.clientX - drag.x) * 0.012;
  };
  const onUp = () => { if (drag && !drag.moved && play < 0) play = 0; drag = null; };
  if (!opts.reducedMotion) {
    window.addEventListener('pointermove', onPointer);
    canvas.style.cursor = 'grab';
    canvas.style.touchAction = 'pan-y';
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onDrag);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', () => { drag = null; });
  }
  document.addEventListener('visibilitychange', onVis);
  start();

  (window as unknown as { __rsl3d?: { frames: () => number } }).__rsl3d = { frames: () => renderer.info.render.frame };

  let disposed = false;
  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      stop();
      io.disconnect();
      window.removeEventListener('pointermove', onPointer);
      document.removeEventListener('visibilitychange', onVis);
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      live--;
      host.textContent = '';
    },
  };
}
