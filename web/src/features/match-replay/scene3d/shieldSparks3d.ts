// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * shieldSparks3d.ts — THE SHIELD BREAK'S SPARKS: the team-colored streaks the break effect throws
 * off the body (effe 85659616 event 2, efge 309c8665 on shdv 40495cc7; infinite-library
 * shield-break.md). They are the particle generators of the break event in the weapon library's
 * `shield_events` (Go `ShieldEvent.Particles`), run by the generator pools.
 *
 * The play starts when the player's shield reached 0 (the film's shield track, `breakAge`),
 * anchored at fx_root's stand-in, the body's center (BODY_CENTER above the feet, as the break's
 * shell plays there), and keeps the body's place while the player lives; the sparks are world
 * space (dieWithEffect false), so a break at a kill plays on past the death, its emitter at the
 * last place of the life. Its color slot 3 is the player's team color as the page sees it; its
 * system age is normalized over the 2 s event.
 *
 * INFERRED: a one-shot kill draws sparks only if the film's shield track drops to 0 before the
 * life ends.
 */
import * as THREE from 'three'

import type { ActionContext, ActionLayer3d } from './actionScene3d'
import { BODY_CENTER } from './body3d'
import { IndexField } from './indexField3d'
import { EffectFiles } from './particleDraw3d'
import { GeneratorPools, generatorSeconds, genSeed, type GeneratorEntry } from './particleGenerators3d'
import { NO_SHIELD_FX, type ShieldFx } from './shields3d'
import { toThree } from './tracks3d'

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** breakParticles reads the break event's particle generators out of the weapon library index. */
export function breakParticles(doc: unknown): GeneratorEntry[] | null {
  if (!isRecord(doc) || !isRecord(doc.shield_events) || !isRecord(doc.shield_events.events)) return null
  const e = doc.shield_events.events.break
  if (!isRecord(e) || !Array.isArray(e.particles)) return []
  return e.particles.filter((g): g is GeneratorEntry => isRecord(g) && g.kind === 'particles' && isRecord(g.particles))
}

const SHIELD: ShieldFx = { ...NO_SHIELD_FX }
const AT = new THREE.Matrix4()
const TEAM = new THREE.Color()
const CAM = new THREE.Vector3()
const CAM2 = new THREE.Vector3()

export class ShieldSparks3dLayer implements ActionLayer3d {
  private readonly ctx: ActionContext
  private readonly gens: GeneratorPools
  private field: IndexField<GeneratorEntry[]> | null = null
  private files: EffectFiles | null = null
  /** Per player, the team color the play reads (one Color each, updated every frame). */
  private readonly teams = new Map<string, THREE.Color>()

  constructor(ctx: ActionContext) {
    this.ctx = ctx
    // Out of the bloom (`genNoBloom`): STAND-IN, as the Frag's sparks on the same shader
    // (NO_BLOOM_GENERATORS); this generator has no name to list it by.
    this.gens = new GeneratorPools(ctx.root, 'shield-break-sparks', null, false, true)
  }

  /** prepareEffects makes the break sparks' pools at load (with their no-bloom draw), so the warm-up links them. */
  async prepareEffects(): Promise<void> {
    this.sparks() // makes the field and the files once the library is known
    if (!this.field) return
    const gens = await this.field.read()
    if (gens && this.files) for (const gen of gens) this.gens.prepare(gen, this.files)
  }

  private sparks(): GeneratorEntry[] | null {
    const base = this.ctx.weaponLibrary?.() ?? null
    if (!base) return null
    if (!this.field) {
      this.field = new IndexField(base, breakParticles)
      this.files = new EffectFiles(base)
    }
    return this.field.get()
  }

  update(frame: number): void {
    this.gens.begin()
    const gens = this.sparks()
    if (gens?.length && this.files) {
      const ctx = this.ctx
      const inputs = ctx.inputs()
      const fps = Math.max(1, inputs.framesPerSecond)
      const span = Math.max(...gens.map(generatorSeconds))
      ctx.root.updateWorldMatrix(true, false)
      for (const p of ctx.tracks.players) {
        // Alive: the life's own shield. Dead: the shield at the life's last frame, aged since.
        let at = frame
        let state = ctx.tracks.sample(p.xuid, frame)
        if (!state) {
          const end = ctx.tracks.lifeEndBefore(p.xuid, frame)
          if (end === null || (frame - end) / fps > span) continue
          at = end
          state = ctx.tracks.lastLifeBefore(p.xuid, frame)
        }
        if (!state) continue
        ctx.tracks.shield(p.xuid, at, SHIELD)
        if (SHIELD.breakAge < 0) continue
        const age = SHIELD.breakAge + (frame - at) / fps
        if (age > span) continue
        const breakFrame = Math.round(frame - age * fps)
        const [x, y, z] = toThree(state.x, state.y, state.z - ctx.originAboveFloor + BODY_CENTER)
        AT.makeTranslation(x, y, z).premultiply(ctx.root.matrixWorld)
        const ally = inputs.pageAllegiance.ofXuid(p.xuid)
        let team = this.teams.get(p.xuid)
        if (!team) this.teams.set(p.xuid, (team = new THREE.Color()))
        // The disposition entry's fx color (linear), the effects' core ink for an unknown side.
        if (ally === null) team.copy(TEAM.copy(ctx.ink.of(inputs.inks.fx.core)))
        else team.setRGB(...inputs.inks.teamOf(ally).fx)
        const seed = (breakFrame * 2654435761) ^ p.xuid.length
        // Input 6: the sparks grow with the camera's distance (genCameraInput, INFERRED).
        const cam = ctx.cameraPosition?.(CAM)
        const cameraDistance = cam ? cam.distanceTo(CAM2.setFromMatrixPosition(AT)) : undefined
        gens.forEach((gen, gi) => {
          const t = age - Math.max(0, gen.delay?.[0] ?? 0)
          this.gens.play(`${p.xuid}:${breakFrame}:${gi}`, gen, this.files!, AT, t, genSeed(seed, gi, 0), false, 1, 1, { team, normalizedAge: true, cameraDistance })
        })
      }
    }
    this.gens.end()
  }

  dispose(): void {
    this.gens.dispose()
    this.field?.dispose()
    this.field = null
  }
}
