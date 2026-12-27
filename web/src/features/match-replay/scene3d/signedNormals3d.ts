// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * signedNormals3d.ts — A NORMAL MAP IN THE GAME'S OWN BLOCKS ON A STANDARD MATERIAL.
 *
 * The weapon, first-person and armor libraries hand on a painted surface's normal map as the game
 * stores it: signed BC5, X and Y in -1..1, Z rebuilt by whoever reads it (`ktx2Textures3d.bcTexture`).
 * three's tangent-space chunk expects three channels in 0..1 and would read that map's missing blue
 * as a normal pointing into the surface.
 *
 * `tangentNormal` tells the two kinds apart by the sample alone: the missing channel of a
 * two-channel format is exactly 0, a three-channel tangent map's blue is at least 0.5. So the paint
 * shader (`armorMaterial3d`) and its merged form (`armorMerged3d`) need no define, no uniform and no
 * second program for it, and a library built before still draws.
 *
 * `RawSurfaceMaterial` is what a raw surface (`extras.surfaceBrute`) is loaded as, for every frame
 * it is drawn without its paint (before a coat arrives, the default armor's tint, a rig's bare
 * arms): a standard material whose program reads such a map. Its hooks are made by its constructor,
 * so every copy (`clone`, `cloneMaterial`) has its own. With another kind of normal map, or none, it
 * compiles to three's own program.
 */
import * as THREE from 'three'

/** The extras key of a raw surface's material (`himap.CleSurfaceBrute`). */
export const RAW_SURFACE = 'surfaceBrute'

/** isSignedNormal: the texture is a signed two-channel normal map (`bcTexture`'s BC5): its samples
 *  run -1..1, the layered shaders remap them to the 0..1 convention of the encoded maps. */
export function isSignedNormal(texture: THREE.Texture | null | undefined): boolean {
  return texture?.format === THREE.SIGNED_RED_GREEN_RGTC2_Format
}

/** glsl: the vector a tangent-space normal map holds, from its sample `s` (see the file's head). */
export const TANGENT_NORMAL = /* glsl */ `
vec3 tangentNormal( vec3 s ) {
  return s.z > 0.0 ? s * 2.0 - 1.0 : vec3( s.xy, sqrt( max( 0.0, 1.0 - dot( s.xy, s.xy ) ) ) );
}`

/** The chunk of three's fragment shader that reads the normal map. */
export const NORMAL_MAPS_INCLUDE = '#include <normal_fragment_maps>'

/** glsl: that chunk (r170) with its tangent-space sample read by `tangentNormal`; its other kinds stay three's. */
export const TANGENT_NORMAL_MAPS = /* glsl */ `
#ifdef USE_NORMALMAP_TANGENTSPACE
  vec3 mapN = tangentNormal( texture2D( normalMap, vNormalMapUv ).xyz );
  mapN.xy *= normalScale;
  normal = normalize( tbn * mapN );
#else
  ${NORMAL_MAPS_INCLUDE}
#endif`

/** three's own key of a material without hooks, and the key of one that reads a signed map. */
const PLAIN_KEY = THREE.Material.prototype.onBeforeCompile.toString()
const SIGNED_KEY = 'signed-normal-v1'

/** A raw surface as loaded (see the file's head). */
export class RawSurfaceMaterial extends THREE.MeshStandardMaterial {
  constructor(parameters?: THREE.MeshStandardMaterialParameters) {
    super(parameters)
    this.onBeforeCompile = (shader) => {
      if (!isSignedNormal(this.normalMap)) return
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>${TANGENT_NORMAL}`)
        .replace(NORMAL_MAPS_INCLUDE, TANGENT_NORMAL_MAPS)
    }
    this.customProgramCacheKey = () => (isSignedNormal(this.normalMap) ? SIGNED_KEY : PLAIN_KEY)
  }
}
