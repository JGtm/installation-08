// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * ragdollWorker3d.ts — THE WORKER THREAD THAT BAKES THE DEATHS (`WorkerBaker`). It has no
 * scene: the map the bodies need is read on the main thread and sent as chunks ('tris'), and the
 * bakes' tracks come back as 'done' (the `rot` and `pelvis` buffers transferred).
 */
import { WorkerBaker, type WorkerInMessage } from './ragdollWorkerBaker3d'

const baker = new WorkerBaker((msg, transfer) => (self as unknown as Worker).postMessage(msg, transfer ?? []))

self.onmessage = (e: MessageEvent) => baker.onMessage(e.data as WorkerInMessage)
