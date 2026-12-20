/* Shared Three.js instanced molecular renderer
 * Upgraded from Kento's mol-core.js with x2 monochrome shape-only mode,
 * dynamic noise/locking overlays, and shared camera/viewpoint helpers.
 */
import * as THREE from 'three';
import { principalAxes, leastCrowded, uprightFor } from './viewpoint.js';

export const ELEM = {
  H:  { c: 0xe8eaed, r: 0.29 }, C:  { c: 0x3f454e, r: 0.46 },
  N:  { c: 0x3266c4, r: 0.44 }, O:  { c: 0xcf3e38, r: 0.43 },
  F:  { c: 0x4caf70, r: 0.40 }, P:  { c: 0xd97e26, r: 0.52 },
  S:  { c: 0xcfa92b, r: 0.52 }, Cl: { c: 0x3fa458, r: 0.50 },
  Br: { c: 0x9e4d36, r: 0.55 }, I:  { c: 0x8648bf, r: 0.60 },
  Si: { c: 0xa69686, r: 0.56 },
};
export const FALLBACK = { c: 0x8c949e, r: 0.45 };
const COV = {
  H: 0.31, C: 0.76, N: 0.71, O: 0.66, F: 0.57, P: 1.07, S: 1.05,
  Cl: 1.02, Br: 1.20, I: 1.39, Si: 1.11
};
const SHAPE_COL = new THREE.Color(0x88909a);

export function unb64(s, Type) {
  const bin = atob(s);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return new Type(buf.buffer, 0, bin.length / Type.BYTES_PER_ELEMENT);
}

function offsets(counts) {
  const o = new Uint32Array(counts.length + 1);
  for (let i = 0; i < counts.length; i++) o[i + 1] = o[i] + counts[i];
  return o;
}

/* Diverging ESP ramp: crimson (#C93B3B) <-> neutral stone (#DCDBD5) <-> cobalt (#2864B8) */
export function espColor(t, out) {
  const a = Math.abs(t);
  const lo = [0.86, 0.86, 0.84];
  const hi = t >= 0 ? [0.16, 0.39, 0.72] : [0.79, 0.23, 0.23];
  out.setRGB(
    lo[0] + (hi[0] - lo[0]) * a,
    lo[1] + (hi[1] - lo[1]) * a,
    lo[2] + (hi[2] - lo[2]) * a,
    THREE.SRGBColorSpace
  );
  return out;
}

/* Exact camera-attached 3-point lighting rig from viewer-traj.js */
export function addCameraLights(scene, camera) {
  scene.add(camera);
  const rig = new THREE.Group();
  camera.add(rig);
  const addLight = (color, intensity, pos) => {
    const l = new THREE.DirectionalLight(color, intensity);
    l.position.set(pos[0], pos[1], pos[2]);
    l.target.position.set(0, 0, -1);
    rig.add(l, l.target);
  };
  addLight(0xffffff, 1.55, [0.5, 0.7, 0.3]);
  addLight(0xd2dff2, 0.75, [-0.85, -0.4, 0.25]);
  addLight(0xffffff, 0.45, [0, 0.35, -2.5]);
  scene.add(new THREE.HemisphereLight(0xf7f5f0, 0x9aa1aa, 1.15));
}

/* Exact EDM noise schedule (u=0 -> step 1 sigma_max=3.0, u=1 -> step 400 sigma_min=0.001) */
export function edmSigma(reverseFrac) {
  const sMax = 3.0, sMin = 0.001, rho = 7.0;
  const u = Math.max(0, Math.min(1, 1 - reverseFrac));
  const a = Math.pow(sMin, 1 / rho);
  const b = Math.pow(sMax, 1 / rho);
  return Math.pow(a + u * (b - a), rho);
}

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussianNoiseTable(count, seed = 42) {
  const rnd = mulberry32(seed);
  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    const u1 = Math.max(1e-6, rnd()), u2 = rnd();
    const u3 = Math.max(1e-6, rnd()), u4 = rnd();
    const r1 = Math.sqrt(-2 * Math.log(u1));
    const r2 = Math.sqrt(-2 * Math.log(u3));
    out[i] = [
      r1 * Math.cos(2 * Math.PI * u2),
      r1 * Math.sin(2 * Math.PI * u2),
      r2 * Math.cos(2 * Math.PI * u4),
    ];
  }
  return out;
}

/* Map ChimeraX RGB tuples in payloads to semantic pharmacophore categories */
export function classifyPharmRGB(rgb) {
  const [r, g, b] = rgb;
  if (r > 0.7 && b > 0.7 && g > 0.4) return 'Dummy';
  if (g > 0.4 && b > 0.4 && r < 0.2) return 'HBD';
  if (r > 0.45 && b > 0.25 && g < 0.2) return 'HBA';
  if (r > 0.7 && g > 0.35 && b < 0.2) return 'Aromatic';
  if (g > 0.8 && r < 0.2 && b < 0.2) return 'Halogen';
  if (r > 0.8 && g > 0.35 && b > 0.35) return 'Cation';
  if (r < 0.3 && g < 0.3 && b < 0.3) return 'Hydrophobe';
  return 'Feature';
}

/* Aspect-aware camera distance so molecules never clip in narrow or portrait panels */
export function aspectFitDist(radius, fovDeg, aspect, pad = 1.15) {
  const halfV = Math.tan(THREE.MathUtils.degToRad(fovDeg / 2));
  const a = Math.max(0.15, aspect || 1);
  const denom = a < 1 ? halfV * a : halfV;
  return (Math.max(radius, 1.0) * pad) / denom;
}

/* Compute least-crowded opening camera basis from heavy atoms */
export function computeHomeView(pts, maxTiltDeg = 38) {
  const dir = new THREE.Vector3(0, 0, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const ax = principalAxes(pts);
  if (ax) {
    const d = leastCrowded(ax.pts, ax.normal, THREE.MathUtils.degToRad(maxTiltDeg), ax);
    dir.copy(d).normalize();
    up.copy(uprightFor(ax.pts, dir));
  }
  return { dir, up };
}

/* Three bold orthogonal torus rings (XY + YZ + XZ) denoting a fixed HP pharmacophore */
function createLockRingGeometry() {
  const g1 = new THREE.TorusGeometry(1, 0.088, 12, 32);
  const g2 = new THREE.TorusGeometry(1, 0.088, 12, 32);
  g2.rotateY(Math.PI / 2);
  const g3 = new THREE.TorusGeometry(1, 0.088, 12, 32);
  g3.rotateX(Math.PI / 2);

  const geoms = [g1, g2, g3];
  let totalPos = 0, totalIdx = 0;
  for (const g of geoms) {
    totalPos += g.attributes.position.array.length;
    totalIdx += g.index.array.length;
  }
  const pos = new Float32Array(totalPos);
  const norm = new Float32Array(totalPos);
  const idx = new Uint16Array(totalIdx);
  let pOff = 0, vOff = 0, iOff = 0;
  for (const g of geoms) {
    pos.set(g.attributes.position.array, pOff);
    norm.set(g.attributes.normal.array, pOff);
    const gi = g.index.array;
    for (let i = 0; i < gi.length; i++) idx[iOff + i] = gi[i] + vOff;
    pOff += g.attributes.position.array.length;
    vOff += g.attributes.position.count;
    iOff += gi.length;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  merged.setIndex(new THREE.BufferAttribute(idx, 1));
  return merged;
}

export function createActor(data, opts = {}) {
  const S = data.posScale;
  const nF = data.nframes;
  const scale = opts.scale ?? 1;

  const x1c = unb64(data.x1.counts, Uint16Array), x1o = offsets(x1c);
  const x1e = unb64(data.x1.elem, Uint8Array);
  const x1p = unb64(data.x1.pos, Int16Array);
  const fixedBonds = data.x1.bonds ? unb64(data.x1.bonds, Uint16Array) : null;

  const hasProfile = !!(data.x3 && data.x4s && data.x4a);
  const NOCOUNT = new Uint16Array(nF);

  const n3 = hasProfile ? data.x3.n : 0;
  const x3p = hasProfile ? unb64(data.x3.pos, Int16Array) : new Int16Array(0);
  /* x3.esp is optional: profiles that were never conditioned on electrostatics
     (e.g. modality hopping, inpaint_x3_x=False) ship surface points without ESP. */
  const hasEsp = !!(hasProfile && data.x3.esp);
  const x3e = hasEsp ? unb64(data.x3.esp, Int8Array) : new Int8Array(n3 * nF);

  const s4c = hasProfile ? unb64(data.x4s.counts, Uint16Array) : NOCOUNT;
  const s4o = offsets(s4c);
  const s4col = hasProfile ? unb64(data.x4s.col, Uint8Array) : new Uint8Array(0);
  const s4rad = hasProfile ? unb64(data.x4s.rad, Uint8Array) : new Uint8Array(0);
  const s4p = hasProfile ? unb64(data.x4s.pos, Int16Array) : new Int16Array(0);

  const a4c = hasProfile ? unb64(data.x4a.counts, Uint16Array) : NOCOUNT;
  const a4o = offsets(a4c);
  const a4col = hasProfile ? unb64(data.x4a.col, Uint8Array) : new Uint8Array(0);
  const a4len = hasProfile ? unb64(data.x4a.len, Uint8Array) : new Uint8Array(0);
  const a4p = hasProfile ? unb64(data.x4a.pos, Int16Array) : new Int16Array(0);
  const a4d = hasProfile ? unb64(data.x4a.dir, Int8Array) : new Int8Array(0);

  const elementNames = opts.elements || data.elements;
  const rawColors = opts.colors || data.colors;
  const palette = rawColors.map(
    c => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace)
  );
  const paletteKinds = rawColors.map(classifyPharmRGB);
  const elemStyle = elementNames.map((e) => {
    const base = ELEM[e] || FALLBACK;
    return (e === 'C' && opts.carbon != null) ? { c: opts.carbon, r: base.r } : base;
  });
  const elemCov = elementNames.map(e => COV[e] ?? 0.9);
  const isH = elementNames.map(e => e === 'H');
  const isC = elementNames.map(e => e === 'C');

  const MAXA = Math.max(1, ...x1c);
  const MAXS = Math.max(1, ...s4c);
  const MAXR = Math.max(1, ...a4c);
  const MAXB = Math.max(2, fixedBonds ? fixedBonds.length : MAXA * 4);
  const MAXL = Math.max(1, MAXS + MAXR);

  const mkMat = (o) => new THREE.MeshStandardMaterial(
    Object.assign({ roughness: 0.38, metalness: 0.04 }, o)
  );
  const espBaseOp = opts.espOpacity ?? 0.56;

  const atoms = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 20, 14), mkMat({}), MAXA
  );
  const bonds = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.11, 0.11, 1, 10), mkMat({}), MAXB
  );
  const esp = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 12, 9),
    mkMat({ transparent: true, opacity: espBaseOp, roughness: 0.55 }), Math.max(1, n3)
  );
  const pharm = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 18, 12),
    mkMat({ transparent: true, opacity: 0.38, depthWrite: false }), MAXS
  );
  const shafts = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.1, 0.1, 1, 8), mkMat({}), MAXR
  );
  const heads = new THREE.InstancedMesh(
    new THREE.ConeGeometry(0.2, 0.46, 10), mkMat({}), MAXR
  );
  const lockCage = new THREE.InstancedMesh(
    createLockRingGeometry(),
    mkMat({ transparent: true, opacity: 0.95, roughness: 0.32, metalness: 0.08, depthWrite: false }),
    MAXL
  );

  esp.renderOrder = 1;
  shafts.renderOrder = 2;
  heads.renderOrder = 2;
  pharm.renderOrder = 3;
  lockCage.renderOrder = 3;

  const meshes = [atoms, bonds, esp, pharm, shafts, heads, lockCage];
  const initColor = new THREE.Color(0xffffff);
  for (const m of meshes) {
    m.frustumCulled = false;
    /* Ensure instanceColor attribute exists before first render even if count === 0 */
    m.setColorAt(0, initColor);
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  const group = new THREE.Group();
  const layers = {
    x1: new THREE.Group(), x3: new THREE.Group(), x4: new THREE.Group(),
  };
  layers.x1.add(atoms, bonds);
  layers.x3.add(esp);
  layers.x4.add(pharm, shafts, heads, lockCage);
  group.add(layers.x1, layers.x3, layers.x4);

  const M = new THREE.Matrix4(), Q = new THREE.Quaternion();
  const A = new THREE.Vector3(), B = new THREE.Vector3(), V = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const C = new THREE.Color();
  const C2 = new THREE.Color();
  const px = new Float32Array(MAXA * 3);
  const keep = new Int32Array(MAXA);
  const atomColors = new Uint32Array(MAXA);
  const lockPos = new Float32Array(MAXL * 3);
  const aBasePos = new Float32Array(MAXR * 3);
  const aBaseDir = new Float32Array(MAXR * 3);
  const aOutPos = new Float32Array(MAXR * 3);
  const aOutDir = new Float32Array(MAXR * 3);
  const aColBuf = new Uint8Array(MAXR);
  const aValid = new Uint8Array(MAXR);
  const tmpPt = [0, 0, 0];

  function placeCylinder(mesh, i, x0, y0, z0, x1_, y1_, z1_, radius) {
    A.set(x0, y0, z0); B.set(x1_, y1_, z1_);
    V.subVectors(B, A);
    const len = V.length() || 1e-6;
    Q.setFromUnitVectors(UP, V.divideScalar(len));
    M.compose(
      A.addVectors(A, V.multiplyScalar(len / 2)), Q,
      new THREE.Vector3(radius, len, radius)
    );
    mesh.setMatrixAt(i, M);
  }

  let frame = -1;
  let showH = opts.showH ?? false;
  let espMix = opts.espMix ?? (opts.surfaceMode === 'shape' ? 0 : 1);

  function noisy(x, y, z, idx, sig, noiseVecs, seedOff, mult = 0.85) {
    if (!sig || !noiseVecs) return [x, y, z];
    const nv = noiseVecs[(idx + seedOff) % noiseVecs.length];
    const s = sig * mult;
    return [x + nv[0] * s, y + nv[1] * s, z + nv[2] * s];
  }

  function draw(f, dyn = null) {
    frame = f;
    const noiseVecs = dyn?.noiseVecs || null;
    const seedOff = dyn?.noiseSeedOffset || 0;
    const atomNoiseSigma = dyn?.atomNoiseSigma ?? dyn?.noiseSigma ?? 0;
    const surfNoiseSigma = dyn?.surfNoiseSigma ?? dyn?.noiseSigma ?? 0;
    const pharmNoiseSigma = dyn?.pharmNoiseSigma ?? dyn?.noiseSigma ?? 0;
    const fixedAtomSet = dyn?.fixedAtomSet || null;
    const dummyIndices = dyn?.dummyIndices || null;
    const carbonDyn = dyn?.carbon;
    const fixedCarbon = dyn?.fixedCarbon ?? 0x0f766e;
    const fixedAtomScale = dyn?.fixedAtomScale ?? 1;
    const fixedBondScale = dyn?.fixedBondScale ?? 1;
    const dummyColor = dyn?.dummyColor ?? 0xb87ce8;
    const atomTransform = dyn?.atomTransform || null;

    const a0 = x1o[f], na = x1c[f];
    let k = 0;
    for (let i = 0; i < na; i++) {
      const e = x1e[a0 + i];
      if (!showH && isH[e]) { keep[i] = -1; continue; }
      const st = elemStyle[e];
      let x = x1p[(a0 + i) * 3] / S;
      let y = x1p[(a0 + i) * 3 + 1] / S;
      let z = x1p[(a0 + i) * 3 + 2] / S;
      if (atomTransform) {
        atomTransform(i, x, y, z, tmpPt);
        x = tmpPt[0]; y = tmpPt[1]; z = tmpPt[2];
      }
      const isFixed = !!(fixedAtomSet && fixedAtomSet.has(i));
      const sig = isFixed ? 0 : atomNoiseSigma;
      if (sig && noiseVecs) {
        const np = noisy(x, y, z, i, sig, noiseVecs, seedOff, 0.85);
        x = np[0]; y = np[1]; z = np[2];
      }
      px[k * 3] = x; px[k * 3 + 1] = y; px[k * 3 + 2] = z;

      const isDummy = !!(dummyIndices && dummyIndices.has(i));
      const col = isDummy ? dummyColor
        : (isFixed && isC[e]) ? fixedCarbon
        : (carbonDyn != null && isC[e]) ? carbonDyn
        : st.c;
      atomColors[k] = col;
      const rad = (isDummy ? 0.42 : st.r) * 0.55 * scale * (isFixed ? fixedAtomScale : 1);
      M.compose(A.set(x, y, z), Q.identity(), V.setScalar(rad));
      atoms.setMatrixAt(k, M);
      atoms.setColorAt(k, C.setHex(col));
      keep[i] = k++;
    }
    atoms.count = k;
    atoms.instanceMatrix.needsUpdate = true;
    if (atoms.instanceColor) atoms.instanceColor.needsUpdate = true;

    let nb = 0;
    const halfBond = (xi, yi, zi, xj, yj, zj, ci, cj, ri = scale, rj = scale) => {
      const mx = (xi + xj) / 2, my = (yi + yj) / 2, mz = (zi + zj) / 2;
      placeCylinder(bonds, nb, xi, yi, zi, mx, my, mz, ri);
      bonds.setColorAt(nb++, C.setHex(ci));
      placeCylinder(bonds, nb, mx, my, mz, xj, yj, zj, rj);
      bonds.setColorAt(nb++, C.setHex(cj));
    };
    const bondRad = (isFixedEnd) => scale * (isFixedEnd ? fixedBondScale : 1);

    const onlyFixedBonds = !!(dyn?.hideBonds && dyn?.keepFixedBonds && fixedAtomSet);
    if (dyn?.hideBonds && !onlyFixedBonds) {
      nb = 0;
    } else if (fixedBonds) {
      for (let b = 0; b < fixedBonds.length / 2 && nb < MAXB - 1; b++) {
        const i = fixedBonds[b * 2], j = fixedBonds[b * 2 + 1];
        const ki = keep[i], kj = keep[j];
        if (ki < 0 || kj < 0) continue;
        const bothFixed = !!(fixedAtomSet && fixedAtomSet.has(i) && fixedAtomSet.has(j));
        if (onlyFixedBonds && !bothFixed) continue;
        if (atomNoiseSigma > 0.15 && !bothFixed) {
          const dx = px[ki * 3] - px[kj * 3];
          const dy = px[ki * 3 + 1] - px[kj * 3 + 1];
          const dz = px[ki * 3 + 2] - px[kj * 3 + 2];
          const d2 = dx * dx + dy * dy + dz * dz;
          const cut = (elemCov[x1e[a0 + i]] + elemCov[x1e[a0 + j]] + 0.4) * 1.25;
          if (d2 > cut * cut || d2 < 0.16) continue;
        }
        halfBond(
          px[ki * 3], px[ki * 3 + 1], px[ki * 3 + 2],
          px[kj * 3], px[kj * 3 + 1], px[kj * 3 + 2],
          atomColors[ki], atomColors[kj],
          bondRad(!!(fixedAtomSet && fixedAtomSet.has(i))),
          bondRad(!!(fixedAtomSet && fixedAtomSet.has(j)))
        );
      }
    } else {
      const el = [];
      const origIdx = [];
      for (let i = 0; i < na; i++) if (keep[i] >= 0) { el.push(x1e[a0 + i]); origIdx.push(i); }
      for (let i = 0; i < k && nb < MAXB - 1; i++) {
        const ri = elemCov[el[i]];
        for (let j = i + 1; j < k && nb < MAXB - 1; j++) {
          if (onlyFixedBonds && !(fixedAtomSet.has(origIdx[i]) && fixedAtomSet.has(origIdx[j]))) continue;
          const dx = px[i * 3] - px[j * 3], dy = px[i * 3 + 1] - px[j * 3 + 1], dz = px[i * 3 + 2] - px[j * 3 + 2];
          const d2 = dx * dx + dy * dy + dz * dz;
          const cut = ri + elemCov[el[j]] + 0.4;
          if (d2 > cut * cut || d2 < 0.16) continue;
          halfBond(
            px[i * 3], px[i * 3 + 1], px[i * 3 + 2],
            px[j * 3], px[j * 3 + 1], px[j * 3 + 2],
            atomColors[i], atomColors[j],
            bondRad(!!(fixedAtomSet && fixedAtomSet.has(origIdx[i]))),
            bondRad(!!(fixedAtomSet && fixedAtomSet.has(origIdx[j])))
          );
        }
      }
    }
    bonds.count = nb;
    bonds.instanceMatrix.needsUpdate = true;
    if (bonds.instanceColor) bonds.instanceColor.needsUpdate = true;

    const e0 = f * n3;
    const mix = dyn?.espMix ?? espMix;
    for (let i = 0; i < n3; i++) {
      let sx = x3p[(e0 + i) * 3] / S;
      let sy = x3p[(e0 + i) * 3 + 1] / S;
      let sz = x3p[(e0 + i) * 3 + 2] / S;
      if (surfNoiseSigma && noiseVecs) {
        const np = noisy(sx, sy, sz, i + 100, surfNoiseSigma, noiseVecs, seedOff, 0.85);
        sx = np[0]; sy = np[1]; sz = np[2];
      }
      M.compose(A.set(sx, sy, sz), Q.identity(), V.setScalar(0.15));
      esp.setMatrixAt(i, M);
      if (mix <= 0) {
        esp.setColorAt(i, SHAPE_COL);
      } else if (mix >= 1) {
        esp.setColorAt(i, espColor(x3e[e0 + i] / 127, C));
      } else {
        espColor(x3e[e0 + i] / 127, C2);
        C.lerpColors(SHAPE_COL, C2, mix);
        esp.setColorAt(i, C);
      }
    }
    esp.count = n3;
    esp.instanceMatrix.needsUpdate = true;
    if (esp.instanceColor) esp.instanceColor.needsUpdate = true;

    const filterKind = dyn?.filterKind || null;
    const fixedPred = dyn?.fixedPharmPredicate || null;
    const dropUnfixed = !!dyn?.dropUnfixedPharm;
    const highlightLocks = !!dyn?.highlightLocks;
    const lockMode = !!(fixedPred || highlightLocks);
    let nl = 0;
    const placeLockRing = (x, y, z, rad, color) => {
      if (nl >= MAXL) return;
      for (let m = 0; m < nl; m++) {
        const dx = lockPos[m * 3] - x;
        const dy = lockPos[m * 3 + 1] - y;
        const dz = lockPos[m * 3 + 2] - z;
        if (dx * dx + dy * dy + dz * dz < 0.0025) return;
      }
      lockPos[nl * 3] = x; lockPos[nl * 3 + 1] = y; lockPos[nl * 3 + 2] = z;
      M.compose(A.set(x, y, z), Q.identity(), V.setScalar(rad));
      lockCage.setMatrixAt(nl, M);
      lockCage.setColorAt(nl, color);
      nl++;
    };

    const p0 = s4o[f], ns = s4c[f];
    let ks = 0;
    for (let i = 0; i < ns; i++) {
      const colIdx = s4col[p0 + i];
      const kind = paletteKinds[colIdx];
      if (filterKind && kind !== filterKind) continue;
      const isLocked = fixedPred
        ? !!fixedPred({ kind, idx: i }, i, 'sphere')
        : (highlightLocks && kind === 'Aromatic');
      if (dropUnfixed && !isLocked) continue;
      const sig = (fixedPred && isLocked) ? 0 : pharmNoiseSigma;
      let sx = s4p[(p0 + i) * 3] / S;
      let sy = s4p[(p0 + i) * 3 + 1] / S;
      let sz = s4p[(p0 + i) * 3 + 2] / S;
      if (sig && noiseVecs) {
        const np = noisy(sx, sy, sz, i + 500, sig, noiseVecs, seedOff, 0.85);
        sx = np[0]; sy = np[1]; sz = np[2];
      }
      const rad = Math.max(0.3, s4rad[p0 + i] / 50);
      M.compose(A.set(sx, sy, sz), Q.identity(), V.setScalar(rad));
      pharm.setMatrixAt(ks, M);
      pharm.setColorAt(ks, palette[colIdx]);
      ks++;
      if (lockMode && isLocked) {
        placeLockRing(sx, sy, sz, rad * 1.28, palette[colIdx]);
      }
    }
    pharm.count = ks;
    pharm.instanceMatrix.needsUpdate = true;
    if (pharm.instanceColor) pharm.instanceColor.needsUpdate = true;

    const r0 = a4o[f], nr = a4c[f];
    let kr = 0;
    for (let i = 0; i < nr; i++) {
      aValid[i] = 0;
      const j = r0 + i;
      const colIdx = a4col[j];
      const kind = paletteKinds[colIdx];
      if (filterKind && kind !== filterKind) continue;
      const isLocked = fixedPred
        ? !!fixedPred({ kind, idx: i }, i, 'arrow')
        : (highlightLocks && (kind === 'HBA' || kind === 'Aromatic'));
      if (dropUnfixed && !isLocked) continue;
      const sig = (fixedPred && isLocked) ? 0 : pharmNoiseSigma;

      const ox0 = a4p[j * 3] / S, oy0 = a4p[j * 3 + 1] / S, oz0 = a4p[j * 3 + 2] / S;
      let dx0 = a4d[j * 3] / 127, dy0 = a4d[j * 3 + 1] / 127, dz0 = a4d[j * 3 + 2] / 127;
      const mag0 = Math.hypot(dx0, dy0, dz0) || 1;
      dx0 /= mag0; dy0 /= mag0; dz0 /= mag0;

      aBasePos[i * 3] = ox0; aBasePos[i * 3 + 1] = oy0; aBasePos[i * 3 + 2] = oz0;
      aBaseDir[i * 3] = dx0; aBaseDir[i * 3 + 1] = dy0; aBaseDir[i * 3 + 2] = dz0;
      aColBuf[i] = colIdx;
      aValid[i] = 1;

      /* Keep antiparallel aromatic normal pairs coupled as one rigid unit */
      let partner = -1;
      if (kind === 'Aromatic') {
        for (let p = 0; p < i; p++) {
          if (!aValid[p] || aColBuf[p] !== colIdx) continue;
          const pdx = ox0 - aBasePos[p * 3], pdy = oy0 - aBasePos[p * 3 + 1], pdz = oz0 - aBasePos[p * 3 + 2];
          if (pdx * pdx + pdy * pdy + pdz * pdz >= 0.0004) continue;
          const dot = dx0 * aBaseDir[p * 3] + dy0 * aBaseDir[p * 3 + 1] + dz0 * aBaseDir[p * 3 + 2];
          if (dot < -0.95) { partner = p; break; }
        }
      }

      const L = a4len[j] / 20;
      let ox = ox0, oy = oy0, oz = oz0;
      let dx = dx0, dy = dy0, dz = dz0;
      if (partner >= 0) {
        ox = aOutPos[partner * 3]; oy = aOutPos[partner * 3 + 1]; oz = aOutPos[partner * 3 + 2];
        dx = -aOutDir[partner * 3]; dy = -aOutDir[partner * 3 + 1]; dz = -aOutDir[partner * 3 + 2];
      } else {
        if (sig && noiseVecs) {
          const np = noisy(ox, oy, oz, i + 600, sig, noiseVecs, seedOff, 0.85);
          ox = np[0]; oy = np[1]; oz = np[2];
        }
        if (sig > 0 && noiseVecs) {
          const dn = noiseVecs[(i + 650 + seedOff) % noiseVecs.length];
          dx += dn[0] * sig * 0.45;
          dy += dn[1] * sig * 0.45;
          dz += dn[2] * sig * 0.45;
          const mag = Math.hypot(dx, dy, dz) || 1;
          dx /= mag; dy /= mag; dz /= mag;
        }
      }
      aOutPos[i * 3] = ox; aOutPos[i * 3 + 1] = oy; aOutPos[i * 3 + 2] = oz;
      aOutDir[i * 3] = dx; aOutDir[i * 3 + 1] = dy; aOutDir[i * 3 + 2] = dz;

      const sl = Math.max(0.01, L - 0.46);
      placeCylinder(shafts, kr, ox, oy, oz, ox + dx * sl, oy + dy * sl, oz + dz * sl, 1);
      shafts.setColorAt(kr, palette[colIdx]);
      V.set(dx, dy, dz).normalize();
      Q.setFromUnitVectors(UP, V);
      M.compose(
        A.set(ox + dx * (L - 0.23), oy + dy * (L - 0.23), oz + dz * (L - 0.23)),
        Q, B.set(1, 1, 1)
      );
      heads.setMatrixAt(kr, M);
      heads.setColorAt(kr, palette[colIdx]);
      kr++;
      if (lockMode && isLocked) {
        placeLockRing(ox, oy, oz, 0.48, palette[colIdx]);
      }
    }
    shafts.count = kr; heads.count = kr; lockCage.count = nl;
    shafts.instanceMatrix.needsUpdate = true; heads.instanceMatrix.needsUpdate = true;
    lockCage.instanceMatrix.needsUpdate = true;
    if (shafts.instanceColor) shafts.instanceColor.needsUpdate = true;
    if (heads.instanceColor) heads.instanceColor.needsUpdate = true;
    if (lockCage.instanceColor) lockCage.instanceColor.needsUpdate = true;
  }

  const baseOpacity = new Map([
    [atoms, 1], [bonds, 1], [esp, espBaseOp], [pharm, 0.38], [shafts, 1], [heads, 1], [lockCage, 0.95],
  ]);
  function setLayerOpacity(layer, k) {
    for (const m of layers[layer].children) {
      const base = Math.min(1, baseOpacity.get(m) * k);
      m.material.opacity = base;
      m.material.transparent = base < 0.999;
      m.material.depthWrite = (m === pharm || m === lockCage) ? false : base > 0.6;
      m.visible = base > 0.004;
    }
  }

  function radius(f = Math.max(0, frame), withSurface = true) {
    let r = 0;
    const a0 = x1o[f];
    for (let i = 0; i < x1c[f]; i++)
      r = Math.max(r, Math.hypot(x1p[(a0 + i) * 3] / S, x1p[(a0 + i) * 3 + 1] / S, x1p[(a0 + i) * 3 + 2] / S));
    if (withSurface) {
      const e0 = f * n3;
      for (let i = 0; i < n3; i++)
        r = Math.max(r, Math.hypot(x3p[(e0 + i) * 3] / S, x3p[(e0 + i) * 3 + 1] / S, x3p[(e0 + i) * 3 + 2] / S));
    }
    return r;
  }

  function radiusFrom(origin, f = Math.max(0, frame), withSurface = true) {
    const ox = origin.x, oy = origin.y, oz = origin.z;
    let r = 0;
    const a0 = x1o[f];
    for (let i = 0; i < x1c[f]; i++) {
      const dx = x1p[(a0 + i) * 3] / S - ox;
      const dy = x1p[(a0 + i) * 3 + 1] / S - oy;
      const dz = x1p[(a0 + i) * 3 + 2] / S - oz;
      r = Math.max(r, Math.hypot(dx, dy, dz));
    }
    if (withSurface) {
      const e0 = f * n3;
      for (let i = 0; i < n3; i++) {
        const dx = x3p[(e0 + i) * 3] / S - ox;
        const dy = x3p[(e0 + i) * 3 + 1] / S - oy;
        const dz = x3p[(e0 + i) * 3 + 2] / S - oz;
        r = Math.max(r, Math.hypot(dx, dy, dz));
      }
    }
    return r;
  }

  function centroid(f = 0) {
    const a0 = x1o[f], na = x1c[f];
    let cx = 0, cy = 0, cz = 0, cnt = 0;
    for (let i = 0; i < na; i++) {
      if (isH[x1e[a0 + i]]) continue;
      cx += x1p[(a0 + i) * 3] / S;
      cy += x1p[(a0 + i) * 3 + 1] / S;
      cz += x1p[(a0 + i) * 3 + 2] / S;
      cnt++;
    }
    if (!cnt) return new THREE.Vector3();
    return new THREE.Vector3(cx / cnt, cy / cnt, cz / cnt);
  }

  function getFrameAtoms(f = 0) {
    const a0 = x1o[f], na = x1c[f];
    const out = new Array(na);
    for (let i = 0; i < na; i++) {
      out[i] = {
        el: elementNames[x1e[a0 + i]],
        x: x1p[(a0 + i) * 3] / S,
        y: x1p[(a0 + i) * 3 + 1] / S,
        z: x1p[(a0 + i) * 3 + 2] / S,
        idx: i,
      };
    }
    return out;
  }

  function getFixedBonds() {
    if (!fixedBonds) return null;
    const out = [];
    for (let b = 0; b < fixedBonds.length / 2; b++) {
      out.push([fixedBonds[b * 2], fixedBonds[b * 2 + 1]]);
    }
    return out;
  }

  function atomCount(f = Math.max(0, frame)) {
    return x1c[f];
  }

  function dispose() {
    for (const m of meshes) { m.geometry.dispose(); m.material.dispose(); m.dispose(); }
  }

  draw(0);
  return {
    group, layers, nframes: nF, data, hasProfile,
    setFrame: (f, dyn) => draw(Math.max(0, Math.min(nF - 1, f | 0)), dyn),
    setShowH: (v) => { if (v !== showH) { showH = v; draw(Math.max(0, frame)); } },
    setSurfaceMode: (m) => {
      const next = m === 'shape' ? 0 : 1;
      if (next !== espMix) { espMix = next; draw(Math.max(0, frame)); }
    },
    setEspMix: (v) => {
      const next = Math.max(0, Math.min(1, v));
      if (next !== espMix) { espMix = next; draw(Math.max(0, frame)); }
    },
    setLayerOpacity, radius, radiusFrom, centroid, getFrameAtoms, getFixedBonds, atomCount, dispose,
    get frame() { return frame; },
  };
}
