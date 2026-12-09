// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * shroud3d.ts — THE SHROUD SCREEN'S BUBBLE DRAWN, as the game's own shader (`shdv 5137930f`,
 * material `mat c3214bb8`) draws it. Decoded instruction by instruction in
 * P:\software\infinite-library\docs\research\shroud-screen.md, section 5 (both addenda for the
 * dissolve/formation timing and the two-phase deploy); `shroud3d_logic.ts` carries the pure math,
 * `shroudMaterial3d.ts` the library entry and its 9 loaded textures.
 *
 * MESH: the real render model (`mode 646070ea`) is a double-walled sphere, radius 1.760 u, UV0
 * equirectangular and UV1 polar-planar (section 1.3) — not carried through the weapons library (it
 * would need the map-mesh / particle-mesh pipeline this task does not touch), so this file builds
 * the same SHAPE procedurally: two co-located shells (outward-facing, inward-facing) sharing the
 * same two UV sets, so a camera outside or inside the bubble sees an opaque wall either way, as the
 * decode found (`alpha_blend_mode = 0`, `is_alpha_clip`, no `is_two_sided_shader` — hence the
 * double-walled mesh instead of one single-sided sphere). The exact UV1 azimuth phase (which way
 * the fade texture's ring winds) is NOT verified against the real mesh's vertex data: the shape
 * (both poles at the texture's center, the equator at its rim) is what section 1.3 measured and
 * what matters for the polar-cap blend (section 5.6); its exact orientation is INFERRED.
 *
 * TANGENT FRAME (fixed 2026-11-27, live check inside match 8d82db79's bubble): the outward and
 * inward shells share one analytic tangent/bitangent basis (`shroud3d_logic.sphereTangentFrame`)
 * at a given (theta, phi) — only their normal differs. See that function's header for the bug
 * this replaced (a per-fragment `handedness * cross(N, T)` bitangent that silently flipped sign
 * on the inward shell, pushing the Mid/BG parallax the wrong way in V and reading mostly black
 * with blown-out emissive blobs from inside, while the outward shell, whose handedness was never
 * wrong, matched the game's reference).
 *
 * SHADER: self-illuminated and alpha-clipped (section 5.7's `SV_Target0` write, never blended), so
 * the view draws it like any other opaque, emissive surface — no translucent outer face as onyx's
 * old placeholder guessed (there the `12` the old code read as an unknown blend mode was actually
 * the material's "function parameters" count, materiaux.go `postOffMelange` comment).
 *
 * THE HEX-PANEL SHELL seen briefly on deploy/despawn (`prt3 e66f1245`, mesh `pmdf fbf57d6a`,
 * shader `shdv 84b96a4d`; a second, bubble-sized mesh on `shdv 83b64e1a`) is a separate mesh
 * particle, not drawn by this file: both shaders are now laid out (`particle_look.go`, ported from
 * infinite-library 76b778d) and the effect that carries them (`effe 6e724bd2`'s event 3) is read
 * into the weapon library's `shroud.shellEffect` (`internal/weapons/shroud.go`), drawn by
 * `equipment3d.ts`'s own `GameShotEffects` instance (`EquipmentLayer.paintShroud`) through the same
 * particle systems a weapon's shot effects use, not through this file's bubble shader. onyx already
 * shows the bubble's two-phase LOOK correctly without the shell (the body shader's own `Dissolve`
 * sweep IS the look, addendum A.5); the shell is the separate bright-edged panel mesh seen briefly
 * on top of it.
 */
import * as THREE from 'three'

import {
  SHROUD_BUBBLE_RADIUS_U,
  SHROUD_FORMATION_FALLBACK_S,
  shroudBubbleAt,
  shroudFormationAt,
  slideWave,
  sphereTangentFrame,
  wanderWave,
  type ShroudBubble,
} from './shroud3d_logic'
import type { ShroudLook, ShroudMaterial, ShroudTransform } from './shroudMaterial3d'
import { warmDrawn } from './compileReady3d'

export type { ShroudBubble }
export { shroudBubbleAt, shroudFormationAt, SHROUD_FORMATION_FALLBACK_S }

/** Most bubbles up at once (each shroud screen lasts 7.5 s; beyond, a bubble is skipped). */
const CAPACITY = 8

/** Sphere tessellation (procedural, not the real mesh's 1,720 verts/shell — see the header). */
const SEGMENTS_AROUND = 48
const SEGMENTS_DOWN = 32

// --- Procedural double-walled sphere (section 1.3) --------------------------------------------

/**
 * buildShroudGeometry — a double-walled unit sphere (scaled to the bubble's radius by the mesh's
 * own `scale`, as the old placeholder did): one outward shell, one inward shell, each with its own
 * normal, and both of the real mesh's UV sets (UV0 equirectangular in `uv`, UV1 polar-planar in
 * `uv1`). `tangent` and `bitangent` (both vec3) are `sphereTangentFrame`'s analytic basis: the
 * SAME for both shells at a given (theta, phi), since they are derivatives of position/UV alone,
 * independent of which way a shell's normal points (see that function's header for the live-check
 * bug this fixed: a per-fragment `handedness * cross(N, T)` bitangent silently flipped sign on the
 * inward shell because only N flipped there, not the fixed handedness). Degenerate at the poles,
 * exactly where the real equirectangular UV0 stack degenerates too (section 5.6's poleMask blends
 * it away there).
 */
function buildShroudGeometry(): THREE.BufferGeometry {
  const ringsV = SEGMENTS_DOWN + 1
  const ringsU = SEGMENTS_AROUND + 1
  const perShell = ringsV * ringsU
  const positions = new Float32Array(perShell * 2 * 3)
  const normals = new Float32Array(perShell * 2 * 3)
  const tangents = new Float32Array(perShell * 2 * 3)
  const bitangents = new Float32Array(perShell * 2 * 3)
  const uv0 = new Float32Array(perShell * 2 * 2)
  const uv1 = new Float32Array(perShell * 2 * 2)

  for (let i = 0; i < ringsV; i++) {
    const theta = (i / SEGMENTS_DOWN) * Math.PI // 0 at the north pole, PI at the south pole
    // Polar-planar radius (section 1.3): 0 at either pole, 0.5 at the equator.
    const dPole = Math.min(theta, Math.PI - theta)
    const polarR = (dPole / (Math.PI / 2)) * 0.5
    for (let j = 0; j < ringsU; j++) {
      const phi = (j / SEGMENTS_AROUND) * Math.PI * 2
      const frame = sphereTangentFrame(theta, phi)
      const [nx, ny, nz] = frame.normal
      const [tx, ty, tz] = frame.tangent
      const [bx, by, bz] = frame.bitangent
      const u0 = j / SEGMENTS_AROUND
      const v0 = i / SEGMENTS_DOWN
      const u1 = 0.5 + polarR * Math.cos(phi)
      const v1 = 0.5 + polarR * Math.sin(phi)
      for (const shell of [0, 1]) {
        const idx = shell * perShell + i * ringsU + j
        const sign = shell === 0 ? 1 : -1
        positions[idx * 3] = nx
        positions[idx * 3 + 1] = ny
        positions[idx * 3 + 2] = nz
        normals[idx * 3] = sign * nx
        normals[idx * 3 + 1] = sign * ny
        normals[idx * 3 + 2] = sign * nz
        // Tangent and bitangent are IDENTICAL on both shells (sphereTangentFrame's header): only
        // the normal differs between the outward and inward shell.
        tangents[idx * 3] = tx
        tangents[idx * 3 + 1] = ty
        tangents[idx * 3 + 2] = tz
        bitangents[idx * 3] = bx
        bitangents[idx * 3 + 1] = by
        bitangents[idx * 3 + 2] = bz
        uv0[idx * 2] = u0
        uv0[idx * 2 + 1] = v0
        uv1[idx * 2] = u1
        uv1[idx * 2 + 1] = v1
      }
    }
  }

  const indices: number[] = []
  for (const shell of [0, 1]) {
    const base = shell * perShell
    for (let i = 0; i < SEGMENTS_DOWN; i++) {
      for (let j = 0; j < SEGMENTS_AROUND; j++) {
        const a = base + i * ringsU + j
        const b = base + i * ringsU + j + 1
        const c = base + (i + 1) * ringsU + j
        const d = base + (i + 1) * ringsU + j + 1
        // Outward shell (shell 0): CCW as seen from outside. Inward shell (shell 1): the same
        // two triangles with their winding reversed, so their front face points inward instead.
        if (shell === 0) indices.push(a, c, b, b, c, d)
        else indices.push(a, b, c, b, d, c)
      }
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  geo.setAttribute('tangent', new THREE.BufferAttribute(tangents, 3))
  geo.setAttribute('bitangent', new THREE.BufferAttribute(bitangents, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(uv0, 2))
  geo.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2))
  geo.setIndex(indices)
  geo.computeBoundingSphere()
  return geo
}

// --- Shader (section 5) -------------------------------------------------------------------------

const VERTEX = /* glsl */ `
attribute vec2 uv1;
attribute vec3 tangent;
attribute vec3 bitangent;
varying vec2 vUv0;
varying vec2 vUv1;
varying vec3 vNormalW;
varying vec3 vTangentW;
varying vec3 vBitangentW;
varying vec3 vWorldPos;
void main() {
  vUv0 = uv;
  vUv1 = uv1;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  // Tangent and bitangent are shared by both shells (buildShroudGeometry, sphereTangentFrame):
  // transforming them the same way the normal is transformed keeps the frame orthogonal on
  // either shell without any handedness bookkeeping.
  vTangentW = normalize(mat3(modelMatrix) * tangent);
  vBitangentW = normalize(mat3(modelMatrix) * bitangent);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`

// Section 5, instruction by instruction (shroud-screen.md). Texture/constant names match the
// research doc's $Globals names so the port can be checked line by line against it.
const FRAGMENT = /* glsl */ `
uniform sampler2D uMidMask, uMidPattern, uBGMask, uFGMask, uFGPattern, uMidPatternB, uFadeTexture;
uniform sampler2D uDissolveTex, uDissolveTex2, uLinesTexture, uLinesMask, uWorldPosDist;
uniform vec4 uMidMaskTf, uMidPatternTf, uBGMaskTf, uFGMaskTf, uFGPatternTf, uMidPatternBTf, uFadeTextureTf;
uniform vec4 uDissolveTexTf, uDissolveTex2Tf, uLinesTextureTf, uLinesMaskTf, uWorldPosDistTf;

uniform float uACThreshold;
uniform bool uUseFGSetup, uUseMidSetup, uUseBGSetup;
uniform vec3 uBGColor;
uniform float uBGPatternDepth, uMidPatternDepth;
uniform float uBGMaskPow, uBGMaskMult, uFGPatternPow, uFGPatternMult, uMidPatternPow, uMidPatternMult;
uniform vec3 uFGPatternTint;
uniform float uMidMaskPow, uMidMaskMult, uMidPatternBPow, uMidPatternBMult;
uniform vec3 uMidPatternTint;
uniform float uFGMaskPow, uFGMaskMult, uFGMaskThreshClip, uFGMaskThreshSoftness;
uniform float uFresnelMin, uFresnelMax, uFresnelAlphaExponent, uFresnelIntensity;
uniform vec3 uFresnelColor;
uniform float uAlphaEdgeSteepness, uAlphaEdgePow;
uniform vec3 uFadeColor, uFadeColorBG;
uniform float uDissolve, uContrast, uDissolvePow;
uniform vec3 uEmissiveColor;
uniform float uEmissiveIntensity, uEmissiveMult;
uniform vec3 uLinesColorBG, uLinesMaskColor;
uniform float uLinesTextMult, uLinesMaskPow;
uniform float uRemapMax, uRemapMin, uPow, uWorldPositionDistMult, uWorldEdgePow, uEdgeIntensityMult;
uniform float uExposure;

varying vec2 vUv0;
varying vec2 vUv1;
varying vec3 vNormalW;
varying vec3 vTangentW;
varying vec3 vBitangentW;
varying vec3 vWorldPos;

vec2 tf(vec2 uv0, vec4 t) { return uv0 * t.xy + t.zw; }

void main() {
  vec3 N = normalize(vNormalW);
  // T and B come straight from the shared tangent frame (buildShroudGeometry): correct on both
  // shells with no handedness/cross-product derivation (the 2026-11-27 inside-view fix).
  vec3 T = normalize(vTangentW);
  vec3 B = normalize(vBitangentW);
  vec3 relPos = vWorldPos - cameraPosition;
  vec3 I = normalize(relPos);
  vec3 V = -I;
  float dotIN = dot(I, N);
  // 5.1 view vector and tangent-space parallax ratio.
  float pU = dot(I, T) / dotIN;
  float pV = dot(I, B) / dotIN;
  vec2 parallax = vec2(pU, pV);

  // 5.2 hexagonal dissolve mask D.
  vec3 d2 = texture2D(uDissolveTex2, tf(vUv0, uDissolveTex2Tf)).rgb;
  float d1g = texture2D(uDissolveTex, tf(vUv0, uDissolveTexTf)).g;
  float dissolveSum = uDissolvePow * d1g + d2.r + uDissolve;
  float D = pow(clamp(dissolveSum, 0.0, 1.0), uContrast);

  // 5.3 camera-proximity cutout & rim glow (NOT ground intersection).
  float wTex = texture2D(uWorldPosDist, tf(vUv0, uWorldPosDistTf)).r;
  float n = uWorldPositionDistMult * (2.0 * d2.r - 1.0) * (2.0 * wTex - 1.0);
  vec3 delta = (cameraPosition - vWorldPos) - vec3(n);
  float tDist = clamp((length(delta) - uRemapMin) / (uRemapMax - uRemapMin), 0.0, 1.0);
  float clipAlpha = clamp(pow(tDist, uPow), 0.0, 1.0) * clamp(1.0 - D, 0.0, 1.0);
  if (clipAlpha - uACThreshold < 0.0) discard;
  float camEdge = uEdgeIntensityMult * (1.0 - pow(tDist, uWorldEdgePow));
  float Ew = max(D, camEdge) * uEmissiveMult;

  // 5.4 three-depth parallax stack: FG wisps, Mid clouds, BG sparkles.
  float fgMaskTex = texture2D(uFGMask, tf(vUv0, uFGMaskTf)).r;
  float fgMaskRaw = clamp(uFGMaskMult * pow(fgMaskTex, uFGMaskPow), 0.0, 1.0);
  float fgMask = clamp((fgMaskRaw - uFGMaskThreshClip) / uFGMaskThreshSoftness, 0.0, 1.0);
  float fgPat = uFGPatternMult * pow(texture2D(uFGPattern, tf(vUv0, uFGPatternTf)).r, uFGPatternPow);
  vec3 fgRgb = uUseFGSetup ? (uFGPatternTint * fgMask * fgPat) : vec3(0.0);

  vec2 uvMid = vUv0 - uMidPatternDepth * parallax;
  float mMaskPow = pow(texture2D(uMidMask, tf(uvMid, uMidMaskTf)).r, uMidMaskPow);
  float mMask = clamp(uMidMaskMult * mMaskPow, 0.0, 1.0);
  float mPatA = pow(texture2D(uMidPattern, tf(uvMid, uMidPatternTf)).r, uMidPatternPow);
  float mPatB = pow(texture2D(uMidPatternB, tf(uvMid, uMidPatternBTf)).r, uMidPatternBPow);
  float midVal = (mPatA * mMaskPow * uMidPatternMult * mPatB * uMidPatternBMult) + mMask;
  vec3 midRgb = uUseMidSetup ? (midVal * uMidPatternTint) : vec3(0.0);

  vec2 uvBG = vUv0 - uBGPatternDepth * parallax;
  float bgVal = uUseBGSetup ? clamp(uBGMaskMult * pow(texture2D(uBGMask, tf(uvBG, uBGMaskTf)).r, uBGMaskPow), 0.0, 1.0) : 0.0;

  vec3 layersRgb = fgRgb + midRgb + vec3(bgVal);

  // 5.5 animated scanlines.
  vec3 linesTex = texture2D(uLinesTexture, tf(vUv0, uLinesTextureTf)).rgb;
  vec3 linesMask = texture2D(uLinesMask, tf(vUv0, uLinesMaskTf)).rgb;
  vec3 linesRgb = uLinesColorBG * linesTex * uLinesTextMult * pow(linesMask, vec3(uLinesMaskPow)) * uLinesMaskColor;

  // 5.6 Fresnel modulation and polar-cap UV1 blend.
  float fresnelRaw = clamp(1.0 - dot(V, N), uFresnelMin, uFresnelMax);
  vec3 fresnelRGB = uFresnelIntensity * pow(fresnelRaw, uFresnelAlphaExponent) * uFresnelColor;
  vec3 core = linesRgb + layersRgb + (fresnelRGB + uBGColor) * layersRgb;

  float e = clamp(uAlphaEdgeSteepness * vUv0.y, 0.0, 1.0) * clamp(uAlphaEdgeSteepness * (1.0 - vUv0.y), 0.0, 1.0);
  float poleW = 1.0 - pow(e, uAlphaEdgePow);
  vec3 fadeTex = texture2D(uFadeTexture, tf(vUv1, uFadeTextureTf)).rgb;
  vec3 fadeRgb = uFadeColor * fadeTex + uFadeColorBG;
  vec3 surface = mix(core, fadeRgb, poleW);

  // 5.7 dissolve attenuation, emissive edge glow, exposure.
  vec3 base = surface * (1.0 - D);
  vec3 glow = (uEmissiveColor * uEmissiveMult) * (uEmissiveIntensity * Ew);
  float ewClamped = min(1.0, Ew);
  vec3 finalRGB = mix(base * (1.0 - ewClamped), base + glow, ewClamped);

  gl_FragColor = vec4(finalRGB * uExposure, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

/**
 * ShroudUniforms — one bubble instance's uniform set (shared geometry, one ShaderMaterial per
 * instance since each bubble has its own per-frame Dissolve and animated UV offsets).
 */
function shroudUniforms(): Record<string, THREE.IUniform> {
  const tex = (): THREE.IUniform => ({ value: null })
  const tf = (): THREE.IUniform => ({ value: new THREE.Vector4(1, 1, 0, 0) })
  const vec3 = (x = 0, y = 0, z = 0): THREE.IUniform => ({ value: new THREE.Vector3(x, y, z) })
  const num = (v = 0): THREE.IUniform => ({ value: v })
  return {
    uMidMask: tex(), uMidPattern: tex(), uBGMask: tex(), uFGMask: tex(), uFGPattern: tex(), uMidPatternB: tex(),
    uFadeTexture: tex(), uDissolveTex: tex(), uDissolveTex2: tex(), uLinesTexture: tex(), uLinesMask: tex(), uWorldPosDist: tex(),
    uMidMaskTf: tf(), uMidPatternTf: tf(), uBGMaskTf: tf(), uFGMaskTf: tf(), uFGPatternTf: tf(), uMidPatternBTf: tf(),
    uFadeTextureTf: tf(), uDissolveTexTf: tf(), uDissolveTex2Tf: tf(), uLinesTextureTf: tf(), uLinesMaskTf: tf(), uWorldPosDistTf: tf(),
    uACThreshold: num(0.3), uUseFGSetup: { value: true }, uUseMidSetup: { value: true }, uUseBGSetup: { value: true },
    uBGColor: vec3(), uBGPatternDepth: num(0.075), uMidPatternDepth: num(0.04),
    uBGMaskPow: num(1), uBGMaskMult: num(2), uFGPatternPow: num(1), uFGPatternMult: num(2), uMidPatternPow: num(1), uMidPatternMult: num(1),
    uFGPatternTint: vec3(), uMidMaskPow: num(1), uMidMaskMult: num(1), uMidPatternBPow: num(1), uMidPatternBMult: num(1),
    uMidPatternTint: vec3(), uFGMaskPow: num(1), uFGMaskMult: num(1), uFGMaskThreshClip: num(0), uFGMaskThreshSoftness: num(1),
    uFresnelMin: num(0), uFresnelMax: num(1), uFresnelAlphaExponent: num(1.5), uFresnelIntensity: num(1), uFresnelColor: vec3(),
    uAlphaEdgeSteepness: num(4), uAlphaEdgePow: num(4), uFadeColor: vec3(), uFadeColorBG: vec3(),
    uDissolve: num(1), uContrast: num(70), uDissolvePow: num(0.4), uEmissiveColor: vec3(), uEmissiveIntensity: num(1), uEmissiveMult: num(1),
    uLinesColorBG: vec3(), uLinesMaskColor: vec3(1, 1, 1), uLinesTextMult: num(1), uLinesMaskPow: num(1),
    uRemapMax: num(0.28), uRemapMin: num(0), uPow: num(30), uWorldPositionDistMult: num(0.2), uWorldEdgePow: num(2), uEdgeIntensityMult: num(0.3),
    uExposure: num(1),
  }
}

function faceMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: shroudUniforms(),
    side: THREE.FrontSide,
    depthWrite: true,
    depthTest: true,
    transparent: false,
  })
}

/** applyTransform — a texture's static UV transform plus its CPU-evaluated animated delta. */
function applyTransform(u: THREE.IUniform, t: ShroudTransform, du = 0, dv = 0): void {
  ;(u.value as THREE.Vector4).set(t.scale[0], t.scale[1], t.offset[0] + du, t.offset[1] + dv)
}

function setVec3(u: THREE.IUniform, v: readonly [number, number, number]): void {
  ;(u.value as THREE.Vector3).set(v[0], v[1], v[2])
}

/**
 * updateShroudMaterial — writes one bubble's per-frame look into its material's uniforms: the
 * library's static parameters and textures (set once they are known), the 12 animated function
 * parameters at time `t` seconds (section 3.2's closed forms, `shroud3d_logic.ts`), and `dissolve`
 * (the formation sweep, replacing the shader's own time-driven identity for function #9 — section
 * 3.2 row 9, driven instead by the bubble's own open/close progress, addendum A.2).
 */
function updateShroudMaterial(mesh: Face, look: ShroudLook, t: number, dissolve: number, exposure: number): void {
  const u = mesh.material.uniforms
  const m: ShroudMaterial = look.mat
  const tx = look.textures
  u.uMidMask.value = tx.midMask
  u.uMidPattern.value = tx.midPattern
  u.uBGMask.value = tx.bgMask
  u.uFGMask.value = tx.fgMask
  u.uFGPattern.value = tx.fgPattern
  u.uMidPatternB.value = tx.midPatternB
  u.uFadeTexture.value = tx.fadeTexture
  u.uDissolveTex.value = tx.dissolveTexture
  u.uDissolveTex2.value = tx.dissolveTexture2
  u.uLinesTexture.value = tx.linesTexture
  u.uLinesMask.value = tx.linesMaskTexture
  u.uWorldPosDist.value = tx.worldPosDistTexture

  // Static transforms, plus the material's own animated UV scrolls (section 3.2 rows 0-8; row 3
  // is an unbounded identity scroll, the rest wrapping "slide" sawtooths — shroud3d_logic.slideWave).
  applyTransform(u.uMidMaskTf, m.midMaskTransform)
  applyTransform(u.uMidPatternTf, m.midPatternTransform)
  applyTransform(u.uBGMaskTf, m.bgMaskTransform, 0, slideWave(t, 0.015, 0, -1))
  applyTransform(u.uFGMaskTf, m.fgMaskTransform, slideWave(t, 0.04, 0, 1), slideWave(t, 0.07, 0, -1))
  applyTransform(u.uFGPatternTf, m.fgPatternTransform)
  applyTransform(u.uMidPatternBTf, m.midPatternBTransform)
  applyTransform(u.uFadeTextureTf, m.fadeTextureTransform)
  applyTransform(u.uDissolveTexTf, m.dissolveTextureTransform)
  applyTransform(u.uDissolveTex2Tf, m.dissolveTexture2Transform, 0, -2 * t)
  const linesScaleU = 2 - 0.155 * (t - Math.floor(t)) // row 4: multi-spline, period 1 s (section 3.2)
  const linesTf = m.linesTextureTransform
  ;(u.uLinesTextureTf.value as THREE.Vector4).set(linesScaleU, linesTf.scale[1], linesTf.offset[0], linesTf.offset[1])
  applyTransform(u.uLinesMaskTf, m.linesMaskTextureTransform, wanderWave(t, 0.85, -0.75, 1.8), slideWave(t, 0.3, 0, -1))
  applyTransform(u.uWorldPosDistTf, m.worldPosDistTextureTransform, slideWave(t, 0.4, 0, 1), slideWave(t, 0.05, 0, 1))

  u.uACThreshold.value = m.acThreshold
  u.uUseFGSetup.value = m.useFGSetup
  u.uUseMidSetup.value = m.useMidSetup
  u.uUseBGSetup.value = m.useBGSetup
  setVec3(u.uBGColor, m.bgColor)
  u.uBGPatternDepth.value = m.bgPatternDepth
  u.uMidPatternDepth.value = m.midPatternDepth
  u.uBGMaskPow.value = m.bgMaskPow
  u.uBGMaskMult.value = m.bgMaskMult
  u.uFGPatternPow.value = m.fgPatternPow
  u.uFGPatternMult.value = m.fgPatternMult
  u.uMidPatternPow.value = m.midPatternPow
  u.uMidPatternMult.value = m.midPatternMult
  setVec3(u.uFGPatternTint, m.fgPatternTint)
  u.uMidMaskPow.value = m.midMaskPow
  u.uMidMaskMult.value = m.midMaskMult
  u.uMidPatternBPow.value = m.midPatternBPow
  u.uMidPatternBMult.value = m.midPatternBMult
  setVec3(u.uMidPatternTint, m.midPatternTint)
  u.uFGMaskPow.value = m.fgMaskPow
  u.uFGMaskMult.value = m.fgMaskMult
  u.uFGMaskThreshClip.value = m.fgMaskThreshClip
  u.uFGMaskThreshSoftness.value = m.fgMaskThreshSoftness
  u.uFresnelMin.value = m.fresnelMin
  u.uFresnelMax.value = m.fresnelMax
  u.uFresnelAlphaExponent.value = m.fresnelAlphaExponent
  u.uFresnelIntensity.value = m.fresnelIntensity
  setVec3(u.uFresnelColor, m.fresnelColor)
  u.uAlphaEdgeSteepness.value = m.alphaEdgeSteepness
  u.uAlphaEdgePow.value = m.alphaEdgePow
  setVec3(u.uFadeColor, m.fadeColor)
  setVec3(u.uFadeColorBG, m.fadeColorBG)
  u.uDissolve.value = dissolve // row 9: the bubble's own formation progress, not the shader's time input
  u.uContrast.value = m.contrast
  u.uDissolvePow.value = m.dissolvePow
  setVec3(u.uEmissiveColor, m.emissiveColor)
  u.uEmissiveIntensity.value = m.emissiveIntensity
  u.uEmissiveMult.value = m.emissiveMult
  setVec3(u.uLinesColorBG, m.linesColorBG)
  const black: [number, number, number] = [0, 0, 0]
  const white: [number, number, number] = [1, 1, 1]
  const w11 = wanderWave(t, 1.0, 0, 1) // row 11: CONFIRMED black<->white at 1 Hz (section 3.2)
  setVec3(u.uLinesMaskColor, [
    black[0] + (white[0] - black[0]) * w11,
    black[1] + (white[1] - black[1]) * w11,
    black[2] + (white[2] - black[2]) * w11,
  ])
  u.uLinesTextMult.value = wanderWave(t, 1.0, 3, 6) // row 10
  u.uLinesMaskPow.value = m.linesMaskPow
  u.uRemapMax.value = m.remapMax
  u.uRemapMin.value = m.remapMin
  u.uPow.value = m.pow
  u.uWorldPositionDistMult.value = m.worldPositionDistMult
  u.uWorldEdgePow.value = m.worldEdgePow
  u.uEdgeIntensityMult.value = m.edgeIntensityMult
  u.uExposure.value = exposure
}

type Face = THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>

export class Shroud3d {
  private readonly parent: THREE.Object3D
  private readonly geometry = buildShroudGeometry()
  private readonly meshes: Face[] = []
  private n = 0

  constructor(parent: THREE.Object3D) {
    this.parent = parent
  }

  begin(): void {
    this.n = 0
  }

  end(): void {
    for (let i = this.n; i < this.meshes.length; i++) this.meshes[i].visible = false
  }

  dispose(): void {
    for (const m of this.meshes) {
      m.material.dispose()
      this.parent.remove(m)
    }
    this.meshes.length = 0
    this.geometry.dispose()
  }

  /** count — the bubbles drawn since `begin` (tests). */
  get count(): number {
    return this.n
  }

  /**
   * bubble — one bubble centered on `center` (three axes) at its state, drawn from the library's
   * material `look` (null: nothing drawn, the view never guesses at a shader it has not read).
   * `t` is the scene's continuous clock (s, drives the animated UV scrolls); `dissolve` is this
   * bubble's own formation/despawn progress (`shroudFormationAt`); `exposure` the view's own
   * exposure term (stands in for the runtime `pvExposure`/`pvAltExposure` the pixel shader reads,
   * same convention as `shieldGenerator3d.ts`'s `shieldExposure`, INFERRED).
   */
  bubble(center: THREE.Vector3, b: ShroudBubble, look: ShroudLook | null, t: number, dissolve: number, exposure = 1): void {
    if (this.n >= CAPACITY || !(b.radius > 0) || !look) return
    const mesh = this.meshes[this.n] ?? this.add()
    this.n++
    mesh.visible = true
    mesh.position.copy(center)
    mesh.scale.setScalar(b.radius) // the geometry is a unit sphere (buildShroudGeometry)
    updateShroudMaterial(mesh, look, t, dissolve, exposure)
  }

  /**
   * prepare makes the first bubble face at load (CLAUDE.md, "Anything new that draws"): in the
   * scene, hidden, its material given `look`'s textures, and drawn once by the warm-up
   * (`warmDrawn`), at a vanishing scale. Made at the first bubble shown instead, its program linked
   * inside a draw (2.6 ms, nit22). Every face's material is the same program.
   */
  prepare(look: ShroudLook | null): void {
    if (this.meshes.length > 0) return
    const mesh = this.add()
    mesh.visible = false
    mesh.scale.setScalar(1e-6)
    if (look) updateShroudMaterial(mesh, look, 0, 0, 1)
    warmDrawn.add(mesh)
  }

  private add(): Face {
    const mesh = new THREE.Mesh(this.geometry, faceMaterial())
    this.meshes.push(mesh)
    this.parent.add(mesh)
    return mesh
  }
}

/** shroudRadiusConstant — re-exported for callers that only need the bubble's radius (tests). */
export const SHROUD_RADIUS = SHROUD_BUBBLE_RADIUS_U
