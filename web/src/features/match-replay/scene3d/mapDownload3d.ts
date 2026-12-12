// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * mapDownload3d.ts — THE MAP'S AND THE VARIANT LAYER'S DOWNLOADS, as the view runs them or as a host
 * page that mounts the scene before its document starts them (`preload3d`).
 *
 * The functions here name the downloaded buffers (hundreds of MB) only inside themselves: an inner
 * closure that outlives a load keeps its whole function's closure context alive (V8), and with it
 * every variable another closure of that function uses.
 */
import { fetchBVHCache } from '@/lib/api/standalone'

import { loadMapModel, type MapModel } from './mapModel'
import { fetchMesh } from './meshFetch'
import { timed } from './perf3d'
import { startPreload, type PreloadWatcher } from './preload3d'
import { getSessionKtx2Loader } from './sessionRenderer3d'
import { fetchVariantBuffer } from './variantLayer'

/**
 * downloadMapModel fetches the map's GLB with its ray-index sidecar and decodes them. A function of
 * its own so the downloaded GLB (hundreds of MB) is named only here.
 */
export async function downloadMapModel(
  meshPath: string,
  onProgress: (loaded: number, total: number) => void,
  onStep: Parameters<typeof loadMapModel>[1],
  ktx2: Parameters<typeof loadMapModel>[2],
  signal: AbortSignal,
  onDownloaded: () => void,
): ReturnType<typeof loadMapModel> {
  const [buffer, bvhCache] = await Promise.all([fetchMesh(meshPath, onProgress, signal), fetchBVHCache(meshPath, signal)])
  onDownloaded()
  return timed('map:load', () => loadMapModel(buffer, onStep, ktx2, bvhCache))
}

/** The registry key of a map's preload: the identity the view's cache keeps the map under. */
export const mapPreloadKey = (identity: string): string => `map:${identity}`
/** The registry key of a variant layer's preload: its served path, where it downloads from. */
export const variantPreloadKey = (variantPath: string): string => `layer:${variantPath}`

/**
 * startMapPreload downloads and decodes the map at `meshPath` for the view that will ask for `identity`
 * (the view takes the task under that key). Reports `bytes`, `downloaded`, then `materials` and `index`
 * steps. Cancelled unused, the decoded map is disposed. Returns the owner's cancel function.
 */
export function startMapPreload(meshPath: string, identity: string): () => void {
  return startPreload<MapModel>(
    mapPreloadKey(identity),
    (report, signal) => downloadMapModel(
      meshPath,
      (loaded, total) => report('bytes', loaded, total),
      (step, done = 0, total = 0) => report(step, done, total),
      getSessionKtx2Loader(),
      signal,
      () => report('downloaded', 1, 1),
    ),
    (model) => model.dispose(),
  )
}

/** What a variant layer's preload holds: its GLB (null when the server has none) and its ray-index sidecar (null when absent). */
export type VariantDownload = { buffer: ArrayBuffer | null; bvhCache: ArrayBuffer | null }

/** startVariantPreload downloads the layer's GLB and sidecar (`bytes` events); the layer's decoding waits for the posed map. Returns the owner's cancel function. */
export function startVariantPreload(variantPath: string): () => void {
  return startPreload<VariantDownload>(variantPreloadKey(variantPath), async (report: PreloadWatcher, signal) => {
    const [buffer, bvhCache] = await Promise.all([
      fetchVariantBuffer(variantPath, signal, (loaded, total) => report('bytes', loaded, total)),
      fetchBVHCache(variantPath, signal),
    ])
    return { buffer, bvhCache }
  })
}
