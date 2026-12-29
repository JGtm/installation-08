// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * sessionAssetCache3d.ts — the ONE session cache (`sessionCache3d`) that the 3D view's load path
 * reads and fills for the resources that cost the most to rebuild: the parsed map, a variant layer,
 * and the armor and weapon model libraries. Entries are keyed by the identity the server uses for
 * that build (the served path; for the map, the identity a host gives, `mapIdentityOf`), so the second
 * match on the same map, or reopening it, finds its map and libraries already decoded and uploaded — only the match-specific state (players, action
 * layers, dress-up) is rebuilt.
 *
 * Every resource kind shares one byte budget (`DEFAULT_CACHE_CAP_BYTES`): a key is tagged by kind
 * (`map:`, `layer:`, `armor-lib:`, `weapon-lib:`) so the LRU competes fairly across them instead of
 * each kind keeping its own cap.
 */
import type { MapModel, SurfaceModel } from './mapModel'
import type { ArmorLibrary } from './armorLibrary3d'
import type { WeaponModels } from './weaponModels3d'
import { DEFAULT_CACHE_CAP_BYTES, SessionCache3d } from './sessionCache3d'
import { levelTrialSignature } from './levelOverrides3d'
import { surfaceModelBytes, textureBytes } from './sessionResourceBytes3d'

/** The one process-wide cache; a test that needs a clean slate calls `sessionAssetCache.clear()`. */
export const sessionAssetCache = new SessionCache3d(DEFAULT_CACHE_CAP_BYTES, 'it3d:session-cache')

<<<<<<< HEAD
/**
 * The map's key for an `identity` (a served path, or a `mapIdentityOf`); with level trial rows set
 * (`levelOverrides3d`), tagged by them, so a changed trial rebuilds the map.
 */
export const mapModelKey = (identity: string): string => {
||||||| 0a04345d
/** The map's key; with level trial rows set (`levelOverrides3d`), tagged by them, so a changed trial rebuilds the map. */
export const mapModelKey = (meshPath: string): string => {
=======
/** The map's key; with level trial rows set (`levelOverrides3d`), tagged by them, so a changed trial rebuilds the map. */
/** (`meshPath` here and below: the map file's own address, `mapFileAddress`, shared by every match on the map.) */
export const mapModelKey = (meshPath: string): string => {
>>>>>>> 4a2f260e
  const trial = levelTrialSignature()
  return trial ? `map:${identity}#trial-${trial}` : `map:${identity}`
}

/**
 * mapIdentityOf: the cache identity of a map a host names: the map and the texture quality, nothing of the
 * match. The served path carries the match id, so keyed by it two matches on one map would each keep a copy.
 * It never equals a served path, so the two kinds of identity cannot meet in one entry.
 */
export const mapIdentityOf = (mapKey: string, quality: string): string => `id:${mapKey}|${quality}`
/**
 * layerIdentityOf: the cache identity of a variant layer a host names by the shared file the server holds it in
 * (the variant state's `identity`). Two matches whose layers are the same file give the same identity, so the second finds
 * the first's decoded layer. It never equals a served path, so the two kinds of identity cannot meet in one entry.
 */
export const layerIdentityOf = (sharedName: string): string => `shared:${sharedName}`
/** The layer's key for an `identity`: a served path, or a `layerIdentityOf`. */
export const layerModelKey = (identity: string): string => `layer:${identity}`
export const armorLibraryKey = (base: string): string => `armor-lib:${base}`
export const weaponModelsKey = (base: string): string => `weapon-lib:${base}`
/** The weapon-coating library (`ArmorLibrary` pointed at the weapons folder, `armory3d.ts`'s
 *  `libraryArme`): swatches, coating tables and weapon-piece GLBs, kept separate from `weapon-lib`
 *  (the held/world weapon MODELS, `WeaponModels`) even though both read the same served folder. */
export const weaponCoatLibraryKey = (base: string): string => `weapon-coat-lib:${base}`

/**
 * evictOtherMaps: at a match open, disposes every released map except the one this match uses
 * (`identity`, as for `mapModelKey`); the libraries stay. A kept map is cheap to reopen
 * only in download and decode: the measured reopens (load reports, 2026-12-02: Live Fire "map in the
 * session's cache" 60-81 s against 65-84 s cold) pay their time in program compiles, while each kept
 * map held 1-2 GB of heap and GPU memory that its byte estimate does not count (BVH, the copies
 * attach makes) and four opens lost the WebGL context.
 */
export function evictOtherMaps(identity: string): string[] {
  return sessionAssetCache.evictUnpinned(['map:'], new Set([mapModelKey(identity)]))
}

/** evictOtherLayers: the same for the variant layers, at a layer's load (`useVariantLayer`); `identity` as for `layerModelKey`. */
export function evictOtherLayers(identity: string): string[] {
  return sessionAssetCache.evictUnpinned(['layer:'], new Set([layerModelKey(identity)]))
}

/** cachedMapModel: the cached map for `identity`, undefined on a miss (the caller must load and `set` it). */
export function cachedMapModel(identity: string): MapModel | undefined {
  return sessionAssetCache.get<MapModel>(mapModelKey(identity))
}

/** storeMapModel: caches a freshly loaded map model under `identity`, sized by `mapModelBytes`. */
export function storeMapModel(identity: string, model: MapModel): void {
  sessionAssetCache.set(mapModelKey(identity), {
    value: model,
    bytes: mapModelBytes(model),
    dispose: (m) => m.dispose(),
  })
}

/**
 * mapModelBytes: what a map keeps, counted once: its surfaces under its root (vertices, indexes,
 * ray index, textures), plus what it keeps beside them, read by no material property: the baked
 * light's atlas (shader uniforms) and the sky's texture.
 */
export function mapModelBytes(model: Pick<MapModel, 'root' | 'baked' | 'ciel'>): number {
  let bytes = surfaceModelBytes(model.root)
  if (model.baked) bytes += textureBytes(model.baked.atlas.irradiance)
  if (model.ciel?.texture) bytes += textureBytes(model.ciel.texture)
  return bytes
}

/** cachedLayerModel / storeLayerModel: the variant layer, keyed by its `identity` (its served path, or a `layerIdentityOf`). */
export function cachedLayerModel(identity: string): SurfaceModel | undefined {
  return sessionAssetCache.get<SurfaceModel>(layerModelKey(identity))
}

export function storeLayerModel(identity: string, layer: SurfaceModel): void {
  sessionAssetCache.set(layerModelKey(identity), {
    value: layer,
    bytes: surfaceModelBytes(layer.root),
    dispose: (l) => l.dispose(),
  })
}

/** cachedArmorLibrary / storeArmorLibrary: the armor-piece library, keyed by its served folder (`piecesPath`). */
export function cachedArmorLibrary(base: string): ArmorLibrary | undefined {
  return sessionAssetCache.get<ArmorLibrary>(armorLibraryKey(base))
}

/**
 * storeArmorLibrary caches `library` under `base`, sized by `library.loadedBytes()`. Its own GLB
 * roots and swatches arrive asynchronously (`file`/`swatch` are lazy), so this is only what has
 * loaded SO FAR: `library`'s own `onGrowth` callback (constructor param) is meant to call this
 * again on every new piece or swatch, which re-sizes the SAME cache entry without disposing it
 * (`SessionCache3d.set`'s same-value path) — without that, a library that keeps growing after its
 * first store would stay underestimated, exactly the `bytes: 0` problem this replaces.
 */
export function storeArmorLibrary(base: string, library: ArmorLibrary): void {
  sessionAssetCache.set(armorLibraryKey(base), {
    value: library,
    bytes: library.loadedBytes(),
    dispose: (lib) => lib.dispose(),
  })
}

/** cachedWeaponCoatLibrary / storeWeaponCoatLibrary: the weapon-coating library (swatches, coating
 *  tables, weapon-piece GLBs), kept across matches like `armor-lib` (see `weaponCoatLibraryKey`). */
export function cachedWeaponCoatLibrary(base: string): ArmorLibrary | undefined {
  return sessionAssetCache.get<ArmorLibrary>(weaponCoatLibraryKey(base))
}

export function storeWeaponCoatLibrary(base: string, library: ArmorLibrary): void {
  sessionAssetCache.set(weaponCoatLibraryKey(base), {
    value: library,
    bytes: library.loadedBytes(),
    dispose: (lib) => lib.dispose(),
  })
}

/** cachedWeaponModels / storeWeaponModels: the weapon/Spartan/equipment model library, keyed by its served folder. */
export function cachedWeaponModels(base: string): WeaponModels | undefined {
  return sessionAssetCache.get<WeaponModels>(weaponModelsKey(base))
}

/** storeWeaponModels caches `models` under `base`, sized by `models.loadedBytes()` (see `storeArmorLibrary`). */
export function storeWeaponModels(base: string, models: WeaponModels): void {
  sessionAssetCache.set(weaponModelsKey(base), {
    value: models,
    bytes: models.loadedBytes(),
    dispose: (m) => m.dispose(),
  })
}
