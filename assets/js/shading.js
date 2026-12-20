/* Ribbon shading -------------------------------------------------------------

   A translucent cartoon is hard for one specific reason: constant alpha gives
   every pixel of the protein the same value, so nothing has an edge and
   nothing has an interior.  The fold collapses into a single sheet of haze
   and you cannot tell which helix is in front of which.  Turning the opacity
   up fixes the reading and buries the ligand, which is the thing the figure
   is actually about.

   The fix is to stop treating alpha as a constant.  Here it rises towards the
   silhouette, where the surface turns away from the eye -- which is what
   glass does, and what a hand-drawn cartoon does: the outline of a helix is
   dark and its face is open.  The face ends up *thinner* than a flat 45%
   ribbon, so the ligand behind it is clearer than before, while every helix
   and strand gains a defined edge, so the fold reads as stacked objects.

   Pairing that with the occlusion baked into the vertex colours in ribbon.js
   is the whole effect: the bake supplies depth within each ribbon, the rim
   supplies separation between ribbons, and neither needs a post-processing
   pass or a depth buffer that transparent geometry never writes to.

   This is injected into MeshStandardMaterial rather than replacing it, so the
   ribbon keeps the viewers' light rig and their per-frame opacity changes --
   the shader scales the alpha the material computes, it does not take it
   over, so `ribbonMat.opacity = x` still does what it always did.  Three.js
   keys its program cache on onBeforeCompile's source text, so every ribbon
   built here shares one compiled program while keeping its own uniforms.
---------------------------------------------------------------------------- */
import * as THREE from 'three';

const DECL = `
  uniform float uRimPow;
  uniform float uRimAlpha;
  uniform float uRimGlow;
  uniform vec3  uRimColor;
`;

export function createRibbonMaterial(opts = {}) {
  const uniforms = {
    uRimPow:   { value: opts.rimPow ?? 2.9 },
    uRimAlpha: { value: opts.rimAlpha ?? 0.72 },
    uRimGlow:  { value: opts.rimGlow ?? 0.30 },
    uRimColor: { value: new THREE.Color(opts.rimColor ?? 0xe4edfa) },
  };

  const mat = new THREE.MeshStandardMaterial({
    color: opts.color ?? 0xc7d0dc,
    roughness: opts.roughness ?? 0.34,
    metalness: opts.metalness ?? 0.0,
    transparent: true,
    opacity: opts.opacity ?? 0.46,
    depthWrite: false,
    side: THREE.FrontSide,
    vertexColors: true,
  });

  mat.userData.rim = uniforms;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = DECL + shader.fragmentShader;

    /* `rimF` is 0 face-on and 1 at the silhouette.  It goes in after the
       normal is resolved and before the lights run, so the extra alpha is
       lit rather than pasted on top. */
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
       float rimF = clamp(
         1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0);
       float rimK = pow(rimF, uRimPow);
       diffuseColor.a = clamp(
         diffuseColor.a + rimK * uRimAlpha * (1.0 - diffuseColor.a), 0.0, 1.0);`
    );

    /* A little light along the same edge.  Without it the rim reads as a
       dirty outline; with it the silhouette catches, the way a real
       edge-lit surface does. */
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
       totalEmissiveRadiance += uRimColor * (rimK * uRimGlow);`
    );
  };

  return mat;
}

/* --- one ribbon layer, not several ------------------------------------------

   A transparent cartoon blends against itself, and that self-blending is what
   makes a helix look crimped: you are seeing the front face of the ribbon and,
   through it, the back of the same turn, so every half-turn lands as a darker
   band.  The spline is not crimped -- the shading is.  The same thing happens
   wherever the chain crosses itself, and the far side of the fold stacks up
   behind the near side until a dense region is just a grey mass.

   So the ribbon is drawn twice.  The first pass writes depth and no colour,
   leaving the depth buffer holding the nearest ribbon surface at every pixel.
   The second pass blends with depth writes off, so only fragments at that
   nearest depth survive: exactly one ribbon layer is blended per pixel.  The
   helix shows its front face and nothing else, and a translucent ribbon
   becomes translucent to the page behind it rather than to its own far side.

   This stays confined to the ribbon, which is the point.  Both passes sit in
   the transparent queue above the ESP cloud and the pharmacophore orbs, so
   those are already in the colour buffer before the depth pass runs and the
   ribbon still blends over them; the opaque ligand has already written real
   depth, so the ribbon still hides behind it and shows through in front of it.
   Nothing but ribbon-against-ribbon changes.

   The depth pass is nudged away from the camera by one depth unit.  The two
   passes compute gl_Position through different programs, and GLSL makes no
   invariance guarantee across programs; without the nudge a one-ulp
   disagreement would fail the second pass's depth test and punch a hole.  One
   unit is far below the spacing between two ribbons and far above that noise. */
export function createRibbon(geometry, opts = {}) {
  const order = opts.renderOrder ?? 10;
  const material = createRibbonMaterial(opts);

  const depthMaterial = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: true,
    depthTest: true,
    transparent: true,          /* queue it with the transparent draws, so it
                                   lands after the aux layers, not before */
    side: THREE.FrontSide,
    polygonOffset: true,
    polygonOffsetFactor: 0,
    polygonOffsetUnits: 1,
  });

  const depthPass = new THREE.Mesh(geometry, depthMaterial);
  depthPass.renderOrder = order - 1;
  depthPass.frustumCulled = false;

  const colorPass = new THREE.Mesh(geometry, material);
  colorPass.renderOrder = order;
  colorPass.frustumCulled = false;

  /* A group, so `ribbon.visible = x` from the viewers still governs both. */
  const group = new THREE.Group();
  group.add(depthPass, colorPass);

  return { group, material, depthMaterial };
}
