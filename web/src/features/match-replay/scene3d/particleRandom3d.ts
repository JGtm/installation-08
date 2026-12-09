// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * particleRandom3d.ts — A GENERATOR PARTICLE'S RANDOM DRAWS, in one place (JS and its GLSL twin).
 *
 * Draw j of particle `index` of a play seeded `playSeed` is `unitHash(seedOf(playSeed, index, j))`
 * (docs/design/particles-gpu-lifecycle.md 1.1 invariant 2): a pure function, so the GPU computes a
 * particle's spawn from its index with no value crossing from JS. seedOf is FNV-1a over the keys and
 * unitHash the integer mix of weaponIdleEffects3dModel.ts (the level effects' draws).
 *
 * STAND-IN: this is the design's hash, not the game's scheme. Step 0 (branch perf/gpu-step0) moves the
 * CPU generators' draws to the final scheme; it replaces the two bodies below (and keeps the twin in
 * step), and every user of genDraw follows.
 *
 * Step 0 CONFIRMED the game's scheme: one sequential LCG chain per generator (x' = ((x x 279470273)
 * mod 2^32) mod 4294967291), one draw per step plus D per particle in a fixed order, no jump-ahead.
 * Its `drawAt(seed, chainPosition(stepOfBirth, indexInStep, j, D))` walks the chain, so on the GPU
 * only a newborn may pay for it: the pass must store a particle's spawn constants (spawn pos, inv,
 * rate, rand, size) at birth instead of recomputing them per step as genGpuStep3d does today with
 * this cheap hash (docs/TODO.md, Frame rate and load). Done on perf/gpu-step1: the pass writes them
 * once at birth (spawn A/B attachments). When the chain lands, the GPU's chain position is computed
 * on step 0's exported dispatch grid (GEN_DISPATCH: floor(age / GEN_DISPATCH)), never a literal here.
 *
 * Float32 note: the GLSL returns float(h) * 2^-32, which rounds h to 24 bits (an absolute difference
 * below 2^-24 against the JS value). Every user is held to 2e-4 against the CPU, far above it.
 */

/** The draw roles of a generator particle's spawn (fixed j per role, so a role never shifts another). */
export const GEN_DRAW = {
  rand: 0, rateSize: 1, life: 2, shape0: 3, shape1: 4, shape2: 5, velX: 6, velY: 7, velZ: 8,
} as const

/** genDraw: draw j of particle `index` of a play seeded `playSeed`, in [0, 1). */
export function genDraw(playSeed: number, index: number, j: number): number {
  let h = Math.imul(0x811c9dc5 ^ (playSeed | 0), 0x01000193)
  h = Math.imul(h ^ (index | 0), 0x01000193)
  h = Math.imul(h ^ (j | 0), 0x01000193)
  h = Math.imul(h | 0, 0x9e3779b1) ^ 0x85ebca6b
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  h ^= h >>> 15
  return (h >>> 0) / 4294967296
}

/** The GLSL twin of genDraw (uint arithmetic wraps mod 2^32, as Math.imul does). */
export const GEN_DRAW_GLSL = /* glsl */ `
float genDraw(uint playSeed, uint index, uint j) {
  uint h = (2166136261u ^ playSeed) * 16777619u;
  h = (h ^ index) * 16777619u;
  h = (h ^ j) * 16777619u;
  h = (h * 2654435761u) ^ 2246822507u;
  h = (h ^ (h >> 15u)) * 739982445u;
  h = (h ^ (h >> 12u)) * 695872825u;
  h ^= h >> 15u;
  return float(h) * 2.3283064365386963e-10;
}`
