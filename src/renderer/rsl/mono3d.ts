/**
 * Signature 3D: the rsL monogram extruded with Three.js (vendored, pinned
 * three@0.169.0). Used ONLY on the splash, the About dialog and empty states —
 * never in working views. Idle turn 0.1 rad/s, pointer tilt ≤ 8°, paused when
 * off-screen or the tab is hidden, disposed on unmount. Without WebGL the
 * static SVG is shown; under reduced motion it renders once, without motion.
 */
import * as THREE from 'three';
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js';
import { MONOGRAM_PATHS, monogramSvg } from './brand';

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

export function mountMono3D(host: HTMLElement, opts: { reducedMotion: boolean }): Mono3D {
  host.textContent = '';
  if (!hasWebGL() || (window as unknown as { __rslNoWebGL?: boolean }).__rslNoWebGL) {
    host.innerHTML = monogramSvg('rsl-mono-static');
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
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  host.appendChild(renderer.domElement);
  renderer.domElement.setAttribute('role', 'img');
  renderer.domElement.setAttribute('aria-label', 'rsLozano monogram');

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, w / h, 1, 5000);
  camera.position.set(0, 0, 780);

  // Studio lighting.
  scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x1a1030, 1.2));
  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(300, 400, 600); scene.add(key);
  const rim = new THREE.DirectionalLight(0x9a7bff, 1.4); rim.position.set(-500, -200, -300); scene.add(rim);
  const fill = new THREE.PointLight(0x00d9f5, 1.2, 0, 0); fill.position.set(-300, 200, 400); scene.add(fill);

  const group = new THREE.Group();
  const loader = new SVGLoader();
  const height = 250; // monogram artwork height in SVG units
  const depth = height * 0.12;
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const gradMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, metalness: 0.35, roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.2 });
  const accentMat = new THREE.MeshPhysicalMaterial({ color: 0x00d9f5, metalness: 0.2, roughness: 0.25, clearcoat: 1, emissive: 0x00495a, emissiveIntensity: 0.6 });
  materials.push(gradMat, accentMat);
  const blue = new THREE.Color('#0755F5');
  const violet = new THREE.Color('#7524F4');

  for (const [d, accent] of MONOGRAM_PATHS) {
    const data = loader.parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${d}"/></svg>`);
    for (const p of data.paths) {
      for (const shape of SVGLoader.createShapes(p)) {
        const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 4, bevelSize: 3, bevelSegments: 3, curveSegments: 18 });
        if (!accent) {
          // Blue → violet across the artwork width (0..340), like the 2D gradient.
          const pos = geo.attributes.position as THREE.BufferAttribute;
          const cols = new Float32Array(pos.count * 3);
          const c = new THREE.Color();
          for (let i = 0; i < pos.count; i++) {
            c.copy(blue).lerp(violet, Math.min(1, Math.max(0, pos.getX(i) / 340)));
            cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
          }
          geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
        }
        geometries.push(geo);
        group.add(new THREE.Mesh(geo, accent ? accentMat : gradMat));
      }
    }
  }
  // SVG y-down → flip, centre on the artwork box (340 × 250).
  group.scale.set(1, -1, 1);
  group.position.set(-170, 125, -depth / 2);
  const pivot = new THREE.Group();
  pivot.add(group);
  scene.add(pivot);

  let raf = 0;
  let running = false;
  let visible = true;
  let last = performance.now();
  let targetX = 0, targetY = 0;
  const maxTilt = (8 * Math.PI) / 180;

  const frame = (t: number) => {
    const dt = Math.min(0.05, (t - last) / 1000);
    last = t;
    if (!opts.reducedMotion) {
      pivot.rotation.y += 0.1 * dt;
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
  if (!opts.reducedMotion) window.addEventListener('pointermove', onPointer);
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
