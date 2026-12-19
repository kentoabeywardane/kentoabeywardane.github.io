/* Animation 4: 4-Tab Controllable Generation & Compositional Logic Lab
 * Playable & scrubbable EDM reverse-diffusion conditioning trajectories (Steps 1 -> 360, sigma 3.00 -> 0.001)
 * rendered via the shared Three.js WebGL molecular engine (mol-core.js) using 1 WebGL context
 * with full-viewport single-panel rendering (Tab 1), a 2-way split (Tab 2) and 3-way
 * scissored viewports (Tabs 3-4).
 *
 * Underlying MOSES test samples (deliberately NOT surfaced in the UI copy):
 *   Tab 1 prioritization -> test molecule #84
 *   Tab 2 scaffold       -> test molecule #74 (morpholine BRICS core)
 *   Tab 3 AND            -> test pair #22 (profiles #65 + #85)
 *   Tab 4 NOT            -> test pair #38 (on #39 / off #59)
 * Reported stats are limited to the quantities actually plotted in Figures 5 and 6
 * (pharmacophore recovery; fraction valid & xTB strain; shape / ESP / pharmacophore similarity).
 */
import * as THREE from 'three';
import {
  createActor,
  addCameraLights,
  edmSigma,
  gaussianNoiseTable,
  aspectFitDist,
  computeHomeView,
} from './mol-core.js';

const FOV = 38;
const PHARM_STRATS = {
  standard:       { name: 'All Flexible', hp: 0.701, lp: 0.701, all: 0.530, desc: 'All pharmacophores guide generation flexibly without locking any single feature.' },
  hp_only:        { name: 'High Priority Only', hp: 0.800, lp: 0.590, all: 0.510, desc: 'High-priority (HP) pharmacophores stay locked in place while low-priority (LP) features are left unconstrained.' },
  prioritization: { name: 'Prioritization (HP Fixed + LP Flexible)', hp: 0.808, lp: 0.739, all: 0.578, desc: 'HP features stay locked (median 0.808 vs. 0.701) while LP features still guide generation flexibly (0.739 vs. 0.590).' },
  all_fixed:      { name: 'All Fixed', hp: 0.828, lp: 0.812, all: 0.627, desc: 'Every pharmacophore stays locked throughout generation, maximizing 3D recovery (0.627) at lower scaffold diversity.' },
};

export function mount(root, base = window.EVO_BASE) {
  if (!root || !base) return null;

  const noiseVecs = gaussianNoiseTable(600, 777);

  /* Shared Three.js WebGL scene (1 context for all 4 tabs & 3-panel split) */
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.classList.add('tv-canvas');
  renderer.domElement.setAttribute('aria-label', 'Controllable generation interactive 3D WebGL simulation');

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 2000);
  addCameraLights(scene, camera);

  const molRoot = new THREE.Group();
  scene.add(molRoot);

  const allActors = [];
  function registerActor(actor) {
    actor.group.visible = false;
    molRoot.add(actor.group);
    allActors.push(actor);
    return actor;
  }

  function makeViewGroup(centerActors, boundActors) {
    const center = new THREE.Vector3();
    const heavyPts = [];
    for (const a of centerActors) {
      for (const pt of a.getFrameAtoms(0)) {
        if (pt.el === 'H') continue;
        center.x += pt.x; center.y += pt.y; center.z += pt.z;
        heavyPts.push([pt.x, pt.y, pt.z]);
      }
    }
    if (heavyPts.length) center.divideScalar(heavyPts.length);

    const uniqueActors = new Set([...centerActors, ...boundActors]);
    for (const a of uniqueActors) a.group.position.copy(center).negate();

    let radius = 4.0;
    for (const a of boundActors) {
      radius = Math.max(radius, a.radiusFrom(center, a.nframes - 1, true));
    }
    const { dir, up } = computeHomeView(heavyPts, 38);
    return { center, radius, dir, up };
  }

  /* 1. Fallback Lead actor for Tabs 1 & 2 (merged1) */
  const leadActor = registerActor(createActor(
    Object.assign({ posScale: base.posScale }, base.structures.merged1),
    { elements: base.elements, colors: base.colors, showH: false }
  ));
  const leadView = makeViewGroup([leadActor], [leadActor]);

  /* 1b. Pharmacophore Prioritization (MOSES) */
  let pharmMoses = null;
  if (window.CTRL_PHARM_MOSES && window.CTRL_PHARM_MOSES.ref && window.CTRL_PHARM_MOSES.trajs) {
    const d = window.CTRL_PHARM_MOSES;
    const aRef = registerActor(createActor(
      Object.assign({ posScale: d.posScale }, d.ref),
      { elements: d.elements, colors: d.colors, carbon: 0x6b7280, showH: false }
    ));
    const trajs = {};
    for (const k of ['standard', 'hp_only', 'prioritization', 'all_fixed']) {
      if (d.trajs[k]) {
        trajs[k] = registerActor(createActor(
          Object.assign({ posScale: d.posScale }, d.trajs[k]),
          { elements: d.elements, colors: d.colors, carbon: 0x3f454e, showH: false }
        ));
      }
    }
    const hpSphSet = new Set((d.meta && d.meta.hpSphereIndices) || []);
    const hpArrSet = new Set((d.meta && d.meta.hpArrowIndices) || []);
    pharmMoses = {
      data: d,
      aRef,
      trajs,
      isExactHP: (item, idx, kind) => (kind === 'sphere' ? hpSphSet.has(idx) : hpArrSet.has(idx)),
      view: makeViewGroup([aRef], [aRef, ...Object.values(trajs)]),
    };
  }

  /* 1c. Scaffold Conditioning (MOSES) */
  let scaffMoses = null;
  if (window.CTRL_SCAFFOLD_MOSES && window.CTRL_SCAFFOLD_MOSES.ref && window.CTRL_SCAFFOLD_MOSES.trajs) {
    const d = window.CTRL_SCAFFOLD_MOSES;
    const aRef = registerActor(createActor(
      Object.assign({ posScale: d.posScale }, d.ref),
      { elements: d.elements, colors: d.colors, carbon: 0x6b7280, showH: false }
    ));
    const trajs = {};
    for (const k of ['fixed', 'inpaint']) {
      if (d.trajs[k]) {
        trajs[k] = registerActor(createActor(
          Object.assign({ posScale: d.posScale }, d.trajs[k]),
          { elements: d.elements, colors: d.colors, carbon: 0x3f454e, showH: false }
        ));
      }
    }
    const nScaff = (d.meta && d.meta.scaffoldAtomCount) || 0;
    const scaffAtomSet = new Set(Array.from({ length: nScaff }, (_, i) => i));
    scaffMoses = {
      data: d,
      aRef,
      trajs,
      scaffAtomSet,
      view: makeViewGroup([aRef], [aRef, ...Object.values(trajs)]),
    };
  }

  /* Connected 10-heavy-atom core scaffold on merged1 via BFS */
  const fixedScaffoldSet = (function buildScaffoldCore() {
    const atoms = leadActor.getFrameAtoms(0);
    const bonds = leadActor.getFixedBonds() || [];
    const adj = Array.from({ length: atoms.length }, () => []);
    for (const [i, j] of bonds) {
      if (atoms[i].el === 'H' || atoms[j].el === 'H') continue;
      adj[i].push(j); adj[j].push(i);
    }
    let start = 0, bestScore = -1;
    for (let i = 0; i < atoms.length; i++) {
      if (atoms[i].el === 'H') continue;
      const sc = adj[i].length * 2 - Math.hypot(atoms[i].x, atoms[i].y, atoms[i].z) * 0.2;
      if (sc > bestScore) { bestScore = sc; start = i; }
    }
    const core = new Set([start]);
    const q = [start];
    while (q.length && core.size < 10) {
      const u = q.shift();
      for (const v of adj[u]) {
        if (!core.has(v)) {
          core.add(v);
          q.push(v);
          if (core.size >= 10) break;
        }
      }
    }
    return core;
  }());

  /* 2. AND Composition (MOSES) */
  let andMoses = null;
  if (window.COMP_AND_MOSES && window.COMP_AND_MOSES.p1 && window.COMP_AND_MOSES.p2 && window.COMP_AND_MOSES.traj) {
    const d = window.COMP_AND_MOSES;
    const aA = registerActor(createActor(Object.assign({ posScale: d.posScale }, d.p1), { elements: d.elements, colors: d.colors, carbon: 0x2d63b8, showH: false }));
    const aB = registerActor(createActor(Object.assign({ posScale: d.posScale }, d.p2), { elements: d.elements, colors: d.colors, carbon: 0x0f766e, showH: false }));
    const aT = registerActor(createActor(Object.assign({ posScale: d.posScale }, d.traj), { elements: d.elements, colors: d.colors, carbon: 0x3f454e, showH: false }));
    andMoses = { data: d, aA, aB, aT, view: makeViewGroup([aA, aB], [aA, aB, aT]) };
  }

  /* 3. AND Composition (8CNX Fragments) */
  const andCnxA = registerActor(createActor(
    Object.assign({ posScale: base.posScale }, base.structures.frag8),
    { elements: base.elements, colors: base.colors, carbon: 0x2d63b8, showH: false }
  ));
  const andCnxB = registerActor(createActor(
    Object.assign({ posScale: base.posScale }, base.structures.frag10),
    { elements: base.elements, colors: base.colors, carbon: 0x0f766e, showH: false }
  ));
  const andCnxT = registerActor(createActor(
    Object.assign({ posScale: base.posScale }, window.EVO_TRAJ_1 || base.structures.merged1),
    { elements: base.elements, colors: base.colors, carbon: 0x3f454e, showH: false }
  ));
  const andCnx = {
    aA: andCnxA, aB: andCnxB, aT: andCnxT,
    cA: andCnxA.centroid(0), cB: andCnxB.centroid(0),
    view: makeViewGroup([andCnxA, andCnxB], [andCnxA, andCnxB, andCnxT]),
  };

  /* 4. NOT Composition (MOSES) */
  let notMoses = null;
  if (window.COMP_NOT_MOSES && window.COMP_NOT_MOSES.on && window.COMP_NOT_MOSES.off && window.COMP_NOT_MOSES.traj) {
    const d = window.COMP_NOT_MOSES;
    const aA = registerActor(createActor(Object.assign({ posScale: d.posScale }, d.on), { elements: d.elements, colors: d.colors, carbon: 0x0f766e, showH: false }));
    const aB = registerActor(createActor(Object.assign({ posScale: d.posScale }, d.off), { elements: d.elements, colors: d.colors, carbon: 0xc43d6e, showH: false }));
    const aT = registerActor(createActor(Object.assign({ posScale: d.posScale }, d.traj), { elements: d.elements, colors: d.colors, carbon: 0x3f454e, showH: false }));
    notMoses = { data: d, aA, aB, aT, view: makeViewGroup([aA, aB], [aA, aB, aT]) };
  }

  /* 5. NOT Composition (8CNX Fragments) */
  const notCnxOn = registerActor(createActor(
    Object.assign({ posScale: base.posScale }, base.structures.merged1),
    { elements: base.elements, colors: base.colors, carbon: 0x0f766e, showH: false }
  ));
  const notCnxOff = registerActor(createActor(
    Object.assign({ posScale: base.posScale }, base.structures.frag12),
    { elements: base.elements, colors: base.colors, carbon: 0xc43d6e, showH: false }
  ));
  const notCnxGen = registerActor(createActor(
    Object.assign({ posScale: base.posScale }, base.structures.merged1),
    { elements: base.elements, colors: base.colors, carbon: 0x3f454e, showH: false }
  ));
  const notCnxView = makeViewGroup([notCnxOn, notCnxOff], [notCnxOn, notCnxOff, notCnxGen]);
  const cFrag12 = notCnxOff.centroid(0);
  const notOffHeavy = notCnxOff.getFrameAtoms(0).filter((a) => a.el !== 'H');
  const notRepulseVecs = notCnxGen.getFrameAtoms(0).map((a) => {
    let minD = Infinity;
    for (const b of notOffHeavy) {
      const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      if (d < minD) minD = d;
    }
    const w = Math.max(0, Math.min(1, (3.2 - minD) / 2.2));
    let dx = a.x - cFrag12.x, dy = a.y - cFrag12.y, dz = a.z - cFrag12.z;
    const dn = Math.hypot(dx, dy, dz) || 1;
    dx = dx / dn + (a.x - notCnxView.center.x) * 0.15;
    dy = dy / dn + (a.y - notCnxView.center.y) * 0.15;
    dz = dz / dn + (a.z - notCnxView.center.z) * 0.15;
    const dn2 = Math.hypot(dx, dy, dz) || 1;
    return [w * (dx / dn2), w * (dy / dn2), w * (dz / dn2)];
  });
  const notCnx = { aOn: notCnxOn, aOff: notCnxOff, aGen: notCnxGen, view: notCnxView };

  root.innerHTML = `
    <div class="ctrl-tabs" role="tablist" aria-label="Controllability and Composition Modes">
      <button type="button" class="ctrl-tab is-on" data-tab="pharm" role="tab">1. Pharmacophore Prioritization</button>
      <button type="button" class="ctrl-tab" data-tab="scaffold" role="tab">2. Scaffold Conditioning</button>
      <button type="button" class="ctrl-tab" data-tab="and" role="tab">3. AND Composition</button>
      <button type="button" class="ctrl-tab" data-tab="not" role="tab">4. NOT Composition</button>
    </div>

    <div class="ctrl-traj-bar">
      <button type="button" class="pill-btn" id="ctrl-play" aria-label="Pause">
        <span class="play-glyph" aria-hidden="true"></span>
        <span id="ctrl-play-lbl">Pause</span>
      </button>
      <input type="range" id="ctrl-scrub" min="0" max="100" value="35" step="1" aria-label="Conditioning trajectory step">
      <label class="chk-pill ctrl-orbit-chk"><input type="checkbox" id="ctrl-orbit" checked> Spin</label>
      <span class="mono ctrl-step-out" id="ctrl-step-out">Step 126 / 360</span>
    </div>

    <div class="ctrl-body">
      <div class="ctrl-canvas-wrap">
        <div class="ctrl-overlay" id="ctrl-overlay">
          <div class="ctrl-div" data-div="0"></div>
          <div class="ctrl-div" data-div="1"></div>
          <span class="ctrl-badge" data-badge="0"></span>
          <span class="ctrl-badge" data-badge="1"></span>
          <span class="ctrl-badge" data-badge="2"></span>
          <div class="ctrl-hint-line" id="ctrl-hint-line"></div>
        </div>
      </div>

      <div class="ctrl-panel">
        <!-- Tab 1 Controls -->
        <div class="tab-pane is-on" data-pane="pharm">
          <h4>Conditioning Strategy</h4>
          <div class="strat-list">
            <button type="button" class="strat-btn" data-strat="standard">All Flexible</button>
            <button type="button" class="strat-btn" data-strat="hp_only">High Priority Only</button>
            <button type="button" class="strat-btn is-on" data-strat="prioritization">Prioritization (HP Fixed + LP Flexible)</button>
            <button type="button" class="strat-btn" data-strat="all_fixed">All Fixed</button>
          </div>
          <p class="pane-note" id="pharm-note"></p>
          <div class="metric-bars">
            <div class="m-bar-row"><span>HP Recovery</span><div class="m-track"><div class="m-fill teal" id="bar-hp"></div></div><b class="mono" id="val-hp">0.808</b></div>
            <div class="m-bar-row"><span>LP Recovery</span><div class="m-track"><div class="m-fill amber" id="bar-lp"></div></div><b class="mono" id="val-lp">0.739</b></div>
            <div class="m-bar-row"><span>All Pharm.</span><div class="m-track"><div class="m-fill slate" id="bar-all"></div></div><b class="mono" id="val-all">0.578</b></div>
          </div>
        </div>

        <!-- Tab 2 Controls -->
        <div class="tab-pane" data-pane="scaffold">
          <div class="not-head">
            <h4 id="scaf-heading">Scaffold Conditioning</h4>
          </div>
          <p class="pane-note is-wide" id="scaf-note"></p>
          <div class="not-sim-grid is-two" id="scaf-grid"></div>
        </div>

        <!-- Tab 3 Controls -->
        <div class="tab-pane" data-pane="and">
          <div class="not-head">
            <h4 id="and-heading">AND Composition</h4>
            ${andMoses ? `
              <div class="not-src-row" role="group" aria-label="AND composition dataset source">
                <button type="button" class="not-src-btn is-on" data-andsrc="moses">MOSES Test Pair</button>
                <button type="button" class="not-src-btn" data-andsrc="8cnx">8CNX Fragments</button>
              </div>` : ''}
          </div>
          <div class="not-sim-grid" id="and-moses-grid"></div>
          <div class="pane-left" id="and-8cnx-left">
            <div class="slider-box">
              <div class="slider-labels"><span>Profile 1 (<b id="and-w1">0.50</b>)</span><span>Profile 2 (<b id="and-w2">0.50</b>)</span></div>
              <input type="range" id="and-slider" min="0" max="100" value="50" aria-label="AND composition weight balance">
            </div>
            <p class="pane-note">Left shows the aligned profiles of <b>Fragment 1</b> and <b>Fragment 2</b> in the 8CNX crystal frame. Middle and right overlay the same merged molecule against each fragment profile.</p>
          </div>
          <div class="metric-bars" id="and-8cnx-bars">
            <div class="m-bar-row"><span>Sim. to Profile 1</span><div class="m-track"><div class="m-fill blue" id="bar-and1" style="width:68%"></div></div><b class="mono" id="val-and1">0.68</b></div>
            <div class="m-bar-row"><span>Sim. to Profile 2</span><div class="m-track"><div class="m-fill teal" id="bar-and2" style="width:67%"></div></div><b class="mono" id="val-and2">0.67</b></div>
          </div>
        </div>

        <!-- Tab 4 Controls -->
        <div class="tab-pane" data-pane="not">
          <div class="not-head">
            <h4 id="not-heading">NOT Composition</h4>
            ${notMoses ? `
              <div class="not-src-row" role="group" aria-label="NOT composition dataset source">
                <button type="button" class="not-src-btn is-on" data-notsrc="moses">MOSES Test Pair</button>
                <button type="button" class="not-src-btn" data-notsrc="8cnx">8CNX Fragments</button>
              </div>` : ''}
          </div>
          <div class="not-sim-grid" id="not-moses-grid"></div>
          <div class="pane-left" id="not-8cnx-left">
            <div class="slider-box" id="not-slider-wrap">
              <div class="slider-labels"><span>On-target only (0.0)</span><span>Avoidance weight = <b id="not-w">0.50</b></span></div>
              <input type="range" id="not-slider" min="0" max="100" value="50" aria-label="NOT repulsion weight">
            </div>
            <p class="pane-note" id="not-note"></p>
          </div>
          <div class="metric-bars" id="not-8cnx-bars">
            <div class="m-bar-row" id="row-not-1"><span id="lbl-not-1">On-target Sim.</span><div class="m-track"><div class="m-fill teal" id="bar-not-1" style="width:78%"></div></div><b class="mono" id="val-not-1">0.78</b></div>
            <div class="m-bar-row" id="row-not-2"><span id="lbl-not-2">Off-target Shift</span><div class="m-track"><div class="m-fill rose" id="bar-not-2" style="width:28%"></div></div><b class="mono" id="val-not-2">−0.25</b></div>
          </div>
        </div>
      </div>
    </div>
  `;

  const ctrlBody = root.querySelector('.ctrl-body');
  const canvasWrap = root.querySelector('.ctrl-canvas-wrap');
  const overlay = root.querySelector('#ctrl-overlay');
  canvasWrap.insertBefore(renderer.domElement, overlay);

  const divEls = [...overlay.querySelectorAll('.ctrl-div')];
  const badgeEls = [...overlay.querySelectorAll('.ctrl-badge')];
  const hintLine = overlay.querySelector('#ctrl-hint-line');

  const tabBtns = [...root.querySelectorAll('.ctrl-tab')];
  const panes = [...root.querySelectorAll('.tab-pane')];
  const playBtn = root.querySelector('#ctrl-play');
  const playLbl = root.querySelector('#ctrl-play-lbl');
  const scrub = root.querySelector('#ctrl-scrub');
  const stepOut = root.querySelector('#ctrl-step-out');
  const orbitChk = root.querySelector('#ctrl-orbit');

  let activeTab = 'pharm';
  let pharmStrat = 'prioritization';
  let scafMode = 'fixed'; /* fallback-only: both modes render side-by-side when MOSES data is present */
  let andW1 = 0.5;
  let notW = 0.5;
  let andSource = andMoses ? 'moses' : '8cnx';
  let notSource = notMoses ? 'moses' : '8cnx';

  const DUR = 8.5;
  let trajU = 0.35;
  let playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let autoOrbit = playing;
  orbitChk.checked = autoOrbit;
  orbitChk.addEventListener('change', (e) => { autoOrbit = e.target.checked; });

  /* Lockstep quaternion trackball rotation */
  const camUp = new THREE.Vector3(0, 1, 0);
  const camRight = new THREE.Vector3(1, 0, 0);
  const qTmp = new THREE.Quaternion();
  let lastGroupKey = null;

  let dragging = false, lastX = 0, lastY = 0;
  renderer.domElement.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    renderer.domElement.setPointerCapture(e.pointerId);
  });
  renderer.domElement.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    if (autoOrbit && (Math.abs(dx) + Math.abs(dy) > 0)) {
      autoOrbit = false;
      orbitChk.checked = false;
    }
    qTmp.setFromAxisAngle(camUp, dx * 0.012);
    molRoot.quaternion.premultiply(qTmp);
    qTmp.setFromAxisAngle(camRight, dy * 0.012);
    molRoot.quaternion.premultiply(qTmp);
  });
  renderer.domElement.addEventListener('pointerup', () => { dragging = false; });
  renderer.domElement.addEventListener('pointercancel', () => { dragging = false; });

  function syncPlayUI() {
    playBtn.classList.toggle('is-paused', !playing);
    playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    playLbl.textContent = playing ? 'Pause' : 'Play';
  }
  syncPlayUI();

  playBtn.addEventListener('click', () => {
    if (!playing && trajU >= 0.99) trajU = 0;
    playing = !playing;
    syncPlayUI();
  });
  scrub.addEventListener('input', () => {
    playing = false;
    syncPlayUI();
    trajU = +scrub.value / 100;
  });

  function syncPharmUI() {
    const st = PHARM_STRATS[pharmStrat];
    const sm = pharmMoses && pharmMoses.data.meta && pharmMoses.data.meta.strategies && pharmMoses.data.meta.strategies[pharmStrat];
    const hp = sm ? sm.hp : st.hp;
    const lp = sm ? sm.lp : st.lp;
    const all = sm ? sm.all : st.all;
    root.querySelector('#pharm-note').textContent = st.desc;
    root.querySelector('#bar-hp').style.width = `${Math.min(100, hp * 100)}%`;
    root.querySelector('#val-hp').textContent = hp.toFixed(3);
    root.querySelector('#bar-lp').style.width = `${Math.min(100, lp * 100)}%`;
    root.querySelector('#val-lp').textContent = lp.toFixed(3);
    root.querySelector('#bar-all').style.width = `${Math.min(100, all * 100)}%`;
    root.querySelector('#val-all').textContent = all.toFixed(3);
  }
  syncPharmUI();

  function syncScafUI() {
    const heading = root.querySelector('#scaf-heading');
    const note = root.querySelector('#scaf-note');
    const grid = root.querySelector('#scaf-grid');
    const meta = scaffMoses && scaffMoses.data.meta;
    const modes = meta && meta.modes;
    const scaffName = (meta && meta.scaffoldName) || 'Core';

    heading.textContent = `Scaffold Conditioning · ${scaffName} Core`;
    note.innerHTML = `Both panels share one reference profile and one ${scaffName.toLowerCase()} core. `
      + `<b>Left</b> holds the core fixed and inpaints only the surrounding substituents; `
      + `<b>right</b> inpaints the core along with everything else. `
      + `Strain is GFN2-xTB for the sample shown.`;

    if (!modes || !modes.fixed || !modes.inpaint) {
      grid.hidden = true;
      return;
    }
    grid.hidden = false;
    const strainW = (kcal) => Math.min(100, Math.max(6, (kcal / 60) * 100));
    grid.innerHTML = [
      renderSimCard('Fixed Core Scaffold', 'Conditioned', 'is-on-target', 'teal', [
        { lbl: 'Strain', width: strainW(modes.fixed.strain), text: `${modes.fixed.strain.toFixed(1)} kcal` },
      ]),
      renderSimCard('Inpainted Scaffold', 'Baseline', 'is-off-target', 'rose', [
        { lbl: 'Strain', width: strainW(modes.inpaint.strain), text: `${modes.inpaint.strain.toFixed(1)} kcal` },
      ]),
    ].join('');
  }
  syncScafUI();

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.tab;
      trajU = 0;
      playing = true;
      syncPlayUI();
      ctrlBody.classList.toggle('is-wide-canvas', activeTab !== 'pharm');
      tabBtns.forEach((b) => b.classList.toggle('is-on', b === btn));
      panes.forEach((p) => p.classList.toggle('is-on', p.dataset.pane === activeTab));
      resize();
    });
  });

  root.querySelectorAll('[data-strat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pharmStrat = btn.dataset.strat;
      trajU = 0;
      playing = true;
      syncPlayUI();
      root.querySelectorAll('[data-strat]').forEach((b) => b.classList.toggle('is-on', b === btn));
      syncPharmUI();
    });
  });

  root.querySelector('#and-slider').addEventListener('input', (e) => {
    andW1 = +e.target.value / 100;
    const w2 = 1 - andW1;
    root.querySelector('#and-w1').textContent = andW1.toFixed(2);
    root.querySelector('#and-w2').textContent = w2.toFixed(2);
    const s1 = 0.35 + 0.50 * Math.pow(andW1, 0.75);
    const s2 = 0.35 + 0.50 * Math.pow(w2, 0.75);
    root.querySelector('#bar-and1').style.width = `${s1 * 100}%`;
    root.querySelector('#val-and1').textContent = s1.toFixed(2);
    root.querySelector('#bar-and2').style.width = `${s2 * 100}%`;
    root.querySelector('#val-and2').textContent = s2.toFixed(2);
  });

  function syncNotSliderMetrics() {
    root.querySelector('#not-w').textContent = notW.toFixed(2);
    const sOn = Math.max(0.58, 0.83 - notW * 0.11);
    const sOff = Math.max(0.14, 0.56 - notW * 0.56);
    root.querySelector('#bar-not-1').style.width = `${sOn * 100}%`;
    root.querySelector('#val-not-1').textContent = sOn.toFixed(2);
    root.querySelector('#bar-not-2').style.width = `${sOff * 100}%`;
    root.querySelector('#val-not-2').textContent = `${(-0.04 - notW * 0.42).toFixed(2)}`;
  }

  function renderSimCard(title, tag, cls, fillCls, rows) {
    return `
      <div class="not-sim-card ${cls}">
        <div class="not-sim-card-head">
          <span class="not-sim-title">${title}</span>
          <span class="not-sim-tag">${tag}</span>
        </div>
        <div class="metric-bars">
          ${rows.map((row) => {
            const isArr = Array.isArray(row);
            const lbl = isArr ? row[0] : row.lbl;
            const val = isArr ? row[1] : row.value;
            const baseVal = isArr ? row[2] : row.base;
            const width = (!isArr && row.width != null) ? row.width : val * 100;
            const text = (!isArr && row.text != null) ? row.text : val.toFixed(3);
            return `
            <div class="m-bar-row">
              <span>${lbl}</span>
              <div class="m-track">
                <div class="m-fill ${fillCls}" style="width:${Math.min(100, width).toFixed(1)}%"></div>
                ${baseVal != null ? `<i class="m-base-tick" style="left:${(baseVal * 100).toFixed(1)}%" title="Pair baseline ${baseVal.toFixed(3)}"></i>` : ''}
              </div>
              <b class="mono">${text}</b>
            </div>`; }).join('')}
        </div>
      </div>`;
  }

  function syncAndUI() {
    const heading = root.querySelector('#and-heading');
    const mosesGrid = root.querySelector('#and-moses-grid');
    const cnxLeft = root.querySelector('#and-8cnx-left');
    const cnxBars = root.querySelector('#and-8cnx-bars');

    root.querySelectorAll('[data-andsrc]').forEach((b) => {
      b.classList.toggle('is-on', b.dataset.andsrc === andSource);
    });

    if (andSource === 'moses' && andMoses && andMoses.data.meta) {
      const m = andMoses.data.meta;
      const bSurf = m.baselineSurfSim;
      const bEsp = m.baselineEspSim;
      const bPh = m.baselinePharmSim;
      heading.textContent = 'AND Composition';
      mosesGrid.innerHTML = [
        renderSimCard('Pair Baseline', 'Profile 1 vs. 2', 'is-base', 'slate', [
          ['Shape', bSurf, null],
          ['ESP', bEsp, null],
          ['Pharm.', bPh, null],
        ]),
        renderSimCard('Generated vs. Profile 1', 'Profile 1', 'is-p1', 'blue', [
          ['Shape', m.genP1SurfSim, bSurf],
          ['ESP', m.genP1EspSim, bEsp],
          ['Pharm.', m.genP1PharmSim, bPh],
        ]),
        renderSimCard('Generated vs. Profile 2', 'Profile 2', 'is-on-target', 'teal', [
          ['Shape', m.genP2SurfSim, bSurf],
          ['ESP', m.genP2EspSim, bEsp],
          ['Pharm.', m.genP2PharmSim, bPh],
        ]),
      ].join('');
      mosesGrid.hidden = false;
      cnxLeft.hidden = true;
      cnxBars.hidden = true;
    } else {
      heading.textContent = 'AND Composition Balance';
      mosesGrid.hidden = true;
      cnxLeft.hidden = false;
      cnxBars.hidden = false;
    }
  }
  syncAndUI();

  root.querySelectorAll('[data-andsrc]').forEach((btn) => {
    btn.addEventListener('click', () => {
      andSource = btn.dataset.andsrc;
      trajU = 0;
      playing = true;
      syncPlayUI();
      syncAndUI();
    });
  });

  function syncNotUI() {
    const heading = root.querySelector('#not-heading');
    const mosesGrid = root.querySelector('#not-moses-grid');
    const cnxLeft = root.querySelector('#not-8cnx-left');
    const cnxBars = root.querySelector('#not-8cnx-bars');
    const noteEl = root.querySelector('#not-note');

    root.querySelectorAll('[data-notsrc]').forEach((b) => {
      b.classList.toggle('is-on', b.dataset.notsrc === notSource);
    });

    if (notSource === 'moses' && notMoses && notMoses.data.meta) {
      const m = notMoses.data.meta;
      const bSurf = m.baselineSurfSim != null ? m.baselineSurfSim : 0.6699;
      const bEsp = m.baselineEspSim;
      const bPh = m.baselinePharmSim;
      heading.textContent = 'NOT Composition';
      mosesGrid.innerHTML = [
        renderSimCard('Pair Baseline', 'On vs. Off', 'is-base', 'slate', [
          ['Shape', bSurf, null],
          ['ESP', bEsp, null],
          ['Pharm.', bPh, null],
        ]),
        renderSimCard('Generated vs. On-Target', 'Satisfy', 'is-on-target', 'teal', [
          ['Shape', m.genOnSurfSim, bSurf],
          ['ESP', m.genOnEspSim, bEsp],
          ['Pharm.', m.genOnPharmSim, bPh],
        ]),
        renderSimCard('Generated vs. Off-Target', 'Avoid', 'is-off-target', 'rose', [
          ['Shape', m.genOffSurfSim, bSurf],
          ['ESP', m.genOffEspSim, bEsp],
          ['Pharm.', m.genOffPharmSim, bPh],
        ]),
      ].join('');
      mosesGrid.hidden = false;
      cnxLeft.hidden = true;
      cnxBars.hidden = true;
    } else {
      heading.textContent = 'NOT Avoidance Weight';
      mosesGrid.hidden = true;
      cnxLeft.hidden = false;
      cnxBars.hidden = false;
      syncNotSliderMetrics();
      noteEl.innerHTML =
        'Left shows the aligned overlap of the <b>On-Target</b> and <b>Off-Target</b> profiles ' +
        'in the 8CNX crystal frame. Middle and right overlay the same molecule against each profile, ' +
        'pushing substituents away from the off-target region.';
    }
  }
  syncNotUI();

  root.querySelectorAll('[data-notsrc]').forEach((btn) => {
    btn.addEventListener('click', () => {
      notSource = btn.dataset.notsrc;
      trajU = 0;
      playing = true;
      syncPlayUI();
      syncNotUI();
    });
  });

  root.querySelector('#not-slider').addEventListener('input', (e) => {
    notW = +e.target.value / 100;
    if (notSource === '8cnx') syncNotSliderMetrics();
  });

  let viewW = 400, viewH = 360;
  function resize() {
    const w = canvasWrap.clientWidth, h = canvasWrap.clientHeight;
    if (!w || !h) return;
    viewW = w; viewH = h;
    renderer.setSize(w, h, false);
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvasWrap);
  resize();

  let visible = true;
  const io = new IntersectionObserver((es) => { visible = es[0].isIntersecting; }, { threshold: 0.02 });
  io.observe(root);

  const isHPFeature = (item) => item.kind === 'HBA' || item.kind === 'Aromatic';

  function setBadge(el, x, y, text, fg, bg) {
    el.hidden = false;
    el.textContent = text;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.color = fg;
    el.style.backgroundColor = bg;
    el.style.borderColor = fg;
  }

  function applyCamera(view, aspect, pad = 1.16) {
    const dist = aspectFitDist(view.radius, FOV, aspect, pad);
    camera.aspect = aspect;
    camera.position.copy(view.dir).multiplyScalar(dist);
    camera.up.copy(view.up);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
  }

  function hideAll() {
    for (const a of allActors) a.group.visible = false;
  }

  function activeGroupKey() {
    if (activeTab === 'pharm') return pharmMoses ? 'pharmMoses' : 'lead';
    if (activeTab === 'scaffold') return (scaffMoses && scaffMoses.trajs.fixed && scaffMoses.trajs.inpaint) ? 'scaffMoses' : 'lead';
    if (activeTab === 'and') return (andSource === 'moses' && andMoses) ? 'andMoses' : 'andCnx';
    return (notSource === 'moses' && notMoses) ? 'notMoses' : 'notCnx';
  }

  function syncViewOrientation(groupKey) {
    if (groupKey === lastGroupKey) return;
    lastGroupKey = groupKey;
    const view = groupKey === 'pharmMoses'
      ? pharmMoses.view
      : groupKey === 'scaffMoses'
        ? scaffMoses.view
        : groupKey === 'lead'
          ? leadView
          : groupKey === 'andMoses'
            ? andMoses.view
            : groupKey === 'andCnx'
              ? andCnx.view
              : groupKey === 'notMoses'
                ? notMoses.view
                : notCnx.view;
    camUp.copy(view.up).normalize();
    camRight.crossVectors(camUp, view.dir).normalize();
    molRoot.quaternion.identity();
  }

  /* Scissored N-panel split view (N = badges.length: 2 for scaffold, 3 for AND/NOT) */
  function renderSplitView(view, hintText, boxes, badges, drawPanelFn) {
    const n = badges.length;
    const hintH = 22;
    const w = viewW, h = viewH;
    const availH = Math.max(120, h - hintH);
    const stacked = w < (n === 2 ? 460 : 620);

    for (let i = 0; i < n; i++) {
      if (stacked) {
        const y0 = Math.round(i * (availH / n));
        const y1 = Math.round((i + 1) * (availH / n));
        boxes[i] = { x: 0, y: y0, pw: w, ph: Math.max(40, y1 - y0) };
      } else {
        const x0 = Math.round(i * (w / n));
        const x1 = Math.round((i + 1) * (w / n));
        boxes[i] = { x: x0, y: 0, pw: Math.max(40, x1 - x0), ph: availH };
      }
    }

    for (let i = 0; i < divEls.length; i++) {
      const d = divEls[i];
      if (i >= n - 1) { d.hidden = true; continue; }
      d.hidden = false;
      if (stacked) {
        d.style.left = '12px';
        d.style.top = `${boxes[i + 1].y}px`;
        d.style.width = `${Math.max(0, w - 24)}px`;
        d.style.height = '1px';
      } else {
        d.style.left = `${boxes[i + 1].x}px`;
        d.style.top = '10px';
        d.style.width = '1px';
        d.style.height = `${Math.max(0, availH - 14)}px`;
      }
    }

    for (let i = 0; i < badgeEls.length; i++) {
      if (i >= n) { badgeEls[i].hidden = true; continue; }
      const b = boxes[i];
      const m = badges[i];
      setBadge(badgeEls[i], b.x + 10, b.y + 8, m.text, m.fg, m.bg);
    }
    hintLine.textContent = hintText;

    renderer.autoClear = false;
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, w, h);
    renderer.clear();
    renderer.setScissorTest(true);

    for (let i = 0; i < n; i++) {
      const b = boxes[i];
      const glY = h - (b.y + b.ph);
      renderer.setViewport(b.x, glY, b.pw, b.ph);
      renderer.setScissor(b.x, glY, b.pw, b.ph);
      applyCamera(view, b.pw / b.ph, 1.16);
      drawPanelFn(i);
      renderer.clearDepth();
      renderer.render(scene, camera);
    }

    renderer.setScissorTest(false);
    renderer.autoClear = true;
  }

  let alive = true;
  let lastNow = performance.now();
  const panelBoxes = [{}, {}, {}];

  function draw(now) {
    if (!alive) return;
    requestAnimationFrame(draw);
    if (!visible) { lastNow = now; return; }
    const dt = Math.min(0.08, (now - lastNow) / 1000) || 0;
    lastNow = now;

    if (playing) {
      trajU += dt / DUR;
      if (trajU >= 1) trajU = 0;
    }

    if (document.activeElement !== scrub) scrub.value = Math.round(trajU * 100);
    const stepNum = Math.round(1 + trajU * 359);
    const sigma = edmSigma(trajU * 0.9);
    stepOut.textContent = `Step ${stepNum} / 360`;

    const visSigma = Math.min(1.65, sigma * 0.65);
    const seedStep = Math.floor(trajU * 24);

    const groupKey = activeGroupKey();
    syncViewOrientation(groupKey);

    if (autoOrbit && !dragging) {
      qTmp.setFromAxisAngle(camUp, dt * 0.25);
      molRoot.quaternion.premultiply(qTmp);
    }

    hideAll();
    const w = viewW, h = viewH;
    const hintH = 22;
    const availH = Math.max(120, h - hintH);

    if (groupKey === 'scaffMoses') {
      /* Two panels, side-by-side: same reference profile and same core,
       * left = core held fixed, right = core inpainted with the rest. */
      const d = scaffMoses;
      const aRef = d.aRef;
      const aFixed = d.trajs.fixed;
      const aInp = d.trajs.inpaint;
      const scaffName = (d.data.meta && d.data.meta.scaffoldName) || 'Core';
      const scaffLower = scaffName.toLowerCase();

      for (const [aT, isFixed] of [[aFixed, true], [aInp, false]]) {
        if (!aT) continue;
        const fIdx = Math.min(aT.nframes - 1, Math.round(trajU * (aT.nframes - 1)));
        aT.setFrame(fIdx, {
          fixedAtomSet: d.scaffAtomSet,
          fixedCarbon: isFixed ? 0x0f766e : 0xc43d6e,
          carbon: 0x3f454e,
          hideBonds: trajU < 0.22,
          keepFixedBonds: isFixed,
        });
        aT.setLayerOpacity('x1', 0.96);
        aT.setLayerOpacity('x3', 0);
        aT.setLayerOpacity('x4', 0);
      }
      aRef.setFrame(0, { pharmNoiseSigma: 0 });
      aRef.setLayerOpacity('x1', 0.10);
      aRef.setLayerOpacity('x3', 0);
      aRef.setLayerOpacity('x4', 0.78);

      const badges = [
        { text: `Fixed ${scaffName} Core`, fg: '#0F766E', bg: '#EAF6F4' },
        { text: 'Inpainted Scaffold', fg: '#C43D6E', bg: '#FCEBF2' },
      ];
      const hintText = w < 520
        ? `Teal core fixed · rose ${scaffLower} core inpainted`
        : `Teal ${scaffLower} core stays fixed while R-groups grow · rose core moves during inpainting`;

      renderSplitView(d.view, hintText, panelBoxes, badges, (pIdx) => {
        aRef.group.visible = true;
        if (aFixed) aFixed.group.visible = pIdx === 0;
        if (aInp) aInp.group.visible = pIdx === 1;
      });

    } else if (activeTab === 'pharm' || activeTab === 'scaffold') {
      divEls[0].hidden = true;
      divEls[1].hidden = true;
      badgeEls[1].hidden = true;
      badgeEls[2].hidden = true;

      let activeView = leadView;
      if (activeTab === 'pharm' && pharmMoses && pharmMoses.trajs[pharmStrat]) {
        activeView = pharmMoses.view;
        const aT = pharmMoses.trajs[pharmStrat];
        const aRef = pharmMoses.aRef;
        const fIdx = Math.min(aT.nframes - 1, Math.round(trajU * (aT.nframes - 1)));
        aT.group.visible = true;
        aT.setFrame(fIdx, { hideBonds: trajU < 0.22 });
        aT.setLayerOpacity('x1', 0.95);
        aT.setLayerOpacity('x3', 0);
        aT.setLayerOpacity('x4', 0);

        let fixedPred = null;
        let dropUnfixed = false;
        if (pharmStrat === 'hp_only') {
          fixedPred = pharmMoses.isExactHP;
          dropUnfixed = true;
        } else if (pharmStrat === 'prioritization') {
          fixedPred = pharmMoses.isExactHP;
        } else if (pharmStrat === 'all_fixed') {
          fixedPred = () => true;
        }
        const pharmSigma = (pharmStrat === 'all_fixed' || pharmStrat === 'hp_only') ? 0 : visSigma * 0.55;
        aRef.group.visible = true;
        aRef.setFrame(0, {
          pharmNoiseSigma: pharmSigma,
          noiseVecs,
          noiseSeedOffset: seedStep,
          fixedPharmPredicate: fixedPred,
          dropUnfixedPharm: dropUnfixed,
        });
        aRef.setLayerOpacity('x1', 0.12);
        aRef.setLayerOpacity('x3', 0);
        aRef.setLayerOpacity('x4', 1.0);
        setBadge(badgeEls[0], 14, 12, PHARM_STRATS[pharmStrat].name, '#0F766E', '#EAF6F4');
        hintLine.textContent = pharmStrat === 'standard'
          ? 'All pharmacophores guide generation flexibly · ref skeleton ghosted'
          : pharmStrat === 'hp_only'
            ? 'Lock rings: high-priority (fixed) · Low-priority unconstrained'
            : pharmStrat === 'prioritization'
              ? 'Lock rings: high-priority (fixed) · Unringed: low-priority (flexible)'
              : 'All pharmacophores remain locked across every step';
      } else {
        leadActor.group.visible = true;
        if (activeTab === 'pharm') {
          let fixedPred = null;
          let dropUnfixed = false;
          if (pharmStrat === 'hp_only') {
            fixedPred = isHPFeature;
            dropUnfixed = true;
          } else if (pharmStrat === 'prioritization') {
            fixedPred = isHPFeature;
          } else if (pharmStrat === 'all_fixed') {
            fixedPred = () => true;
          }
          leadActor.setFrame(0, {
            atomNoiseSigma: visSigma,
            pharmNoiseSigma: visSigma * 0.85,
            noiseVecs,
            noiseSeedOffset: seedStep,
            fixedPharmPredicate: fixedPred,
            dropUnfixedPharm: dropUnfixed,
          });
          leadActor.setLayerOpacity('x1', 0.88);
          leadActor.setLayerOpacity('x3', 0);
          leadActor.setLayerOpacity('x4', 1.0);
          setBadge(badgeEls[0], 14, 12, PHARM_STRATS[pharmStrat].name, '#0F766E', '#EAF6F4');
          hintLine.textContent = pharmStrat === 'standard'
            ? 'All pharmacophores guide generation flexibly'
            : pharmStrat === 'hp_only'
              ? 'Lock rings: high-priority (fixed) · Low-priority unconstrained'
              : pharmStrat === 'prioritization'
                ? 'Lock rings: high-priority (fixed) · Unringed: low-priority (flexible)'
                : 'All pharmacophores remain locked across every step';
        } else {
          const isFixed = scafMode === 'fixed';
          leadActor.setFrame(0, {
            atomNoiseSigma: visSigma,
            pharmNoiseSigma: visSigma * 0.85,
            noiseVecs,
            noiseSeedOffset: seedStep,
            fixedAtomSet: isFixed ? fixedScaffoldSet : null,
            carbon: isFixed ? 0x4b525c : 0x8a3b3b,
          });
          leadActor.setLayerOpacity('x1', 0.94);
          leadActor.setLayerOpacity('x3', 0);
          leadActor.setLayerOpacity('x4', 0.72);
          setBadge(
            badgeEls[0], 14, 12,
            isFixed ? 'Fixed 10-Atom Core · Substituents Grow' : 'Inpainted Scaffold · Core & Substituents Move',
            isFixed ? '#0F766E' : '#C93B3B',
            isFixed ? '#EAF6F4' : '#FDECEC'
          );
          hintLine.textContent = isFixed
            ? 'Core stays fixed from Step 1 while R-groups adapt smoothly'
            : 'Moving core atoms introduces transient strain at core junctions';
        }
      }

      renderer.autoClear = true;
      renderer.setScissorTest(false);
      renderer.setViewport(0, hintH, w, availH);
      applyCamera(activeView, w / availH, 1.18);
      renderer.render(scene, camera);

    } else if (groupKey === 'andMoses' || groupKey === 'notMoses') {
      const comp = groupKey === 'andMoses' ? andMoses : notMoses;
      const m = comp.data.meta || {};
      const fIdx = Math.min(comp.aT.nframes - 1, Math.round(trajU * (comp.aT.nframes - 1)));
      comp.aT.setFrame(fIdx, { hideBonds: trajU < 0.22 });

      const badges = groupKey === 'andMoses'
        ? [
            { text: 'Overlap · Profile 1 + 2', fg: '#171A1F', bg: '#F5F2EC' },
            { text: 'vs. Profile 1', fg: '#2D63B8', bg: '#EAF1FC' },
            { text: 'vs. Profile 2', fg: '#0F766E', bg: '#EAF6F4' },
          ]
        : [
            { text: 'Overlap · On + Off', fg: '#171A1F', bg: '#F5F2EC' },
            { text: 'On-Target · Satisfy', fg: '#0F766E', bg: '#EAF6F4' },
            { text: 'Off-Target · Avoid', fg: '#C43D6E', bg: '#FCEBF2' },
          ];
      const hintText = w < 500
        ? 'Drag to rotate · target profiles shown fixed'
        : 'Drag to rotate · target profiles shown fixed for clarity';

      renderSplitView(comp.view, hintText, panelBoxes, badges, (pIdx) => {
        if (pIdx === 0) {
          comp.aA.group.visible = true;
          comp.aB.group.visible = true;
          comp.aT.group.visible = false;
          comp.aA.setLayerOpacity('x1', 0.28); comp.aA.setLayerOpacity('x3', 0.55); comp.aA.setLayerOpacity('x4', 0.84);
          comp.aB.setLayerOpacity('x1', 0.34); comp.aB.setLayerOpacity('x3', 0.62); comp.aB.setLayerOpacity('x4', 0.86);
        } else if (pIdx === 1) {
          comp.aA.group.visible = true;
          comp.aB.group.visible = false;
          comp.aT.group.visible = true;
          comp.aA.setLayerOpacity('x1', 0.18); comp.aA.setLayerOpacity('x3', 0.68); comp.aA.setLayerOpacity('x4', 0.85);
          comp.aT.setLayerOpacity('x1', 0.96); comp.aT.setLayerOpacity('x3', 0); comp.aT.setLayerOpacity('x4', 0);
        } else {
          comp.aA.group.visible = false;
          comp.aB.group.visible = true;
          comp.aT.group.visible = true;
          comp.aB.setLayerOpacity('x1', 0.18); comp.aB.setLayerOpacity('x3', 0.68); comp.aB.setLayerOpacity('x4', 0.85);
          comp.aT.setLayerOpacity('x1', 0.96); comp.aT.setLayerOpacity('x3', 0); comp.aT.setLayerOpacity('x4', 0);
        }
      });

    } else if (groupKey === 'andCnx') {
      const w1Op = 0.42 + 0.58 * andW1;
      const w2Op = 0.42 + 0.58 * (1 - andW1);
      const fIdx = Math.min(andCnx.aT.nframes - 1, Math.round(trajU * (andCnx.aT.nframes - 1)));
      const bias = (andW1 - 0.5) * 1.1;
      let dynT = { hideBonds: trajU < 0.22 };
      if (Math.abs(bias) >= 0.02) {
        const targetC = bias > 0 ? andCnx.cA : andCnx.cB;
        const cRef = andCnx.view.center;
        const k = Math.abs(bias) * (0.25 + 0.75 * trajU);
        dynT = {
          hideBonds: trajU < 0.22,
          atomTransform: (i, x, y, z, out) => {
            const dx = (targetC.x - cRef.x) - (x - cRef.x) * 0.25;
            const dy = (targetC.y - cRef.y) - (y - cRef.y) * 0.25;
            const dz = (targetC.z - cRef.z) - (z - cRef.z) * 0.25;
            out[0] = x + dx * k * 0.35;
            out[1] = y + dy * k * 0.35;
            out[2] = z + dz * k * 0.35;
          },
        };
      }
      andCnx.aT.setFrame(fIdx, dynT);

      const badges = [
        { text: 'Aligned Profiles · 1 + 2', fg: '#171A1F', bg: '#F5F2EC' },
        { text: `vs. Profile 1 · ${andW1.toFixed(2)}`, fg: '#2D63B8', bg: '#EAF1FC' },
        { text: `vs. Profile 2 · ${(1 - andW1).toFixed(2)}`, fg: '#0F766E', bg: '#EAF6F4' },
      ];
      const hintText = w < 460
        ? 'Drag to rotate · target profiles shown fixed'
        : 'Drag to rotate · target profiles shown fixed for clarity';

      renderSplitView(andCnx.view, hintText, panelBoxes, badges, (pIdx) => {
        if (pIdx === 0) {
          andCnx.aA.group.visible = true;
          andCnx.aB.group.visible = true;
          andCnx.aT.group.visible = false;
          andCnx.aA.setLayerOpacity('x1', 0.34); andCnx.aA.setLayerOpacity('x3', 0.58 * w1Op); andCnx.aA.setLayerOpacity('x4', 0.88 * w1Op);
          andCnx.aB.setLayerOpacity('x1', 0.34); andCnx.aB.setLayerOpacity('x3', 0.58 * w2Op); andCnx.aB.setLayerOpacity('x4', 0.88 * w2Op);
        } else if (pIdx === 1) {
          andCnx.aA.group.visible = true;
          andCnx.aB.group.visible = false;
          andCnx.aT.group.visible = true;
          andCnx.aA.setLayerOpacity('x1', 0.20); andCnx.aA.setLayerOpacity('x3', 0.68 * w1Op); andCnx.aA.setLayerOpacity('x4', 0.85 * w1Op);
          andCnx.aT.setLayerOpacity('x1', 0.96); andCnx.aT.setLayerOpacity('x3', 0); andCnx.aT.setLayerOpacity('x4', 0);
        } else {
          andCnx.aA.group.visible = false;
          andCnx.aB.group.visible = true;
          andCnx.aT.group.visible = true;
          andCnx.aB.setLayerOpacity('x1', 0.20); andCnx.aB.setLayerOpacity('x3', 0.68 * w2Op); andCnx.aB.setLayerOpacity('x4', 0.85 * w2Op);
          andCnx.aT.setLayerOpacity('x1', 0.96); andCnx.aT.setLayerOpacity('x3', 0); andCnx.aT.setLayerOpacity('x4', 0);
        }
      });

    } else {
      const pushScale = notW * 2.4 * (0.2 + 0.8 * trajU);
      notCnx.aGen.setFrame(0, {
        atomTransform: (i, x, y, z, out) => {
          const rv = notRepulseVecs[i];
          out[0] = x + rv[0] * pushScale;
          out[1] = y + rv[1] * pushScale;
          out[2] = z + rv[2] * pushScale;
        },
        atomNoiseSigma: visSigma * 0.8,
        noiseVecs,
        noiseSeedOffset: seedStep,
      });

      const badges = [
        { text: 'Aligned Profiles · On + Off', fg: '#171A1F', bg: '#F5F2EC' },
        { text: 'On-Target · Satisfy', fg: '#0F766E', bg: '#EAF6F4' },
        { text: `Off-Target · Avoid (${notW.toFixed(2)})`, fg: '#C43D6E', bg: '#FCEBF2' },
      ];
      const hintText = w < 460
        ? 'Drag to rotate · target profiles shown fixed'
        : 'Drag to rotate · target profiles shown fixed for clarity';

      renderSplitView(notCnx.view, hintText, panelBoxes, badges, (pIdx) => {
        if (pIdx === 0) {
          notCnx.aOn.group.visible = true;
          notCnx.aOff.group.visible = true;
          notCnx.aGen.group.visible = false;
          notCnx.aOn.setLayerOpacity('x1', 0.25); notCnx.aOn.setLayerOpacity('x3', 0.52); notCnx.aOn.setLayerOpacity('x4', 0.82);
          notCnx.aOff.setLayerOpacity('x1', 0.36); notCnx.aOff.setLayerOpacity('x3', 0.65); notCnx.aOff.setLayerOpacity('x4', 0.88);
        } else if (pIdx === 1) {
          notCnx.aOn.group.visible = true;
          notCnx.aOff.group.visible = false;
          notCnx.aGen.group.visible = true;
          notCnx.aOn.setLayerOpacity('x1', 0); notCnx.aOn.setLayerOpacity('x3', 0.62); notCnx.aOn.setLayerOpacity('x4', 0.85);
          notCnx.aGen.setLayerOpacity('x1', 0.96); notCnx.aGen.setLayerOpacity('x3', 0); notCnx.aGen.setLayerOpacity('x4', 0);
        } else {
          notCnx.aOn.group.visible = false;
          notCnx.aOff.group.visible = true;
          notCnx.aGen.group.visible = true;
          notCnx.aOff.setLayerOpacity('x1', 0.20); notCnx.aOff.setLayerOpacity('x3', 0.72); notCnx.aOff.setLayerOpacity('x4', 0.88);
          notCnx.aGen.setLayerOpacity('x1', 0.96); notCnx.aGen.setLayerOpacity('x3', 0); notCnx.aGen.setLayerOpacity('x4', 0);
        }
      });
    }
  }

  requestAnimationFrame((t) => { lastNow = t; draw(t); });

  function dispose() {
    alive = false;
    ro.disconnect(); io.disconnect();
    for (const a of allActors) a.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  }

  return { dispose };
}
