/* Case Studies Explorer: Interactive 3D Protein + Reference Ligand + Interaction Profile Viewer
 * Supports mounting either a multi-tab explorer (e.g. ['dual', 'selectivity']) or a single
 * dedicated case study (['hopping']) while sharing 1 module-level offscreen WebGLRenderer.
 */
import * as THREE from 'three';
import { TrackballControls } from 'three/addons/controls/TrackballControls.js';
import { createActor, addCameraLights, aspectFitDist, computeHomeView } from './mol-core.js';
import { buildRibbon } from './ribbon.js';
import { createRibbon } from './shading.js';

const FOV = 38;
const EASE = 6.5;

const CASES = {
  dual: {
    label: '1. Dual-Target (AND)',
    defaultSurf: 'esp',
    note: 'Dual-target AND composition aligns the bound interaction profiles of tubulin inhibitor 9N5 (PDB: 5O7A) and PARP1 inhibitor MC2050 (PDB: 6XVW) to generate single scaffolds satisfying both pockets.',
    left: {
      key: 'dual_5o7a',
      badge: 'Tubulin · 5O7A',
      cls: 'is-blue',
      ligChip: '9N5 (47 atoms)',
      carbon: 0x2864b8,
    },
    right: {
      key: 'dual_6xvw',
      badge: 'PARP1 · 6XVW',
      cls: 'is-teal',
      ligChip: 'MC2050 (47 atoms)',
      carbon: 0x0f766e,
    },
  },
  selectivity: {
    label: '2. Selectivity (NOT)',
    defaultSurf: 'esp',
    note: 'Selectivity NOT composition preserves dabrafenib’s on-target interaction profile in BRAF V600E (PDB: 4XV2) while steering away from differentially favorable contacts in off-target hPXR (PDB: 6HJ2).',
    left: {
      key: 'sel_4xv2',
      badge: 'On-target: BRAF V600E · 4XV2',
      cls: 'is-teal',
      ligChip: 'Dabrafenib',
      carbon: 0x0f766e,
    },
    right: {
      key: 'sel_6hj2',
      badge: 'Off-target: hPXR · 6HJ2',
      cls: 'is-rose',
      ligChip: 'Dabrafenib',
      carbon: 0xc43d6e,
    },
  },
  hopping: {
    label: '3. Modality Hopping',
    defaultSurf: 'shape',
    /* Modality hopping was generated with inpaint_x3_x=False, so the ESP channel was never
       conditioned on and the hotspot profiles ship without it; the ligands ship without
       hydrogens, so there is nothing for a hydrogen toggle to reveal. */
    surfaces: ['shape', 'none'],
    hydrogens: false,
    note: 'Modality hopping extracts compact hotspot shape and pharmacophores from macrocyclic peptides bound to HCMV-Pro (PDB: 8J3S) and NNMT (PDB: 7WMC) to scaffold-hop into small molecules. In both panes the subselected interface hotspot is highlighted in pink (as in Figure 13), and the shape / pharmacophore profile shown is the one extracted from that hotspot — not from the whole macrocycle.',
    left: {
      key: 'hop_8j3s',
      badge: 'HCMV-Pro · 8J3S',
      cls: 'is-pink',
      ligChip: 'Macrocycle · hotspot in pink',
      carbon: 0x99a1ac,
      fixedCarbon: 0xe07acc,
      fixedAtomScale: 1.24,
      fixedBondScale: 1.35,
    },
    right: {
      key: 'hop_7wmc',
      badge: 'NNMT · 7WMC',
      cls: 'is-pink',
      ligChip: 'Macrocycle · hotspot in pink',
      carbon: 0x99a1ac,
      fixedCarbon: 0xe07acc,
      fixedAtomScale: 1.24,
      fixedBondScale: 1.35,
    },
  },
};

/* Shared offscreen WebGLRenderer across all mounted case-study viewers (1 WebGL context total) */
let sharedRenderer = null;
let sharedRefCount = 0;
let sharedOffW = 0;
let sharedOffH = 0;
let nextUid = 1;

function acquireRenderer() {
  if (!sharedRenderer) {
    sharedRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    sharedRenderer.setPixelRatio(1);
    sharedRenderer.outputColorSpace = THREE.SRGBColorSpace;
  }
  sharedRefCount++;
  return sharedRenderer;
}

function releaseRenderer() {
  sharedRefCount = Math.max(0, sharedRefCount - 1);
  if (sharedRefCount === 0 && sharedRenderer) {
    sharedRenderer.dispose();
    sharedRenderer = null;
    sharedOffW = 0;
    sharedOffH = 0;
  }
}

export function mount(box, data, opts = {}) {
  const tabIds = (opts.tabs && opts.tabs.length ? opts.tabs : ['dual', 'selectivity', 'hopping'])
    .filter((id) => CASES[id]);
  if (!box || !data || !data.complexes || !tabIds.length) return null;

  const uid = nextUid++;
  const radioName = `case-surf-${uid}`;
  const SURF_LABELS = { esp: 'ESP', shape: 'Shape', none: 'No surface' };
  const surfModes = ['esp', 'shape', 'none']
    .filter((m) => tabIds.some((id) => (CASES[id].surfaces || ['esp', 'shape', 'none']).includes(m)));
  const allowH = tabIds.some((id) => CASES[id].hydrogens !== false);
  const showTabs = tabIds.length > 1;
  const firstId = tabIds[0];

  box.innerHTML = `
    ${showTabs ? `
    <div class="ctrl-tabs" role="tablist" aria-label="Case study modes">
      ${tabIds.map((id, i) => `
        <button type="button" class="ctrl-tab${i === 0 ? ' is-on' : ''}" data-tab="${id}" role="tab" aria-selected="${i === 0 ? 'true' : 'false'}">${CASES[id].label}</button>
      `).join('')}
    </div>` : ''}

    <div class="case-stage-grid">
      <div class="case-pane" data-side="left">
        <canvas class="case-pane-cv" data-cv="left" aria-label="Left protein-ligand complex"></canvas>
        <div class="case-pane-head">
          <span class="case-pane-badge" data-badge="left"></span>
          <span class="case-pane-lig" data-lig="left"></span>
        </div>
        <span class="ctrl-hint-line">drag to rotate · scroll to zoom</span>
      </div>
      <div class="case-pane" data-side="right">
        <canvas class="case-pane-cv" data-cv="right" aria-label="Right protein-ligand complex"></canvas>
        <div class="case-pane-head">
          <span class="case-pane-badge" data-badge="right"></span>
          <span class="case-pane-lig" data-lig="right"></span>
        </div>
        <span class="ctrl-hint-line">drag to rotate · scroll to zoom</span>
      </div>
    </div>

    <p class="evo-note"></p>

    <div class="evo-controls">
      <div class="tv-toggles">
        <label class="chk-pill"><input type="checkbox" data-opt="protein" checked> Protein ribbon</label>
        ${surfModes.map((m) => `
        <label class="chk-pill"><input type="radio" name="${radioName}" value="${m}"> ${SURF_LABELS[m]}</label>
        `).join('')}
        <label class="chk-pill"><input type="checkbox" data-opt="pharm" checked> Pharmacophores</label>
        ${allowH ? `<label class="chk-pill"><input type="checkbox" data-opt="hydrogens"> Hydrogens</label>` : ''}
        <label class="chk-pill"><input type="checkbox" data-opt="spin"> Spin</label>
      </div>
      <div class="tv-actions">
        <div class="seg-group" role="group" aria-label="Camera framing">
          <button type="button" class="seg-btn is-on" data-frame="pocket">Pocket</button>
          <button type="button" class="seg-btn" data-frame="wide">Full protein</button>
        </div>
        <button class="pill-btn" type="button" data-act="reset">Reset views</button>
      </div>
    </div>

    <ul class="evo-legend">
      <li><span class="sw" style="background:#0E8A8A"></span>HBD</li>
      <li><span class="sw" style="background:#B8296B"></span>HBA</li>
      <li><span class="sw" style="background:#D98218"></span>Aromatic</li>
      <li><span class="sw" style="background:#2A9D58"></span>Halogen</li>
      <li><span class="sw" style="background:#4B525C"></span>Hydrophobe</li>
      <li><span class="sw" style="background:#2864B8"></span>Cation</li>
      ${surfModes.includes('esp') ? `<li><span class="sw sw-grad"></span>Electrostatic potential: − to +</li>` : ''}
    </ul>
  `;

  const renderer = acquireRenderer();
  const cvL = box.querySelector('[data-cv="left"]');
  const cvR = box.querySelector('[data-cv="right"]');
  const badgeL = box.querySelector('[data-badge="left"]');
  const badgeR = box.querySelector('[data-badge="right"]');
  const ligL = box.querySelector('[data-lig="left"]');
  const ligR = box.querySelector('[data-lig="right"]');
  const noteEl = box.querySelector('.evo-note');
  const tabBtns = [...box.querySelectorAll('.ctrl-tab')];
  const frameBtns = [...box.querySelectorAll('[data-frame]')];
  const optEl = (name) => box.querySelector(`[data-opt="${name}"]`);
  const surfRadios = [...box.querySelectorAll(`input[name="${radioName}"]`)];

  const mkPaneContext = (canvas) => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 4000);
    addCameraLights(scene, camera);
    const root = new THREE.Group();
    scene.add(root);
    const controls = new TrackballControls(camera, canvas);
    controls.rotateSpeed = 3.2;
    controls.zoomSpeed = 1.1;
    controls.noPan = true;
    controls.staticMoving = false;
    controls.dynamicDampingFactor = 0.14;
    controls.keys = [];
    return { canvas, scene, camera, root, controls, camAnim: null, activeKey: null };
  };

  const paneL = mkPaneContext(cvL);
  const paneR = mkPaneContext(cvR);

  /* Build only the complexes belonging to this mount's tabs */
  const shared = { elements: data.elements, colors: data.colors, showH: false };
  const complexes = {};

  function buildComplex(st) {
    const entry = data.complexes[st.key];
    if (!entry) return null;
    const group = new THREE.Group();
    group.visible = false;

    const ribbonGeom = buildRibbon(entry.protein, { nearR: 12, farR: 34, farA: 0.48 });
    const { group: ribbon, material: ribbonMat, depthMaterial: ribbonDepthMat } =
      createRibbon(ribbonGeom, { opacity: 0.46 });
    group.add(ribbon);

    const actor = createActor(
      Object.assign({ posScale: data.posScale }, entry.ligand),
      Object.assign({ carbon: st.carbon }, shared)
    );
    const hotspotSet = entry.hotspotAtoms ? new Set(entry.hotspotAtoms) : null;
    const dyn = hotspotSet
      ? {
          fixedAtomSet: hotspotSet,
          fixedCarbon: st.fixedCarbon ?? 0x0f766e,
          fixedAtomScale: st.fixedAtomScale ?? 1,
          fixedBondScale: st.fixedBondScale ?? 1,
        }
      : null;
    if (dyn) actor.setFrame(0, dyn);
    group.add(actor.group);

    const proteinCenter = ribbonGeom.boundingSphere.center.clone();
    const proteinRadius = ribbonGeom.boundingSphere.radius;
    const pocketRadius = Math.max(actor.radius(0, true), 4.0);

    const baseDir = proteinCenter.lengthSq() > 1e-4
      ? proteinCenter.clone().negate().normalize()
      : new THREE.Vector3(0, 0, 1);
    let homeDir = baseDir.clone();
    let homeUp = new THREE.Vector3(0, 1, 0);
    const heavyPts = actor.getFrameAtoms(0)
      .filter((a) => a.el !== 'H')
      .map((a) => [a.x, a.y, a.z]);
    if (heavyPts.length >= 3) {
      const { dir, up } = computeHomeView(heavyPts, 38);
      if (dir.dot(baseDir) < 0) dir.negate();
      homeDir.copy(dir).normalize();
      homeUp.copy(up).normalize();
    }

    return {
      key: st.key,
      group,
      ribbon,
      ribbonGeom,
      ribbonMat,
      ribbonDepthMat,
      actor,
      dyn,
      pocketRadius,
      proteinRadius,
      homeDir,
      homeUp,
      pocketTarget: new THREE.Vector3(0, 0, 0),
      wideTarget: proteinCenter.clone().multiplyScalar(0.72),
      savedCam: null,
    };
  }

  for (const id of tabIds) {
    const spec = CASES[id];
    for (const st of [spec.left, spec.right]) {
      if (!complexes[st.key]) {
        const cx = buildComplex(st);
        if (cx) complexes[st.key] = cx;
      }
    }
  }

  let activeTab = firstId;
  let frameMode = 'pocket';
  const clampSurf = (m) => (surfModes.includes(m) ? m : surfModes[0]);
  let surfMode = clampSurf(CASES[firstId].defaultSurf);
  let showProtein = true;
  let showPharm = true;
  let showH = false;
  let spin = false;

  function viewAspect(canvas) {
    const w = Math.max(100, canvas.clientWidth || 360);
    const h = Math.max(100, canvas.clientHeight || 340);
    return w / h;
  }

  function targetCamFor(cx, mode, aspect) {
    const isWide = mode === 'wide';
    const tgt = (isWide ? cx.wideTarget : cx.pocketTarget).clone();
    const rad = isWide ? cx.proteinRadius : cx.pocketRadius;
    const pad = isWide ? 0.96 : 1.26;
    const dist = aspectFitDist(rad, FOV, aspect, pad);
    const pos = cx.homeDir.clone().multiplyScalar(dist).add(tgt);
    return { pos, up: cx.homeUp.clone(), target: tgt, dist };
  }

  function applyLayerSettings(cx) {
    cx.ribbon.visible = showProtein;
    cx.ribbonMat.opacity = frameMode === 'wide' ? 0.54 : 0.42;
    cx.actor.setLayerOpacity('x1', 1);
    cx.actor.setLayerOpacity('x3', surfMode === 'none' ? 0 : 1);
    if (surfMode !== 'none') {
      cx.actor.setSurfaceMode(surfMode);
      if (cx.dyn) cx.actor.setFrame(0, cx.dyn);
    }
    cx.actor.setLayerOpacity('x4', showPharm ? 1 : 0);
  }

  function attachPane(pane, newKey, { preserveCam = true } = {}) {
    const oldKey = pane.activeKey;
    if (oldKey && complexes[oldKey]) {
      complexes[oldKey].savedCam = {
        pos: pane.camera.position.clone(),
        up: pane.camera.up.clone(),
        target: pane.controls.target.clone(),
      };
      complexes[oldKey].group.visible = false;
      pane.root.remove(complexes[oldKey].group);
    }
    const cx = complexes[newKey];
    if (!cx) return;
    pane.activeKey = newKey;
    pane.root.add(cx.group);
    cx.group.visible = true;
    applyLayerSettings(cx);

    const aspect = viewAspect(pane.canvas);
    pane.controls.minDistance = cx.pocketRadius * 0.35;
    pane.controls.maxDistance = Math.max(cx.proteinRadius * 3.2, 80);

    if (preserveCam && cx.savedCam) {
      pane.controls.target.copy(cx.savedCam.target);
      pane.camera.position.copy(cx.savedCam.pos);
      pane.camera.up.copy(cx.savedCam.up);
    } else {
      const cam = targetCamFor(cx, frameMode, aspect);
      pane.controls.target.copy(cam.target);
      pane.camera.position.copy(cam.pos);
      pane.camera.up.copy(cam.up);
    }
    pane.camera.lookAt(pane.controls.target);
    pane.controls.update();
    pane.camAnim = null;
  }

  function setBadge(el, text, cls) {
    el.textContent = text;
    el.className = `case-pane-badge ${cls}`;
  }

  function syncControlsUI() {
    tabBtns.forEach((b) => {
      const on = b.dataset.tab === activeTab;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    frameBtns.forEach((b) => {
      b.classList.toggle('is-on', b.dataset.frame === frameMode);
    });
    surfRadios.forEach((r) => {
      r.checked = r.value === surfMode;
    });
  }

  function setTab(tabId, { snap = false } = {}) {
    if (!tabIds.includes(tabId)) return;
    const spec = CASES[tabId];
    activeTab = tabId;
    surfMode = clampSurf(spec.defaultSurf);
    frameMode = 'pocket';

    setBadge(badgeL, spec.left.badge, spec.left.cls);
    setBadge(badgeR, spec.right.badge, spec.right.cls);
    ligL.textContent = spec.left.ligChip;
    ligR.textContent = spec.right.ligChip;
    noteEl.textContent = spec.note;

    attachPane(paneL, spec.left.key, { preserveCam: !snap });
    attachPane(paneR, spec.right.key, { preserveCam: !snap });
    syncControlsUI();
  }

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.tab !== activeTab) setTab(btn.dataset.tab);
    });
  });

  frameBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.frame;
      if (next === frameMode) return;
      frameMode = next;
      syncControlsUI();
      for (const pane of [paneL, paneR]) {
        const cx = complexes[pane.activeKey];
        if (!cx) continue;
        applyLayerSettings(cx);
        const goal = targetCamFor(cx, frameMode, viewAspect(pane.canvas));
        pane.camAnim = { wantTarget: goal.target, wantDist: goal.dist };
      }
    });
  });

  optEl('protein').addEventListener('change', (e) => {
    showProtein = e.target.checked;
    for (const pane of [paneL, paneR]) {
      if (complexes[pane.activeKey]) applyLayerSettings(complexes[pane.activeKey]);
    }
  });

  surfRadios.forEach((r) => {
    r.addEventListener('change', () => {
      if (!r.checked) return;
      surfMode = r.value;
      for (const pane of [paneL, paneR]) {
        if (complexes[pane.activeKey]) applyLayerSettings(complexes[pane.activeKey]);
      }
    });
  });

  optEl('pharm').addEventListener('change', (e) => {
    showPharm = e.target.checked;
    for (const pane of [paneL, paneR]) {
      if (complexes[pane.activeKey]) applyLayerSettings(complexes[pane.activeKey]);
    }
  });

  optEl('hydrogens')?.addEventListener('change', (e) => {
    showH = e.target.checked;
    for (const cx of Object.values(complexes)) {
      cx.actor.setShowH(showH);
      if (cx.dyn) cx.actor.setFrame(0, cx.dyn);
    }
  });

  optEl('spin').addEventListener('change', (e) => {
    spin = e.target.checked;
  });

  box.querySelector('[data-act="reset"]').addEventListener('click', () => {
    for (const pane of [paneL, paneR]) {
      const cx = complexes[pane.activeKey];
      if (!cx) continue;
      cx.savedCam = null;
      pane.controls.reset();
      const cam = targetCamFor(cx, frameMode, viewAspect(pane.canvas));
      pane.controls.target.copy(cam.target);
      pane.camera.position.copy(cam.pos);
      pane.camera.up.copy(cam.up);
      pane.camera.lookAt(cam.target);
      pane.controls.update();
      pane.camAnim = null;
    }
  });

  for (const pane of [paneL, paneR]) {
    const stopAuto = () => {
      pane.camAnim = null;
      if (spin) {
        spin = false;
        optEl('spin').checked = false;
      }
    };
    pane.canvas.addEventListener('pointerdown', stopAuto);
    pane.canvas.addEventListener('wheel', () => { pane.camAnim = null; }, { passive: true });
  }

  let onScreen = true;
  const io = new IntersectionObserver((es) => { onScreen = es[0].isIntersecting; }, { threshold: 0.02 });
  io.observe(box);

  let alive = true;
  let last = performance.now();
  const tmp = new THREE.Vector3();

  function renderPane(pane, dt, k) {
    const cx = complexes[pane.activeKey];
    if (!cx) return;

    if (pane.camAnim) {
      tmp.subVectors(pane.camera.position, pane.controls.target);
      const dist = tmp.length() || 1;
      const nd = dist + (pane.camAnim.wantDist - dist) * k * 0.85;
      pane.controls.target.lerp(pane.camAnim.wantTarget, k * 0.85);
      pane.camera.position.copy(pane.controls.target).addScaledVector(tmp.divideScalar(dist), nd);
      if (
        pane.controls.target.distanceToSquared(pane.camAnim.wantTarget) < 1e-4 &&
        Math.abs(nd - pane.camAnim.wantDist) < 1e-2
      ) {
        pane.camAnim = null;
      }
    }

    if (spin) {
      tmp.subVectors(pane.camera.position, pane.controls.target);
      tmp.applyAxisAngle(pane.camera.up, dt * 0.34);
      pane.camera.position.copy(pane.controls.target).add(tmp);
    }

    pane.controls.update();

    const cv = pane.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = Math.max(100, Math.round(cv.clientWidth || 360));
    const cssH = Math.max(100, Math.round(cv.clientHeight || 340));
    const pw = Math.round(cssW * dpr);
    const ph = Math.round(cssH * dpr);

    if (pw !== sharedOffW || ph !== sharedOffH) {
      sharedOffW = pw;
      sharedOffH = ph;
      renderer.setSize(pw, ph, false);
    }

    const aspect = cssW / cssH;
    if (Math.abs(pane.camera.aspect - aspect) > 1e-4) {
      pane.camera.aspect = aspect;
      pane.camera.updateProjectionMatrix();
      pane.controls.handleResize();
    }

    renderer.render(pane.scene, pane.camera);

    if (cv.width !== pw || cv.height !== ph) {
      cv.width = pw;
      cv.height = ph;
    }
    const ctx = cv.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);
    ctx.drawImage(renderer.domElement, 0, 0);
  }

  function tick(now) {
    if (!alive) return;
    requestAnimationFrame(tick);
    if (!onScreen) { last = now; return; }
    const dt = Math.min(0.1, (now - last) / 1000) || 0;
    last = now;
    const k = 1 - Math.exp(-EASE * dt);

    renderPane(paneL, dt, k);
    renderPane(paneR, dt, k);
  }

  setTab(firstId, { snap: true });
  requestAnimationFrame((t) => { last = t; tick(t); });

  function dispose() {
    alive = false;
    io.disconnect();
    paneL.controls.dispose();
    paneR.controls.dispose();
    for (const cx of Object.values(complexes)) {
      cx.actor.dispose();
      cx.ribbonGeom.dispose();
      cx.ribbonMat.dispose();
      cx.ribbonDepthMat.dispose();
    }
    releaseRenderer();
  }

  return { setTab, dispose };
}
