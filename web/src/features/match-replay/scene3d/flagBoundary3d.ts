// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * flagBoundary3d.ts — THE DROPPED CTF FLAG'S BOUNDARY: its size (the flag script's constants) and
 * its pixel law (shader 5be1a3b3, `mat a7e56b0f`), as a CPU reference and as the program the
 * `FlagBoundaries` batch draws (`objectives3d.ts` `paintFlags`, a flag lying where it fell). Its
 * pattern is the HUD set's `FlagBoundary-pattern.png` (Go `weaponicons/zonewall.go`).
 *
 * What draws it (CONFIRMED, libtool + hksc-disassembler): `parcel_deliver_object.lua` (`hsc*`
 * 748242e3), when CONFIG `drawBoundaryOnDrop` is set, creates boundary objects from
 * `GameModeTagReferences.Universal.InvisibleCrate` (`bloc 9a4998e1`), gives each a Cylinder
 * boundary (`Object_SetBoundary`), the flag's owning team (`Object_SetMultiplayerTeam`) and
 * attaches it to the flag. The flag parcel (`d5752b8c`) sets inner and outer radius 1.3,
 * `cylinderHeight` 2.0, `cylinderPositiveHeightScalar` 0.5 and `cylinderNegativeHeightScalar` 0.4.
 * Matchmade CTF draws it on a dropped flag (CONFIRMED by the owner's observation of ranked CTF).
 * Units: Halo world units (1 u = 3.048 m, `M_PER_U`): radius 1.3 u = 3.96 m (7.9 m across),
 * 1.0 u (3.05 m) above the flag's origin and 0.8 u (2.44 m) below it.
 *
 * The crate's `boundary standard shader` is `mat a7e56b0f`, shader 5be1a3b3, blend 9
 * (`add_src_times_srcalpha`: the target gains rgb x A). Its $Globals (pixel program 7389a5e2,
 * `libtool shader 5be1a3b3`) against the material's constants (`libtool material -shader a7e56b0f`):
 *   c0 = DepthContrast 1, BaseColor (1, 1, 1)      c1 = DepthMultiplier 20, gradint 0.1, gradpow 12
 *   c3 = pTex transform (64, 32, 0, 0)            c4 = gradspow 4, gradsint 0.5, gradscrl 0.2, patb 1
 *   c5 = Depthi 20, gradst 8, gradlow 0.33, gradscl 0.75
 * pTex is `bitm f7f4407e` (344 x 356 BC7); its G channel is read.
 *
 * The pixel math (7389a5e2, read whole; DXIL Log/Exp are log2/exp2, so pow is exp2(log2 x p)):
 *   tri(x)  = 1 - |2 frac(x) - 1|
 *   vgrad   = tri((gradlow + v) gradscl)^gradpow           a narrow band around v = 0.337
 *   scan    = gradsint tri(gradst v - gradscrl t)^gradspow   8 bands per v, scrolling up
 *   pat     = pTex.g @ (u 64, v 32)
 *   dd      = |linear scene depth - linear fragment depth|  (world units)
 *   depth   = Depthi BaseColor.r (1 - sat((DepthMultiplier dd)^DepthContrast))
 *   A       = (gradint + scan + depth + (patb + scan) pat) vgrad
 *   rgb     = the object's team color from the view's team table (default (0, 1, 0)), times the
 *             view's exposure (lerp(pvExposure, pvAltExposure, sat(luminance)), then the fog's
 *             transmittance and inscatter)
 * The depth term is the bright line where the wall meets the ground (20 at contact, gone 5 cm
 * away), so the ring follows the ground; vgrad and the scan bands are the glow rising from it.
 *
 * INFERRED: the boundary mesh is built at run time (the vertex program 5be1a3b3 e2dbf397 reads
 * position and uv from a runtime vertex buffer), so its uv layout is not in the tags. Taken as the
 * hill wall's (`zoneWall3d.ts`): u 0..1 around, v 0 at the bottom (-0.8 u) to 1 at the top (+1.0 u).
 *
 * WHAT THIS PORT CHOSE, each INFERRED: the wall's plan, depth snapshot and batch are the hill
 * wall's (`WALL_PLAN_GLSL`, the water snapshot, `WallBatch`); blend 9 is drawn as One/One with
 * rgb = color x A (A unclamped, as a float target's blend factor is); the team color is the side's
 * in-world ink as the hill wall takes an owned hill's (no neutral: a flag always has its team);
 * exposure is the scene's (pvAltExposure and the fog are not drawn, as for the hill wall).
 */
import * as THREE from 'three'

import { indexReads, libraryTexture } from './indexField3d'
import { drawOnce } from './singlePass3d'
import { makeWaterProbe, sharedWaterSnapshot, type WaterSnapshot } from './water3d'
import { defaultFetchJson, WALL_PLAN_GLSL, WallBatch, zoneWallDir, type WallDims } from './zoneWall3d'

/** The flag parcel's boundary constants (d5752b8c), Halo world units. */
export const FLAG_BOUNDARY = {
  radius: 1.3,
  height: 2.0,
  positiveHeightScalar: 0.5,
  negativeHeightScalar: 0.4,
} as const

/** The cylinder's extent: radius, and how far it runs above and below the flag's origin (u). */
export function flagBoundaryDims(b = FLAG_BOUNDARY): { radius: number; up: number; down: number } {
  return { radius: b.radius, up: b.height * b.positiveHeightScalar, down: b.height * b.negativeHeightScalar }
}

/** mat a7e56b0f's constants, named by shader 5be1a3b3's $Globals. */
export interface FlagBoundaryLaw {
  depthContrast: number
  baseColorR: number
  depthMultiplier: number
  gradint: number
  gradpow: number
  /** pTex transform: scale x, scale y, offset x, offset y. */
  patternXf: [number, number, number, number]
  gradspow: number
  gradsint: number
  gradscrl: number
  patb: number
  depthi: number
  gradst: number
  gradlow: number
  gradscl: number
}

export const FLAG_BOUNDARY_LAW: FlagBoundaryLaw = {
  depthContrast: 1, baseColorR: 1, depthMultiplier: 20, gradint: 0.1, gradpow: 12,
  patternXf: [64, 32, 0, 0],
  gradspow: 4, gradsint: 0.5, gradscrl: 0.2, patb: 1,
  depthi: 20, gradst: 8, gradlow: 0.33, gradscl: 0.75,
}

const sat = (x: number) => Math.min(Math.max(x, 0), 1)
const frac = (x: number) => x - Math.floor(x)
/** The program's pow, exp2(log2(x) p): 0 at x = 0 for p > 0. */
const pow = (x: number, p: number) => (x <= 0 ? (p > 0 ? 0 : 1) : Math.exp(Math.log(x) * p))
/** 1 - |2 frac(x) - 1|, with the program's frac of the absolute value (1 wraps to 0). */
const tri = (x: number) => 1 - frac(Math.abs(2 * frac(x) - 1))

/** The vertical band (vgrad) at wall height `v` (0 bottom, 1 top). */
export function flagBoundaryBand(law: FlagBoundaryLaw, v: number): number {
  return pow(tri((law.gradlow + v) * law.gradscl), law.gradpow)
}

/** The scrolling scan bands at height `v`, game time `t` (s). */
export function flagBoundaryScan(law: FlagBoundaryLaw, v: number, t: number): number {
  return law.gradsint * pow(tri(law.gradst * v - law.gradscrl * t), law.gradspow)
}

/** The depth-contact glow, `dd` the world-unit distance between the scene behind and the wall. */
export function flagBoundaryDepth(law: FlagBoundaryLaw, dd: number): number {
  return law.depthi * law.baseColorR * (1 - sat(pow(law.depthMultiplier * Math.abs(dd), law.depthContrast)))
}

/** A: the additive weight the team color is drawn with (blend 9: the target gains color x A). */
export function flagBoundaryAlpha(law: FlagBoundaryLaw, v: number, t: number, pat: number, dd: number): number {
  const scan = flagBoundaryScan(law, v, t)
  return (law.gradint + scan + flagBoundaryDepth(law, dd) + (law.patb + scan) * pat) * flagBoundaryBand(law, v)
}

// ---------------------------------------------------------------------------------------------
// The program.

/** The flag boundary's index in the HUD set, under the server base (read when a boundary is drawn, never at import). */
export const flagBoundaryIndexUrl = (): string => `${zoneWallDir()}flag-boundary.json`

/** parseFlagBoundaryIndex: pTex's file and curve from flag-boundary.json, null when missing. */
export function parseFlagBoundaryIndex(raw: unknown): { file: string; srgb: boolean } | null {
  const t = (raw as { textures?: Record<string, { file?: unknown; srgb?: unknown }> } | null)?.textures?.pTex
  if (!t || typeof t.file !== 'string' || t.file === '' || t.file.includes('/')) return null
  return { file: t.file, srgb: t.srgb === true }
}

const VERTEX = /* glsl */ `
#include <common>
#include <clipping_planes_pars_vertex>
attribute vec3 aWall;
attribute vec4 aDims;
attribute vec4 aTeam;
varying vec2 vWall;
varying float vViewDepth;
varying vec3 vTeam;
${WALL_PLAN_GLSL}
void main() {
  vec3 local;
  vec3 n;
  float u;
  float kothW;
  wallPlan(aWall, aDims, 0.0, local, n, u, kothW);
  vec4 mvPosition = viewMatrix * (modelMatrix * instanceMatrix * vec4(local, 1.0));
  vViewDepth = -mvPosition.z;
  vWall = vec2(u, aWall.z);
  vTeam = aTeam.rgb;
  gl_Position = projectionMatrix * mvPosition;
  #include <clipping_planes_vertex>
}
`

const FRAGMENT = /* glsl */ `
#include <common>
#include <packing>
#include <clipping_planes_pars_fragment>
uniform sampler2D uPattern;
uniform sampler2D uWaterDepth;
uniform float uWaterSnap;
uniform vec3 uWaterCam;
uniform float uTime;
uniform vec4 uPatternXf;
// gradint, gradpow, gradlow, gradscl
uniform vec4 uGrad;
// gradspow, gradsint, gradscrl, gradst
uniform vec4 uScanLaw;
// DepthContrast, DepthMultiplier, Depthi x BaseColor.r, patb
uniform vec4 uDepthLaw;
varying vec2 vWall;
varying float vViewDepth;
varying vec3 vTeam;
float powSafe(float x, float p) { return x <= 0.0 ? (p > 0.0 ? 0.0 : 1.0) : exp2(log2(x) * p); }
float tri(float x) { return 1.0 - fract(abs(2.0 * fract(x) - 1.0)); }
void main() {
  #include <clipping_planes_fragment>
  float v = vWall.y;
  float band = powSafe(tri((uGrad.z + v) * uGrad.w), uGrad.y);
  float scan = uScanLaw.y * powSafe(tri(uScanLaw.w * v - uScanLaw.z * uTime), uScanLaw.x);
  float pat = texture2D(uPattern, vWall * uPatternXf.xy + uPatternXf.zw).g;
  float depth = 0.0;
  if (uWaterSnap > 0.5) {
    float z = texelFetch(uWaterDepth, ivec2(gl_FragCoord.xy), 0).r;
    float behind = uWaterCam.z > 0.5 ? -orthographicDepthToViewZ(z, uWaterCam.x, uWaterCam.y) : -perspectiveDepthToViewZ(z, uWaterCam.x, uWaterCam.y);
    float dd = abs(behind - vViewDepth);
    depth = uDepthLaw.z * (1.0 - clamp(powSafe(uDepthLaw.y * dd, uDepthLaw.x), 0.0, 1.0));
  }
  float A = (uGrad.x + scan + depth + (uDepthLaw.w + scan) * pat) * band;
  gl_FragColor = vec4(vTeam * A, 1.0);
}
`

/** The program key. */
export const FLAG_BOUNDARY_TOKEN = 'flag-boundary-v1'

/** flagBoundaryMaterial: the boundary's program for `law` (blend 9 as One/One of color x A). */
export function flagBoundaryMaterial(law: FlagBoundaryLaw, pattern: THREE.Texture, snapshot: WaterSnapshot = sharedWaterSnapshot()): THREE.ShaderMaterial {
  const m = new THREE.ShaderMaterial({
    name: 'flag-boundary',
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      uPattern: { value: pattern },
      uTime: { value: 0 },
      uPatternXf: { value: new THREE.Vector4(...law.patternXf) },
      uGrad: { value: new THREE.Vector4(law.gradint, law.gradpow, law.gradlow, law.gradscl) },
      uScanLaw: { value: new THREE.Vector4(law.gradspow, law.gradsint, law.gradscrl, law.gradst) },
      uDepthLaw: { value: new THREE.Vector4(law.depthContrast, law.depthMultiplier, law.depthi * law.baseColorR, law.patb) },
      // The scene's depth behind (shared with the water and the hill wall).
      uWaterDepth: snapshot.uniforms.uWaterDepth,
      uWaterSnap: snapshot.uniforms.uWaterSnap,
      uWaterCam: snapshot.uniforms.uWaterCam,
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    clipping: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendEquationAlpha: THREE.AddEquation,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  })
  m.customProgramCacheKey = () => FLAG_BOUNDARY_TOKEN
  return drawOnce(m)
}

// ---------------------------------------------------------------------------------------------
// The batch.

/** flagBoundaryWallDims: the cylinder as the hill wall's batch takes it. */
export function flagBoundaryWallDims(): WallDims {
  const d = flagBoundaryDims()
  return { family: 'cylinder', a: d.radius, b: 0, up: d.up, down: d.down }
}

/**
 * FlagBoundaries — the dropped flags' boundaries: one instanced cylinder batch made at load with
 * its program (in `warmDrawn` through `WallBatch`: the warm-up links and draws it), hidden until a
 * flag lies dropped and its pattern has arrived (`prepare`).
 */
export class FlagBoundaries {
  private readonly parent: THREE.Object3D
  private readonly snapshot: WaterSnapshot
  private pattern: THREE.Texture = new THREE.Texture()
  private readonly batch: WallBatch
  private readonly dims = flagBoundaryWallDims()
  private probe: THREE.Mesh | null = null
  private preparing: Promise<void> | null = null
  private readonly q = new THREE.Quaternion()

  constructor(parent: THREE.Object3D, snapshot: WaterSnapshot = sharedWaterSnapshot()) {
    this.parent = parent
    this.snapshot = snapshot
    this.batch = new WallBatch(parent, 'cylinder', flagBoundaryMaterial(FLAG_BOUNDARY_LAW, this.pattern, snapshot), 'flag-boundary')
  }

  get mesh(): THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial> { return this.batch.mesh }

  get ready(): boolean { return this.pattern.image != null }

  /** prepare reads flag-boundary.json, starts pTex's load (counted by `indexReads`) and puts the snapshot probe in the scene. Once; never rejects. */
  prepare(fetchJson: (url: string) => Promise<unknown> = defaultFetchJson): Promise<void> {
    this.preparing ??= this.load(fetchJson)
    return this.preparing
  }

  private async load(fetchJson: (url: string) => Promise<unknown>): Promise<void> {
    if (!this.probe) {
      this.probe = makeWaterProbe(this.snapshot)
      this.probe.name = 'flag-boundary-snapshot-probe'
      this.parent.add(this.probe)
    }
    let entry: { file: string; srgb: boolean } | null = null
    try {
      entry = parseFlagBoundaryIndex(await indexReads.track(fetchJson(flagBoundaryIndexUrl())))
    } catch (err) {
      console.warn('replay 3D: the flag boundary index is unavailable (HUD set not rebuilt yet?)', err)
      return
    }
    if (!entry) {
      console.warn('replay 3D: the flag boundary index lacks pTex; the dropped-flag boundary is not drawn')
      return
    }
    const file = entry.file
    const tex = libraryTexture(`${zoneWallDir()}${file}`, (err) => {
      console.warn('replay 3D: flag boundary texture unavailable', file, err)
    })
    tex.flipY = false
    tex.colorSpace = entry.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
    tex.generateMipmaps = true
    tex.minFilter = THREE.LinearMipmapLinearFilter
    tex.magFilter = THREE.LinearFilter
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping
    this.pattern.dispose()
    this.pattern = tex
    this.batch.mesh.material.uniforms.uPattern.value = tex
  }

  begin(): void { this.batch.begin() }

  /** add: a boundary around a dropped flag whose origin is `at` (three axes), team color `team` (linear). */
  add(at: THREE.Vector3, team: THREE.Color): void {
    this.batch.add(at, this.q, this.dims, [[team.r, team.g, team.b, 1]])
  }

  /** end shows this frame's boundaries at game time `seconds` (the scan scrolls on it). */
  end(seconds: number): void {
    this.batch.mesh.material.uniforms.uTime.value = seconds
    this.batch.end(this.ready)
  }

  dispose(): void {
    this.batch.dispose()
    if (this.probe) {
      this.probe.removeFromParent()
      this.probe.geometry.dispose()
      this.probe = null
    }
    this.pattern.dispose()
  }
}