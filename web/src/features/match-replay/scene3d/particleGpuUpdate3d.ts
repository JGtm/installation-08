// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * particleGpuUpdate3d.ts — THE GPU PARTICLE GENERATORS' PER-STEP UPDATE, as a GPU pass.
 *
 * `particleGenerators3d.genUpdate` (and its `genLook`) ported to one fragment program over a
 * particle state texture: each texel one particle slot, ping-ponged between two float render
 * targets of 4 attachments a step (WebGL2 has no compute; transform feedback is not exposed by
 * three.js and would put raw GL state behind the renderer's back, while ping-pong render targets
 * are plain three.js objects the draw's vertex program can read with texelFetch).
 *
 * Spawn stays on the CPU (`genEmit`, the play's rng chain): each new particle's initial state is
 * uploaded once into its slot. Colliding generators (genCollide reads the map's BVH) and local
 * space ones (`localSpaceSimulation`) keep the CPU path entirely.
 *
 * STATE (one texel a slot, RGBA32F):
 *   in   uPosAge  pos.xyz (game axes, the play's frame), age (0..1 of its life; > 1 dead)
 *        uVelRot  vel.xyz, rot
 *        uLookA, uLookB  the last look (passed through for the slots this pass does not step)
 *        uSpawn   spawn.xyz, inv (1 / life)                     (written once, at birth)
 *        uStatic  rate, rand, size, play id (-1 a free slot)    (at birth, and -1 at death)
 *        uBirthPos, uBirthVel  pos.xyz and the birth step; vel.xyz and rot (at birth)
 *   A pass steps the slots of one play (uPlay) over uStepCount steps (uStepData: dt, the system age
 *   input); a slot starts from its birth texels on its birth step (uStep0 + i).
 *   out  o0 pos/age, o1 vel/rot, o2 look A (color rg packed 8+8 bits, color ba packed, frame,
 *        alphaFrame), o3 look B (sx, sy, intensity, 0).
 *
 * The generator's data (function records and the color table) goes in one RGBA32F data texture
 * (`packGenerator`): function i at texels 4i..4i+3, color j at colorBase + j; its eleven update
 * and look properties in the uniform array uProp (two vec4 each, `GPU_PROP`).
 *
 * `gpuUpdateTwin` is the pass's logic in JavaScript over the same packed data and the same float32
 * state, line for line: the equivalence test runs it against the CPU genUpdate.
 *
 * KNOWN float32 DIVERGENCE: periodic wave kind 8 (frac(exp2(f) x 10000)) is a hash of f; in float32
 * it gives other values than in float64 for the same f. The twin evaluates it in float64, as the
 * CPU does, so it does not show this; a generator using kind 8 in a per-particle property differs.
 */
import { simplexGradient, type GeneratorParticles, type GeneratorProperty } from './particleGenerators3d'

/** The property slots of uProp (two vec4 each). */
export const GPU_PROP = {
  overall2: 0, overall: 1, scaleY: 2, scaleX: 3, noise: 4, gravity: 5,
  color: 6, alpha: 7, frame: 8, intensity: 9, alphaFrame: 10,
  emissionRadius: 11, emissionVelocity: 12, initialRotation: 13,
} as const
export const GPU_PROP_COUNT = 14

/** m/s² 9.81 over 3.048 m a game unit (particleGenerators3d GEN_GRAVITY). */
const GPU_GRAVITY = 3.217

/** A generator's data as the pass reads it. */
export interface PackedGenerator {
  /** RGBA texels: function records (4 each), then the color table (1 each). */
  data: Float32Array
  texels: number
  fnCount: number
  colorBase: number
  colorCount: number
  /** uProp: per slot (kind 0 none, 1 constant, 2 function; constant; input; function), (blend; blendInput; combine; combineInput). */
  props: Float32Array
  /** uColor: (kind 0 none, 1 constant, 2 table; from; to; 0). */
  color: Float32Array
  /** uForces: (noiseFieldRadius, noiseFieldSeed, noiseFieldScale, maxParticleVelocityMagnitude). */
  forces: Float32Array
  /** uFlags: (simulateGravity, simulateAirResistance, simulateGlobalWind, globalVelocityScale). */
  flags: Float32Array
  /** uAir: (airResistance, globalWindFriction, 0, 0). */
  air: Float32Array
}

const flt = (pg: GeneratorParticles, k: string, i = 0) => pg.floats?.[k]?.[i] ?? 0
const ints = (pg: GeneratorParticles, k: string) => pg.ints?.[k] ?? 0

/** gpuEligible: whether generator pg can run on the GPU update (no collision, world-space simulation). */
export function gpuEligible(pg: GeneratorParticles): boolean {
  return !ints(pg, 'enablePhysicsCollision') && !ints(pg, 'localSpaceSimulation')
}

/**
 * usesWave8: whether any of pg's function records is a periodic wave of kind 8 (frac(exp2(f) x
 * 1e4), a hash float32 does not reproduce). Read from the generator's own records at load, so
 * every shipped generator that has one is found.
 */
export function usesWave8(pg: GeneratorParticles): boolean {
  return (pg.functions ?? []).some((r) => r.type === 3 && ((r.coefs?.[0] ?? 0) | 0) === 8)
}

/**
 * gpuChoice: whether generator pg's plays run on the GPU path (particleGpuPools3d): eligible (no
 * collision, world-space simulation), billboards not in local space (the draw turns velocities by
 * no emitter), and no wave of kind 8. Everything else keeps the CPU path.
 */
export function gpuChoice(pg: GeneratorParticles): boolean {
  return gpuEligible(pg) && !ints(pg, 'billboardInLocalSpace') && !usesWave8(pg)
}

/** How many generators took each path (window.__it3dGenGpu, the lead's live check); full: GPU particles not drawn (a slot texture at GPU_ROWS_MAX). */
export const genGpuCount = { gpu: 0, cpu: 0, full: 0 }

function packProp(out: Float32Array, slot: number, p: GeneratorProperty | undefined): void {
  const o = slot * 8
  if (!p) return
  if (p.constant !== undefined) {
    out[o] = 1
    out[o + 1] = p.constant
    return
  }
  out[o] = 2
  out[o + 2] = p.input ?? 0
  out[o + 3] = p.function ?? 0
  out[o + 4] = p.blend ?? 0
  out[o + 5] = p.blendInput ?? 0
  out[o + 6] = p.combine ?? 0
  out[o + 7] = p.combineInput ?? 0
}

/** packGenerator lays generator pg's data out for the pass (once at load). */
export function packGenerator(pg: GeneratorParticles): PackedGenerator {
  const fns = pg.functions ?? []
  const colors = pg.colors ?? []
  const colorBase = fns.length * 4
  const texels = Math.max(1, colorBase + colors.length)
  const data = new Float32Array(texels * 4)
  fns.forEach((r, i) => {
    const o = i * 16
    data.set([r.type, r.domainMax, r.rangeMin, r.rangeMax, r.flags, r.exclusionMin, r.exclusionMax, 0], o)
    for (let k = 0; k < 8; k++) data[o + 8 + k] = r.coefs?.[k] ?? 0
  })
  colors.forEach((c, j) => data.set([c[0], c[1], c[2], 0], (colorBase + j) * 4))
  const props = new Float32Array(GPU_PROP_COUNT * 8)
  const pr = pg.properties ?? {}
  packProp(props, GPU_PROP.overall2, pr.overallInstanceScale2)
  packProp(props, GPU_PROP.overall, pr.overallInstanceScale)
  packProp(props, GPU_PROP.scaleY, pr.instanceScaleY)
  packProp(props, GPU_PROP.scaleX, pr.instanceScaleX)
  packProp(props, GPU_PROP.noise, pr.noiseStrengthMultiplier)
  packProp(props, GPU_PROP.gravity, pr.gravityMultiplier)
  packProp(props, GPU_PROP.color, pg.color)
  packProp(props, GPU_PROP.alpha, pr.alphaProperty)
  packProp(props, GPU_PROP.frame, pr.baseMapFrameIndexProperty)
  packProp(props, GPU_PROP.intensity, pr.particleIntensity)
  packProp(props, GPU_PROP.alphaFrame, pr.alphaMapFrameIndexInput)
  packProp(props, GPU_PROP.emissionRadius, pr.emissionRadius)
  packProp(props, GPU_PROP.emissionVelocity, pr.emissionVelocityScaleProperty)
  packProp(props, GPU_PROP.initialRotation, pr.initialParticleRotation)
  const cp = pg.color
  const color = new Float32Array([cp ? (cp.constant !== undefined ? 1 : 2) : 0, cp?.from ?? 0, cp?.to ?? 0, 0])
  return {
    data, texels, fnCount: fns.length, colorBase, colorCount: colors.length, props, color,
    forces: new Float32Array([flt(pg, 'noiseFieldRadius'), ints(pg, 'noiseFieldSeed') | 0, flt(pg, 'noiseFieldScale'), flt(pg, 'maxParticleVelocityMagnitude')]),
    flags: new Float32Array([ints(pg, 'simulateGravity') ? 1 : 0, ints(pg, 'simulateAirResistance') ? 1 : 0, ints(pg, 'simulateGlobalWind') ? 1 : 0, flt(pg, 'globalVelocityScale')]),
    air: new Float32Array([flt(pg, 'airResistance'), flt(pg, 'globalWindFriction'), 0, 0]),
  }
}

/** One step's uniforms shared by every particle (genUpdate's per-call values). */
export interface GpuStep {
  dt: number
  /** Input 0: the play's age x its age scale, after this step's increment. */
  ageIn: number
  /** Input 1: the seed as a unit. */
  seedUnit: number
  scale3: number
  scale4: number
  /** Input 6: the play's camera input. */
  cam: number
  /** The emitter in the play's frame (the noise field's radius is measured from it). */
  origin: [number, number, number]
  /** The play's id: only slots whose static w equals it are stepped. */
  play: number
  /** This pass's step number: a slot whose birth w equals it starts from its birth texels. */
  step: number
}

/** The state textures' contents for `n` slots (Float32Array, 4 floats a slot each). */
export interface GpuState {
  posAge: Float32Array
  velRot: Float32Array
  spawn: Float32Array
  stat: Float32Array
  lookA: Float32Array
  lookB: Float32Array
  /** Birth texels: initial pos.xyz and the step it was born on; initial vel.xyz and rot. */
  birthPos: Float32Array
  birthVel: Float32Array
}

export function newGpuState(n: number): GpuState {
  const f = () => new Float32Array(n * 4)
  return { posAge: f(), velRot: f(), spawn: f(), stat: f(), lookA: f(), lookB: f(), birthPos: f().fill(-1), birthVel: f() }
}

const sat = (v: number) => Math.min(1, Math.max(0, v))
const fract = (v: number) => v - Math.floor(v)

// --- the twin: the GLSL below, line for line ------------------------------------------------

function twinWave(kind: number, f: number): number {
  const c = Math.cos, s = Math.sin
  switch (kind) {
    case 0: return 1
    case 1: return 0
    case 2: case 3: return (c(f * 6.2831855) + 1) * 0.5
    case 4: case 5: return f < 0.5 ? f * 2 : 2 - f * 2
    case 6: case 7: return f
    case 8: return fract(Math.pow(2, f) * 1e4)
    case 9: return (c(f * 25.132742) * c(f * 0.8975979) + s(f * 3.1415927) * c(f * 1.5707964) + c(f * 43.98229) * s(f * 1.5707964)) * 0.5 + 1
    case 10: return ((c(f * 43.98229) * s(f * 1.5707964) + c(f * 25.132742) * c(f * 0.8975979)) * 0.5 + s(f * 3.1415927) * c(f * 6.2831855)) * 0.5 + 1
    default: return f
  }
}

function twinShape(kind: number, x: number): number {
  switch (kind) {
    case 0: return x
    case 1: return Math.sqrt(x)
    case 2: return Math.sqrt(Math.sqrt(x))
    case 3: return x * x
    case 4: return x * x * x * x
    case 5: return Math.cos((x + 1) * 2 * Math.PI)
    case 6: return 1
    default: return 0
  }
}

const rec = (g: PackedGenerator, r: number, k: number) => g.data[r * 16 + k]

function twinFnUnit(g: PackedGenerator, first: number, input: number): number {
  if (first < 0 || first >= g.fnCount) return 0
  const x = sat(input)
  let seg = 0
  for (let k = 0; k < 4; k++) {
    const r = first + k
    if (r < g.fnCount && x <= rec(g, r, 1)) { seg = k; break }
  }
  const r = first + seg < g.fnCount ? first + seg : first
  const c = (k: number) => rec(g, r, 8 + k)
  let v: number
  switch (rec(g, r, 0)) {
    case 0: v = x; break
    case 1: v = c(0); break
    case 2: v = c(4) + (c(5) - c(4)) * twinShape(Math.trunc(c(0)), x); break
    case 3: v = c(6) + (c(7) - c(6)) * twinWave(Math.trunc(c(0)), fract(c(4) * x + c(5))); break
    case 4: v = c(0) * x + c(1); break
    case 9: v = c(0) + (c(1) - c(0)) * Math.pow(x, c(2)); break
    default: v = ((c(0) * x + c(1)) * x + c(2)) * x + c(3)
  }
  const flags = rec(g, first, 4)
  if (fract(flags / 16) >= 0.5 && v > rec(g, first, 5)) v = v + rec(g, first, 6) - rec(g, first, 5)
  if (fract(flags / 8) >= 0.5) v = sat(v)
  return v
}

const inp = (inputs: ArrayLike<number>, i: number) => (i >= 0 && i < 8 ? inputs[i] || 0 : 0)

function twinProp(g: PackedGenerator, slot: number, inputs: ArrayLike<number>): number {
  const o = slot * 8, P = g.props
  if (P[o] === 0) return 0
  if (P[o] === 1) return P[o + 1]
  const fn = P[o + 3]
  if (fn < 0 || fn >= g.fnCount) return 0
  const x = inp(inputs, P[o + 2])
  let u = twinFnUnit(g, fn, x)
  if (P[o + 4] !== 0) u += (twinFnUnit(g, P[o + 4], x) - u) * inp(inputs, P[o + 5])
  let v = rec(g, fn, 2) + (rec(g, fn, 3) - rec(g, fn, 2)) * u
  if (P[o + 6] === 1) v += inp(inputs, P[o + 7])
  else if (P[o + 6] === 2) v *= inp(inputs, P[o + 7])
  return v
}

function twinColorEntry(g: PackedGenerator, j: number, a: number): number {
  if (j < 0 || j >= g.colorCount) return 1
  return g.data[(g.colorBase + j) * 4 + a]
}

/** The 8-bit channel the look packs (L14043: x 255 truncated, read x 1/255). */
const q8 = (v: number) => Math.floor(sat(v) * 255)

/**
 * gpuUpdateTwin is the update pass over slots 0..n-1 of `s` (in place, the state rounded to
 * float32 as the render targets hold it): genUpdate's age, rotation, scales, noise, gravity, air,
 * wind and move, then genLook, for a world-space, non-colliding generator.
 */
export function gpuUpdateTwin(g: PackedGenerator, s: GpuState, n: number, step: GpuStep): void {
  const { dt } = step
  const uin = new Float64Array(8)
  const [radius, seed, scale, maxVel] = g.forces
  const [grav, air, wind, gvs] = g.flags
  const [airRes, windFriction] = g.air
  for (let i = 0; i < n; i++) {
    const o = i * 4
    if (s.stat[o + 3] !== step.play) continue
    if (s.birthPos[o + 3] === step.step) {
      s.posAge.set([s.birthPos[o], s.birthPos[o + 1], s.birthPos[o + 2], 0], o)
      s.velRot.set(s.birthVel.subarray(o, o + 4), o)
    }
    let age = s.posAge[o + 3]
    if (!(age <= 1)) continue
    age += dt * s.spawn[o + 3]
    s.posAge[o + 3] = age
    if (!(age <= 1)) continue
    let px = s.posAge[o], py = s.posAge[o + 1], pz = s.posAge[o + 2]
    let vx = s.velRot[o], vy = s.velRot[o + 1], vz = s.velRot[o + 2]
    const speed = Math.hypot(vx, vy, vz)
    uin[0] = step.ageIn; uin[1] = step.seedUnit; uin[2] = age; uin[3] = s.stat[o + 1]
    uin[4] = step.scale3; uin[5] = step.scale4; uin[6] = step.cam; uin[7] = sat(maxVel * speed)
    s.velRot[o + 3] += s.stat[o] * dt
    const overall = twinProp(g, GPU_PROP.overall2, uin) * twinProp(g, GPU_PROP.overall, uin)
    const sy = twinProp(g, GPU_PROP.scaleY, uin) * overall
    const sx = twinProp(g, GPU_PROP.scaleX, uin) * overall
    if (radius > 0 && g.props[GPU_PROP.noise * 8] !== 0 &&
      Math.hypot(px - step.origin[0], py - step.origin[1], pz - step.origin[2]) <= radius) {
      const gr = simplexGradient((px - s.spawn[o] + seed) * scale, (py - s.spawn[o + 1] + seed) * scale, (pz - s.spawn[o + 2] + seed) * scale)
      const k = 0.5 * dt * 42 * twinProp(g, GPU_PROP.noise, uin)
      vx += gr.x * k; vy += gr.y * k; vz += gr.z * k
    }
    if (grav) vz += twinProp(g, GPU_PROP.gravity, uin) * -0.5 * GPU_GRAVITY * dt
    if (air) {
      const l = Math.hypot(vx, vy, vz)
      const d = Math.min(Math.max(l * l * dt * 0.5 * airRes, 0), l)
      if (l > 0) { const m = 1 - d / l; vx *= m; vy *= m; vz *= m }
    }
    if (wind) { const m = 1 - sat(windFriction * dt); vx *= m; vy *= m; vz *= m }
    const dtGvs = dt * gvs
    px += vx * dtGvs; py += vy * dtGvs; pz += vz * dtGvs
    s.posAge[o] = px; s.posAge[o + 1] = py; s.posAge[o + 2] = pz
    s.velRot[o] = vx; s.velRot[o + 1] = vy; s.velRot[o + 2] = vz
    // The look (genLook, genColor).
    let r = 1, gg = 1, b = 1
    const ck = g.color[0], from = g.color[1], to = g.color[2]
    if (ck === 1) {
      r = twinColorEntry(g, from, 0); gg = twinColorEntry(g, from, 1); b = twinColorEntry(g, from, 2)
    } else if (ck === 2) {
      const cs = twinProp(g, GPU_PROP.color, uin)
      const nn = (to - from) * 0.99999
      const ci = Math.floor(nn * sat(cs))
      const f = nn * cs - ci
      const ch = (a: number) => twinColorEntry(g, from + ci, a) + (twinColorEntry(g, from + ci + 1, a) - twinColorEntry(g, from + ci, a)) * f
      r = ch(0); gg = ch(1); b = ch(2)
    }
    const a = twinProp(g, GPU_PROP.alpha, uin)
    s.lookA[o] = q8(r) * 256 + q8(gg)
    s.lookA[o + 1] = q8(b) * 256 + q8(a)
    s.lookA[o + 2] = twinProp(g, GPU_PROP.frame, uin)
    s.lookA[o + 3] = twinProp(g, GPU_PROP.alphaFrame, uin)
    s.lookB[o] = sx
    s.lookB[o + 1] = sy
    s.lookB[o + 2] = twinProp(g, GPU_PROP.intensity, uin)
    s.lookB[o + 3] = 0
  }
}

/** unpackColor: the look's packed 8+8 bit pair as two channels in 0..1 (the draw's vertex program). */
export function unpackColor(v: number): [number, number] {
  const hi = Math.floor(v / 256)
  return [hi / 255, (v - hi * 256) / 255]
}

// --- the pass --------------------------------------------------------------------------------

/** The update pass's vertex program: a full-screen triangle over the state texture. */
export const GPU_UPDATE_VERTEX = /* glsl */ `
precision highp float;
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`

/** The update pass (GLSL3, RawShaderMaterial): `gpuUpdateTwin` line for line. */
export const GPU_UPDATE_FRAGMENT = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uPosAge;
uniform sampler2D uVelRot;
uniform sampler2D uSpawn;
uniform sampler2D uStatic;
uniform sampler2D uLookA;
uniform sampler2D uLookB;
uniform sampler2D uBirthPos;
uniform sampler2D uBirthVel;
uniform float uPlay;
uniform float uStep0;
uniform int uStepCount;
uniform sampler2D uStepData;
uniform sampler2D uGen;
uniform int uFnCount;
uniform int uColorBase;
uniform int uColorCount;
uniform vec4 uProp[${GPU_PROP_COUNT * 2}];
uniform vec4 uColor;
uniform vec4 uForces;
uniform vec4 uFlags;
uniform vec4 uAir;
uniform vec4 uIn; // unused, seedUnit, scale3, scale4
uniform float uCam;
uniform vec3 uOrigin;
layout(location = 0) out vec4 oPosAge;
layout(location = 1) out vec4 oVelRot;
layout(location = 2) out vec4 oLookA;
layout(location = 3) out vec4 oLookB;
float inp[8];
float sat1(float v) { return clamp(v, 0.0, 1.0); }
vec4 rec(int r, int k) { return texelFetch(uGen, ivec2(r * 4 + k, 0), 0); }
float wave(int kind, float f) {
  if (kind == 0) return 1.0;
  if (kind == 1) return 0.0;
  if (kind == 2 || kind == 3) return (cos(f * 6.2831855) + 1.0) * 0.5;
  if (kind == 4 || kind == 5) return f < 0.5 ? f * 2.0 : 2.0 - f * 2.0;
  if (kind == 8) return fract(exp2(f) * 1e4);
  if (kind == 9) return (cos(f * 25.132742) * cos(f * 0.8975979) + sin(f * 3.1415927) * cos(f * 1.5707964) + cos(f * 43.98229) * sin(f * 1.5707964)) * 0.5 + 1.0;
  if (kind == 10) return ((cos(f * 43.98229) * sin(f * 1.5707964) + cos(f * 25.132742) * cos(f * 0.8975979)) * 0.5 + sin(f * 3.1415927) * cos(f * 6.2831855)) * 0.5 + 1.0;
  return f;
}
float shapeOf(int kind, float x) {
  if (kind == 0) return x;
  if (kind == 1) return sqrt(x);
  if (kind == 2) return sqrt(sqrt(x));
  if (kind == 3) return x * x;
  if (kind == 4) return x * x * x * x;
  if (kind == 5) return cos((x + 1.0) * 6.283185307179586);
  if (kind == 6) return 1.0;
  return 0.0;
}
float fnUnit(int first, float xin) {
  if (first < 0 || first >= uFnCount) return 0.0;
  float x = sat1(xin);
  int seg = 0;
  for (int k = 0; k < 4; k++) {
    int r = first + k;
    if (r < uFnCount && x <= rec(r, 0).y) { seg = k; break; }
  }
  int r = first + seg < uFnCount ? first + seg : first;
  vec4 h = rec(r, 0);
  vec4 c0 = rec(r, 2);
  vec4 c1 = rec(r, 3);
  int type = int(h.x);
  float v;
  if (type == 0) v = x;
  else if (type == 1) v = c0.x;
  else if (type == 2) v = c1.x + (c1.y - c1.x) * shapeOf(int(c0.x), x);
  else if (type == 3) v = c1.z + (c1.w - c1.z) * wave(int(c0.x), fract(c1.x * x + c1.y));
  else if (type == 4) v = c0.x * x + c0.y;
  else if (type == 9) v = c0.x + (c0.y - c0.x) * pow(x, c0.z);
  else v = ((c0.x * x + c0.y) * x + c0.z) * x + c0.w;
  vec4 fl = rec(first, 1);
  if (fract(fl.x / 16.0) >= 0.5 && v > fl.y) v = v + fl.z - fl.y;
  if (fract(fl.x / 8.0) >= 0.5) v = sat1(v);
  return v;
}
float inAt(float i) {
  int k = int(i);
  if (k < 0 || k >= 8) return 0.0;
  float v = inp[k];
  return v != v ? 0.0 : v;
}
float prop(int slot) {
  vec4 a = uProp[slot * 2];
  vec4 b = uProp[slot * 2 + 1];
  if (a.x == 0.0) return 0.0;
  if (a.x == 1.0) return a.y;
  int fn = int(a.w);
  if (fn < 0 || fn >= uFnCount) return 0.0;
  float x = inAt(a.z);
  float u = fnUnit(fn, x);
  if (b.x != 0.0) u += (fnUnit(int(b.x), x) - u) * inAt(b.y);
  vec4 h = rec(fn, 0);
  float v = h.z + (h.w - h.z) * u;
  if (b.z == 1.0) v += inAt(b.w);
  else if (b.z == 2.0) v *= inAt(b.w);
  return v;
}
vec3 colorAt(int j) {
  if (j < 0 || j >= uColorCount) return vec3(1.0);
  return texelFetch(uGen, ivec2(uColorBase + j, 0), 0).rgb;
}
float q8(float v) { return floor(sat1(v) * 255.0); }
// The simplex gradient (particleGenerators3d simplexGradient, the Ashima/Gustavson snoise).
float mod289(float x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
float permute(float x) { return mod289((x * 34.0 + 1.0) * x); }
vec3 simplexGradient(vec3 v) {
  const float F = 1.0 / 3.0, G = 1.0 / 6.0;
  float s = (v.x + v.y + v.z) * F;
  vec3 i = floor(v + s);
  float t = (i.x + i.y + i.z) * G;
  vec3 x0 = v - i + t;
  vec3 g = vec3(x0.x >= x0.y ? 1.0 : 0.0, x0.y >= x0.z ? 1.0 : 0.0, x0.z >= x0.x ? 1.0 : 0.0);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g, l.zxy);
  vec3 i2 = max(g, l.zxy);
  vec3 N[4];
  N[0] = x0;
  N[1] = x0 - i1 + G;
  N[2] = x0 - i2 + F;
  N[3] = x0 - 0.5;
  i = vec3(mod289(i.x), mod289(i.y), mod289(i.z));
  vec4 ox = vec4(0.0, i1.x, i2.x, 1.0), oy = vec4(0.0, i1.y, i2.y, 1.0), oz = vec4(0.0, i1.z, i2.z, 1.0);
  const float nsx = 2.0 / 7.0, nsy = 0.5 / 7.0 - 1.0, nsz = 1.0 / 7.0;
  vec3 r = vec3(0.0);
  for (int k = 0; k < 4; k++) {
    float p = permute(permute(permute(i.z + oz[k]) + i.y + oy[k]) + i.x + ox[k]);
    float j = p - 49.0 * floor(p * nsz * nsz);
    float xq = floor(j * nsz);
    float yq = floor(j - 7.0 * xq);
    float x = xq * nsx + nsy;
    float y = yq * nsx + nsy;
    float h = 1.0 - abs(x) - abs(y);
    float sh = h <= 0.0 ? -1.0 : 0.0;
    float ax = x + (floor(x) * 2.0 + 1.0) * sh;
    float ay = y + (floor(y) * 2.0 + 1.0) * sh;
    float norm = 1.79284291400159 - 0.85373472095314 * (ax * ax + ay * ay + h * h);
    vec3 gr = vec3(ax, ay, h) * norm;
    float m = max(0.6 - dot(N[k], N[k]), 0.0);
    if (m == 0.0) continue;
    float m2 = m * m, m3 = m2 * m, m4 = m2 * m2;
    float pdotx = dot(gr, N[k]);
    r += -8.0 * m3 * pdotx * N[k] + m4 * gr;
  }
  return r;
}
// One step of one particle (genUpdate's loop body; the look, genLook, only on a pass's last step:
// the earlier steps' looks are overwritten unread).
void stepOne(float dt, float ageIn, bool last, vec4 sp, vec4 st, inout vec4 pa, inout vec4 vr, inout vec4 la, inout vec4 lb) {
  float age = pa.w + dt * sp.w;
  pa.w = age;
  if (!(age <= 1.0)) return;
  vec3 pos = pa.xyz;
  vec3 vel = vr.xyz;
  float speed = length(vel);
  inp[0] = ageIn; inp[1] = uIn.y; inp[2] = age; inp[3] = st.y;
  inp[4] = uIn.z; inp[5] = uIn.w; inp[6] = uCam; inp[7] = sat1(uForces.w * speed);
  float rot = vr.w + st.x * dt;
  if (uForces.x > 0.0 && uProp[${GPU_PROP.noise * 2}].x != 0.0 && length(pos - uOrigin) <= uForces.x) {
    vec3 gr = simplexGradient((pos - sp.xyz + uForces.y) * uForces.z);
    vel += gr * (0.5 * dt * 42.0 * prop(${GPU_PROP.noise}));
  }
  if (uFlags.x > 0.5) vel.z += prop(${GPU_PROP.gravity}) * -0.5 * ${GPU_GRAVITY.toFixed(3)} * dt;
  if (uFlags.y > 0.5) {
    float l = length(vel);
    float d = min(max(l * l * dt * 0.5 * uAir.x, 0.0), l);
    if (l > 0.0) vel *= 1.0 - d / l;
  }
  if (uFlags.z > 0.5) vel *= 1.0 - sat1(uAir.y * dt);
  pos += vel * (dt * uFlags.w);
  pa = vec4(pos, age);
  vr = vec4(vel, rot);
  if (!last) return;
  float overall = prop(${GPU_PROP.overall2}) * prop(${GPU_PROP.overall});
  float sy = prop(${GPU_PROP.scaleY}) * overall;
  float sx = prop(${GPU_PROP.scaleX}) * overall;
  vec3 c = vec3(1.0);
  int from = int(uColor.y);
  if (uColor.x == 1.0) c = colorAt(from);
  else if (uColor.x == 2.0) {
    float cs = prop(${GPU_PROP.color});
    float nn = (uColor.z - uColor.y) * 0.99999;
    float ci = floor(nn * sat1(cs));
    float f = nn * cs - ci;
    vec3 ca = colorAt(from + int(ci));
    vec3 cb = colorAt(from + int(ci) + 1);
    c = ca + (cb - ca) * f;
  }
  float a = prop(${GPU_PROP.alpha});
  la = vec4(q8(c.r) * 256.0 + q8(c.g), q8(c.b) * 256.0 + q8(a), prop(${GPU_PROP.frame}), prop(${GPU_PROP.alphaFrame}));
  lb = vec4(sx, sy, prop(${GPU_PROP.intensity}), 0.0);
}
void main() {
  ivec2 ij = ivec2(gl_FragCoord.xy);
  vec4 pa = texelFetch(uPosAge, ij, 0);
  vec4 vr = texelFetch(uVelRot, ij, 0);
  vec4 la = texelFetch(uLookA, ij, 0);
  vec4 lb = texelFetch(uLookB, ij, 0);
  vec4 st = texelFetch(uStatic, ij, 0);
  // Every texel is written (the targets ping-pong): another play's slot or a free one passes through.
  if (st.w == uPlay) {
    vec4 sp = texelFetch(uSpawn, ij, 0);
    vec4 bp = texelFetch(uBirthPos, ij, 0);
    vec4 bv = texelFetch(uBirthVel, ij, 0);
    // This advance's steps (uStepData: dt, the system age input), the play's steps uStep0.. in order.
    // The bound is a uniform, so the compiler does not unroll the loop.
    for (int i = 0; i < uStepCount; i++) {
      vec4 sd = texelFetch(uStepData, ivec2(i, 0), 0);
      // Born on this step (the CPU's emission wrote its birth texels): its initial state, age 0.
      if (bp.w == uStep0 + float(i)) { pa = vec4(bp.xyz, 0.0); vr = bv; }
      if (!(pa.w <= 1.0)) continue;
      stepOne(sd.x, sd.y, i == uStepCount - 1, sp, st, pa, vr, la, lb);
    }
  }
  oPosAge = pa; oVelRot = vr; oLookA = la; oLookB = lb;
}`