// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * translocatorScreen3d.ts — THE QUANTUM TRANSLOCATOR'S "BEACON OUT" SCREEN EFFECT: the active
 * effect's screen effect (effe 86f92e61, sefc 0d2f4837, mat 86fdd6cb on shader 7a97d680), drawn
 * over the followed player's own view in first person while the active effect lives
 * (`translocatorLives`). The weapon library's `shot_effects.translocator.activeScreen` (Go
 * `weapons.TranslocatorScreen`) carries the material's $Globals by the shader's names, its four
 * textures and its eight animated parameters.
 *
 * THE PASS, from the game's pixel program (DXC listing 7a97d680_4b12ba8d, CONFIRMED by the decoder
 * and read again here), uv the screen in 0..1 (D3D: v = 0 at the top):
 *      q     = uv - UV_Center;  polar = (atan2(q.y, q.x) / 2 pi, 2 |q|)
 *      d     = (uv - 1 + 2 Distort(polar xfD).rg) Tex_01_UV_Dist
 *      vig   = saturate(Vignette_Mask_Mult pow(saturate(2 |uv - 0.5 + d|), Vignette_Mask_Pow))
 *      c1    = pow(T1(Text01_PolarUVs ? polar + (Tex01_UVDistortion ? d : 0) : uv) xf1).rgb, Texture01_Pow)
 *              Texture01_color Texture01_mult
 *      c2    = T2((Text02_PolarUVs ? polar : uv) xf2).rgb Texture02_color Texture02_mult
 *      rgb   = (c1 + c2) (Albedo_Mult_Vignette ? vig : 1) Final_Mult
 *      alpha = alpha_mult pow(TexAlpha(uv xfA).r vig, Alpha_Pow)
 * added over the scene by its alpha (blend 9). The program reads no view constant: the value is
 * raw, not exposure-scaled, so it is drawn into the scene's HDR target divided by the view's
 * exposure (`shieldExposure` at amount 0), the carrier shell's way.
 *
 * THE ANIMATION: the material's animated parameters overwrite their fields each frame
 * (`screenStateAt`): over time (input seconds / period) the texture scrolls and the color cycle;
 * on object function 847274c8 the multipliers. INFERRED: 847274c8 is the equipment's 0..1 "active"
 * value; its ramp is not read, so it is 1 while the active effect lives.
 */
import * as THREE from 'three'

import { shieldExposure } from './shieldGenerator3d'
import { colorPropertyAt, propertyAt, type ParticleFunction } from './weaponIdleEffects3dModel'

/** One texture of the screen effect (Go `weapons.IdleTexture`). */
export interface ScreenTexture {
  file: string
  srgb: boolean
  signed?: boolean
}

/** One animated parameter (Go `weapons.ScreenFunction`). */
export interface ScreenFunction {
  target: string
  kind: number
  input?: string
  period: number
  function: ParticleFunction
}

/** The screen effect's library entry (Go `weapons.TranslocatorScreen`). */
export interface TranslocatorScreenEntry {
  effect: string
  screen: string
  values: Readonly<Record<string, number[]>>
  flags: Readonly<Record<string, boolean>>
  textures: Readonly<Record<string, ScreenTexture>>
  transforms: Readonly<Record<string, [number, number, number, number]>>
  functions: readonly ScreenFunction[]
}

export const SCREEN_TEXTURES = ['Texture01_texture', 'Texture02_texture', 'UV_Distort_01_texture', 'Texture_Alpha_texture'] as const
const SCREEN_VALUES = ['Vignette_Mask_Mult', 'Vignette_Mask_Pow', 'UV_Center', 'alpha_mult', 'Texture02_mult', 'Texture01_mult', 'Texture02_color', 'Texture01_color', 'Tex_01_UV_Dist', 'Final_Mult', 'Texture01_Pow', 'Alpha_Pow'] as const

/** parseTranslocatorScreen keeps the entry when its shape holds (its values, textures and transforms); null otherwise. */
export function parseTranslocatorScreen(raw: unknown): TranslocatorScreenEntry | null {
  const e = raw as Partial<TranslocatorScreenEntry> | null | undefined
  if (!e || typeof e !== 'object' || !e.values || !e.textures || !e.transforms) return null
  if (SCREEN_TEXTURES.some((t) => typeof e.textures?.[t]?.file !== 'string' || !Array.isArray(e.transforms?.[t]))) return null
  if (SCREEN_VALUES.some((v) => !Array.isArray(e.values?.[v]))) return null
  return { ...(e as TranslocatorScreenEntry), flags: e.flags ?? {}, functions: e.functions ?? [] }
}

/** The screen effect's look: its entry and its textures, by the shader's names. */
export interface TranslocatorScreenLook {
  entry: TranslocatorScreenEntry
  textures: Readonly<Record<(typeof SCREEN_TEXTURES)[number], THREE.Texture>>
}

/** One frame's screen effect: its look and the game time (s). */
export interface TranslocatorScreenPlay {
  look: TranslocatorScreenLook
  gameTime: number
}

/** The fields one frame draws with: the stored values, then the animated parameters' writes. */
export interface ScreenState {
  values: Record<string, number[]>
  transforms: Record<string, [number, number, number, number]>
}

/**
 * screenStateAt: the entry's fields at game time `seconds`, its object inputs at `objectValue`
 * (847274c8: 1 while the active effect lives, INFERRED). A function over time reads seconds / its
 * period; a value (kind 0) replaces the field's first float, a color (1) the field, a scale (2, 3,
 * 4) or an offset (5, 6) the transform's components (scale u, scale v, offset u, offset v).
 */
export function screenStateAt(entry: TranslocatorScreenEntry, seconds: number, objectValue = 1): ScreenState {
  const values: Record<string, number[]> = {}
  for (const [k, v] of Object.entries(entry.values)) values[k] = [...v]
  const transforms: Record<string, [number, number, number, number]> = {}
  for (const [k, v] of Object.entries(entry.transforms)) transforms[k] = [v[0], v[1], v[2], v[3]]
  for (const f of entry.functions) {
    const x = f.input ? objectValue : seconds / (f.period > 0 ? f.period : 1)
    const input = () => x
    const xf = transforms[f.target]
    if (f.kind === 1) {
      if (values[f.target]) values[f.target] = colorPropertyAt(f.function, input)
      continue
    }
    const v = propertyAt(f.function, input)
    if (f.kind === 0) {
      if (values[f.target]) values[f.target][0] = v
    } else if (xf && f.kind === 2) {
      xf[0] = v
      xf[1] = v
    } else if (xf && f.kind >= 3 && f.kind <= 6) {
      xf[f.kind - 3] = v
    }
  }
  return { values, transforms }
}

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

const FRAGMENT = /* glsl */ `
uniform sampler2D uTex1;
uniform sampler2D uTex2;
uniform sampler2D uDistort;
uniform sampler2D uAlphaTex;
uniform vec4 uXf1;
uniform vec4 uXf2;
uniform vec4 uXfD;
uniform vec4 uXfA;
uniform vec3 uColor1;
uniform vec3 uColor2;
uniform vec2 uCenter;
uniform float uMult1;
uniform float uMult2;
uniform float uFinal;
uniform float uAlphaMult;
uniform float uUvDist;
uniform float uPow1;
uniform float uAlphaPow;
uniform float uVigMult;
uniform float uVigPow;
uniform float uDistSigned;
uniform vec4 uFlags;
uniform float uExposure;
varying vec2 vUv;
float spow(float b, float e) { return b <= 0.0 ? 0.0 : exp2(log2(b) * e); }
void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  vec2 q = uv - uCenter;
  vec2 polar = vec2(atan(q.y, q.x) * 0.15915494, 2.0 * length(q));
  vec2 dd = texture2D(uDistort, polar * uXfD.xy + uXfD.zw).rg;
  if (uDistSigned > 0.5) dd = dd * 2.0 - 1.0;
  vec2 d = (uv - 1.0 + 2.0 * dd) * uUvDist;
  float vig = clamp(uVigMult * spow(clamp(2.0 * length(uv - 0.5 + d), 0.0, 1.0), uVigPow), 0.0, 1.0);
  vec2 uv1 = mix(uv, polar + d * uFlags.z, uFlags.x);
  vec3 t1 = texture2D(uTex1, uv1 * uXf1.xy + uXf1.zw).rgb;
  vec3 c1 = vec3(spow(t1.r, uPow1), spow(t1.g, uPow1), spow(t1.b, uPow1)) * uColor1 * uMult1;
  vec2 uv2 = mix(uv, polar, uFlags.y);
  vec3 c2 = texture2D(uTex2, uv2 * uXf2.xy + uXf2.zw).rgb * uColor2 * uMult2;
  vec3 rgb = (c1 + c2) * mix(1.0, vig, uFlags.w) * uFinal;
  float a = uAlphaMult * spow(texture2D(uAlphaTex, uv * uXfA.xy + uXfA.zw).r * vig, uAlphaPow);
  // Blend 9 (added by the source alpha), done here: the alpha can pass 1 (alpha_mult 12).
  gl_FragColor = vec4(max(rgb, 0.0) * max(a, 0.0) * uExposure, 0.0);
}
`

/** The uniforms' names for each texture. */
const TEXTURE_UNIFORMS: Readonly<Record<(typeof SCREEN_TEXTURES)[number], [string, string]>> = {
  Texture01_texture: ['uTex1', 'uXf1'],
  Texture02_texture: ['uTex2', 'uXf2'],
  UV_Distort_01_texture: ['uDistort', 'uXfD'],
  Texture_Alpha_texture: ['uAlphaTex', 'uXfA'],
}

/**
 * TranslocatorScreenPass — the screen effect's fullscreen quad. Made at load, hidden, in the scene
 * before the warm-up (its program is the same for every look: the textures are uniforms), drawn
 * last over the scene (`show`).
 */
export class TranslocatorScreenPass {
  readonly mesh: THREE.Mesh
  private readonly material: THREE.ShaderMaterial

  constructor() {
    const u = (value: unknown) => ({ value })
    this.material = new THREE.ShaderMaterial({
      name: 'translocator-screen',
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uTex1: u(null), uTex2: u(null), uDistort: u(null), uAlphaTex: u(null),
        uXf1: u(new THREE.Vector4(1, 1, 0, 0)), uXf2: u(new THREE.Vector4(1, 1, 0, 0)), uXfD: u(new THREE.Vector4(1, 1, 0, 0)), uXfA: u(new THREE.Vector4(1, 1, 0, 0)),
        uColor1: u(new THREE.Vector3()), uColor2: u(new THREE.Vector3()), uCenter: u(new THREE.Vector2(0.5, 0.5)),
        uMult1: u(0), uMult2: u(0), uFinal: u(0), uAlphaMult: u(0), uUvDist: u(0), uPow1: u(1), uAlphaPow: u(1), uVigMult: u(0), uVigPow: u(1),
        uDistSigned: u(0), uFlags: u(new THREE.Vector4()), uExposure: u(1),
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    })
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material)
    this.mesh.name = 'translocator-screen'
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 1e9
    this.mesh.visible = false
    this.mesh.userData.noOutline = true
    this.mesh.onBeforeRender = (renderer) => {
      this.material.uniforms.uExposure.value = shieldExposure(0, renderer.toneMappingExposure)
    }
  }

  /**
   * show draws `play` this frame, or hides the quad (null). `strength` is the Full Screen Effects
   * setting's multiplier (`screenEffects`, "ScreenShaderMultiplier", 0..1), which the game applies
   * to a screen effect layer's material as it queues it (CONFIRMED); INFERRED: it scales the drawn
   * light linearly, so it goes on Final_Mult. At 0 nothing is drawn.
   */
  show(play: TranslocatorScreenPlay | null, strength = 1): void {
    this.mesh.visible = !!play && strength > 0
    if (!play || !this.mesh.visible) return
    const e = play.look.entry
    const s = screenStateAt(e, play.gameTime)
    const un = this.material.uniforms
    for (const name of SCREEN_TEXTURES) {
      const [tex, xf] = TEXTURE_UNIFORMS[name]
      un[tex].value = play.look.textures[name]
      const t = s.transforms[name]
      ;(un[xf].value as THREE.Vector4).set(t[0], t[1], t[2], t[3])
    }
    const v = (name: string, k = 0) => s.values[name]?.[k] ?? 0
    ;(un.uColor1.value as THREE.Vector3).set(v('Texture01_color'), v('Texture01_color', 1), v('Texture01_color', 2))
    ;(un.uColor2.value as THREE.Vector3).set(v('Texture02_color'), v('Texture02_color', 1), v('Texture02_color', 2))
    ;(un.uCenter.value as THREE.Vector2).set(v('UV_Center'), v('UV_Center', 1))
    un.uMult1.value = v('Texture01_mult')
    un.uMult2.value = v('Texture02_mult')
    un.uFinal.value = v('Final_Mult') * strength
    un.uAlphaMult.value = v('alpha_mult')
    un.uUvDist.value = v('Tex_01_UV_Dist')
    un.uPow1.value = v('Texture01_Pow')
    un.uAlphaPow.value = v('Alpha_Pow')
    un.uVigMult.value = v('Vignette_Mask_Mult')
    un.uVigPow.value = v('Vignette_Mask_Pow')
    un.uDistSigned.value = e.textures.UV_Distort_01_texture?.signed ? 1 : 0
    const f = (name: string) => (e.flags[name] ? 1 : 0)
    ;(un.uFlags.value as THREE.Vector4).set(f('Text01_PolarUVs'), f('Text02_PolarUVs'), f('Tex01_UVDistortion'), f('Albedo_Mult_Vignette'))
  }

  dispose(): void {
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.material.dispose()
  }
}
