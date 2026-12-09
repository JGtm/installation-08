// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * THE GAME'S FOLIAGE TRANSLUCENCY (shading model 2) on a clump's layered material
 * (`LayeredInfo.translucidite`, himap couches_translucidite.go).
 *
 * The game's clump shaders (14 of them, bd7bb1c4 on Live Fire) write shading model 2 into the
 * G-buffer with a translucency amount and a color code, and the deferred lighting pass lights a
 * model 2 pixel two ways the other models are not (shbc 7ef7bccd, the sun L4153-L4470; the same
 * function serves the local lights):
 *
 * 1. Its N.L is wrapped: (saturate(N.L) + w) / (1 + w), w = 0.1 for code 2, 0 for code 5, 0.5
 *    otherwise (036dcaa0 / 7ef7bccd L1010-L1064: %319, times ((byte >> 3) & 15) / 15 = 1 for the
 *    byte `code | 120` the G-buffer writes). The wrapped N.L feeds the diffuse and the specular
 *    lobe's N.L and visibility (L4251-L4254, L3589-L3599 of the sun block).
 * 2. A transmission lobe through the blade is added to the diffuse (L3609-L3671):
 *      wrapT = saturate((0.5 - N.L) x 0.8164966)            (0x3FEA20BD60000000)
 *      t     = saturate(-V.L)                               (V toward the camera)
 *      D     = r^2 / (pi ((t r^2 - t) t + 1)^2)             (r: the G-buffer roughness)
 *      F     = F0 + (1 - F0)(1 - L.normalize(L - V))^5      (F0: the dielectric scalar, F90 1)
 *      out  += amount x color x E x shadow x D x wrapT x (1 - F)
 *    color: code 0 the albedo, 1 or 2 saturate(2 x albedo), 3 to 6 the pass's constant table
 *    transDataColors (L720). amount: the G-buffer's Target2.z (`foliageAmount`, pixel program
 *    03dfe9db L868-L940).
 *
 * three.js gives a direct light's color as the game's E x pi (lighting.ts, the sun), with its
 * shadow already applied, so the lobe is divided by pi here. The map's own lamps (LAMP_APPLY) do
 * not go through RE_Direct; they take both terms in their own loop (clusteredLightShader
 * LAMP_FOLIAGE), since the deferred pass's function serves the local lights too.
 */

/** A clump material's translucency constants as the GLB carries them. */
export interface FoliageTranslucency {
  /** translucencyColor: the color code. */
  code: number
  /** thicknessRemap_white, thicknessRemap_black: thickness = control blue x white + black. */
  epaisseur: [number, number]
  /** translucencyFadeDistance. */
  fondu: number
  /** translucencyMultiplierFar. */
  multiplicateurLoin: number
  /** heightBasedTranslucencyFade. */
  fonduHauteur: number
  /** instance_height. */
  hauteurInstance: number
  /**
   * A Forge foliage shader's share of the wrap, ((code byte >> 3) & 15) / 15 (himap
   * couches_translucidite.go feuillageForge); absent on a clump, whose byte is `code | 120` (1).
   */
  enveloppe?: number
  /**
   * The bush shader's transmission constants (26d9cfc7): translucency_white, TRANSLUCENCY_AO_POWER;
   * amount = white x w^power x (1 - nnrt.a), w the per-vertex weight (the geometry's `_poids`,
   * himap poids_feuillage.go; FOLIAGE_WEIGHT).
   */
  transmission?: [number, number]
  /** The bush shader's world tint chain (himap TeinteMonde, FOLIAGE_TINT). */
  teinte?: FoliageWorldTint
}

/** The bush shader's world tint chain as the GLB carries it (himap exportTeinteMonde). */
export interface FoliageWorldTint {
  /** ColorTintMap's glTF texture index (sRGB color). */
  carte: number
  /** Its transform: scale and offset (transform.xy, transform.zw). */
  echelle: [number, number]
  decalage: [number, number]
  /** RedInfluence, GreenInfluence, BlueInfluence. */
  influences: [number, number, number]
  /** DesaturationValue. */
  desaturation: number
  /** ColorTintMultiplier. */
  multiplicateur: number
  /** WorldPositionScale. */
  echelleMonde: number
}

/** The define a program with the world tint chain carries (its own program, compiled at load). */
export const FOLIAGE_TINT_DEFINE = '#define FOLIAGE_TINT\n'

/**
 * foliageTintOf: the tint chain on one albedo (CPU mirror of foliageTint, Library foliage-dxil.md
 * "The tint term"): A the tinted color, tm the tint map's sample, nnrtA the normal map's alpha.
 */
export function foliageTintOf(t: FoliageWorldTint, a: readonly [number, number, number], tm: readonly [number, number, number], nnrtA: number): [number, number, number] {
  const m = tm.map((c, i) => c * t.influences[i])
  const lum = 0.2125 * m[0] + 0.7154 * m[1] + 0.0721 * m[2]
  const d = m.map((c) => lum + (c - lum) * (1 - t.desaturation))
  const k = (1 - nnrtA) * t.multiplicateur
  return a.map((ac, i) => {
    const base = Math.sqrt(Math.max(ac + k * d[i], 0))
    const blend = Math.sqrt(Math.max(ac, 0))
    const o = base <= 0.5 ? 2 * base * blend : 1 - 2 * (1 - base) * (1 - blend)
    return ac + o * o
  }) as [number, number, number]
}

/** The tint chain's uniforms: D = (influences, multiplier), E = (world scale, desaturation), T = the map's transform. */
export function foliageTintUniforms(t: FoliageWorldTint): Record<string, { value: [number, number, number, number] }> {
  return {
    uFoliageTintD: { value: [...t.influences, t.multiplicateur] },
    uFoliageTintE: { value: [t.echelleMonde, t.desaturation, 0, 0] },
    uFoliageTintT: { value: [t.echelle[0], t.echelle[1], t.decalage[0], t.decalage[1]] },
  }
}

/**
 * The tint chain on the layered surface (FOLIAGE_TINT, after `layered()`): the map rides the second
 * layer's unit (uTex1: a tinted bush has one layer, so the unit is free), sampled on the world xy
 * (Halo x = three x, Halo y = -three z) as the game's uv = (wp.x / scale, 1 - wp.y / scale) x
 * transform.xy + transform.zw; nnrt.a is the base layer's normal alpha (imageNormaleAlpha).
 */
export const FOLIAGE_TINT_FRAGMENT = /* glsl */ `
uniform vec4 uFoliageTintD;
uniform vec4 uFoliageTintE;
uniform vec4 uFoliageTintT;
vec3 foliageTint(vec3 a) {
  vec2 wp = vec2(vFoliageWorld.x, -vFoliageWorld.z);
  vec2 uv = vec2(wp.x / uFoliageTintE.x, 1.0 - wp.y / uFoliageTintE.x) * uFoliageTintT.xy + uFoliageTintT.zw;
  vec3 m = texture2D(uTex1, uv).rgb * uFoliageTintD.xyz;
  float lum = dot(m, vec3(0.2125, 0.7154, 0.0721));
  vec3 d = lum + (m - lum) * (1.0 - uFoliageTintE.y);
  float k = (1.0 - foliageNnrtA()) * uFoliageTintD.w;
  vec3 base = sqrt(max(a + k * d, 0.0));
  vec3 blend = sqrt(max(a, 0.0));
  vec3 o = mix(1.0 - 2.0 * (1.0 - base) * (1.0 - blend), 2.0 * base * blend, step(base, vec3(0.5)));
  return a + o * o;
}`

/** Where the chain applies: on the layered surface's color, before the albedo takes it. */
export const FOLIAGE_TINT_AT: readonly [string, string] = ['Surface surf = layered();', 'Surface surf = layered();\nsurf.color = foliageTint(surf.color);']

/**
 * The deferred pass's transDataColors (036dcaa0 L720, 03dfe9db L599): codes 3 to 6. Code 7 would
 * read past the table; it draws as code 0.
 */
export const TRANS_DATA_COLORS: readonly (readonly [number, number, number])[] = [
  [0.52, 0.72, 0.13],
  [0.75, 0.75, 0.09],
  [0.8, 0.2, 0.06],
  [0.44, 0.53, 0.95],
]

/** foliageWrapOf: the N.L wrap of a code (0x3FB99999A0000000 = 0.1 for code 2, 0 for 5, else 0.5). */
export function foliageWrapOf(code: number): number {
  return code === 5 ? 0 : code === 2 ? 0.1 : 0.5
}

/** foliageColorOf: the transmitted color of a code over an albedo (CPU mirror of foliageColor). */
export function foliageColorOf(code: number, albedo: readonly [number, number, number]): [number, number, number] {
  if (code === 1 || code === 2) return albedo.map((c) => Math.min(Math.max(2 * c, 0), 1)) as [number, number, number]
  if (code >= 3 && code <= 6) return [...TRANS_DATA_COLORS[code - 3]] as [number, number, number]
  return [...albedo] as [number, number, number]
}

/**
 * foliageAmountOf: the G-buffer's translucency amount (03dfe9db %310; CPU mirror of
 * foliageAmount). blue: the control map's raw blue; viewDistance: the camera distance; h: the
 * vertex's height above the instance's base over instance_height. Clamped to 0..1 (INFERRED: the
 * unorm render target clamps the stored value).
 */
export function foliageAmountOf(t: FoliageTranslucency, blue: number, viewDistance: number, h: number): number {
  const base = 1 - (blue * t.epaisseur[0] + t.epaisseur[1])
  const fade = t.fondu > 0 ? Math.min(Math.max(viewDistance / t.fondu, 0), 1) : 1
  const amount = base - (base - t.multiplicateurLoin * base) * fade - (1 - Math.min(Math.max(h, 0), 1)) * t.fonduHauteur
  return Math.min(Math.max(amount, 0), 1)
}

/**
 * foliageTransmissionOf: the transmission lobe's scalar D x wrapT x (1 - F) (CPU mirror of
 * RE_Direct_Foliage's last term), from N.L, V.L, L.H and the roughness and F0.
 */
export function foliageTransmissionOf(noLRaw: number, voL: number, loH: number, roughness: number, f0: number): number {
  const sat = (x: number) => Math.min(Math.max(x, 0), 1)
  const wrapT = sat((0.5 - noLRaw) * 0.81649658)
  const t = sat(-voL)
  const r = Math.max(roughness, 0)
  const a = r * r
  const d = (t * a - t) * t + 1
  const D = a / (Math.PI * d * d)
  const F = f0 + (1 - f0) * Math.pow(1 - sat(loH), 5)
  return D * wrapT * (1 - F)
}

/**
 * The program's uniforms: A = (thickness white, black, fade distance, far multiplier), B = (height
 * fade, instance height, code, wrap), C.x = the backscatter share ((byte >> 3) & 15) / 15, which
 * scales the wrap and the transmission (Library foliage-dxil.md "Transmission").
 */
export function foliageUniforms(t: FoliageTranslucency): { uFoliageA: { value: [number, number, number, number] }; uFoliageB: { value: [number, number, number, number] }; uFoliageC: { value: [number, number, number, number] } } {
  const share = t.enveloppe ?? 1
  return {
    uFoliageA: { value: [t.epaisseur[0], t.epaisseur[1], t.fondu, t.multiplicateurLoin] },
    uFoliageB: { value: [t.fonduHauteur, t.hauteurInstance, t.code, foliageWrapOf(t.code) * share] },
    uFoliageC: { value: [share, t.transmission?.[0] ?? 0, t.transmission?.[1] ?? 0, 0] },
  }
}

/** The define both stages carry (the program key names it too: layeredMaterial's cache key). */
export const FOLIAGE_DEFINE = '#define FOLIAGE_TRANSLUCENCY\n'

/**
 * The define a program with the bush's transmission carries (FoliageTranslucency.transmission): its
 * amount reads the per-vertex weight `_poids` (a geometry without it reads the attribute's default
 * 0, so no transmission).
 */
export const FOLIAGE_WEIGHT_DEFINE = '#define FOLIAGE_WEIGHT\n'

/** The weight's vertex declarations and copy (FOLIAGE_WEIGHT only). */
export const FOLIAGE_WEIGHT_VERTEX_HEAD = /* glsl */ `
attribute float _poids;
varying float vFoliageW;`
export const FOLIAGE_WEIGHT_VERTEX = /* glsl */ `
vFoliageW = _poids;`

/**
 * foliageWeightAmountOf: the bush's transmission amount (CPU mirror of foliageAmount under
 * FOLIAGE_WEIGHT): white x w^power x (1 - nnrt.a), clamped to 0..1.
 */
export function foliageWeightAmountOf(transmission: readonly [number, number], w: number, nnrtA: number): number {
  const amount = transmission[0] * Math.pow(Math.max(w, 0), transmission[1]) * (1 - nnrtA)
  return Math.min(Math.max(amount, 0), 1)
}

export const FOLIAGE_VERTEX_HEAD = /* glsl */ `
uniform vec4 uFoliageB;
varying float vBladeH;
varying vec3 vFoliageWorld;`

/**
 * After project_vertex: the vertex's height above its instance's base over instance_height, in
 * world up (three's +Y is Halo +Z). The game's vertex program 1bd827a8 L2414-L2417: (z - the
 * instance's z) / $Globals @256 (instance_height). INFERRED: the GLB places a clump's instance
 * origin at the game's instance position.
 */
export const FOLIAGE_VERTEX = /* glsl */ `
{
  mat4 bladeMatrix = modelMatrix;
#ifdef USE_INSTANCING
  bladeMatrix = modelMatrix * instanceMatrix;
#endif
#ifdef USE_BATCHING
  bladeMatrix = modelMatrix * batchingMatrix;
#endif
  vBladeH = ((bladeMatrix * vec4(transformed, 1.0)).y - bladeMatrix[3].y) / max(uFoliageB.y, 1e-4);
  vFoliageWorld = (bladeMatrix * vec4(transformed, 1.0)).xyz;
}`

/**
 * The fragment's declarations, after the layers' (FRAGMENT_HEAD at common: layerControlAt, uCtl0)
 * and before RE_Direct_Foliage, which reads them (both go after the physical lighting functions).
 * foliageAmount mirrors foliageAmountOf: the game's thickness reads the control map's raw blue
 * (layer 0's control, in its channel order: a clump's, Channels 5 / himap imageControleTouffe,
 * carries it in .a).
 */
export const FOLIAGE_FRAGMENT_HEAD = /* glsl */ `
uniform vec4 uFoliageA;
uniform vec4 uFoliageB;
uniform vec4 uFoliageC;
varying float vBladeH;
varying vec3 vFoliageWorld;
float gFoliageAmount = 0.0;
// nnrt.a: the base layer's normal alpha (imageNormaleAlpha; 1 without a normal map).
float foliageNnrtA() {
  if (L_HAS_NRM(0) < 0.5) return 1.0;
  return (L_HAS_NRM(0) > 1.5 ? texture2D(uNrm0, atOn(L_NXFORM(0), L_HAS_NRM(0))) : layerTap(uNrm0, L_NXFORM(0), 0)).a;
}
#ifdef FOLIAGE_WEIGHT
varying float vFoliageW;
#endif
float foliageAmount() {
#ifdef FOLIAGE_WEIGHT
  // The bush (26d9cfc7, eefee68a): translucency_white x w^TRANSLUCENCY_AO_POWER x (1 - nnrt.a).
  return clamp(uFoliageC.y * pow(max(vFoliageW, 1e-6), uFoliageC.z) * (1.0 - foliageNnrtA()), 0.0, 1.0);
#endif
  float blue = L_HAS_CTL(0) > 0.5 ? layerControlAt(uCtl0, 0).a : 0.0;
  float base = 1.0 - (blue * uFoliageA.x + uFoliageA.y);
  float fade = uFoliageA.z > 0.0 ? clamp(length(vViewPosition) / uFoliageA.z, 0.0, 1.0) : 1.0;
  float amount = base - (base - uFoliageA.w * base) * fade - (1.0 - clamp(vBladeH, 0.0, 1.0)) * uFoliageB.x;
  return clamp(amount, 0.0, 1.0);
}`

/** Where the amount is taken: before the lights, after the surface (map_fragment's `layered()`). */
export const FOLIAGE_AMOUNT: readonly [string, string] = ['#include <lights_fragment_begin>', 'gFoliageAmount = foliageAmount();\n#include <lights_fragment_begin>']

/**
 * RE_Direct_Foliage, after three's physical lighting functions: three's RE_Direct_Physical (the
 * game lobe grafted by bakedLightShader when GAME_LOBE_DIRECT is defined), then the wrap's share
 * of the diffuse and specular and the transmission lobe. foliageLobe is lampSpecularGame
 * (clusteredLightShader GAME_LOBE_HEAD) with its N.L given, so the specular difference is exact.
 */
export const FOLIAGE_DIRECT = /* glsl */ `
float foliageWrap(float noL) { return (noL + uFoliageB.w) / (1.0 + uFoliageB.w); }
vec3 foliageColor(vec3 albedo) {
  int code = int(uFoliageB.z + 0.5);
  vec3 c = albedo;
  if (code == 1 || code == 2) c = clamp(2.0 * albedo, 0.0, 1.0);
  else if (code == 3) c = vec3(${TRANS_DATA_COLORS[0].join(', ')});
  else if (code == 4) c = vec3(${TRANS_DATA_COLORS[1].join(', ')});
  else if (code == 5) c = vec3(${TRANS_DATA_COLORS[2].join(', ')});
  else if (code == 6) c = vec3(${TRANS_DATA_COLORS[3].join(', ')});
  return c;
}
vec3 foliageLobe(vec3 lightDir, vec3 normal, vec3 viewDir, float roughness, vec3 f0, float noL) {
  vec3 halfDir = normalize(lightDir + viewDir);
  float noV = saturate(dot(normal, viewDir));
  float noH = saturate(dot(normal, halfDir));
  float loH = saturate(dot(lightDir, halfDir));
  float a = roughness * roughness;
  float a2 = a * a;
  float d = noH * noH * (a2 - 1.0) + 1.0;
  float k = (roughness + 1.0) * (roughness + 1.0) * 0.25;
  float vis = (noL * (1.0 - k) + k) * (noV * (1.0 - k) + k);
  vec3 fresnel = f0 + (max(vec3(1.0 - roughness), f0) - f0) * pow(1.0 - loH, 5.0);
  return fresnel * (a2 * noL / max(d * d * vis, 1e-10)) / PI;
}
// The transmission lobe's scalar D x wrapT x (1 - F) (foliageTransmissionOf), shared by the sun
// (RE_Direct_Foliage) and the map's lamps (clusteredLightShader LAMP_APPLY).
float foliageTransmission(vec3 l, float noLRaw, vec3 viewDir, const in PhysicalMaterial material) {
  float wrapT = saturate( ( 0.5 - noLRaw ) * 0.81649658 );
  float t = saturate( - dot( viewDir, l ) );
  float a = max( material.roughness, 0.0 );
  a *= a;
  float d = ( t * a - t ) * t + 1.0;
  float lobe = a / ( PI * d * d );
  float loH = saturate( dot( l, normalize( l - viewDir ) ) );
  float f0 = dot( material.specularColor, vec3( 0.3086, 0.6094, 0.082 ) );
  float fresnel = f0 + ( 1.0 - f0 ) * pow( 1.0 - loH, 5.0 );
  return lobe * wrapT * ( 1.0 - fresnel );
}
void RE_Direct_Foliage( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  vec3 l = directLight.direction;
  float noLRaw = dot( geometryNormal, l );
  float noL = saturate( noLRaw );
  float wrapped = foliageWrap( noL );
  reflectedLight.directDiffuse += ( wrapped - noL ) * directLight.color * BRDF_Lambert( material.diffuseColor );
#ifdef GAME_LOBE_DIRECT
  vec3 f0g = gameF0( material.specularColor, material.roughness, gameMetal );
  reflectedLight.directSpecular += directLight.color * ( foliageLobe( l, geometryNormal, geometryViewDir, material.roughness, f0g, wrapped ) - foliageLobe( l, geometryNormal, geometryViewDir, material.roughness, f0g, noL ) );
#endif
  reflectedLight.directDiffuse += directLight.color * RECIPROCAL_PI * gFoliageAmount * uFoliageC.x * foliageColor( material.diffuseColor ) * foliageTransmission( l, noLRaw, geometryViewDir, material );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Foliage`

/**
 * Where the declarations and RE_Direct_Foliage go: right after three's physical lighting functions
 * (still unexpanded when the layered hook runs; the baked light's grafts expand it in place).
 */
export const FOLIAGE_DIRECT_AT = '#include <lights_physical_pars_fragment>'

let foliageWarningShown = false

/**
 * applyFoliage grafts the translucency onto a layered program (layeredMaterial's onBeforeCompile,
 * before the baked light's grafts): the define on both stages, the blade height, the amount and
 * RE_Direct_Foliage. Every anchor is checked first; a program missing one is left as it was.
 */
export function applyFoliage(shader: { vertexShader: string; fragmentShader: string }, tint = false, weight = false): boolean {
  const anchors: [string, string][] = [
    [shader.vertexShader, '#include <common>'],
    [shader.vertexShader, '#include <project_vertex>'],
    [shader.fragmentShader, FOLIAGE_AMOUNT[0]],
    [shader.fragmentShader, FOLIAGE_DIRECT_AT],
  ]
  // The world tint chain (FOLIAGE_TINT) also needs the layered surface's line.
  if (tint) anchors.push([shader.fragmentShader, FOLIAGE_TINT_AT[0]])
  if (!anchors.every(([s, a]) => s.includes(a))) {
    if (import.meta.env.DEV) throw new Error('[foliage] a three.js anchor of the translucency graft is missing')
    if (!foliageWarningShown) { foliageWarningShown = true; console.warn('[foliage] a three.js anchor is missing; the grass draws without its translucency') }
    return false
  }
  shader.vertexShader = FOLIAGE_DEFINE + (weight ? FOLIAGE_WEIGHT_DEFINE : '') + shader.vertexShader
    .replace('#include <common>', `#include <common>${FOLIAGE_VERTEX_HEAD}${weight ? FOLIAGE_WEIGHT_VERTEX_HEAD : ''}`)
    .replace('#include <project_vertex>', `#include <project_vertex>${FOLIAGE_VERTEX}${weight ? FOLIAGE_WEIGHT_VERTEX : ''}`)
  let fragment = shader.fragmentShader
    .replace(FOLIAGE_AMOUNT[0], FOLIAGE_AMOUNT[1])
    .replace(FOLIAGE_DIRECT_AT, `${FOLIAGE_DIRECT_AT}\n${FOLIAGE_FRAGMENT_HEAD}${tint ? `\n${FOLIAGE_TINT_FRAGMENT}` : ''}\n${FOLIAGE_DIRECT}`)
  if (tint) fragment = FOLIAGE_TINT_DEFINE + fragment.replace(FOLIAGE_TINT_AT[0], FOLIAGE_TINT_AT[1])
  shader.fragmentShader = FOLIAGE_DEFINE + (weight ? FOLIAGE_WEIGHT_DEFINE : '') + fragment
  return true
}
