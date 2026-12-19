/* Animation 2: 4-Layer Interaction Profile Anatomy Explorer
 * Renders 4 synchronized Three.js WebGL views (x1 Graph, x2 Shape, x3 ESP, x4 Pharmacophores)
 * from EVO_BASE.structures.merged1 using a single offscreen WebGLRenderer blitted to the
 * 4 responsive cards with lockstep quaternion trackball rotation.
 */
import * as THREE from 'three';
import {
  createActor,
  addCameraLights,
  aspectFitDist,
  computeHomeView,
} from './mol-core.js';

const FOV = 38;
const LAYERS = [
  { id: 'x1', title: 'Molecular Structure' },
  { id: 'x2', title: 'Shape' },
  { id: 'x3', title: 'Electrostatics' },
  { id: 'x4', title: 'Pharmacophores' },
];

export function mount(root, base = window.EVO_BASE) {
  if (!root || !base || !base.structures?.merged1) return null;

  root.innerHTML = `
    <div class="fig-toolbar" style="justify-content:flex-end;">
      <div class="toolbar-right">
        <label class="chk-pill"><input type="checkbox" id="anat-spin" checked> Spin</label>
      </div>
    </div>

    <div class="anat-grid" id="anat-grid">
      ${LAYERS.map((l) => `
        <div class="anat-card" data-layer="${l.id}">
          <div class="anat-head">
            <span class="anat-title">${l.title}</span>
          </div>
          <canvas class="anat-cv" data-cv="${l.id}" aria-label="${l.title}"></canvas>
        </div>
      `).join('')}
    </div>

    <ul class="evo-legend">
      <li><span class="sw" style="background:#0E8A8A"></span>HBD</li>
      <li><span class="sw" style="background:#B8296B"></span>HBA</li>
      <li><span class="sw" style="background:#D98218"></span>Aromatic</li>
      <li><span class="sw" style="background:#2A9D58"></span>Halogen</li>
      <li><span class="sw" style="background:#4B525C"></span>Hydrophobe</li>
      <li><span class="sw sw-grad"></span>Electrostatic potential: − to +</li>
    </ul>
  `;

  const cardCanvases = {
    x1: root.querySelector('[data-cv="x1"]'),
    x2: root.querySelector('[data-cv="x2"]'),
    x3: root.querySelector('[data-cv="x3"]'),
    x4: root.querySelector('[data-cv="x4"]'),
  };

  /* Single offscreen WebGLRenderer shared across all 4 cards */
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 2000);
  addCameraLights(scene, camera);

  const molRoot = new THREE.Group();
  scene.add(molRoot);

  const actor = createActor(
    Object.assign({ posScale: base.posScale }, base.structures.merged1),
    { elements: base.elements, colors: base.colors, showH: true, espOpacity: 0.88 }
  );
  const center = actor.centroid(0);
  actor.group.position.copy(center).negate();
  molRoot.add(actor.group);

  const heavyPts = actor.getFrameAtoms(0)
    .filter((a) => a.el !== 'H')
    .map((a) => [a.x, a.y, a.z]);
  const { dir, up } = computeHomeView(heavyPts, 38);
  const radius = Math.max(actor.radiusFrom(center, 0, true), 2.8);

  let autoSpin = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const spinChk = root.querySelector('#anat-spin');
  spinChk.checked = autoSpin;

  const camUp = up.clone().normalize();
  const camRight = new THREE.Vector3().crossVectors(camUp, dir).normalize();
  const qTmp = new THREE.Quaternion();

  /* Lockstep quaternion trackball rotation on every card canvas */
  let dragging = false, lastX = 0, lastY = 0;
  Object.values(cardCanvases).forEach((cv) => {
    cv.addEventListener('pointerdown', (e) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      if (autoSpin && (Math.abs(dx) + Math.abs(dy) > 0)) {
        autoSpin = false;
        spinChk.checked = false;
      }
      qTmp.setFromAxisAngle(camUp, dx * 0.012);
      molRoot.quaternion.premultiply(qTmp);
      qTmp.setFromAxisAngle(camRight, dy * 0.012);
      molRoot.quaternion.premultiply(qTmp);
    });
    cv.addEventListener('pointerup', () => { dragging = false; });
    cv.addEventListener('pointercancel', () => { dragging = false; });
  });

  spinChk.addEventListener('change', (e) => { autoSpin = e.target.checked; });

  let visible = true;
  const io = new IntersectionObserver((es) => { visible = es[0].isIntersecting; }, { threshold: 0.02 });
  io.observe(root);

  let offW = 0, offH = 0;
  let alive = true;
  let lastNow = performance.now();

  const PANELS = [
    { id: 'x1', x1: 1, x3: 0, x4: 0, mix: null },
    { id: 'x2', x1: 0, x3: 1, x4: 0, mix: 0 },
    { id: 'x3', x1: 0, x3: 1, x4: 0, mix: 1 },
    { id: 'x4', x1: 0, x3: 0, x4: 1, mix: null },
  ];

  function tick(now) {
    if (!alive) return;
    requestAnimationFrame(tick);
    if (!visible) { lastNow = now; return; }
    const dt = Math.min(0.08, (now - lastNow) / 1000) || 0;
    lastNow = now;

    if (autoSpin && !dragging) {
      qTmp.setFromAxisAngle(camUp, dt * 0.42);
      molRoot.quaternion.premultiply(qTmp);
    }

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const sampleCv = cardCanvases.x1;
    const cssW = Math.max(100, Math.round(sampleCv.clientWidth || 220));
    const cssH = Math.max(100, Math.round(sampleCv.clientHeight || 210));
    const pw = Math.round(cssW * dpr);
    const ph = Math.round(cssH * dpr);

    if (pw !== offW || ph !== offH) {
      offW = pw; offH = ph;
      renderer.setSize(pw, ph, false);
    }

    const aspect = cssW / cssH;
    const dist = aspectFitDist(radius, FOV, aspect, 1.15);
    camera.aspect = aspect;
    camera.position.copy(dir).multiplyScalar(dist);
    camera.up.copy(up);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();

    for (const p of PANELS) {
      if (p.mix !== null) actor.setEspMix(p.mix);
      actor.setLayerOpacity('x1', p.x1);
      actor.setLayerOpacity('x3', p.x3);
      actor.setLayerOpacity('x4', p.x4);
      renderer.render(scene, camera);

      const cv = cardCanvases[p.id];
      if (cv.width !== pw || cv.height !== ph) {
        cv.width = pw;
        cv.height = ph;
      }
      const ctx = cv.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, pw, ph);
      ctx.drawImage(renderer.domElement, 0, 0);
    }
  }

  requestAnimationFrame((t) => { lastNow = t; tick(t); });

  function dispose() {
    alive = false;
    io.disconnect();
    actor.dispose();
    renderer.dispose();
  }

  return { dispose };
}
