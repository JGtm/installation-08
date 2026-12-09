// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * bruneton3d.ts: the game's sky atmosphere tables, precomputed on the GPU as the game does
 * (docs/research/bruneton-atmosphere.md). The game runs Bruneton and Neyret's 2008 precomputed
 * scattering, stage for stage (fog census 8abab1c8 .. a5b31319), with the constants its CPU fill
 * (HaloInfinite.exe 0x140A7B1BC) writes:
 *
 *   Rg 6360, Rt 6420, RL 6421 km; HR = 8 + Atmosphere Density; HM 1.2; ground reflectance 0.1;
 *   betaR = (5.8e-3, 1.35e-2, 3.31e-2) + Wavelength Variance; betaMSca 4e-3; betaMEx 4.44e-3;
 *   betaO = (2.0556e-3, 4.9788e-3, 2.136e-4) x Ozone; tables 256x64 (transmittance) and
 *   32 (r) x 128 (mu) x 32 (muS) x 8 (nu) (in-scatter, a 3D texture 256 x 128 x 32).
 *
 * Transmittance (8abab1c8, CONFIRMED): exp(-(betaR OD(HR) + betaMEx OD(HM) + betaO OD(HR))), each
 * optical depth a 500-step trapezoid to the atmosphere's top or the ground (the ozone term rides the
 * Rayleigh profile). Texel i takes the parameter i / size, with no half-texel offset (thread ids).
 *
 * In-scatter: single scattering, `inscatter1` + `copyInscatter1` (32bdd926, 996fb698: rgb Rayleigh,
 * a = Mie red), 50 trapezoid steps. INFERRED: the table holds single scattering only. The game has
 * the higher-order stages, but no copy stage that adds them back (the reference's copyInscatterN
 * divides by the Rayleigh phase; neither copy stage has a constant). Library research/atmo-orders
 * reads the stage order; if it finds the orders summed, they go here.
 */
import * as THREE from 'three'

import { compileReady } from './compileReady3d'

export const ATMO_RG = 6360
export const ATMO_RT = 6420
export const ATMO_RL = 6421
export const ATMO_HM = 1.2
export const BETA_R: readonly [number, number, number] = [5.8e-3, 1.35e-2, 3.31e-2]
export const BETA_M_SCA = 4e-3
export const BETA_M_EX = 4.44e-3
export const BETA_O: readonly [number, number, number] = [2.0556e-3, 4.9788e-3, 2.136e-4]
export const TRANSMITTANCE_W = 256
export const TRANSMITTANCE_H = 64
export const RES_R = 32
export const RES_MU = 128
export const RES_MU_S = 32
export const RES_NU = 8

/** The per-map inputs of the precompute (dwsg Dynamic Atmosphere). */
export interface AtmosphereMedium {
  /** Atmosphere Density: added to the Rayleigh scale height (km). */
  density: number
  /** Ozone Contribution: scales betaO. */
  ozone: number
  /** Wavelength Variance: added to betaR (0 on every map read). */
  wavelengthVariance: [number, number, number]
}

/** The precompute's constants for a medium (the CPU fill's values). */
export function precomputeConstants(m: AtmosphereMedium): { HR: number; betaR: number[]; betaO: number[] } {
  return {
    HR: 8 + m.density,
    betaR: BETA_R.map((b, i) => b + m.wavelengthVariance[i]),
    betaO: BETA_O.map((b) => b * m.ozone),
  }
}

/** A layer's radius and its d bounds (reference getLayer), in km. */
export function layerOf(layer: number): { r: number; dhdH: [number, number, number, number] } {
  let r = layer / (RES_R - 1)
  r = r * r
  r = Math.sqrt(ATMO_RG * ATMO_RG + r * (ATMO_RT * ATMO_RT - ATMO_RG * ATMO_RG)) + (layer === 0 ? 0.01 : layer === RES_R - 1 ? -0.001 : 0)
  const dmin = ATMO_RT - r
  const dmax = Math.sqrt(r * r - ATMO_RG * ATMO_RG) + Math.sqrt(ATMO_RT * ATMO_RT - ATMO_RG * ATMO_RG)
  return { r, dhdH: [dmin, dmax, r - ATMO_RG, Math.sqrt(r * r - ATMO_RG * ATMO_RG)] }
}

const COMMON = `
precision highp float;
precision highp sampler3D;
uniform float HR;
uniform vec3 betaR;
uniform vec3 betaO;
const float Rg = ${ATMO_RG.toFixed(1)};
const float Rt = ${ATMO_RT.toFixed(1)};
const float RL = ${ATMO_RL.toFixed(1)};
const float HM = ${ATMO_HM};
const vec3 betaMSca = vec3(${BETA_M_SCA});
const vec3 betaMEx = vec3(${BETA_M_EX});
out vec4 outColor;
float limitAtmo(float r, float mu) {
  float dout = -r * mu + sqrt(r * r * (mu * mu - 1.0) + RL * RL);
  float delta2 = r * r * (mu * mu - 1.0) + Rg * Rg;
  if (delta2 >= 0.0) {
    float din = -r * mu - sqrt(delta2);
    if (din >= 0.0) dout = min(dout, din);
  }
  return dout;
}
`

const TRANSMITTANCE_FRAG = `${COMMON}
float opticalDepth(float H, float r, float mu) {
  float dx = limitAtmo(r, mu) / 500.0;
  float yi = exp(-(r - Rg) / H);
  float result = 0.0;
  for (int i = 1; i <= 500; ++i) {
    float xj = float(i) * dx;
    float yj = exp(-(sqrt(r * r + 2.0 * r * mu * xj + xj * xj) - Rg) / H);
    result += 0.5 * (yi + yj) * dx;
    yi = yj;
  }
  return mu < -sqrt(1.0 - (Rg / r) * (Rg / r)) ? 1e9 : result;
}
void main() {
  vec2 id = gl_FragCoord.xy - 0.5;
  float y = id.y / ${TRANSMITTANCE_H}.0;
  float r = Rg + y * y * (Rt - Rg);
  float mu = -0.15 + tan(1.5 * id.x / ${TRANSMITTANCE_W}.0) / tan(1.5) * 1.15;
  float odR = opticalDepth(HR, r, mu);
  vec3 depth = betaR * odR + betaMEx * opticalDepth(HM, r, mu) + betaO * odR;
  outColor = vec4(exp(-depth), 1.0);
}
`

const INSCATTER_FRAG = `${COMMON}
uniform sampler2D transmittanceTex;
uniform float layerR;
uniform vec4 dhdH;
vec3 transmittanceAt(float r, float mu) {
  vec2 uv = vec2(atan((mu + 0.15) / 1.15 * tan(1.5)) / 1.5, sqrt((r - Rg) / (Rt - Rg)));
  return texture(transmittanceTex, uv).rgb;
}
vec3 transmittanceAlong(float r, float mu, float d) {
  float r1 = sqrt(r * r + d * d + 2.0 * r * mu * d);
  float mu1 = (r * mu + d) / r1;
  if (mu > 0.0) return min(transmittanceAt(r, mu) / transmittanceAt(r1, mu1), vec3(1.0));
  return min(transmittanceAt(r1, -mu1) / transmittanceAt(r, -mu), vec3(1.0));
}
void integrand(float r, float mu, float muS, float nu, float t, out vec3 ray, out vec3 mie) {
  ray = vec3(0.0);
  mie = vec3(0.0);
  float ri = sqrt(r * r + t * t + 2.0 * r * mu * t);
  float muSi = (nu * t + muS * r) / ri;
  ri = max(Rg, ri);
  if (muSi >= -sqrt(1.0 - Rg * Rg / (ri * ri))) {
    vec3 ti = transmittanceAlong(r, mu, t) * transmittanceAt(ri, muSi);
    ray = exp(-(ri - Rg) / HR) * ti;
    mie = exp(-(ri - Rg) / HM) * ti;
  }
}
void main() {
  float x = gl_FragCoord.x - 0.5;
  float y = gl_FragCoord.y - 0.5;
  float r = layerR;
  float mu;
  if (y < ${RES_MU / 2}.0) {
    float d = 1.0 - y / (${RES_MU / 2}.0 - 1.0);
    d = min(max(dhdH.z, d * dhdH.w), dhdH.w * 0.999);
    mu = (Rg * Rg - r * r - d * d) / (2.0 * r * d);
    mu = min(mu, -sqrt(1.0 - (Rg / r) * (Rg / r)) - 0.001);
  } else {
    float d = (y - ${RES_MU / 2}.0) / (${RES_MU / 2}.0 - 1.0);
    d = min(max(dhdH.x, d * dhdH.y), dhdH.y * 0.999);
    mu = (Rt * Rt - r * r - d * d) / (2.0 * r * d);
  }
  float muS = mod(x, ${RES_MU_S}.0) / (${RES_MU_S}.0 - 1.0);
  muS = tan((2.0 * muS - 1.0 + 0.26) * 1.1) / tan(1.26 * 1.1);
  float nu = -1.0 + floor(x / ${RES_MU_S}.0) / (${RES_NU}.0 - 1.0) * 2.0;
  vec3 ray = vec3(0.0);
  vec3 mie = vec3(0.0);
  float dx = limitAtmo(r, mu) / 50.0;
  vec3 rayi;
  vec3 miei;
  integrand(r, mu, muS, nu, 0.0, rayi, miei);
  for (int i = 1; i <= 50; ++i) {
    vec3 rayj;
    vec3 miej;
    integrand(r, mu, muS, nu, float(i) * dx, rayj, miej);
    ray += 0.5 * (rayi + rayj) * dx;
    mie += 0.5 * (miei + miej) * dx;
    rayi = rayj;
    miei = miej;
  }
  ray *= betaR;
  mie *= betaMSca;
  outColor = vec4(ray, mie.r);
}
`

const VERT = `
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`

/** The two tables the composite reads. */
export interface BrunetonTables {
  transmittance: THREE.Texture
  inscatter: THREE.Data3DTexture
  dispose(): void
}

function pass(fragment: string, uniforms: Record<string, THREE.IUniform>): THREE.RawShaderMaterial {
  return new THREE.RawShaderMaterial({ vertexShader: VERT, fragmentShader: fragment, uniforms, glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false })
}

/**
 * prepareBruneton compiles the two table programs off the main thread (`compileReady`) and
 * resolves with the draw that makes the tables (`precomputeBruneton` on the compiled materials).
 * Drawn at once, each program linked inside its first draw at the map's placement, behind the
 * load's whole compile queue (Vacancy, nit55 2026-12-02: 6.8 s and 2.2 s of page freeze).
 */
export async function prepareBruneton(renderer: THREE.WebGLRenderer, medium: AtmosphereMedium): Promise<() => BrunetonTables> {
  const c = precomputeConstants(medium)
  const common = { HR: { value: c.HR }, betaR: { value: new THREE.Vector3(...c.betaR) }, betaO: { value: new THREE.Vector3(...c.betaO) } }
  const tMat = pass(TRANSMITTANCE_FRAG, common)
  const iMat = pass(INSCATTER_FRAG, { ...common, transmittanceTex: { value: null }, layerR: { value: 0 }, dhdH: { value: new THREE.Vector4() } })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
  const group = new THREE.Group()
  for (const m of [tMat, iMat]) {
    const mesh = new THREE.Mesh(geometry, m)
    mesh.frustumCulled = false
    group.add(mesh)
  }
  await compileReady(renderer, group, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1))
  geometry.dispose()
  return () => precomputeBruneton(renderer, medium, { tMat, iMat })
}

/**
 * precomputeBruneton draws the tables for a medium with the renderer, then restores its target.
 * About 33 draws: one for the transmittance, one per in-scatter layer. `compiled`: the materials
 * `prepareBruneton` linked (disposed here after the draws, as its own are).
 */
export function precomputeBruneton(renderer: THREE.WebGLRenderer, medium: AtmosphereMedium, compiled: { tMat: THREE.RawShaderMaterial; iMat: THREE.RawShaderMaterial } | null = null): BrunetonTables {
  const c = precomputeConstants(medium)
  const opts = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false }
  const transmittance = new THREE.WebGLRenderTarget(TRANSMITTANCE_W, TRANSMITTANCE_H, { ...opts, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping })
  const inscatter = new THREE.WebGL3DRenderTarget(RES_MU_S * RES_NU, RES_MU, RES_R, opts)
  // three (r170) replaces a 3D target's texture with a bare Data3DTexture after the options are
  // read, so the table came out 8-bit (clamped to 1, in 1/255 steps) and nearest-sampled: every
  // step between its 32 altitude layers and its view-angle rows drew as a hard band, rings around
  // the camera (Solitude, 2026-12-03). The options go on the texture itself.
  const table = inscatter.texture
  table.type = opts.type
  table.format = opts.format
  table.minFilter = opts.minFilter
  table.magFilter = opts.magFilter
  table.generateMipmaps = false
  table.wrapS = table.wrapT = table.wrapR = THREE.ClampToEdgeWrapping
  const common = { HR: { value: c.HR }, betaR: { value: new THREE.Vector3(...c.betaR) }, betaO: { value: new THREE.Vector3(...c.betaO) } }
  const tMat = compiled?.tMat ?? pass(TRANSMITTANCE_FRAG, common)
  const iMat = compiled?.iMat ?? pass(INSCATTER_FRAG, { ...common, transmittanceTex: { value: null }, layerR: { value: 0 }, dhdH: { value: new THREE.Vector4() } })
  iMat.uniforms.transmittanceTex.value = transmittance.texture
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
  const mesh = new THREE.Mesh(geometry, tMat)
  mesh.frustumCulled = false
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const previous = renderer.getRenderTarget()
  const autoClear = renderer.autoClear
  renderer.autoClear = false
  try {
    renderer.setRenderTarget(transmittance)
    renderer.render(mesh, camera)
    mesh.material = iMat
    for (let layer = 0; layer < RES_R; layer++) {
      const l = layerOf(layer)
      iMat.uniforms.layerR.value = l.r
      iMat.uniforms.dhdH.value.set(...l.dhdH)
      renderer.setRenderTarget(inscatter, layer)
      renderer.render(mesh, camera)
    }
  } finally {
    renderer.setRenderTarget(previous)
    renderer.autoClear = autoClear
    geometry.dispose()
    tMat.dispose()
    iMat.dispose()
  }
  return {
    transmittance: transmittance.texture,
    inscatter: inscatter.texture as THREE.Data3DTexture,
    dispose() {
      transmittance.dispose()
      inscatter.dispose()
    },
  }
}
