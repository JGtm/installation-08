// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * The game's glass shader 71ea41c5 (Aquarius's ocean windows, Recharge's hall windows), drawn at
 * its own opacity and color (himap verre_opacite.go, `extras.verre`) instead of the clear glass
 * placeholder.
 *
 * Alpha, CONFIRMED from its forward pixel program 49b7ba22 (%217-%252, the SV_Target0.w write):
 *   t     = saturate((distance to camera - fade start) / (fade end - fade start))
 *   near  = mix(base_opacity, base_far_opacity, smoothstep of t)
 *   fres  = saturate((1 - saturate(dot(toCamera, N))) ^ base_opacity_exponent)
 *   alpha = saturate(near + (1 - near) * fres), blended over what is behind it (blend mode 3).
 * base_color is the lit albedo (F0 = mix(0.04, base_color, metallic), %279-%291).
 *
 * Color, CONFIRMED from program bc1d49b6 (Library docs/research/level-glass.md section 2):
 *   ctrlR = mix(control.r, min(control.r, streaks.r), base_streaks_opacity)
 *   r     = ctrlR * roughness_white + roughness_black;  m = control.g * metallic_white + metallic_black
 *   F     = Fr + (max(1 - r, Fr) - Fr) (1 - N.V)^custom_FPower, Fr the roughness-adjusted F0 (gameF0)
 *   color = cube(R) F + sun/lights specular (the game lobe at custom_FPower)
 *         + (1 - m) base_color (sun diffuse + cube along N (1 - lum F)), no probe irradiance.
 * Three's physical model carries it: metalness and roughness from the control maps, its diffuse
 * already (1 - m) base_color, the indirect terms rewritten to F (GLASS_INDIRECT), the direct lobe
 * the shared game lobe with GAME_FRESNEL_POWER set to custom_FPower. Texture reads per pixel:
 * control, streaks, the probe's reflection and its irradiance lookup (four).
 *
 * TODO (OPEN): the base and condensation normals (RNM) are not drawn; the glass keeps its vertex normal.
 * TODO (OPEN): the reflection is the level probe the surface is given (`Lighting.assignProbes`), not
 * the material's own reflection_map cube; and onyx keeps one prefiltered blur per cube, so the game's
 * lod = max(10 r + mips - 10, hwLOD - 2 + bias) is the probes' existing roughness lookup, not reproduced.
 * TODO (OPEN): the sun diffuse is three's Lambert, not the game's Burley with its (1 - lum Fsun)
 * weight; the per-material sun_shadow constant is not read.
 * TODO (INFERRED): the control maps are read on the level shaders' third uv set (GLASS_UV), and an
 * unbound map reads white; neither is traced for 71ea41c5.
 */
import * as THREE from 'three'
import { drawOnce } from './singlePass3d'

/** The glass's surface (`extras.verre.surface`, himap VerreSurface). */
export interface GameGlassSurface {
  rugBlanc: number
  rugNoir: number
  metalBlanc: number
  metalNoir: number
  fPuissance: number
  stries: number
}

/** A glass material's opacity recipe and color, as the exporter writes `extras.verre`. */
export interface GameGlass {
  proche: number
  loin: number
  fonduDebut: number
  fonduFin: number
  exposant: number
  /** base_color, linear RGB. */
  couleur: [number, number, number]
  /** Roughness, metal and Fresnel; absent from an export without them (then the old r 0.1, m 0, F^5). */
  surface?: GameGlassSurface
}

/** One control map of a glass (`extras.verreCartes`): its glTF texture and transform [sx, sy, ox, oy]. */
export interface GameGlassMap {
  index: number
  transform: [number, number, number, number]
}

/** A glass's bound control maps. */
export type GameGlassMaps = { controle?: GameGlassMap; stries?: GameGlassMap }

/** readGlassMaps validates `extras.verreCartes`. */
export function readGlassMaps(raw: unknown): GameGlassMaps {
  const out: GameGlassMaps = {}
  if (!raw || typeof raw !== 'object') return out
  for (const k of ['controle', 'stries'] as const) {
    const v = (raw as Record<string, unknown>)[k] as Record<string, unknown> | undefined
    const t = v?.transform
    if (v && Number.isInteger(v.index) && Array.isArray(t) && t.length === 4 && t.every((x) => typeof x === 'number' && Number.isFinite(x))) {
      out[k] = { index: v.index as number, transform: [t[0], t[1], t[2], t[3]] }
    }
  }
  return out
}

function readSurface(raw: unknown): GameGlassSurface | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const keys = ['rugBlanc', 'rugNoir', 'metalBlanc', 'metalNoir', 'fPuissance', 'stries'] as const
  if (!keys.every((k) => typeof r[k] === 'number' && Number.isFinite(r[k]))) return undefined
  return { rugBlanc: r.rugBlanc as number, rugNoir: r.rugNoir as number, metalBlanc: r.metalBlanc as number, metalNoir: r.metalNoir as number, fPuissance: r.fPuissance as number, stries: r.stries as number }
}

/** readGameGlass validates `extras.verre`; null when absent or malformed. */
export function readGameGlass(raw: unknown): GameGlass | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const nums = ['proche', 'loin', 'fonduDebut', 'fonduFin', 'exposant'] as const
  if (!nums.every((k) => typeof r[k] === 'number' && Number.isFinite(r[k]))) return null
  const c = r.couleur
  if (!Array.isArray(c) || c.length !== 3 || !c.every((v) => typeof v === 'number' && Number.isFinite(v))) return null
  const g: GameGlass = { proche: r.proche as number, loin: r.loin as number, fonduDebut: r.fonduDebut as number, fonduFin: r.fonduFin as number, exposant: r.exposant as number, couleur: [c[0], c[1], c[2]] }
  const surface = readSurface(r.surface)
  if (surface) g.surface = surface
  return g
}

const sat = (v: number) => Math.min(1, Math.max(0, v))

/**
 * gameGlassAlpha is the game's alpha at `distance` (world units from the camera) and `facing`
 * (dot of the direction to the camera and the normal), the same formula the shader below runs.
 */
export function gameGlassAlpha(g: GameGlass, distance: number, facing: number): number {
  const span = g.fonduFin - g.fonduDebut
  const t = sat(span !== 0 ? (distance - g.fonduDebut) / span : distance >= g.fonduFin ? 1 : 0)
  const near = g.proche + t * t * (3 - 2 * t) * (g.loin - g.proche)
  const fres = sat(Math.pow(1 - sat(facing), g.exposant))
  return sat(near + (1 - near) * fres)
}

const ALPHA_GLSL = /* glsl */ `
{
  float glassSpan = uGlassFade.w - uGlassFade.z;
  float glassDist = length(vViewPosition);
  float glassT = clamp(glassSpan != 0.0 ? (glassDist - uGlassFade.z) / glassSpan : step(uGlassFade.w, glassDist), 0.0, 1.0);
  float glassNear = mix(uGlassFade.x, uGlassFade.y, glassT * glassT * (3.0 - 2.0 * glassT));
  // The game's dot(-V, N) with V its TEXCOORD4, camera to pixel (49b7ba22 reflects it as the incident
  // vector, %292-%299). three's vViewPosition is -mvPosition, pixel to camera: it is already -V.
  // Negating it again made every pixel face away, fres 1, alpha 1: an opaque pane (Aquarius, 2026-12-05).
  float glassFacing = clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0);
  float glassFres = clamp(pow(1.0 - glassFacing, uGlassExponent), 0.0, 1.0);
  diffuseColor.a = clamp(glassNear + (1.0 - glassNear) * glassFres, 0.0, 1.0);
}
#include <opaque_fragment>`

/** The uv attribute the control maps read: the level shaders' third set (himap couches.go jeuUVNiveau), INFERRED. */
export const GLASS_UV = 'uv2'

const VERTEX_HEAD = /* glsl */ `
#ifndef USE_UV2
attribute vec2 uv2;
#endif
varying vec2 vGlassUv;
void main() {`

/**
 * The glass's declarations, placed in front of three's lights_physical_pars_fragment (not at main):
 * the rewritten indirect terms inside that chunk call glassFresnel and read glassMetal, and the
 * baked-light graft puts GAME_LOBE_HEAD (`#ifndef GAME_FRESNEL_POWER`, clusteredLightShader) inside
 * the same chunk, so the glass's #define must come first. At main they were used before declared and
 * the macro was redefined: the program never compiled (W, Aquarius, 2026-12-05).
 */
export const GLASS_DECLS = /* glsl */ `
uniform vec4 uGlassFade;
uniform float uGlassExponent;
uniform vec4 uGlassSurface;
uniform vec2 uGlassFresnel;
uniform sampler2D uGlassControl;
uniform vec4 uGlassControlXf;
uniform sampler2D uGlassStreaks;
uniform vec4 uGlassStreaksXf;
varying vec2 vGlassUv;
#define GAME_FRESNEL_POWER uGlassFresnel.x
float glassMetal = 0.0;
// The roughness-adjusted Fresnel of level-glass.md section 2 at custom_FPower.
vec3 glassFresnel(vec3 f0, float r, float m, float dotNV) {
  float g = 1.0 - r;
  vec3 a = min(f0, vec3(g));
  vec3 fr = mix(mix(a, f0, g), f0, m);
  return fr + (max(vec3(g), fr) - fr) * pow(1.0 - dotNV, GAME_FRESNEL_POWER);
}
`

const ROUGHNESS_GLSL = /* glsl */ `
float roughnessFactor = roughness;
vec4 glassCtrl = texture2D(uGlassControl, vGlassUv * uGlassControlXf.xy + uGlassControlXf.zw);
float glassStreak = texture2D(uGlassStreaks, vGlassUv * uGlassStreaksXf.xy + uGlassStreaksXf.zw).r;
roughnessFactor = mix(glassCtrl.r, min(glassCtrl.r, glassStreak), uGlassFresnel.y) * uGlassSurface.x + uGlassSurface.y;`

const METALNESS_GLSL = /* glsl */ `
float metalnessFactor = glassCtrl.g * uGlassSurface.z + uGlassSurface.w;
glassMetal = metalnessFactor;`

/**
 * The indirect terms of three's RE_IndirectSpecular_Physical, rewritten to the game's: the cube
 * times F, no multiple scattering, the cube along N (three's iblIrradiance) weighted by 1 - lum F.
 * Matched on three's exact statements; GLASS_INDIRECT_OK says whether three still has them.
 */
const GLASS_INDIRECT: [string, string][] = [
  [
    'vec3 diffuse = material.diffuseColor * ( 1.0 - max( max( totalScattering.r, totalScattering.g ), totalScattering.b ) );',
    'vec3 glassF = glassFresnel( material.specularColor, material.roughness, glassMetal, saturate( dot( geometryNormal, geometryViewDir ) ) );\n\tvec3 diffuse = material.diffuseColor * ( 1.0 - dot( glassF, vec3( 0.3086, 0.6094, 0.0820 ) ) );',
  ],
  ['reflectedLight.indirectSpecular += radiance * singleScattering;', 'reflectedLight.indirectSpecular += radiance * glassF;'],
  ['reflectedLight.indirectSpecular += multiScattering * cosineWeightedIrradiance;', ''],
]
const PHYSICAL_CHUNK = THREE.ShaderChunk.lights_physical_pars_fragment ?? ''
export const GLASS_INDIRECT_OK = GLASS_INDIRECT.every(([from]) => PHYSICAL_CHUNK.includes(from))

/** The texture an unbound control map reads (white, INFERRED). */
const WHITE = (() => {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
  t.needsUpdate = true
  return t
})()

/** The per-glass uniforms, kept on the material for `setGlassMap`. */
interface GlassUniforms {
  control: THREE.IUniform<THREE.Texture>
  controlXf: THREE.IUniform<THREE.Vector4>
  streaks: THREE.IUniform<THREE.Texture>
  streaksXf: THREE.IUniform<THREE.Vector4>
}
const GLASS_UNIFORMS = 'gameGlassUniforms'

/** One shared program: every game glass differs by uniforms only. */
function installGlass(m: THREE.MeshStandardMaterial, g: GameGlass): void {
  const fade = new THREE.Vector4(g.proche, g.loin, g.fonduDebut, g.fonduFin)
  const exponent = { value: g.exposant }
  const s = g.surface
  // Without a surface: the placeholder's r 0.1 and m 0 (white 0, black kept) and the shared F^5.
  const surface = new THREE.Vector4(s ? s.rugBlanc : 0, s ? s.rugNoir : 0.1, s ? s.metalBlanc : 0, s ? s.metalNoir : 0)
  const fresnel = new THREE.Vector2(s ? s.fPuissance : 5, s ? s.stries : 0)
  const maps: GlassUniforms = {
    control: { value: WHITE }, controlXf: { value: new THREE.Vector4(1, 1, 0, 0) },
    streaks: { value: WHITE }, streaksXf: { value: new THREE.Vector4(1, 1, 0, 0) },
  }
  m.userData.gameGlass = g
  m.userData[GLASS_UNIFORMS] = maps
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uGlassFade: { value: fade }, uGlassExponent: exponent, uGlassSurface: { value: surface }, uGlassFresnel: { value: fresnel },
      uGlassControl: maps.control, uGlassControlXf: maps.controlXf, uGlassStreaks: maps.streaks, uGlassStreaksXf: maps.streaksXf,
    })
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', VERTEX_HEAD)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvGlassUv = ${GLASS_UV};`)
    let fragment = shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', ROUGHNESS_GLSL)
      .replace('#include <metalnessmap_fragment>', METALNESS_GLSL)
      .replace('#include <opaque_fragment>', ALPHA_GLSL)
      // No probe irradiance: the glass's ambient is its cube along N only (level-glass.md section 2).
      .replace('#include <lights_fragment_end>', '#if defined( RE_IndirectDiffuse )\nirradiance = vec3( 0.0 );\n#endif\n#include <lights_fragment_end>')
    // Expanded here so the rewrite lands; the later grafts (game lobe, probe atlas) find the chunk
    // already expanded and keep working on its text. The declarations go in front of it either way.
    let chunk = '#include <lights_physical_pars_fragment>'
    if (GLASS_INDIRECT_OK) {
      chunk = PHYSICAL_CHUNK
      for (const [from, to] of GLASS_INDIRECT) chunk = chunk.replace(from, to)
    }
    fragment = fragment.replace('#include <lights_physical_pars_fragment>', `${GLASS_DECLS}\n${chunk}`)
    shader.fragmentShader = fragment
  }
  m.customProgramCacheKey = () => 'it3d-game-glass2'
}

/** gameGlassMaterial: the game's glass, lit by its own surface and blended at its own alpha. */
export function gameGlassMaterial(g: GameGlass): THREE.MeshStandardMaterial {
  const m = drawOnce(new THREE.MeshStandardMaterial({
    // One face, as the game: shader 71ea41c5's is_two_sided_shader (shdv +0x10 bit 27) is unset and
    // the material flags (+0x6a/+0x6b) are 0 (libtool tag, CONFIRMED). Drawn double-sided, a closed
    // glass slab (Aquarius 04 window dcaf1700, 0.24 u thick, outward normals) blended two layers at
    // 0.9 and read black. INFERRED: culling follows the flag; a single-quad pane seen from behind
    // stops drawing, as the game would cull it.
    roughness: 1, metalness: 1, transparent: true, depthWrite: false, side: THREE.FrontSide,
  }))
  m.color.setRGB(g.couleur[0], g.couleur[1], g.couleur[2], THREE.LinearSRGBColorSpace)
  installGlass(m, g)
  return m
}

/** setGlassMap binds a loaded control map (no program change: the samplers are always there). */
export function setGlassMap(m: THREE.Material, which: 'controle' | 'stries', texture: THREE.Texture, map: GameGlassMap): void {
  const u = m.userData[GLASS_UNIFORMS] as GlassUniforms | undefined
  if (!u) return
  texture.colorSpace = THREE.NoColorSpace
  const [sx, sy, ox, oy] = map.transform
  if (which === 'controle') { u.control.value = texture; u.controlXf.value.set(sx, sy, ox, oy) } else { u.streaks.value = texture; u.streaksXf.value.set(sx, sy, ox, oy) }
}

/** gameGlassKey: one material per distinct recipe and maps. */
export function gameGlassKey(g: GameGlass, maps: { controle?: GameGlassMap; stries?: GameGlassMap } = {}): string {
  const s = g.surface
  const nums = [g.proche, g.loin, g.fonduDebut, g.fonduFin, g.exposant, ...g.couleur]
  if (s) nums.push(s.rugBlanc, s.rugNoir, s.metalBlanc, s.metalNoir, s.fPuissance, s.stries)
  const key = nums.map((v) => Math.round(v * 1e4) / 1e4).join(',')
  return `${key}|${JSON.stringify(maps)}`
}
