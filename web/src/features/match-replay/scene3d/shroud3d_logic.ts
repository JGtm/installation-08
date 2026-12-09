// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * shroud3d_logic.ts — THE SHROUD SCREEN'S BUBBLE AT A FRAME: where it stands, how big it is, and
 * the pure math its real shader port (`shroud3d.ts`) and the library material
 * (`shroudMaterial3d.ts`) share.
 *
 * WHERE AND WHEN come from the document, through the 2D placement rule (`model/spawnedObjects`
 * `effectPlacement`): the throw is a carried shroud screen's use (`carriedEquipment[].uses`), the
 * grenade's flight is `carriedEquipment[].tracked[]` (its rest at `land`, `x`, `y`, `z`), and the
 * BUBBLE is the separate object the film creates on impact, `tracked[].effect`: `effect.t0` is
 * its birth, `effect.t1` its deletion, `effect.x/y/z` its position. Without a read bubble the
 * placement stands at the grenade's rest for `SHROUD_DURATION_MS` (7.5 s, read in the film).
 *
 * THE RADIUS is game data: the bubble object the shroud projectile creates (bloc 0x26b5e988,
 * created by proj 0x97115737) has the physics model phmo 0x3cb5abaa (through hlmt 0x3cda97e5),
 * whose collision hull is centered on the object's origin: its vertices sit 1.76 u from the
 * center on each axis (median vertex distance 1.77 u, face planes 1.72 to 1.75 u). The render
 * model mode 0x646070ea is the same radius, a double-walled sphere (section 1.3 of
 * P:\software\infinite-library\docs\research\shroud-screen.md): `shroud3d.ts` builds the same
 * shape procedurally (its two UV sets, section 1.3), since the mesh itself is not carried through
 * the weapons library.
 *
 * THE OPENING AND CLOSING OF THE OBJECT'S SCALE (`SHROUD_OPEN_MS`, `SHROUD_CLOSE_MS`) are still
 * ESTIMATES: the film dates the bubble's birth and deletion only, and the decode's own addendum A
 * (`Object_SetScale`, "expandSize") confirms a scale ramp exists but not its exact duration or
 * curve — onyx's existing estimate is left as it is (addendum A.5: "gets the scale animation
 * structurally right by accident"). What the decode DOES give, and this file now adds, is the
 * material's own `Dissolve` parameter: the shader's hex-cell materialize/dematerialize sweep
 * (section 5.2), driven by `bloc 26b5e988`'s own "shroud_formation" object function (addendum
 * A.2), timed by the bloc's shroud special block scalar (`blk6+0x08 = 0.25`, INFERRED seconds,
 * addendum A.3) — `shroudFormationAt` below, in place of the old guessed radius-only smoothstep.
 */

/** The bubble's radius (u): the collision hull of its physics model (see the header). */
export const SHROUD_BUBBLE_RADIUS_U = 1.76

/** ESTIMATE, unchanged by the shader decode (addendum A.5): the bubble's object scale swells from
 * nothing to its full radius over this time after its birth (ms). */
export const SHROUD_OPEN_MS = 300

/** ESTIMATE, unchanged by the shader decode: the bubble's object scale shrinks to nothing over
 * this time before its deletion (ms). */
export const SHROUD_CLOSE_MS = 300

/**
 * The body's Dissolve ramp (s): `g_shroudVars.shroudFormationVisualTime` = 0.5, the duration
 * `ExpandShroud` hands to `object_set_function_variable(obj, "shroud_formation", ...)`. CONFIRMED,
 * a literal constant of the script chunk, read in a full Havok Script bytecode disassembly
 * (infinite-library 5483000, docs/research/shroud-timing.md). It replaces the bloc's own
 * `blk6+0x08 = 0.25` (addendum A.3), which the script does not use for the ramp.
 */
export const SHROUD_FORMATION_S = 0.5

/** Kept for callers that still read the fallback name: the confirmed ramp, `SHROUD_FORMATION_S`. */
export const SHROUD_FORMATION_FALLBACK_S = SHROUD_FORMATION_S

/**
 * The pause before the body's Dissolve ramp starts (s): `ExpandShroud` sleeps
 * `g_shroudVars.shroudPauseTime` = 0.5 BEFORE its `shroud_formation` call, nothing of the body shown
 * meanwhile (the hex-panel shell, effe 6e724bd2, plays then). CONFIRMED, same disassembly
 * (infinite-library 5483000, shroud-timing.md): fully formed 1.0 s after the bubble's birth.
 */
export const SHROUD_FORMATION_DELAY_S = 0.5

export function ease(u: number): number {
  const x = u < 0 ? 0 : u > 1 ? 1 : u
  return x * x * (3 - 2 * x)
}

/** The bubble at one frame: its radius (u). */
export interface ShroudBubble {
  radius: number
}

/**
 * shroudBubbleAt — the bubble born at frame `t0` and deleted after frame `end`, at `frame`, or
 * null outside [t0, end]. It swells after its birth and shrinks before its end; a window shorter
 * than both never exceeds the radius its middle reaches. (The object's scale ramp, unchanged by
 * the shader decode — see the header.)
 */
export function shroudBubbleAt(t0: number, end: number, frame: number, frameMs: number): ShroudBubble | null {
  if (!(frameMs > 0) || !(end >= t0) || frame < t0 || frame > end) return null
  const sinceMs = (frame - t0) * frameMs
  const leftMs = (end - frame) * frameMs
  const k = Math.min(ease(sinceMs / SHROUD_OPEN_MS), ease(leftMs / SHROUD_CLOSE_MS))
  if (!(k > 0)) return null
  return { radius: SHROUD_BUBBLE_RADIUS_U * k }
}

/**
 * shroudFormationAt — the material's `Dissolve` value (section 3.2 row 9, `Dissolve = 1 -
 * fn_0x49e1caad`): 1 fully dissolved (hex cells closed, hidden), 0 fully formed. Ramps 1 -> 0 over
 * `formationS` seconds, starting `SHROUD_FORMATION_DELAY_S` after birth (see its own comment — a
 * decode-grounded stand-in for the unresolved `shroudPauseTime`, not `t0` itself), and 0 -> 1 over
 * `dissolveS` seconds before deletion (the despawn duration is not resolved by the decode, addendum
 * A.4's "not resolved"; the caller passes the same value for both when it has nothing better, which
 * is what this file's callers do). The closing ramp keeps `t0`/`end` as its own window edges: only
 * the opening ramp's start is offset, since nothing in the decode speaks to an equivalent pause
 * before despawn.
 */
export function shroudFormationAt(t0: number, end: number, frame: number, frameMs: number, formationS: number, dissolveS: number): number {
  if (!(frameMs > 0) || !(end >= t0) || frame < t0 || frame > end) return 1
  const sinceS = Math.max(0, ((frame - t0) * frameMs) / 1000 - SHROUD_FORMATION_DELAY_S)
  const leftS = ((end - frame) * frameMs) / 1000
  const opening = formationS > 0 ? ease(sinceS / formationS) : 1
  const closing = dissolveS > 0 ? ease(leftS / dissolveS) : 1
  return 1 - Math.min(opening, closing)
}

/**
 * poleMask — section 5.6's polar-cap replacement weight: 0 at the equator (UV0.y = 0.5), rising
 * to 1 toward either pole (UV0.y near 0 or 1), where the pinched equirectangular UV0 stack is
 * smoothly replaced by the polar-planar UV1 fade texture. `steepness` and `pow` are the material's
 * `alphaEdgeSteepness` / `alphaEdgePow` (both 4 on the live material).
 */
export function poleMask(uv0y: number, steepness: number, pow: number): number {
  const sat = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x)
  const e = sat(steepness * uv0y) * sat(steepness * (1 - uv0y))
  return 1 - Math.pow(e, pow)
}

/**
 * parallaxUV — section 5.4's tangent-space parallax offset: the base UV shifted by `depth` along
 * the view's tangent-space parallax ratio (pu, pv), away from the viewing angle. Used three times
 * at three depths (midground clouds 0.04, background sparkles 0.075, foreground wisps 0).
 */
export function parallaxUV(u: number, v: number, pu: number, pv: number, depth: number): [number, number] {
  return [u - depth * pu, v - depth * pv]
}

/**
 * sphereTangentFrame — the procedural shroud sphere's analytic tangent-space basis at colatitude
 * `theta` (0 at the north pole) and longitude `phi`: the outward normal, the tangent (d/dphi,
 * increasing UV0.x) and the bitangent (d/dtheta, increasing UV0.y).
 *
 * WHY THIS MATTERS FOR THE DOUBLE-WALLED MESH (the 2026-11-27 live-check fix): the tangent and
 * bitangent are derivatives of POSITION with respect to the UV parametrization — a property of
 * the surface alone, independent of which way any shell's normal happens to point. Both of
 * `buildShroudGeometry`'s shells (outward-normaled, inward-normaled) sit at the SAME position and
 * SAME UV0 at a given (theta, phi), so they must share the IDENTICAL tangent and bitangent; only
 * their normal differs. The shader's bitangent used to be derived per-fragment as
 * `handedness * cross(N, T)` with a fixed handedness of +1 on both shells: since N flips sign
 * between the two shells while T does not, that cross product also flipped sign on the inward
 * shell, handing section 5.1's parallax ratio (`pV = dot(I, B) / dot(I, N)`) a bitangent pointing
 * the wrong way in V on every point of the inner wall. The Mid/BG parallax offset then sampled a
 * V coordinate on the far side of the dissolve/cloud textures' own wrap, and the signed Fresnel's
 * surrounding math compounded it into the near-black base plus blown-out emissive blobs seen
 * live, inside the bubble, in match 8d82db79 (outside was unaffected: the outward shell's
 * handedness was never wrong). Building the bitangent directly from the UV parametrization, once,
 * shared by both shells, removes the handedness bookkeeping (and the bug) entirely.
 */
export function sphereTangentFrame(
  theta: number,
  phi: number,
): { normal: [number, number, number]; tangent: [number, number, number]; bitangent: [number, number, number] } {
  const sinT = Math.sin(theta)
  const cosT = Math.cos(theta)
  const sinP = Math.sin(phi)
  const cosP = Math.cos(phi)
  return {
    normal: [sinT * cosP, cosT, sinT * sinP],
    tangent: [-sinP, 0, cosP],
    bitangent: [cosT * cosP, -sinT, cosT * sinP],
  }
}

/** frac — the fractional part of x, always in [0, 1) (GLSL's `fract`, used by the slide wave). */
export function frac(x: number): number {
  return x - Math.floor(x)
}

/**
 * slideWave — a periodic "slide" function (himap's wave enum 6, a linear sawtooth): the material's
 * animated UV scrolls (section 3.2 rows 0, 1, 2, 6, 7, 8) are all this shape. `min`/`max` is the
 * function's own output range (its "out" column); the scroll wraps by the texture's own repeat, so
 * the sawtooth reset is invisible on screen.
 */
export function slideWave(t: number, freq: number, min: number, max: number): number {
  return min + (max - min) * frac(freq * t)
}

/**
 * wanderWave — an APPROXIMATION of the engine's "wander" (wave enum 10, a smooth random walk):
 * this decode does not reproduce the engine's own noise byte for byte, so a smooth deterministic
 * oscillation stands in, at the material's own frequency and output range (CONFIRMED: section 3.2
 * rows 5, 10, 11). INFERRED: only the waveform's exact shape, not its frequency or range.
 */
export function wanderWave(t: number, freq: number, min: number, max: number): number {
  const s = 0.5 + 0.5 * Math.sin(2 * Math.PI * freq * t + 0.6 * Math.sin(2 * Math.PI * freq * 2.37 * t))
  return min + (max - min) * s
}
