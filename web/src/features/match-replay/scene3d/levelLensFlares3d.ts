// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * levelLensFlares3d.ts — THE MAP'S PLACED LENS FLARES: the scenario's own `lens` tags
 * (LensFlareScenario, third_party/map-images/himap/lens_scenario.go), drawn as the SAME
 * camera-facing sprites the equipment pad's glow draws (padGlow3d.ts): the same off-axis and
 * distance fade (`flareWeight`), the same additive blending and render order (`ADD_LIGHT`,
 * `FLARE_RENDER_ORDER`), the same light strength, the game's intensity as it is
 * (`lighting.emissionLevel`), the same radius convention (`PAD_LENS_RADIUS_MODIFIER`) and the same
 * staggered occlusion test (`OCCLUSION_EVERY`, `OCCLUSION_JUMP_U`). The served shape
 * (level_effects.json `lensFlares`/`lensPlacements`, internal/weapons/level_effects.go) is decoded
 * by `parsePadFlare`, the pad glow's own per-flare parser, so a lens flare parses the same way on
 * both paths.
 *
 * Unlike the pad's, a scenario placement is not an effect part: the `lens` tag places it directly
 * (lens_scenario.go), with no delay/duration event to gate it, so it is always "active" here (no
 * `activeEvents`). Its orientation (`lensPlacements[].orientation`, decoded by the Go reader) is
 * not used to draw: the sprite is a camera-facing billboard like the pad's, and the only rotation
 * either renderer's data drives is a reflection's own `rotationOffset` (degrees); the pad's own
 * placements carry no orientation field to compare against. INFERRED from the pad glow having
 * nothing that would consume one; open to a better reading if a placement turns out to need its
 * frame (for instance the lens tag's OcclusionDirection, which neither renderer decodes today).
 *
 * This layer only has the generic `ActionContext`, not the top-level scene's own camera object or
 * its BVH-backed `sightBlockedAt` (replayScene3d.ts, used by the pad glow): occlusion is tested
 * against `ActionContext.particleCast` instead (the map's and the posed layer's surfaces, the same
 * cast the colliding particle generators use), through the pad glow's occlusion box
 * (`occlusionBoxRadius`, `occlusionVisible`: the lens tag's inner radius and pixel bounds, five
 * sight lines standing in for the game's pixel count), each tested up to its point.
 */
import * as THREE from 'three'

import {
  ADD_LIGHT,
  FLARE_RENDER_ORDER,
  FLARE_SIGHT_SLACK_U,
  OCCLUSION_EVERY,
  OCCLUSION_JUMP_U,
  PAD_LENS_RADIUS_MODIFIER,
  STILL_EYE_U2,
  flareWeight,
  occlusionBoxRadius,
  occlusionVisible,
  parsePadFlare,
  type FlareOccluded,
  type PadFlare,
  type PadReflection,
} from './padGlow3d'
import { libraryTexture } from './indexField3d'
import { emissionLevel } from './lighting'
import { toThree } from './tracks3d'

/** One scenario-placed lens flare: the key of its decoded flare and its world position (Halo axes). */
export interface LensPlacement {
  lens: string
  position: readonly [number, number, number]
}

export interface LevelLensFlareData {
  flares: ReadonlyMap<string, PadFlare>
  placements: readonly LensPlacement[]
}

function vec3(v: unknown): [number, number, number] | null {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? [v[0], v[1], v[2]] : null
}

/**
 * parseLevelLensFlares reads `lensFlares`/`lensPlacements` out of the level effects sidecar
 * (level_effects.json): null without at least one placement whose lens tag is readable.
 */
export function parseLevelLensFlares(doc: unknown): LevelLensFlareData | null {
  const d = doc as { lensFlares?: unknown; lensPlacements?: unknown } | null
  if (!d || !d.lensFlares || typeof d.lensFlares !== 'object' || Array.isArray(d.lensFlares) || !Array.isArray(d.lensPlacements)) return null
  const flares = new Map<string, PadFlare>()
  for (const [key, v] of Object.entries(d.lensFlares as Record<string, unknown>)) {
    if (!/^[0-9a-f]{8}$/.test(key)) continue
    const f = parsePadFlare(v)
    if (f) flares.set(key, f)
  }
  const placements: LensPlacement[] = []
  for (const p of d.lensPlacements as Record<string, unknown>[]) {
    const position = vec3((p as { position?: unknown } | null)?.position)
    const lens = (p as { lens?: unknown } | null)?.lens
    if (typeof lens === 'string' && flares.has(lens) && position) placements.push({ lens, position })
  }
  return flares.size > 0 && placements.length > 0 ? { flares, placements } : null
}

interface Occlusion {
  /** The visible share of the occlusion box. */
  visible: number
  /** Where the camera stood at the test. */
  from: THREE.Vector3
  /** Where the source stood at the test (world space; a moving source's changes every frame). */
  to: THREE.Vector3
}

/** A moving source (`buildMoving`): its position in the root's space, and whether `place` set it since the last `update`. */
interface Mover {
  source: THREE.Vector3
  placed: boolean
}

/** One drawn flare sprite as the console reads it (`window.__it3dLensFlares()`). */
export interface LensFlareRow {
  lens: string
  distance: number
  /** The sprite's world size (u). */
  size: [number, number]
  /** The sprite's color after its weight (linear). */
  color: [number, number, number]
}

declare global {
  interface Window {
    /** Debug: the lens flares drawn this frame. */
    __it3dLensFlares?: () => LensFlareRow[]
    /** Debug: true hides every map lens flare. */
    __it3dLensFlaresHide?: boolean
  }
}

interface Drawn {
  lens: string
  distance: number
  sprite: THREE.Sprite
  flare: PadFlare
  reflection: PadReflection
  source: THREE.Vector3
  light: THREE.Color
  /** Set for a moving source's sprite: drawn only in a frame its source was placed. */
  mover: Mover | null
}

/**
 * The vertical field of view (degrees) the occlusion box is sized with when the layer is given no
 * drawing camera (the free and orbit views). INFERRED: a stand-in, not the game's.
 */
const DEFAULT_FOV_DEG = 70

/**
 * LevelLensFlares3d draws every scenario-placed lens flare, built once the sidecar's entries and
 * the `.fx` texture base are known (the same base the level effects' other textures load from,
 * `base`/`query` as `EffectFiles` takes them, levelEffects3d.ts).
 */
export class LevelLensFlares3d {
  /** Parented to the layer's root (ctx.root, levelEffects3d.ts), so a sprite's own `.position` is
   * that root's local space; every per-frame weight/occlusion test instead works in world space
   * (`rootMatrix`), the same placement convention `LevelEffects3dLayer.update` uses for its other
   * placements (`anchor`/`inverse`). */
  readonly root = new THREE.Group()
  private readonly textures = new Map<string, THREE.Texture>()
  private readonly materials: THREE.SpriteMaterial[] = []
  private drawn: Drawn[] = []
  /** Each source in the root's local space (as built); its world position is recomputed every frame. */
  private sources: THREE.Vector3[] = []
  private readonly occlusion = new Map<THREE.Vector3, Occlusion>()
  /** The moving sources (`buildMoving`), by key. */
  private readonly movers = new Map<string, Mover>()
  private tick = 0
  private readonly toSource = new THREE.Vector3()
  private readonly worldSource = new THREE.Vector3()
  private readonly worldPos = new THREE.Vector3()
  private built = false
  private readonly base: string
  private readonly query: string

  /** `debugHook` false: leave `window.__it3dLensFlares` to the map's own flares (a second instance, the gadgets'). */
  constructor(scene: THREE.Object3D, base: string, query = '', debugHook = true) {
    this.base = base
    this.query = query
    this.root.name = debugHook ? 'level-lens-flares' : 'moving-lens-flares'
    scene.add(this.root)
    if (debugHook && typeof window !== 'undefined') {
      window.__it3dLensFlares = () =>
        this.drawn
          .filter((d) => d.sprite.visible)
          .map((d) => {
            const c = (d.sprite.material as THREE.SpriteMaterial).color
            return { lens: d.lens, distance: d.distance, size: [d.sprite.scale.x, d.sprite.scale.y], color: [c.r, c.g, c.b] }
          })
    }
  }

  /** hide: drop every drawn flare at once, without disposing them (the next `update` resumes them). */
  hide(): void {
    for (const d of this.drawn) d.sprite.visible = false
  }

  /** build places every reflection's sprite at its placement's source; call once per `LevelLensFlareData`. */
  build(data: LevelLensFlareData): void {
    if (this.built) this.clear()
    this.built = true
    for (const p of data.placements) {
      const flare = data.flares.get(p.lens)
      if (!flare) continue
      const source = new THREE.Vector3(...toThree(...p.position))
      this.sources.push(source)
      this.addSprites(p.lens, flare, source, null)
    }
  }

  /**
   * buildMoving adds, hidden, the sprites of a flare whose source moves (an equipment gadget's lens
   * flare following its marker, `weaponIdleEffects3d`): one per reflection, the same sprite program
   * as a placed flare's. Made at load for every source the match can show (a key already built is
   * kept); `place` puts its source each frame, and an unplaced source draws nothing.
   */
  buildMoving(key: string, flare: PadFlare): void {
    if (this.movers.has(key)) return
    const mover: Mover = { source: new THREE.Vector3(), placed: false }
    this.movers.set(key, mover)
    this.sources.push(mover.source)
    this.addSprites(key, flare, mover.source, mover)
  }

  /**
   * place puts moving source `key` (`buildMoving`) at world point `world` for the next `update`;
   * `inverse` is the inverse of the layer root's world matrix. False for a key not built.
   */
  place(key: string, world: THREE.Vector3, inverse: THREE.Matrix4): boolean {
    const m = this.movers.get(key)
    if (!m) return false
    m.source.copy(world).applyMatrix4(inverse)
    m.placed = true
    return true
  }

  /** The number of moving sources built (`buildMoving`). */
  get movingCount(): number {
    return this.movers.size
  }

  private addSprites(lens: string, flare: PadFlare, source: THREE.Vector3, mover: Mover | null): void {
    for (const reflection of flare.reflections) {
      const c = reflection.color.color!
      // The game's strength through the view's compression of material light, as the pad glow's own reflections are lit.
      const light = new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace).multiplyScalar(emissionLevel(reflection.intensity.max))
      const material = new THREE.SpriteMaterial({ ...ADD_LIGHT, map: this.texture(reflection.texture, reflection.srgb), rotation: THREE.MathUtils.degToRad(reflection.rotationOffset) })
      this.materials.push(material)
      const sprite = new THREE.Sprite(material)
      sprite.position.copy(source)
      sprite.renderOrder = FLARE_RENDER_ORDER
      sprite.frustumCulled = false
      sprite.visible = false
      this.root.add(sprite)
      this.drawn.push({ lens, distance: 0, sprite, flare, reflection, source, light, mover })
    }
  }

  /**
   * update places and weighs every flare for a camera standing at `cameraPosition`, facing
   * `cameraForward` (both world space), with a vertical field of view of `fovDeg`. `rootMatrix` is
   * the layer's root world matrix, `inverse` its invert (both already computed by the caller for its
   * other placements).
   */
  update(rootMatrix: THREE.Matrix4, inverse: THREE.Matrix4, cameraPosition: THREE.Vector3, cameraForward: THREE.Vector3, occluded: FlareOccluded, fovDeg = DEFAULT_FOV_DEG): void {
    this.tick++
    const visible = new Map<THREE.Vector3, number>()
    for (const d of this.drawn) {
      if (d.mover && !d.mover.placed) {
        d.sprite.visible = false
        continue
      }
      this.worldSource.copy(d.source).applyMatrix4(rootMatrix)
      this.toSource.subVectors(this.worldSource, cameraPosition)
      const distance = this.toSource.length()
      d.distance = distance
      const angle = distance > 0 ? cameraForward.angleTo(this.toSource) : 0
      let w = typeof window !== 'undefined' && window.__it3dLensFlaresHide ? 0 : flareWeight(d.flare, distance, angle)
      if (w > 0) {
        let v = visible.get(d.source)
        if (v === undefined) visible.set(d.source, (v = this.visibleNow(d.source, this.worldSource, cameraPosition, occluded, occlusionBoxRadius(d.flare, distance, fovDeg))))
        w *= v
      }
      d.sprite.visible = w > 0
      if (w <= 0) continue
      const r = d.reflection
      const radius = r.radius.max * PAD_LENS_RADIUS_MODIFIER
      // World units, standing toward the camera the same way the pad glow's sprites do, then back
      // into the root's local space for the sprite's own (parented) position.
      d.sprite.scale.set(2 * radius * r.scaleX.max, 2 * radius * r.scaleY.max, 1)
      this.worldPos.copy(this.worldSource).addScaledVector(this.toSource, -Math.min(radius, distance / 2) / Math.max(distance, 1e-6))
      d.sprite.position.copy(this.worldPos).applyMatrix4(inverse)
      ;(d.sprite.material as THREE.SpriteMaterial).color.copy(d.light).multiplyScalar(w)
    }
    // A moving source draws again only once placed again.
    for (const m of this.movers.values()) m.placed = false
  }

  /**
   * visibleNow: the visible share of `key`'s (the source's local-space identity) occlusion box of
   * world radius `radius`, tested on its staggered frame or after a camera jump, else the last
   * answer (padGlow3d's own stagger). `worldTarget` and `eye` are both world space. A source that
   * moved counts as the eye moving (a moving source, `buildMoving`; a placed one never moves).
   */
  private visibleNow(key: THREE.Vector3, worldTarget: THREE.Vector3, eye: THREE.Vector3, occluded: FlareOccluded, radius: number): number {
    const last = this.occlusion.get(key)
    const moved = last ? Math.max(last.from.distanceToSquared(eye), last.to.distanceToSquared(worldTarget)) : Infinity
    if (last && moved <= STILL_EYE_U2) return last.visible // a still eye and source: the static surfaces answer the same
    const slot = Math.max(0, this.sources.indexOf(key))
    if (last && (this.tick + slot) % OCCLUSION_EVERY !== 0 && moved <= OCCLUSION_JUMP_U * OCCLUSION_JUMP_U) return last.visible
    const visible = occlusionVisible(occluded, eye, worldTarget, radius)
    if (last) {
      last.visible = visible
      last.from.copy(eye)
      last.to.copy(worldTarget)
    } else {
      this.occlusion.set(key, { visible, from: eye.clone(), to: worldTarget.clone() })
    }
    return visible
  }

  private texture(file: string, srgb: boolean): THREE.Texture {
    let tex = this.textures.get(file)
    if (!tex) {
      tex = libraryTexture(`${this.base}/${file}${this.query}`, (err) => console.warn('replay 3D: level lens flare texture unavailable', file, err))
      tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
      this.textures.set(file, tex)
    }
    return tex
  }

  private clear(): void {
    this.occlusion.clear()
    for (const d of this.drawn) this.root.remove(d.sprite)
    for (const m of this.materials) m.dispose()
    this.materials.length = 0
    this.drawn = []
    this.sources = []
    this.movers.clear()
    this.tick = 0
    this.built = false
  }

  dispose(): void {
    this.clear()
    this.root.removeFromParent()
    for (const t of this.textures.values()) t.dispose()
    this.textures.clear()
  }
}

/**
 * particleCastOccluded adapts `ActionContext.particleCast` (a first-hit cast against the map's and
 * the posed layer's surfaces) to `FlareOccluded`: true when it hits short of `target`, minus only
 * float slack (`FLARE_SIGHT_SLACK_U`; the game tests the box at the source). The cast is asked as a
 * sight ray (its fourth argument, true): the scene's caster then lists cubes for it only within its
 * share of the frame's budget and builds only on its worker (surfaceCaster3d `cast`, the same hit); a cast without that argument ignores it. `blocked`, when
 * given, answers `cast(from, dir, length, true) !== null` itself, stopping at the first hit
 * (`ActionContext.sightBlocked`, SurfaceCaster.blocked): the same answer for less work.
 */
export function particleCastOccluded(
  cast: (from: THREE.Vector3, dir: THREE.Vector3, length: number, sight?: boolean) => { point: THREE.Vector3 } | null,
  eye: THREE.Vector3,
  blocked?: (from: THREE.Vector3, dir: THREE.Vector3, length: number) => boolean,
): FlareOccluded {
  const dir = new THREE.Vector3()
  return (target: THREE.Vector3) => {
    dir.subVectors(target, eye)
    const length = dir.length()
    if (length <= FLARE_SIGHT_SLACK_U) return false
    dir.divideScalar(length)
    return blocked ? blocked(eye, dir, length - FLARE_SIGHT_SLACK_U) : cast(eye, dir, length - FLARE_SIGHT_SLACK_U, true) !== null
  }
}
