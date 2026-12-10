// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * flagBoundary3d.ts — THE DROPPED CTF FLAG'S BOUNDARY: its size (the flag script's constants) and
 * its pixel law (shader 5be1a3b3, `mat a7e56b0f`), as a CPU reference. NOT YET DRAWN: the
 * material, the texture export and the draw in `objectives3d.ts` `paintFlags` are open
 * (docs/TODO.md, "CTF dropped-flag ring").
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
 */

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
