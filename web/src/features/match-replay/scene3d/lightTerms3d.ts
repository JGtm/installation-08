// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

/**
 * THE LIGHT TERMS DIAGNOSTIC: `window.__it3dLightTerms`, one multiplier per light term (default 1),
 * read on every rendered frame so the lead can split a paused frame's brightness by term over CDP:
 * - `sun`: the sun DirectionalLight's intensity (`Lighting.applyLightTerms`);
 * - `bounce`: the baked probe term (`bakedIrradiance`, probe x uStaticTint x ramps);
 * - `sky`: the baked sky ambient term (`bakedIrradiance`, bakedSkyAmbient x uSkyTint x vis);
 * - `iblSpecular`: the probe IBL's specular (`radiance`, `clearcoatRadiance`: captured probes and
 *   level cubes), after the reflection correction (`FRAGMENT_APPLY`; `guardMaterial` on a material
 *   without baked light). A grafted material has no other indirect light than `bounce` and `sky`:
 *   the view's hemisphere, IBL diffuse and lift fills were deleted (the game has none);
 * - `lamps`: the clustered lamp loop's light (`clusteredLightShader` LAMP_APPLY, every map lamp and
 *   placed Forge light the baked graft draws);
 * - `fog`: the Bruneton atmospheric term on surfaces (`AtmospherePass`, sky pixels untouched);
 * - `exposure`: a multiplier on the final tone-mapping exposure (after the auto exposure);
 * - `meterBare`: not a multiplier but a switch (1 on, 0 off): the exposure meter's image takes the
 *   light of bare-metal and near-zero-albedo pixels like any other (1, the game's: its deferred
 *   lighting-only write, shbc e3685f08, has no albedo or metal test), or skips them (0, the old view).
 * All by shared uniforms or light values, so no program variant is created. Setting a field through
 * the installed object wakes a resting view (`window.__it3dWake`); a whole object assigned in its
 * place is still read, then `window.__it3dRedraw()` asks for the frame.
 */

export interface LightTerms {
  sun: number
  bounce: number
  sky: number
  iblSpecular: number
  lamps: number
  fog: number
  exposure: number
  meterBare: number
}

export const LIGHT_TERMS_DEFAULT: Readonly<LightTerms> = {
  sun: 1, bounce: 1, sky: 1, iblSpecular: 1, lamps: 1, fog: 1, exposure: 1, meterBare: 1,
}

/** The shader-side terms, shared by every grafted program and set in place each frame. */
export const LIGHT_TERM_UNIFORMS = {
  uTermSky: { value: 1 },
  uTermBounce: { value: 1 },
  uTermIblSpecular: { value: 1 },
  uTermLamps: { value: 1 },
  uTermFog: { value: 1 },
  /** `meterBare`: 1 the meter's image takes bare pixels' light (`bakedLightShader` METER_BARE_ALBEDO). */
  uMeterBare: { value: 1 },
  /**
   * `window.__it3dLampDiffuseGame`: 1 (default) the lamp diffuse takes the deferred lamp loop's
   * (1 - r/3) x Burley x (1 - F.a) (`clusteredLightShader` LAMP_APPLY), 0 the old bare Lambert, to
   * compare the two on a paused frame (then `window.__it3dRedraw()`).
   */
  uLampDiffuseGame: { value: 1 },
}

/** The IBL specular term's declaration, for a lit fragment shader's prelude; guarded, as two grafts declare it. */
export const LIGHT_TERM_FILL_PARS =
  '\n#ifndef LIGHT_TERM_FILL\n#define LIGHT_TERM_FILL\nuniform float uTermIblSpecular;\n#endif\n'

declare global {
  interface Window {
    __it3dLightTerms?: Partial<LightTerms>
    __it3dLampDiffuseGame?: number
    __it3dRedraw?: () => void
    __it3dWake?: () => void
  }
}

/** A term's value: a finite, non-negative number, else 1. */
function termOf(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 1
}

let installed: Partial<LightTerms> | null = null

/** lightTerms: the current multipliers, installing `window.__it3dLightTerms` (and `__it3dRedraw`) when absent. */
export function lightTerms(): LightTerms {
  if (typeof window === 'undefined') return { ...LIGHT_TERMS_DEFAULT }
  if (typeof window.__it3dLightTerms !== 'object' || window.__it3dLightTerms === null) {
    installed = new Proxy<Partial<LightTerms>>({ ...LIGHT_TERMS_DEFAULT }, {
      set(target, key, value) {
        ;(target as Record<string | symbol, unknown>)[key] = value
        window.__it3dWake?.()
        return true
      },
    })
    window.__it3dLightTerms = installed
  }
  if (!window.__it3dRedraw) window.__it3dRedraw = () => window.__it3dWake?.()
  const t = window.__it3dLightTerms
  return {
    sun: termOf(t.sun), bounce: termOf(t.bounce), sky: termOf(t.sky), iblSpecular: termOf(t.iblSpecular),
    lamps: termOf(t.lamps), fog: termOf(t.fog), exposure: termOf(t.exposure), meterBare: termOf(t.meterBare) > 0.5 ? 1 : 0,
  }
}

/** syncLightTerms reads the multipliers and sets the shared uniforms; returns them for the light values. */
export function syncLightTerms(): LightTerms {
  const t = lightTerms()
  LIGHT_TERM_UNIFORMS.uTermSky.value = t.sky
  LIGHT_TERM_UNIFORMS.uTermBounce.value = t.bounce
  LIGHT_TERM_UNIFORMS.uTermIblSpecular.value = t.iblSpecular
  LIGHT_TERM_UNIFORMS.uTermLamps.value = t.lamps
  LIGHT_TERM_UNIFORMS.uTermFog.value = t.fog
  LIGHT_TERM_UNIFORMS.uMeterBare.value = t.meterBare
  LIGHT_TERM_UNIFORMS.uLampDiffuseGame.value = typeof window !== 'undefined' && window.__it3dLampDiffuseGame === 0 ? 0 : 1
  return t
}

/**
 * The IBL specular term on a lit material without baked light (BAKED_PROBE_UNIFORMS undefined),
 * after `lights_fragment_maps`: the baked graft scales its own in FRAGMENT_APPLY instead. Such a
 * material keeps the view's own diffuse fill (HemisphereLight, IBL diffuse) untouched and unswitched.
 */
export const LIGHT_TERM_FILL_APPLY = /* glsl */ `
#ifndef BAKED_PROBE_UNIFORMS
#if defined( RE_IndirectSpecular )
radiance *= uTermIblSpecular;
clearcoatRadiance *= uTermIblSpecular;
#endif
#endif
`
