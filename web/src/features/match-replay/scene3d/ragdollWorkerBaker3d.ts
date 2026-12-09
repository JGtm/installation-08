// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * ragdollWorkerBaker3d.ts — THE RAGDOLL BAKES ON A WORKER THREAD: one job at a time. A message
 * carries the seed (`RagdollSeed`, the main thread read it from the posed bones); the bake itself
 * (`RagdollJob.fromSeed`, `advance(Infinity)` to done) is the same math as on the main thread,
 * same input, same track to the bit.
 *
 * The map: the whole of it, once. The bakery sends the generation's distinct arrays and bounds
 * trees first ('worldArray', one per message, sliced out of the main thread's frame budget;
 * the map's surfaces share large vertex buffers, so each distinct array and tree goes exactly
 * once) and then every body-surface mesh of the current generation ('worldMesh', one per
 * message, referencing its arrays and tree by id) and the worker keeps it (`worldArray` and
 * `worldMesh` here, `worldSource` in `ragdollWorld3d`): the same `MeshTriangleSource` the main
 * thread runs, on copies of the same meshes in the same order, so the jobs read their own
 * patches (`RagdollJob.fromSeed(seed, world)`) and no 'patch' message is ever posted. A bake
 * whose map moved since the snapshot carries the current matrices (`moved`, by mesh index) and
 * the worker applies them over the snapshot. Until a complete generation has arrived (every
 * array and every mesh) or the bakery chose not to send it (too big), the old request path
 * ('patch' answered as 'tris') keeps working, so nothing breaks.
 *
 * `WorkerBaker` holds the logic (`onMessage`) so the tests can run it without a real worker; the
 * worker entry (`ragdollWorker3d.ts`) only wires it to `self`.
 */
import { RagdollJob, type RagdollBake, type RagdollSeed } from './ragdollBake3d'
import type { TriangleSource } from './ragdollPatch3d'
import { applyWorldMatrices, worldSource, type MovedMatrix, type WorkerWorldArray, type WorkerWorldIn, type WorkerWorldOut, type WorldArray, type WorldSource, type WorldTree } from './ragdollWorld3d'

/** A received `worldArray` entry (its typed array or tree, keyed by its id in the generation). */
type WorldArrayOrTree = WorldArray | WorldTree

/** main -> worker: start baking a death (with the moved meshes' matrices, by index, when any moved since the snapshot); 'tris' feeds it a map chunk. */
export type WorkerInMessage =
  | { type: 'bake'; id: number; seed: RagdollSeed; moved?: MovedMatrix[] }
  | { type: 'tris'; id: number; tris: Float32Array }
  | WorkerWorldArray
  | WorkerWorldIn

/** worker -> main: 'patch' asks for the map around `box` (fallback path); 'done' carries the bake; 'failed'; 'worldReady' confirms a generation. */
export type WorkerOutMessage =
  | { type: 'patch'; id: number; box: [number, number, number, number, number, number] }
  | { type: 'done'; id: number; bake: RagdollBake }
  | { type: 'failed'; id: number }
  | WorkerWorldOut

/**
 * WorkerBaker: the worker-side messages, one job at a time. `post` is the message sink (the
 * worker's `postMessage`, with the transfer list). With no world generation complete yet (every
 * distinct array and tree, then every mesh), a job has no map: it waits for the chunks the main
 * thread reads ('tris'). With one, it reads its own (`RagdollJob.fromSeed(seed, world)`): no
 * 'patch' is posted.
 */
export class WorkerBaker {
  private job: RagdollJob | null = null
  private id = 0
  /** The current generation: its meshes, index `i` filled, and its distinct arrays and trees;
   *  `world` is complete once every array, tree and mesh of `count` is in. */
  private gen = 0
  private received = new Map<number, WorkerWorldIn['mesh']>()
  private receivedArrays = new Map<number, WorldArrayOrTree>()
  /** The generation's expected mesh count (every 'worldMesh' of it carries it). */
  private meshCount = 0
  private world: WorldSource | null = null
  private readonly post: (msg: WorkerOutMessage, transfer?: Transferable[]) => void

  constructor(post: (msg: WorkerOutMessage, transfer?: Transferable[]) => void) {
    this.post = post
  }

  /** onMessage: 'bake' starts the job (a 'tris' feeds the one waiting for its chunk; 'worldArray' and 'worldMesh' grow the map). */
  onMessage(msg: WorkerInMessage): void {
    if (msg.type === 'worldArray') {
      this.worldArray(msg)
      return
    }
    if (msg.type === 'worldMesh') {
      this.worldMesh(msg)
      return
    }
    if (msg.type === 'bake') {
      this.id = msg.id
      const world = this.worldFor(msg.moved)
      this.job = RagdollJob.fromSeed(msg.seed, world)
      this.run()
      return
    }
    if (msg.type !== 'tris') return
    if (msg.id !== this.id || !this.job || this.job.pendingPatch === null) return
    this.job.supplyPatch(msg.tris)
    this.run()
  }

  /**
   * worldArray stores a generation's distinct array or tree `i` (the map's surfaces share their
   * vertex buffers, so each distinct one is sent once and every mesh references it by id); the
   * world builds only when the last of its arrays AND meshes is in.
   */
  private worldArray(msg: WorkerWorldArray): void {
    if (msg.gen < this.gen) return
    if (msg.gen > this.gen) {
      this.gen = msg.gen
      this.received = new Map()
      this.receivedArrays = new Map()
      this.meshCount = 0
      this.world = null
    }
    this.receivedArrays.set(msg.i, msg.array)
    this.tryCompleteWorld(msg.gen)
  }

  /**
   * worldMesh stores a generation's mesh `i` (referencing the generation's arrays and trees by
   * id); on the last one it builds the world (the same source the main thread uses, over the
   * copies) and confirms it with 'worldReady'. Meshes of an older generation are dropped (their
   * bake answers, if any, are dropped on arrival).
   */
  private worldMesh(msg: WorkerWorldIn): void {
    if (msg.gen < this.gen) return
    if (msg.gen > this.gen) {
      this.gen = msg.gen
      this.received = new Map()
      this.receivedArrays = new Map()
      this.meshCount = 0
      this.world = null
    }
    this.received.set(msg.i, msg.mesh)
    this.meshCount = msg.count
    this.tryCompleteWorld(msg.gen)
  }

  /** tryCompleteWorld builds the world once the last array and the last mesh of `gen` have arrived. */
  private tryCompleteWorld(gen: number): void {
    if (this.world) return
    if (this.meshCount === 0 || this.received.size < this.meshCount) return
    if (this.receivedArrays.size === 0) return
    const all = Array.from(this.receivedArrays.values())
    const worldArrays = all.filter((a): a is WorldArray => !('roots' in a))
    const worldTrees = all.filter((a): a is WorldTree => 'roots' in a)
    const meshes = Array.from({ length: this.meshCount }, (_, i) => this.received.get(i) as WorkerWorldIn['mesh']) // in the sent order
    this.world = worldSource(worldArrays, worldTrees, meshes)
    this.post({ type: 'worldReady', gen })
  }

  /**
   * worldFor: the job's map. With a complete generation, the world itself (its meshes' matrices
   * back at the snapshot, then the `moved` meshes at their current matrices); without one, null: the job stops at its first patch and waits for 'tris'.
   */
  private worldFor(moved?: MovedMatrix[]): TriangleSource | null {
    const w = this.world
    if (!w) return null
    applyWorldMatrices(w, moved) // the snapshot, then the meshes moved since it
    return w.source
  }

  /** run advances the job until it is done, failed, or waits for a patch. */
  private run(): void {
    const job = this.job
    if (!job) return
    const bake = job.advance(Infinity)
    if (job.failed) {
      this.job = null
      this.post({ type: 'failed', id: this.id })
      return
    }
    if (job.pendingPatch) {
      const min = job.pendingPatch.min
      const max = job.pendingPatch.max
      this.post({ type: 'patch', id: this.id, box: [min.x, min.y, min.z, max.x, max.y, max.z] })
      return
    }
    if (bake) {
      this.job = null
      this.post({ type: 'done', id: this.id, bake }, [bake.rot.buffer as ArrayBuffer, bake.pelvis.buffer as ArrayBuffer])
    }
  }
}
