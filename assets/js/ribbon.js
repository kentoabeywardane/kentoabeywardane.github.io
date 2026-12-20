/* Protein cartoon ribbon ------------------------------------------------------
   The classical cartoon construction, as PyMOL, Chimera and NGL build it:

     1. spline the alpha-carbon trace                      (Catmull-Rom)
     2. carry a frame along it whose flat face follows the carbonyl
     3. sweep a closed cross-section through that frame
     4. widen the cross-section through helices and strands
     5. flare and taper the last two residues of a strand into an arrowhead

   Three details separate this from a naive sweep, and all three are what a
   hand-rolled version gets wrong:

   * The guide direction is smoothed before it is splined.  The carbonyl of a
     single coil residue can point almost anywhere; splining the raw vectors
     makes the ribbon twist a few degrees one way and back again every
     residue, which is exactly the crimping you see along loops.  Three
     Laplacian passes along the chain take that out without touching the
     steady alternation through a strand.

   * The cross-section is a superellipse rather than a rectangle, so the
     silhouette has no corners to alias against and its normals are analytic
     and continuous.  A four-corner box has to fake its normals, and the fake
     is visible as a hard line down the middle of every face.

   * The tube is closed and wound outward, so it renders FrontSide.  A
     translucent DoubleSide tube blends its own back wall over its front wall
     and every crossing of the chain reads twice as dark as it should.

   Shading is carried in the vertex colour, which has four components:

     rgb  baked ambient occlusion, times a faint secondary-structure tint
     a    the distance fade -- solid around the binding site, thinner with
          distance so the far side of the fold stays context, not a wall

   The occlusion is the part that makes a translucent ribbon readable.  A
   uniformly tinted transparent tube has no interior: every pixel of it is
   the same value, so the fold collapses into one flat sheet of haze and you
   cannot tell which helix is in front.  Baking a cavity term into the
   vertices costs one load-time pass over the CA trace and gives the fold
   back its depth without making anything more opaque.  It is a vertex
   attribute, so it survives transparency, instancing and sorting, which a
   screen-space AO pass over a depth buffer that transparent geometry never
   writes to would not.
---------------------------------------------------------------------------- */
import * as THREE from 'three';

const SUB = 12;                   /* spline samples per residue */
const PROFILE = 20;               /* points around the cross-section */
const SE = 5;                     /* superellipse exponent: 2 is an ellipse,
                                     large is a rectangle, 5 is a cartoon */
const HW = [0.34, 1.10, 1.25];    /* half-width:     coil, helix, strand */
const HT = [0.34, 0.26, 0.26];    /* half-thickness, same order */
const SMOOTH_PASSES = 3;

/* strand arrowheads, as multiples of the strand half-width */
const ARROW_FLARE = 1.80;         /* widest point, one residue before the end */
const ARROW_TIP   = 0.10;         /* the point itself */

/* Faint secondary-structure tint.  Deliberately under 10% spread: it should
   read as "these are different things" at a glance without becoming a
   rainbow, which is what the figure is NOT for -- the ligand carries the
   colour here and the protein is context. */
const SS_TINT = [
  [0.93, 0.94, 0.96],             /* coil   -- neutral, a touch cool */
  [1.05, 1.02, 0.97],             /* helix  -- warm */
  [0.94, 0.99, 1.06],             /* strand -- cool */
];

/* Occlusion bake */
const AO_R_NEAR = 11.0;           /* normal-weighted cavity radius, A */
const AO_R_FAR  = 19.0;           /* isotropic burial radius, A */
const AO_SKIP   = 3;              /* residues either side to ignore: a
                                     residue cannot meaningfully occlude its
                                     own backbone, and counting it just
                                     darkens the whole chain by a constant */
const AO_K_NEAR = 0.62;
const AO_K_FAR  = 0.085;
const AO_FLOOR  = 0.30;           /* darkest the bake is allowed to go */
const AO_GAMMA  = 0.80;
const AO_FIELD_H = 3.0;         /* burial-field voxel, A */
const AO_RING_STRIDE = 4;       /* cross-section points baked exactly */

function unb64(s, Type) {
  const bin = atob(s);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return new Type(buf.buffer, 0, bin.length / Type.BYTES_PER_ELEMENT);
}

/* One closed cross-section, as offsets and outward normals in the (width,
   thickness) plane of the frame.  Superellipse |u/a|^n + |v/b|^n = 1, whose
   gradient gives the normal in closed form. */
function sectionProfile() {
  const uu = [], vv = [], nu = [], nv = [];
  for (let k = 0; k < PROFILE; k++) {
    const t = (k / PROFILE) * Math.PI * 2;
    const c = Math.cos(t), s = Math.sin(t);
    const u = Math.sign(c) * Math.pow(Math.abs(c), 2 / SE);
    const v = Math.sign(s) * Math.pow(Math.abs(s), 2 / SE);
    uu.push(u); vv.push(v);
    /* gradient of the implicit form, before the per-sample a/b scaling */
    nu.push(Math.sign(u) * Math.pow(Math.abs(u), SE - 1));
    nv.push(Math.sign(v) * Math.pow(Math.abs(v), SE - 1));
  }
  return { uu, vv, nu, nv };
}
const SEC = sectionProfile();

const smoothstep = (t) => t * t * (3 - 2 * t);

/* --- spatial hash over the CA trace -----------------------------------------
   Sized to the query radius, so a 3x3x3 neighbourhood is the smallest region
   guaranteed to contain it.  Hash collisions are harmless: a colliding bucket
   only offers extra candidates, and every candidate is distance-tested. */
function buildCaGrid(xyz, n, cell) {
  const map = new Map();
  const hash = (ix, iy, iz) =>
    (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) >>> 0;
  for (let i = 0; i < n; i++) {
    const ix = Math.floor(xyz[i * 3] / cell);
    const iy = Math.floor(xyz[i * 3 + 1] / cell);
    const iz = Math.floor(xyz[i * 3 + 2] / cell);
    const k = hash(ix, iy, iz);
    let b = map.get(k);
    if (!b) { b = []; map.set(k, b); }
    b.push(i);
  }
  return { map, hash, cell };
}

/* Burial: how much structure surrounds a point, out to AO_R_FAR.

   This term is deliberately not evaluated per vertex against the CA list.
   Its radius is 19 A, which on a 50 A protein is most of the fold, so no
   spatial grid can prune it -- every vertex would scan nearly every residue,
   and that measured 716 ms of blocked main thread across the six complexes
   this page loads.

   But the quantity is smooth and low-frequency by construction: it is a
   distance-weighted count with no directional term, so it varies on the scale
   of the radius, not of the geometry.  That makes it a field.  Splatting the
   residues into a coarse voxel grid once and sampling it trilinearly per
   vertex gives the same numbers for a few hundred thousand operations
   instead of tens of millions, and the vertex loop drops to O(1) in the
   residue count.

   Residues near the vertex along the chain are not excluded here, as they are
   from the directional term.  At this radius their contribution is close to a
   constant offset, and a constant offset through 1/(1+k*occ) is a change in
   overall level -- which AO_FLOOR and the material's opacity already set, and
   which was tuned with them. */
function burialField(caXYZ, n, h) {
  const R = AO_R_FAR, R2 = R * R;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity;
  let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = caXYZ[i * 3], y = caXYZ[i * 3 + 1], z = caXYZ[i * 3 + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  /* pad by the radius so a vertex just outside the CA hull still samples
     inside the grid rather than clamping to a wrong edge value */
  const pad = R + 2 * h;
  x0 -= pad; y0 -= pad; z0 -= pad;
  const nx = Math.ceil((x1 + pad - x0) / h) + 1;
  const ny = Math.ceil((y1 + pad - y0) / h) + 1;
  const nz = Math.ceil((z1 + pad - z0) / h) + 1;
  const f = new Float32Array(nx * ny * nz);
  const rad = Math.ceil(R / h);

  for (let i = 0; i < n; i++) {
    const ax = caXYZ[i * 3], ay = caXYZ[i * 3 + 1], az = caXYZ[i * 3 + 2];
    const bx = Math.round((ax - x0) / h);
    const by = Math.round((ay - y0) / h);
    const bz = Math.round((az - z0) / h);
    for (let ix = Math.max(0, bx - rad); ix <= Math.min(nx - 1, bx + rad); ix++) {
      const ex = x0 + ix * h - ax, ex2 = ex * ex;
      if (ex2 >= R2) continue;
      for (let iy = Math.max(0, by - rad); iy <= Math.min(ny - 1, by + rad); iy++) {
        const ey = y0 + iy * h - ay, exy2 = ex2 + ey * ey;
        if (exy2 >= R2) continue;
        const row = (ix * ny + iy) * nz;
        for (let iz = Math.max(0, bz - rad); iz <= Math.min(nz - 1, bz + rad); iz++) {
          const ez = z0 + iz * h - az;
          const d2 = exy2 + ez * ez;
          if (d2 >= R2) continue;
          const w = 1 - d2 / R2;
          f[row + iz] += w * w;
        }
      }
    }
  }
  return { f, x0, y0, z0, nx, ny, nz, h };
}

function sampleField(F, x, y, z) {
  const gx = (x - F.x0) / F.h, gy = (y - F.y0) / F.h, gz = (z - F.z0) / F.h;
  let ix = Math.floor(gx), iy = Math.floor(gy), iz = Math.floor(gz);
  if (ix < 0) ix = 0; else if (ix > F.nx - 2) ix = F.nx - 2;
  if (iy < 0) iy = 0; else if (iy > F.ny - 2) iy = F.ny - 2;
  if (iz < 0) iz = 0; else if (iz > F.nz - 2) iz = F.nz - 2;
  const tx = Math.min(1, Math.max(0, gx - ix));
  const ty = Math.min(1, Math.max(0, gy - iy));
  const tz = Math.min(1, Math.max(0, gz - iz));
  const f = F.f, ny = F.ny, nz = F.nz;
  const o000 = (ix * ny + iy) * nz + iz;
  const o100 = o000 + ny * nz;
  const c00 = f[o000] + (f[o100] - f[o000]) * tx;
  const c01 = f[o000 + 1] + (f[o100 + 1] - f[o000 + 1]) * tx;
  const c10 = f[o000 + nz] + (f[o100 + nz] - f[o000 + nz]) * tx;
  const c11 = f[o000 + nz + 1] + (f[o100 + nz + 1] - f[o000 + nz + 1]) * tx;
  const c0 = c00 + (c10 - c00) * ty;
  const c1 = c01 + (c11 - c01) * ty;
  return c0 + (c1 - c0) * tz;
}

/* Ambient occlusion, baked per vertex.

   Two terms, because they answer different questions and the figure needs
   both.  The normal-weighted one asks "is there backbone sitting in the
   direction this surface faces" and darkens the crevices between packed
   helices and between the strands of a sheet.  It is directional and
   short-range, so it is evaluated exactly, against a grid sized to its own
   11 A radius.  The isotropic one asks "how much structure is around this
   point at all" and darkens the core of the fold relative to its exposed rim,
   which is what stops the far side of the protein from reading as brightly as
   the near side.  It is smooth and long-range, so it comes from a field. */
/* Occlusion is evaluated on a subset of each cross-section and interpolated
   around it.  The directional term is the expensive half -- its 11 A radius
   holds a few hundred residues on a compact fold, and it is the one thing
   here that genuinely has to be summed per sample.  But a cross-section is
   about 2 A across, so occlusion varies far more slowly around a ring than
   the ring is tessellated: baking one point in four and lerping the rest is
   below the threshold of visibility and takes the term's cost with it.
   Vertices outside any ring -- the two cap centres per run -- are exact. */
function bakeOcclusion(vpos, vnrm, vres, nv, caXYZ, nca, rings) {
  const grid = buildCaGrid(caXYZ, nca, AO_R_NEAR);
  const cell = grid.cell;
  const field = burialField(caXYZ, nca, AO_FIELD_H);
  const r2n = AO_R_NEAR * AO_R_NEAR;
  const ao = new Float32Array(nv);

  const exact = new Uint8Array(nv).fill(1);
  for (let r = 0; r < rings.length; r++) {
    const base = rings[r];
    for (let k = 0; k < PROFILE; k++) {
      if (k % AO_RING_STRIDE !== 0) exact[base + k] = 0;
    }
  }

  for (let v = 0; v < nv; v++) {
    if (!exact[v]) continue;
    const px = vpos[v * 3], py = vpos[v * 3 + 1], pz = vpos[v * 3 + 2];
    const nx = vnrm[v * 3], ny = vnrm[v * 3 + 1], nz = vnrm[v * 3 + 2];
    const self = vres[v];
    const cx = Math.floor(px / cell), cy = Math.floor(py / cell), cz = Math.floor(pz / cell);

    let occN = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const b = grid.map.get(grid.hash(cx + dx, cy + dy, cz + dz));
          if (!b) continue;
          for (let bi = 0; bi < b.length; bi++) {
            const j = b[bi];
            if (Math.abs(j - self) <= AO_SKIP) continue;
            const ex = caXYZ[j * 3] - px;
            const ey = caXYZ[j * 3 + 1] - py;
            const ez = caXYZ[j * 3 + 2] - pz;
            const d2 = ex * ex + ey * ey + ez * ez;
            if (d2 >= r2n || d2 < 1e-6) continue;
            const cosA = (ex * nx + ey * ny + ez * nz) / Math.sqrt(d2);
            if (cosA <= 0) continue;
            const wn = 1 - d2 / r2n;
            occN += cosA * wn * wn;
          }
        }
      }
    }
    const occF = sampleField(field, px, py, pz);
    const a = 1 / (1 + AO_K_NEAR * occN + AO_K_FAR * occF);
    ao[v] = AO_FLOOR + (1 - AO_FLOOR) * Math.pow(a, AO_GAMMA);
  }

  /* fill each ring between its baked points, wrapping at the seam */
  for (let r = 0; r < rings.length; r++) {
    const base = rings[r];
    for (let k0 = 0; k0 < PROFILE; k0 += AO_RING_STRIDE) {
      const k1 = (k0 + AO_RING_STRIDE) % PROFILE;
      const a0 = ao[base + k0], a1 = ao[base + k1];
      const span = Math.min(AO_RING_STRIDE, PROFILE - k0);
      for (let d = 1; d < span; d++) {
        ao[base + k0 + d] = a0 + (a1 - a0) * (d / span);
      }
    }
  }
  return ao;
}

/* Per-residue half-widths for one unbroken run, with strand arrowheads.

   The arrow is expressed entirely as two edited residue widths rather than as
   a special case inside the sweep: residue e-1 flares, residue e collapses to
   a point, and the ordinary interpolation between control widths draws the
   dart.  That keeps it continuous with the loop on either side for free --
   a sweep-time override produces a visible step wherever the override ends.
   Inside the arrow the interpolation is linear, so the edges are straight;
   eased, they bulge, and the arrow reads as a leaf. */
function runWidths(ss, a, b) {
  const nres = b - a;
  const hw = new Float32Array(nres);
  const ht = new Float32Array(nres);
  const lin = new Uint8Array(nres);
  for (let i = 0; i < nres; i++) {
    hw[i] = HW[ss[a + i]] ?? HW[0];
    ht[i] = HT[ss[a + i]] ?? HT[0];
  }
  let i = 0;
  while (i < nres) {
    if (ss[a + i] === 2) {
      let j = i;
      while (j + 1 < nres && ss[a + j + 1] === 2) j++;
      if (j - i >= 1) {
        hw[j] = HW[2] * ARROW_TIP;
        hw[j - 1] = HW[2] * ARROW_FLARE;
        lin[j] = 1;
        lin[j - 1] = 1;
      }
      i = j + 1;
    } else i++;
  }
  return { hw, ht, lin };
}

export function buildRibbon(p, o = {}) {
  const S = p.scale;
  const nearR = o.nearR ?? 11, farR = o.farR ?? 30;
  const nearA = o.nearA ?? 1.0, farA = o.farA ?? 0.34;
  const tintAmt = o.tint ?? 1.0;
  const aoAmt = o.ao ?? 1.0;
  const alphaAt = (x, y, z) => {
    const t = THREE.MathUtils.clamp((Math.hypot(x, y, z) - nearR) / (farR - nearR), 0, 1);
    return nearA + (farA - nearA) * smoothstep(t);
  };

  const ca = unb64(p.ca, Int16Array);
  const dv = unb64(p.dir, Int8Array);
  const ss = unb64(p.ss, Uint8Array);
  const brk = unb64(p.brk, Uint8Array);
  const n = p.n;

  /* CA trace in world units, once, for the occlusion bake */
  const caXYZ = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) caXYZ[i] = ca[i] / S;

  /* unbroken runs: a gap in the model is not a bond */
  const runs = [];
  let start = 0;
  for (let i = 1; i <= n; i++) {
    if (i === n || brk[i]) {
      if (i - start >= 2) runs.push([start, i]);
      start = i;
    }
  }

  const pos = [], nrm = [], col = [], idx = [];
  const rings = [];               /* vertex index of each cross-section */
  const vres = [];                /* global residue index per vertex */
  const vss = [];                 /* secondary-structure class per vertex */
  const P = new THREE.Vector3(), T = new THREE.Vector3(), W = new THREE.Vector3(),
        N = new THREE.Vector3(), tmp = new THREE.Vector3(), prevW = new THREE.Vector3();
  const triA = new THREE.Vector3(), triB = new THREE.Vector3(), triN = new THREE.Vector3();

  for (const [a, b] of runs) {
    const nres = b - a;
    const { hw: rhw, ht: rht, lin } = runWidths(ss, a, b);

    /* --- guide directions, smoothed along the chain ---------------------- */
    const dirs = [];
    for (let i = a; i < b; i++)
      dirs.push(new THREE.Vector3(dv[i * 3] / 127, dv[i * 3 + 1] / 127, dv[i * 3 + 2] / 127)
        .normalize());
    for (let pass = 0; pass < SMOOTH_PASSES; pass++) {
      const next = dirs.map((d, i) => {
        const acc = d.clone().multiplyScalar(2);
        if (i > 0) acc.add(dirs[i - 1]);
        if (i < dirs.length - 1) acc.add(dirs[i + 1]);
        return acc.lengthSq() < 1e-10 ? d.clone() : acc.normalize();
      });
      for (let i = 0; i < dirs.length; i++) dirs[i].copy(next[i]);
    }

    /* --- two splines: the path, and the path offset along the guide ------ */
    const ptsA = [], ptsB = [];
    for (let i = a; i < b; i++) {
      const v = new THREE.Vector3(ca[i * 3] / S, ca[i * 3 + 1] / S, ca[i * 3 + 2] / S);
      ptsA.push(v);
      ptsB.push(v.clone().add(dirs[i - a]));
    }
    const cA = new THREE.CatmullRomCurve3(ptsA, false, 'catmullrom', 0.5);
    const cB = new THREE.CatmullRomCurve3(ptsB, false, 'catmullrom', 0.5);

    const steps = (nres - 1) * SUB;
    const ring0 = pos.length / 3;
    let haveWinding = false, flip = false;
    prevW.set(0, 0, 0);

    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      cA.getPoint(t, P);
      cA.getTangent(t, T).normalize();
      W.copy(cB.getPoint(t, tmp)).sub(P);
      W.addScaledVector(T, -W.dot(T));                 /* square to the path */
      if (W.lengthSq() < 1e-8) W.set(T.y, -T.x, 0);    /* degenerate guard */
      W.normalize();
      /* never let the face swap sides between two adjacent samples */
      if (prevW.lengthSq() > 0 && W.dot(prevW) < 0) W.negate();
      prevW.copy(W);
      N.crossVectors(T, W).normalize();

      /* width follows secondary structure, eased across the boundary --
         except inside an arrowhead, where the edges must stay straight */
      const g = t * (nres - 1), i0 = Math.min(nres - 1, Math.floor(g));
      const i1 = Math.min(nres - 1, i0 + 1);
      const raw = g - i0;
      const fr = (lin[i0] || lin[i1]) ? raw : smoothstep(raw);
      let hw = rhw[i0] + (rhw[i1] - rhw[i0]) * fr;
      let ht = rht[i0] + (rht[i1] - rht[i0]) * fr;
      /* taper the open ends so a run finishes in a point, not a stub */
      const edge = Math.min(s, steps - s) / (SUB * 0.8);
      const taper = 0.22 + 0.78 * smoothstep(Math.min(1, edge));
      hw *= taper; ht *= taper;

      const resG = a + Math.round(g);
      const ssK = ss[Math.min(b - 1, resG)] ?? 0;
      const alpha = alphaAt(P.x, P.y, P.z);
      rings.push(pos.length / 3);
      for (let k = 0; k < PROFILE; k++) {
        const du = SEC.uu[k] * hw, dvv = SEC.vv[k] * ht;
        pos.push(P.x + W.x * du + N.x * dvv,
                 P.y + W.y * du + N.y * dvv,
                 P.z + W.z * du + N.z * dvv);
        /* outward normal: the implicit gradient, scaled back out of the
           anisotropic cross-section so a flat ribbon still lights correctly */
        tmp.copy(W).multiplyScalar(SEC.nu[k] / hw).addScaledVector(N, SEC.nv[k] / ht);
        if (tmp.lengthSq() < 1e-12) tmp.copy(N);
        tmp.normalize();
        nrm.push(tmp.x, tmp.y, tmp.z);
        col.push(1, 1, 1, alpha);
        vres.push(resG);
        vss.push(ssK);
      }

      /* Decide the winding once per run by checking the first quad against
         the normal we already know, instead of assuming a handedness. */
      if (s === 1 && !haveWinding) {
        const i00 = ring0 * 3, i01 = (ring0 + 1) * 3, i10 = (ring0 + PROFILE) * 3;
        triA.set(pos[i01] - pos[i00], pos[i01 + 1] - pos[i00 + 1], pos[i01 + 2] - pos[i00 + 2]);
        triB.set(pos[i10] - pos[i00], pos[i10 + 1] - pos[i00 + 1], pos[i10 + 2] - pos[i00 + 2]);
        triN.crossVectors(triA, triB);
        flip = triN.dot(new THREE.Vector3(nrm[i00], nrm[i00 + 1], nrm[i00 + 2])) < 0;
        haveWinding = true;
      }
    }

    const quad = (p0, p1, p2, p3) => {
      if (flip) idx.push(p0, p2, p1, p0, p3, p2);
      else idx.push(p0, p1, p2, p0, p2, p3);
    };
    for (let s = 0; s < steps; s++) {
      const r0 = ring0 + s * PROFILE, r1 = r0 + PROFILE;
      for (let k = 0; k < PROFILE; k++) {
        const k1 = (k + 1) % PROFILE;
        quad(r0 + k, r0 + k1, r1 + k1, r1 + k);
      }
    }

    /* caps: a fan around the centre of each end ring, flat along the path */
    for (const [ringBase, sign] of [[ring0, -1], [ring0 + steps * PROFILE, 1]]) {
      const cIdx = pos.length / 3;
      let cx = 0, cy = 0, cz = 0, ca4 = 0;
      for (let k = 0; k < PROFILE; k++) {
        const j = (ringBase + k) * 3;
        cx += pos[j] / PROFILE; cy += pos[j + 1] / PROFILE; cz += pos[j + 2] / PROFILE;
        ca4 += col[(ringBase + k) * 4 + 3] / PROFILE;
      }
      cA.getTangent(sign < 0 ? 0 : 1, T).normalize().multiplyScalar(sign);
      pos.push(cx, cy, cz); nrm.push(T.x, T.y, T.z); col.push(1, 1, 1, ca4);
      vres.push(vres[ringBase]); vss.push(vss[ringBase]);
      /* the rim is duplicated so the cap keeps its own flat normal */
      const rim0 = pos.length / 3;
      rings.push(rim0);
      for (let k = 0; k < PROFILE; k++) {
        const j = (ringBase + k) * 3;
        pos.push(pos[j], pos[j + 1], pos[j + 2]);
        nrm.push(T.x, T.y, T.z);
        col.push(1, 1, 1, col[(ringBase + k) * 4 + 3]);
        vres.push(vres[ringBase + k]); vss.push(vss[ringBase + k]);
      }
      for (let k = 0; k < PROFILE; k++) {
        const k1 = (k + 1) % PROFILE;
        if (sign < 0) idx.push(cIdx, rim0 + k1, rim0 + k);
        else idx.push(cIdx, rim0 + k, rim0 + k1);
      }
    }
  }

  const nv = pos.length / 3;
  const fpos = new Float32Array(pos);
  const fnrm = new Float32Array(nrm);
  const fcol = new Float32Array(col);

  /* --- bake shading into the vertex colour ------------------------------ */
  if (nv) {
    const ao = aoAmt > 0
      ? bakeOcclusion(fpos, fnrm, vres, nv, caXYZ, n, rings)
      : null;
    for (let v = 0; v < nv; v++) {
      const k = ao ? (1 - aoAmt) + aoAmt * ao[v] : 1;
      const tint = SS_TINT[vss[v]] || SS_TINT[0];
      const c = v * 4;
      fcol[c]     = k * (1 + (tint[0] - 1) * tintAmt);
      fcol[c + 1] = k * (1 + (tint[1] - 1) * tintAmt);
      fcol[c + 2] = k * (1 + (tint[2] - 1) * tintAmt);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(fpos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(fnrm, 3));
  /* 4 components, so the alpha reaches the material -- this is USE_COLOR_ALPHA
     and needs vertexColors and transparent on a plain (non-instanced) mesh */
  g.setAttribute('color', new THREE.BufferAttribute(fcol, 4));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}
