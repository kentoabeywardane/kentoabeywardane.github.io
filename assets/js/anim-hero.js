/* Animation 1: 5-Act Narrated Hero ("From Noise to Interaction-Guided Molecules")
 * Act 1: Extracts target interaction profile from reference ligand (5SRY).
 * Act 2: Forward-noises toward random atom positions.
 * Act 3: Plays real 121-frame ShEPhERD-2 reverse-diffusion trajectory generating a novel scaffold.
 * Act 4: Highlights fixed high-priority (HP) pharmacophores with 3D lock rings.
 * Act 5: Displays Figure 1c-h application schematics synced with the 6 task rows.
 */
import * as THREE from 'three';
import { TrackballControls } from 'three/addons/controls/TrackballControls.js';
import { HERO_COMP_SVGS } from './hero-comp-svgs.js';
import {
  createActor,
  addCameraLights,
  edmSigma,
  gaussianNoiseTable,
  aspectFitDist,
  computeHomeView,
} from './mol-core.js';

const FOV = 38;
const ACTS = [0, 9.0, 18.0, 30.0, 48.0];
const LOOP = 60.0;
/* Exact HP pharmacophores in TRAJ_PROFILE_5SRY: halogen (11), closest aromatic pair (4, 5), carbonyl HBA (10) */
const HERO_HP_ARROWS = new Set([4, 5, 10, 11]);
const CTRL_MODES = [
  {
    key: 'prioritize',
    name: 'Prioritize',
    desc: 'Lock high-priority pharmacophores while lower priority features stay flexible',
    badge: 'Prioritize · High-Priority Pharmacophores',
    lockKey: 'Prioritize the highlighted aromatic group and hydrogen bond acceptor',
  },
  {
    key: 'anchor',
    name: 'Anchor',
    desc: 'Hold a core scaffold fixed while elaborating substituents',
    badge: 'Anchor · Fixed Scaffold',
    lockKey: 'Fix teal morpholine core',
  },
  {
    key: 'and',
    name: 'AND Composition',
    desc: 'Generate one molecule satisfying two target profiles at once',
    badge: 'AND Composition',
    inset: {
      l1: 'Profile 1', c1: 'is-blue', svg1: 'and-p1',
      op: 'AND',
      l2: 'Profile 2', c2: 'is-teal', svg2: 'and-p2',
    },
  },
  {
    key: 'not',
    name: 'NOT Composition',
    desc: 'Match an on-target profile while steering away from an off-target',
    badge: 'NOT Composition',
    inset: {
      l1: 'On-Target', c1: 'is-teal', svg1: 'not-on',
      op: 'NOT',
      l2: 'Off-Target', c2: 'is-rose', svg2: 'not-off',
    },
  },
];
const APPS = [
  {
    label: 'hit expansion',
    modal: 'Figure 1c · Hit Expansion',
    desc: 'Find new scaffolds matching a target profile',
    img: 'assets/img/shepherd2/fig1/fig1c-hit-expansion.webp',
  },
  {
    label: 'scaffold elaboration',
    modal: 'Figure 1d · Scaffold Elaboration',
    desc: 'Hold a core scaffold fixed while growing substituents',
    img: 'assets/img/shepherd2/fig1/fig1d-scaffold-elaboration.webp',
  },
  {
    label: 'optimization',
    modal: 'Figure 1e · Optimization',
    desc: 'Steer profiles toward stronger docking or co-folding scores',
    img: 'assets/img/shepherd2/fig1/fig1e-optimization.webp',
  },
  {
    label: 'dual-target design',
    modal: 'Figure 1f · Dual-Target Design',
    desc: 'Satisfy two target profiles at once with AND composition',
    img: 'assets/img/shepherd2/fig1/fig1f-dual-target.webp',
  },
  {
    label: 'selectivity design',
    modal: 'Figure 1g · Selectivity Design',
    desc: 'Match on-target contacts while avoiding an off-target',
    img: 'assets/img/shepherd2/fig1/fig1g-selectivity.webp',
  },
  {
    label: 'modality hopping',
    modal: 'Figure 1h · Modality Hopping',
    desc: 'Turn peptide hotspots into drug-like small molecules',
    img: 'assets/img/shepherd2/fig1/fig1h-modality-hopping.webp',
  },
];

export function mount(root, data = window.TRAJ_PROFILE_5SRY, refData = window.REF_5SRY) {
  if (!root || !data) return null;

  const noiseVecs = gaussianNoiseTable(900, 1337);

  root.innerHTML = `
    <div class="hero-stage-grid">
      <div class="hero-visual-col">
        <div class="hero-canvas-wrap">
          <div class="hero-app-stage" id="hero-app-stage" aria-hidden="true">
            ${APPS.map((a, idx) => `<img class="hero-app-img${idx === 0 ? ' is-cur' : ''}" src="${a.img}" alt="${a.modal}" decoding="async">`).join('')}
          </div>
          <div class="hero-canvas-badge">
            <span class="badge-dot"></span>
            <span id="hero-phase-tag">Interaction Profile</span>
          </div>
          <div class="hero-lock-key" id="hero-lock-key" hidden>Lock rings: fixed HP pharmacophores · Unringed: flexible LP</div>
          <div class="hero-comp-inset" id="hero-comp-inset" hidden>
            <div class="comp-chip" id="hero-comp-c1">
              <span class="comp-chip-lbl" id="hero-comp-l1">Profile 1</span>
              <div class="comp-svg" id="hero-comp-svg1" role="img" aria-label="Profile 1 molecular structure"></div>
            </div>
            <span class="comp-op" id="hero-comp-op">AND</span>
            <div class="comp-chip" id="hero-comp-c2">
              <span class="comp-chip-lbl" id="hero-comp-l2">Profile 2</span>
              <div class="comp-svg" id="hero-comp-svg2" role="img" aria-label="Profile 2 molecular structure"></div>
            </div>
          </div>
          <div class="hero-sigma-bar" id="hero-sigma-bar" aria-label="Diffusion noise level sigma">
            <button type="button" class="sigma-end is-clean" title="Jump to Clean (σ = 0.001)">Clean</button>
            <div class="sigma-track" id="hero-sigma-track" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-label="Scrub diffusion noise level">
              <div class="sigma-fill" id="hero-sigma-fill"></div>
              <div class="sigma-knob" id="hero-sigma-knob"></div>
            </div>
            <button type="button" class="sigma-end is-noisy" title="Jump to Noise (σ = 3.000)">Noise</button>
            <span class="sigma-val mono" id="hero-sigma-val">σ = 0.001</span>
          </div>
          <div class="hero-drag-hint">drag to rotate</div>
        </div>
        <div class="hero-telemetry">
          <div class="tele-pills" id="hero-pills">
            <span class="mod-pill" data-mod="x1"><i></i>Molecule</span>
            <span class="mod-pill" data-mod="x2"><i></i>Shape</span>
            <span class="mod-pill" data-mod="x3"><i></i>ESP</span>
            <span class="mod-pill" data-mod="x4"><i></i>Pharmacophores</span>
          </div>
        </div>
      </div>
      <div class="hero-copy-col">
        <div class="hero-act" data-act="0">
          <span class="act-kicker">01 · Interaction Profile</span>
          <h2>Interactions govern recognition.</h2>
          <i class="act-rule"></i>
          <p class="act-lead" data-d="0.3">Abstract a reference ligand into its 3D <b>interaction profile</b>.</p>
          <p class="act-sub" data-d="1.6">Shape, electrostatic potential, and directional pharmacophores captures the binding modes of any chemical scaffold.</p>
        </div>
        <div class="hero-act" data-act="1">
          <span class="act-kicker">02 · Forward Noising.</span>
          <h2>Noise the target interaction profile.</h2>
          <i class="act-rule"></i>
          <p class="act-lead" data-d="0.3">Store profiles at different noise levels.</p>
          <p class="act-sub" data-d="1.5">Simulating and storing noised interaction states across every diffusion step prepares us for conditional generation via inpainting (replacement guidance).</p>
        </div>
        <div class="hero-act" data-act="2">
          <span class="act-kicker">03 · Conditional Generation</span>
          <h2>Generate a novel scaffold inside the profile.</h2>
          <i class="act-rule"></i>
          <p class="act-lead" data-d="0.3">Structure and interactions converge to a new molecule.</p>
          <p class="act-sub" data-d="1.5">Conditioned only on the profile, ShEPhERD-2 generates a distinct low-strain chemotype while superfluous atoms are absorbed into <span class="hl-orchid">dummy atoms</span> to prevent clashing and thus improving validity.</p>
        </div>
        <div class="hero-act" data-act="3">
          <span class="act-kicker">04 · Design Control</span>
          <h2>Prioritize, anchor, and compose.</h2>
          <i class="act-rule"></i>
          <p class="act-lead" data-d="0.2">Guide generation at inference time without retraining the model.</p>
          <div class="hero-app-list hero-ctrl-list">
            ${CTRL_MODES.map((m, idx) => `
              <div class="hero-app-row hero-ctrl-row${idx === 0 ? ' is-cur' : ''}" data-ctrl="${idx}">
                <span class="app-bar"></span>
                <span class="app-name">${m.name}</span>
                <span class="app-desc">${m.desc}</span>
              </div>
            `).join('')}
          </div>
        </div>
        <div class="hero-act" data-act="4">
          <span class="act-kicker">05 · One Model for Many Tasks</span>
          <h2>One model for <span class="hero-slot" id="hero-slot">${APPS.map((a, idx) => `<span class="slot-item${idx === 0 ? ' is-cur' : ''}">${a.label}</span>`).join('')}</span></h2>
          <i class="act-rule"></i>
          <div class="hero-app-list">
            ${APPS.map((a, idx) => `
              <div class="hero-app-row${idx === 0 ? ' is-cur' : ''}" data-app="${idx}">
                <span class="app-bar"></span>
                <span class="app-name">${a.label}</span>
                <span class="app-desc">${a.desc}</span>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    </div>
    <div class="hero-foot">
      <div class="hero-ctrl">
        <div class="act-scrub" id="hero-scrub" role="tablist" aria-label="Hero story steps">
          ${['Profile', 'Noise', 'Generate', 'Control', 'Tasks'].map((lbl, i) => `
            <button class="scrub-seg" data-act="${i}" title="Jump to Step ${i + 1}: ${lbl}" aria-label="Step ${i + 1}: ${lbl}">
              <span class="seg-track"><span class="seg-fill"></span></span>
              <span class="seg-lbl">${lbl}</span>
            </button>
          `).join('')}
        </div>
        <div class="hero-ctrl-btns">
          <button class="pill-btn" id="hero-play" type="button" aria-label="Pause">
            <span class="play-glyph" aria-hidden="true"></span>
            <span id="hero-play-lbl">Pause</span>
          </button>
          <button class="pill-btn" id="hero-replay" type="button" title="Replay from Step 1">↺ Replay</button>
          <label class="chk-pill"><input type="checkbox" id="hero-orbit" checked> Spin</label>
        </div>
      </div>
    </div>
  `;

  const host = root.querySelector('.hero-canvas-wrap');
  const appStage = root.querySelector('#hero-app-stage');
  const appImgs = [...root.querySelectorAll('.hero-app-img')];
  const lockKey = root.querySelector('#hero-lock-key');
  const compInset = root.querySelector('#hero-comp-inset');
  const compC1 = root.querySelector('#hero-comp-c1');
  const compC2 = root.querySelector('#hero-comp-c2');
  const compL1 = root.querySelector('#hero-comp-l1');
  const compL2 = root.querySelector('#hero-comp-l2');
  const compSvg1 = root.querySelector('#hero-comp-svg1');
  const compSvg2 = root.querySelector('#hero-comp-svg2');
  const compOp = root.querySelector('#hero-comp-op');
  const sigmaBar = root.querySelector('#hero-sigma-bar');
  const sigmaTrack = root.querySelector('#hero-sigma-track');
  const sigmaFill = root.querySelector('#hero-sigma-fill');
  const sigmaKnob = root.querySelector('#hero-sigma-knob');
  const sigmaValEl = root.querySelector('#hero-sigma-val');
  const sigmaClean = sigmaBar.querySelector('.is-clean');
  const sigmaNoisy = sigmaBar.querySelector('.is-noisy');
  const phaseTag = root.querySelector('#hero-phase-tag');
  const actEls = [...root.querySelectorAll('.hero-act')];
  const segEls = [...root.querySelectorAll('.scrub-seg')];
  const modPills = {
    x1: root.querySelector('[data-mod="x1"]'),
    x2: root.querySelector('[data-mod="x2"]'),
    x3: root.querySelector('[data-mod="x3"]'),
    x4: root.querySelector('[data-mod="x4"]'),
  };
  const ctrlRows = [...root.querySelectorAll('.hero-ctrl-row')];
  const appRows = [...root.querySelectorAll('.hero-app-row:not(.hero-ctrl-row)')];
  const slotItems = [...root.querySelectorAll('.slot-item')];
  const playBtn = root.querySelector('#hero-play');
  const playLbl = root.querySelector('#hero-play-lbl');
  const replayBtn = root.querySelector('#hero-replay');
  const orbitChk = root.querySelector('#hero-orbit');

  /* Three.js WebGL Scene: primary 5SRY scene + 4 Act-4 Design Control scenes */
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 2000);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.classList.add('tv-canvas');
  renderer.domElement.setAttribute('aria-label', 'Interactive 3D WebGL animation of ShEPhERD-2 interaction-guided generation');
  host.insertBefore(renderer.domElement, host.firstChild);

  addCameraLights(scene, camera);
  const rootGroup = new THREE.Group();
  scene.add(rootGroup);

  const extraActors = [];
  function makeSceneGroup(centerActors, boundActors) {
    const grp = new THREE.Group();
    grp.visible = false;
    rootGroup.add(grp);
    const center = new THREE.Vector3();
    const heavyPts = [];
    for (const a of centerActors) {
      for (const pt of a.getFrameAtoms(a.nframes - 1)) {
        if (pt.el === 'H') continue;
        center.x += pt.x; center.y += pt.y; center.z += pt.z;
        heavyPts.push([pt.x, pt.y, pt.z]);
      }
    }
    if (heavyPts.length) center.divideScalar(heavyPts.length);
    const uniq = new Set([...centerActors, ...boundActors]);
    for (const a of uniq) {
      a.group.position.copy(center).negate();
      grp.add(a.group);
    }
    let fitR = 4.0;
    for (const a of boundActors) {
      fitR = Math.max(fitR, a.radiusFrom(center, a.nframes - 1, true));
    }
    const { dir, up } = computeHomeView(heavyPts, 38);
    return { group: grp, fitR, dir, up };
  }

  const genActor = createActor(data, { showH: false });
  const refActor = refData ? createActor(refData, { showH: false }) : null;
  if (refActor) refActor.group.visible = false;
  const nF = genActor.nframes;
  const lastF = nF - 1;
  const baseScene = makeSceneGroup([genActor], refActor ? [genActor, refActor] : [genActor]);
  baseScene.group.visible = true;

  /* Act 4 Sub-mode 0: Prioritize HP Pharmacophores (MOSES #84) */
  let ctrlPrioritize = null;
  if (window.CTRL_PHARM_MOSES && window.CTRL_PHARM_MOSES.ref && window.CTRL_PHARM_MOSES.trajs?.prioritization) {
    const d = window.CTRL_PHARM_MOSES;
    const aRef = createActor(Object.assign({ posScale: d.posScale }, d.ref), { elements: d.elements, colors: d.colors, carbon: 0x6b7280, showH: false });
    const aT = createActor(Object.assign({ posScale: d.posScale }, d.trajs.prioritization), { elements: d.elements, colors: d.colors, carbon: 0x3f454e, showH: false });
    extraActors.push(aRef, aT);
    const hpSphSet = new Set((d.meta && d.meta.hpSphereIndices) || []);
    const hpArrSet = new Set((d.meta && d.meta.hpArrowIndices) || []);
    ctrlPrioritize = Object.assign(makeSceneGroup([aRef], [aRef, aT]), {
      aRef,
      aT,
      isExactHP: (item, idx, kind) => (kind === 'sphere' ? hpSphSet.has(idx) : hpArrSet.has(idx)),
    });
  }

  /* Act 4 Sub-mode 1: Anchor Core Scaffold (MOSES #74 Morpholine) */
  let ctrlAnchor = null;
  if (window.CTRL_SCAFFOLD_MOSES && window.CTRL_SCAFFOLD_MOSES.ref && window.CTRL_SCAFFOLD_MOSES.trajs?.fixed) {
    const d = window.CTRL_SCAFFOLD_MOSES;
    const aRef = createActor(Object.assign({ posScale: d.posScale }, d.ref), { elements: d.elements, colors: d.colors, carbon: 0x6b7280, showH: false });
    const aT = createActor(Object.assign({ posScale: d.posScale }, d.trajs.fixed), { elements: d.elements, colors: d.colors, carbon: 0x3f454e, showH: false });
    extraActors.push(aRef, aT);
    const nScaff = (d.meta && d.meta.scaffoldAtomCount) || 0;
    ctrlAnchor = Object.assign(makeSceneGroup([aRef], [aRef, aT]), {
      aRef,
      aT,
      scaffAtomSet: new Set(Array.from({ length: nScaff }, (_, i) => i)),
    });
  }

  /* Act 4 Sub-mode 2: AND Composition (MOSES Pair #22) */
  let ctrlAnd = null;
  if (window.COMP_AND_MOSES && window.COMP_AND_MOSES.p1 && window.COMP_AND_MOSES.p2 && window.COMP_AND_MOSES.traj) {
    const d = window.COMP_AND_MOSES;
    const aA = createActor(Object.assign({ posScale: d.posScale }, d.p1), { elements: d.elements, colors: d.colors, carbon: 0x2d63b8, showH: false });
    const aB = createActor(Object.assign({ posScale: d.posScale }, d.p2), { elements: d.elements, colors: d.colors, carbon: 0x0f766e, showH: false });
    const aT = createActor(Object.assign({ posScale: d.posScale }, d.traj), { elements: d.elements, colors: d.colors, carbon: 0x3f454e, showH: false });
    extraActors.push(aA, aB, aT);
    ctrlAnd = Object.assign(makeSceneGroup([aA, aB], [aA, aB, aT]), { aA, aB, aT });
  }

  /* Act 4 Sub-mode 3: NOT Composition (MOSES Pair #38) */
  let ctrlNot = null;
  if (window.COMP_NOT_MOSES && window.COMP_NOT_MOSES.on && window.COMP_NOT_MOSES.off && window.COMP_NOT_MOSES.traj) {
    const d = window.COMP_NOT_MOSES;
    const aA = createActor(Object.assign({ posScale: d.posScale }, d.on), { elements: d.elements, colors: d.colors, carbon: 0x0f766e, showH: false });
    const aB = createActor(Object.assign({ posScale: d.posScale }, d.off), { elements: d.elements, colors: d.colors, carbon: 0xc43d6e, showH: false });
    const aT = createActor(Object.assign({ posScale: d.posScale }, d.traj), { elements: d.elements, colors: d.colors, carbon: 0x3f454e, showH: false });
    extraActors.push(aA, aB, aT);
    ctrlNot = Object.assign(makeSceneGroup([aA, aB], [aA, aB, aT]), { aA, aB, aT });
  }

  const allSceneGroups = [baseScene, ctrlPrioritize, ctrlAnchor, ctrlAnd, ctrlNot].filter(Boolean);
  let activeSceneKey = '5sry';
  let activeFitR = baseScene.fitR;

  const initDist = aspectFitDist(activeFitR, FOV, 1.35, 1.18);
  camera.position.copy(baseScene.dir).multiplyScalar(initDist);
  camera.up.copy(baseScene.up);
  camera.lookAt(0, 0, 0);

  const controls = new TrackballControls(camera, renderer.domElement);
  controls.rotateSpeed = 3.2;
  controls.noZoom = true;
  controls.noPan = true;
  controls.staticMoving = false;
  controls.dynamicDampingFactor = 0.14;
  controls.keys = [];

  let dragging = false;
  controls.addEventListener('start', () => {
    dragging = true;
    if (autoOrbit) {
      autoOrbit = false;
      orbitChk.checked = false;
    }
  });
  controls.addEventListener('end', () => { dragging = false; });

  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const smooth = (u) => u * u * (3 - 2 * u);
  const isHPFeature = (item, idx, type) => type === 'arrow' && HERO_HP_ARROWS.has(idx);

  let tScene = 0;
  let playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!playing) tScene = 25.0;
  let autoOrbit = playing;
  orbitChk.checked = autoOrbit;
  orbitChk.addEventListener('change', (e) => { autoOrbit = e.target.checked; });

  function updatePlayBtn() {
    playBtn.classList.toggle('is-paused', !playing);
    playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    playLbl.textContent = playing ? 'Pause' : 'Play';
  }
  updatePlayBtn();

  playBtn.addEventListener('click', () => {
    playing = !playing;
    updatePlayBtn();
  });
  replayBtn.addEventListener('click', () => {
    tScene = 0;
    playing = true;
    updatePlayBtn();
  });
  segEls.forEach((btn, i) => {
    btn.addEventListener('click', () => {
      tScene = ACTS[i] + 0.05;
      playing = true;
      updatePlayBtn();
    });
  });
  const act4SlotDur = (ACTS[4] - ACTS[3]) / CTRL_MODES.length;

  /* Interactive Clean -> Noise sigma scrubber */
  let lastNoiseFrac = 0;
  function seekSigmaFrac(rawFrac) {
    const frac = clamp01(rawFrac);
    playing = false;
    updatePlayBtn();
    const act = currentAct(tScene);
    if (act === 0 || act === 1) {
      tScene = ACTS[1] + frac * (ACTS[2] - ACTS[1] - 1e-4);
    } else if (act === 2) {
      const u = clamp01((1 - frac) / 1.05);
      tScene = ACTS[2] + u * (ACTS[3] - ACTS[2] - 1e-4);
    } else if (act === 3) {
      const localT = tScene - ACTS[3];
      const ctrlIdx = Math.min(CTRL_MODES.length - 1, Math.floor(localT / act4SlotDur));
      const subU = ctrlIdx < 2 ? (1 - frac) * 0.65 : 0.38 + (1 - frac) * 0.46;
      tScene = ACTS[3] + (ctrlIdx + subU) * act4SlotDur;
    }
  }
  function sigmaFracFromClientX(clientX) {
    const r = sigmaTrack.getBoundingClientRect();
    return r.width > 0 ? clamp01((clientX - r.left) / r.width) : 0;
  }
  sigmaBar.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
  let sigmaDragging = false;
  sigmaTrack.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    sigmaDragging = true;
    sigmaTrack.setPointerCapture(e.pointerId);
    seekSigmaFrac(sigmaFracFromClientX(e.clientX));
  });
  sigmaTrack.addEventListener('pointermove', (e) => {
    if (!sigmaDragging) return;
    seekSigmaFrac(sigmaFracFromClientX(e.clientX));
  });
  sigmaTrack.addEventListener('pointerup', () => { sigmaDragging = false; });
  sigmaTrack.addEventListener('pointercancel', () => { sigmaDragging = false; });
  sigmaTrack.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      seekSigmaFrac(lastNoiseFrac + (e.key === 'ArrowRight' ? 0.04 : -0.04));
    }
  });
  sigmaClean.addEventListener('click', (e) => { e.stopPropagation(); seekSigmaFrac(0); });
  sigmaNoisy.addEventListener('click', (e) => { e.stopPropagation(); seekSigmaFrac(1); });
  ctrlRows.forEach((row, idx) => {
    row.addEventListener('click', () => {
      tScene = ACTS[3] + idx * act4SlotDur + 0.05;
      playing = true;
      updatePlayBtn();
    });
  });
  const act5SlotDur = (LOOP - ACTS[4]) / APPS.length;
  appRows.forEach((row, idx) => {
    row.addEventListener('click', () => {
      tScene = ACTS[4] + idx * act5SlotDur + 0.1;
      playing = false;
      updatePlayBtn();
    });
  });

  function currentAct(t) {
    for (let i = ACTS.length - 1; i >= 0; i--) {
      if (t >= ACTS[i]) return i;
    }
    return 0;
  }

  function setActiveScene(key, sc) {
    if (activeSceneKey === key) return;
    activeSceneKey = key;
    for (const g of allSceneGroups) g.group.visible = false;
    sc.group.visible = true;
    activeFitR = sc.fitR;
    rootGroup.rotation.set(0, 0, 0);
    const w = host.clientWidth, h = host.clientHeight;
    const aspect = (w && h) ? w / h : 1.35;
    camera.aspect = aspect;
    camera.position.copy(sc.dir).multiplyScalar(aspectFitDist(activeFitR, FOV, aspect, 1.18));
    camera.up.copy(sc.up);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    controls.update();
  }

  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    const aspect = w / h;
    renderer.setSize(w, h, false);
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    const dist = aspectFitDist(activeFitR, FOV, aspect, 1.18);
    if (camera.position.lengthSq() > 1e-6) {
      camera.position.normalize().multiplyScalar(dist);
    } else {
      camera.position.copy(baseScene.dir).multiplyScalar(dist);
    }
    controls.handleResize();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();

  let visible = true;
  const io = new IntersectionObserver((es) => { visible = es[0].isIntersecting; }, { threshold: 0.02 });
  io.observe(root);

  let alive = true;
  let lastNow = performance.now();

  function render(now) {
    if (!alive) return;
    requestAnimationFrame(render);
    if (!visible) { lastNow = now; return; }
    const dt = Math.min(0.08, (now - lastNow) / 1000) || 0;
    lastNow = now;

    if (playing) {
      tScene += dt;
      if (tScene >= LOOP) {
        tScene = ACTS[4] + ((tScene - ACTS[4]) % (LOOP - ACTS[4]));
      }
    }

    const act = currentAct(tScene);
    const actStart = ACTS[act];
    const actEnd = act < ACTS.length - 1 ? ACTS[act + 1] : LOOP;
    const localT = tScene - actStart;
    const actU = clamp01(localT / (actEnd - actStart));

    actEls.forEach((el, i) => {
      const active = i === act;
      el.classList.toggle('is-active', active);
      if (active) {
        el.querySelectorAll('[data-d]').forEach((p) => {
          const delay = parseFloat(p.dataset.d) || 0;
          p.classList.toggle('is-in', localT >= delay);
        });
      }
    });

    segEls.forEach((btn, i) => {
      const fill = btn.querySelector('.seg-fill');
      btn.classList.toggle('is-active', i === act);
      btn.classList.toggle('is-done', i < act);
      const pct = i < act ? 100 : i === act ? (actU * 100) : 0;
      fill.style.width = `${pct.toFixed(1)}%`;
    });

    const isFigMode = act === 4;
    host.classList.toggle('is-fig-mode', isFigMode);
    appStage.setAttribute('aria-hidden', isFigMode ? 'false' : 'true');
    let lastInsetKey = compInset.dataset.cur || '';

    let fIdx = lastF;
    let noiseSigma = 0;
    let pharmNoiseSigma = 0;
    let noiseFrac = 0;
    let sigmaVal = 0.001;
    let showX1 = true, showX2 = false, showX3 = false, showX4 = false;
    let molAlpha = 1, refAlpha = 0, surfAlpha = 0, phAlpha = 0, espMix = 1;
    let fixedPharmPredicate = null;
    let hideBonds = false;
    let dummyIndices = null;
    let tagText = 'Interaction Profile';

    let ctrlIdx = 0;
    let trajU4 = 0;
    let p1Fade = 1, p2Fade = 1, molFade = 1;
    let act4CustomScene = null;

    if (act === 0) {
      /* Act 1: Reference 5SRY ligand -> x2 shape -> x3 ESP -> x4 pharmacophores */
      const u = actU;
      refAlpha = refActor ? (u < 0.25 ? 1 : 1 - 0.72 * smooth(clamp01((u - 0.25) / 0.2))) : 0;
      showX1 = !refActor;
      molAlpha = refActor ? 0 : (u < 0.25 ? 1 : 1 - 0.65 * smooth(clamp01((u - 0.25) / 0.2)));
      showX2 = u >= 0.18;
      showX3 = u >= 0.42;
      espMix = smooth(clamp01((u - 0.42) / 0.22));
      surfAlpha = smooth(clamp01((u - 0.18) / 0.18)) * 0.92;
      showX4 = u >= 0.65;
      phAlpha = smooth(clamp01((u - 0.65) / 0.18));
      noiseFrac = 0;
      sigmaVal = 0.001;
      tagText = u < 0.25
        ? 'Reference Molecule (5SRY)'
        : u < 0.45
          ? 'Molecular Shape'
          : u < 0.68
            ? 'Electrostatic Potential'
            : 'Target Interaction Profile';
    } else if (act === 1) {
      /* Act 2: Noise only the interaction profile (clean -> noisy), no atoms */
      fIdx = Math.max(0, Math.min(lastF, Math.round((1 - actU) * lastF)));
      refAlpha = 0;
      showX1 = false; molAlpha = 0;
      showX3 = true; showX4 = true;
      surfAlpha = 0.85; phAlpha = 0.90;
      noiseFrac = actU;
      sigmaVal = edmSigma(1 - actU);
      tagText = 'Noising Interaction Profile';
    } else if (act === 2) {
      /* Act 3: Spawn random initial atom coordinates (frame 0) and denoise inside profile */
      const u = clamp01(actU * 1.05);
      fIdx = Math.min(lastF, Math.floor(u * lastF));
      showX1 = true; showX3 = true; showX4 = true;
      molAlpha = 0.88 + 0.12 * smooth(clamp01(u / 0.25));
      surfAlpha = 0.72;
      phAlpha = 0.88;
      noiseFrac = 1 - u;
      sigmaVal = edmSigma(u);
      const count = genActor.atomCount(fIdx);
      if (u > 0.25 && u < 0.85 && count > 26) {
        dummyIndices = new Set([count - 1, count - 2]);
      }
      const stepNum = Math.round(1 + u * 359);
      tagText = `Generating Novel Molecule · Step ${stepNum} / 360`;
    } else if (act === 3) {
      /* Act 4: 4-mode Design Control showcase (Prioritize, Anchor, AND, NOT) */
      ctrlIdx = Math.min(CTRL_MODES.length - 1, Math.floor(localT / act4SlotDur));
      const subU = clamp01((localT - ctrlIdx * act4SlotDur) / act4SlotDur);
      const mode = CTRL_MODES[ctrlIdx];
      ctrlRows.forEach((r, i) => r.classList.toggle('is-cur', i === ctrlIdx));
      tagText = mode.badge;

      if (ctrlIdx < 2) {
        trajU4 = clamp01(subU / 0.65);
        noiseFrac = 1 - trajU4;
        sigmaVal = edmSigma(trajU4 * 0.9);
        lockKey.textContent = mode.lockKey;
      } else {
        /* Sequential entrance: Profile 1 -> Profile 2 -> Denoise composed molecule */
        p1Fade = smooth(clamp01(subU / 0.14));
        p2Fade = smooth(clamp01((subU - 0.18) / 0.16));
        molFade = smooth(clamp01((subU - 0.36) / 0.08));
        trajU4 = clamp01((subU - 0.38) / 0.46);
        noiseFrac = subU < 0.38 ? 1.0 : (1 - trajU4);
        sigmaVal = subU < 0.38 ? 3.000 : edmSigma(trajU4 * 0.9);

        if (mode.inset && lastInsetKey !== mode.key) {
          compInset.dataset.cur = mode.key;
          compL1.textContent = mode.inset.l1;
          compL2.textContent = mode.inset.l2;
          compOp.textContent = mode.inset.op;
          compSvg1.innerHTML = HERO_COMP_SVGS[mode.inset.svg1] || '';
          compSvg2.innerHTML = HERO_COMP_SVGS[mode.inset.svg2] || '';
          compSvg1.setAttribute('aria-label', `${mode.inset.l1} molecular structure`);
          compSvg2.setAttribute('aria-label', `${mode.inset.l2} molecular structure`);
          compC1.className = `comp-chip ${mode.inset.c1}`;
          compC2.className = `comp-chip ${mode.inset.c2}`;
        }
        compC1.classList.toggle('is-lit', p1Fade > 0.1);
        compC2.classList.toggle('is-lit', p2Fade > 0.1);
        compOp.classList.toggle('is-lit', p2Fade > 0.1);
      }

      const targets = [ctrlPrioritize, ctrlAnchor, ctrlAnd, ctrlNot];
      act4CustomScene = targets[ctrlIdx];
      if (act4CustomScene) {
        showX1 = ctrlIdx < 2 ? true : molFade > 0.05;
        showX3 = ctrlIdx >= 2;
        showX4 = true;
        molAlpha = ctrlIdx < 2 ? 1.0 : molFade;
        surfAlpha = ctrlIdx >= 2 ? 0.55 : 0;
        phAlpha = 1.0;
      } else {
        /* Fallback to 5SRY prioritization */
        fIdx = lastF;
        showX1 = true; showX3 = true; showX4 = true;
        molAlpha = 0.92; surfAlpha = 0.58; phAlpha = 1.0;
        noiseFrac = 0;
        sigmaVal = 0.001;
        fixedPharmPredicate = isHPFeature;
        pharmNoiseSigma = Math.abs(Math.sin(localT * 1.4)) * 0.22;
      }
    } else {
      /* Act 5: Figure 1c-h application schematics */
      const idx = Math.floor((localT / (LOOP - ACTS[4])) * APPS.length) % APPS.length;
      appRows.forEach((r, i) => r.classList.toggle('is-cur', i === idx));
      slotItems.forEach((s, i) => s.classList.toggle('is-cur', i === idx));
      appImgs.forEach((img, i) => img.classList.toggle('is-cur', i === idx));
      showX1 = true; showX2 = true; showX3 = true; showX4 = true;
      tagText = APPS[idx].modal;
    }

    lockKey.hidden = !(act === 3 && ctrlIdx < 2);
    compInset.hidden = !(act === 3 && ctrlIdx >= 2 && !!act4CustomScene);
    host.classList.toggle('has-comp-inset', !compInset.hidden);

    phaseTag.textContent = tagText;
    lastNoiseFrac = noiseFrac;
    const pctStr = `${(noiseFrac * 100).toFixed(1)}%`;
    sigmaFill.style.width = pctStr;
    sigmaKnob.style.left = pctStr;
    sigmaTrack.setAttribute('aria-valuenow', String(Math.round(noiseFrac * 100)));
    sigmaValEl.textContent = `σ = ${sigmaVal.toFixed(3)}`;
    sigmaBar.classList.toggle('is-sweeping', act === 1 || act === 2 || (act === 3 && trajU4 < 0.99 && !!act4CustomScene));
    sigmaClean.classList.toggle('is-on', noiseFrac < 0.15);
    sigmaNoisy.classList.toggle('is-on', noiseFrac > 0.85);

    const pillX1 = act === 0 ? (refAlpha > 0.05 || (showX1 && molAlpha > 0.05)) : (showX1 && molAlpha > 0.05);
    const pillX3 = showX3 && espMix >= 0.5;
    const pillX2 = showX2 || showX3;
    modPills.x1.classList.toggle('is-on', pillX1);
    modPills.x2.classList.toggle('is-on', pillX2);
    modPills.x3.classList.toggle('is-on', pillX3);
    modPills.x4.classList.toggle('is-on', showX4 && phAlpha > 0.05);

    if (!isFigMode) {
      if (act === 3 && act4CustomScene) {
        setActiveScene(`ctrl${ctrlIdx}`, act4CustomScene);
        const aT = act4CustomScene.aT;
        const cfIdx = Math.min(aT.nframes - 1, Math.round(trajU4 * (aT.nframes - 1)));
        if (ctrlIdx === 0) {
          aT.group.visible = true;
          aT.setFrame(cfIdx, { hideBonds: trajU4 < 0.22 });
          aT.setLayerOpacity('x1', 0.95); aT.setLayerOpacity('x3', 0); aT.setLayerOpacity('x4', 0);
          act4CustomScene.aRef.group.visible = true;
          act4CustomScene.aRef.setFrame(0, {
            fixedPharmPredicate: act4CustomScene.isExactHP,
            pharmNoiseSigma: (1 - trajU4) * 0.55,
            noiseVecs,
            noiseSeedOffset: Math.floor(trajU4 * 20),
          });
          act4CustomScene.aRef.setLayerOpacity('x1', 0.12);
          act4CustomScene.aRef.setLayerOpacity('x3', 0);
          act4CustomScene.aRef.setLayerOpacity('x4', 1.0);
        } else if (ctrlIdx === 1) {
          aT.group.visible = true;
          aT.setFrame(cfIdx, {
            fixedAtomSet: act4CustomScene.scaffAtomSet,
            fixedCarbon: 0x0f766e,
            carbon: 0x3f454e,
            hideBonds: trajU4 < 0.22,
            keepFixedBonds: true,
          });
          aT.setLayerOpacity('x1', 0.96); aT.setLayerOpacity('x3', 0); aT.setLayerOpacity('x4', 0);
          act4CustomScene.aRef.group.visible = true;
          act4CustomScene.aRef.setFrame(0, { pharmNoiseSigma: 0 });
          act4CustomScene.aRef.setLayerOpacity('x1', 0.10);
          act4CustomScene.aRef.setLayerOpacity('x3', 0);
          act4CustomScene.aRef.setLayerOpacity('x4', 0.80);
        } else {
          aT.group.visible = molFade > 0.004;
          if (aT.group.visible) {
            aT.setFrame(cfIdx, { hideBonds: trajU4 < 0.22 });
            aT.setLayerOpacity('x1', 0.96 * molFade); aT.setLayerOpacity('x3', 0); aT.setLayerOpacity('x4', 0);
          }
          act4CustomScene.aA.group.visible = p1Fade > 0.004;
          act4CustomScene.aB.group.visible = p2Fade > 0.004;
          act4CustomScene.aA.setFrame(0);
          act4CustomScene.aB.setFrame(0);
          if (ctrlIdx === 2) {
            act4CustomScene.aA.setLayerOpacity('x1', 0.18 * p1Fade); act4CustomScene.aA.setLayerOpacity('x3', 0.52 * p1Fade); act4CustomScene.aA.setLayerOpacity('x4', 0.82 * p1Fade);
            act4CustomScene.aB.setLayerOpacity('x1', 0.18 * p2Fade); act4CustomScene.aB.setLayerOpacity('x3', 0.52 * p2Fade); act4CustomScene.aB.setLayerOpacity('x4', 0.82 * p2Fade);
          } else {
            act4CustomScene.aA.setLayerOpacity('x1', 0.16 * p1Fade); act4CustomScene.aA.setLayerOpacity('x3', 0.55 * p1Fade); act4CustomScene.aA.setLayerOpacity('x4', 0.85 * p1Fade);
            act4CustomScene.aB.setLayerOpacity('x1', 0.18 * p2Fade); act4CustomScene.aB.setLayerOpacity('x3', 0.52 * p2Fade); act4CustomScene.aB.setLayerOpacity('x4', 0.82 * p2Fade);
          }
        }
      } else {
        setActiveScene('5sry', baseScene);
        if (refActor) {
          refActor.group.visible = refAlpha > 0.004;
          if (refActor.group.visible) refActor.setLayerOpacity('x1', refAlpha);
        }

        const hasDyn = noiseSigma > 0 || pharmNoiseSigma > 0 || espMix < 1 ||
          !!fixedPharmPredicate || hideBonds || !!dummyIndices;
        genActor.setFrame(fIdx, hasDyn ? {
          noiseSigma,
          pharmNoiseSigma,
          noiseVecs,
          espMix,
          fixedPharmPredicate,
          hideBonds,
          dummyIndices,
        } : null);

        genActor.setLayerOpacity('x1', showX1 ? molAlpha : 0);
        genActor.setLayerOpacity('x3', (showX2 || showX3) ? surfAlpha : 0);
        genActor.setLayerOpacity('x4', showX4 ? phAlpha : 0);
      }

      if (autoOrbit && !dragging) rootGroup.rotation.y += dt * 0.35;
      controls.update();
      renderer.render(scene, camera);
    }
  }

  requestAnimationFrame((t) => { lastNow = t; render(t); });

  function dispose() {
    alive = false;
    ro.disconnect(); io.disconnect();
    controls.dispose();
    genActor.dispose();
    if (refActor) refActor.dispose();
    for (const a of extraActors) a.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  }

  return { dispose };
}
