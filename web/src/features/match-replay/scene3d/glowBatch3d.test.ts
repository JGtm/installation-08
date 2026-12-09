// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { meterPass, setMeterGlow } from './emitterMeter3d'
import { batchGlows, GLOW_BATCH_NAME, glowCandidate, injectGlowRows, orderFreeBlend, planGlowDraws, writeRows } from './glowBatch3d'
import { applySignMask, maskTexture, type SignMask } from './signMask3d'
import { drawnBy } from './surfaceProbe3d'

/** A decoded picture of `size` texels a side (what `textureFacts` reads). */
function picture(size = 4): THREE.Texture {
  return new THREE.Texture({ width: size, height: size } as unknown as HTMLImageElement)
}

/** A map glow as mapModel's `seeThroughGlowMaterial` makes it: unlit, added, no depth write, both sides. */
function glowMaterial(map: THREE.Texture, blending: THREE.Blending = THREE.AdditiveBlending): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, blending })
}

/** One shared vertex buffer (as a map GLB's primitives share theirs): quads along x, 4 vertices each. */
function sharedBuffer(quads: number) {
  const p: number[] = []
  const t: number[] = []
  for (let q = 0; q < quads; q++) {
    const x = q * 40
    p.push(x, 0, 0, x + 1, 0, 0, x, 1, 0, x + 1, 1, 0)
    t.push(0, 0, 1, 0, 0, 1, 1, 1)
  }
  return { position: new THREE.BufferAttribute(new Float32Array(p), 3), uv: new THREE.BufferAttribute(new Float32Array(t), 2) }
}

function surface<M extends THREE.Material>(buffer: ReturnType<typeof sharedBuffer>, quad: number, material: M): THREE.Mesh<THREE.BufferGeometry, M> {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', buffer.position)
  g.setAttribute('uv', buffer.uv)
  const v = quad * 4
  g.setIndex([v, v + 1, v + 2, v + 2, v + 1, v + 3])
  return new THREE.Mesh(g, material)
}

afterEach(() => {
  delete window.__it3dGlowBatches
})

describe('orderFreeBlend', () => {
  it('merges the blends whose result does not depend on order', () => {
    const m = new THREE.MeshBasicMaterial()
    for (const b of [THREE.AdditiveBlending, THREE.MultiplyBlending, THREE.SubtractiveBlending]) {
      m.blending = b
      expect(orderFreeBlend(m)).toBe(true)
    }
    // mapModel's `maximum` glow (melange 6).
    Object.assign(m, { blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor })
    expect(orderFreeBlend(m)).toBe(true)
    // A custom sum that keeps the destination whole, and a product of the destination by the source.
    Object.assign(m, { blendEquation: THREE.AddEquation, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor })
    expect(orderFreeBlend(m)).toBe(true)
    Object.assign(m, { blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor })
    expect(orderFreeBlend(m)).toBe(true)
  })

  it('leaves alone the blends where order changes the image', () => {
    const m = new THREE.MeshBasicMaterial()
    for (const b of [THREE.NormalBlending, THREE.NoBlending]) {
      m.blending = b
      expect(orderFreeBlend(m)).toBe(false)
    }
    // Normal alpha blending written as a custom blend.
    Object.assign(m, { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor })
    expect(orderFreeBlend(m)).toBe(false)
    // A source scaled by the destination.
    Object.assign(m, { blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor })
    expect(orderFreeBlend(m)).toBe(false)
    // Additive color with a normal-blended alpha.
    Object.assign(m, { blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.SrcAlphaFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor })
    expect(orderFreeBlend(m)).toBe(false)
  })
})

describe('glowCandidate', () => {
  const buffer = sharedBuffer(1)
  it('takes an additive glow, and none of the materials that must keep their own draw', () => {
    expect(glowCandidate(surface(buffer, 0, glowMaterial(picture())))).toBe(true)
    // The family glass, a decal (lit, normal blending), a glow that writes depth, an untextured one.
    expect(glowCandidate(surface(buffer, 0, new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })))).toBe(false)
    expect(glowCandidate(surface(buffer, 0, Object.assign(glowMaterial(picture()), { blending: THREE.NormalBlending })))).toBe(false)
    expect(glowCandidate(surface(buffer, 0, Object.assign(glowMaterial(picture()), { depthWrite: true })))).toBe(false)
    expect(glowCandidate(surface(buffer, 0, Object.assign(glowMaterial(picture()), { map: null })))).toBe(false)
    // A data texture is not a picture the array upload copies.
    expect(glowCandidate(surface(buffer, 0, glowMaterial(new THREE.DataTexture(new Uint8Array(64), 4, 4))))).toBe(false)
    const hidden = surface(buffer, 0, glowMaterial(picture()))
    hidden.visible = false
    expect(glowCandidate(hidden)).toBe(false)
    const skinned = new THREE.SkinnedMesh(surface(buffer, 0, glowMaterial(picture())).geometry, glowMaterial(picture()))
    expect(glowCandidate(skinned)).toBe(false)
  })
})

describe('planGlowDraws', () => {
  it('groups by blend, picture size and cell, across materials and pictures', () => {
    const buffer = sharedBuffer(6)
    const node = new THREE.Group()
    const a = surface(buffer, 0, glowMaterial(picture(4)))
    const b = surface(buffer, 0, glowMaterial(picture(4))) // another picture of the same size: same array
    const c = surface(buffer, 0, glowMaterial(picture(8))) // another size: another array
    const max = surface(buffer, 0, glowMaterial(picture(4), THREE.CustomBlending))
    Object.assign(max.material, { blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor })
    const far = surface(buffer, 1, glowMaterial(picture(4))) // 40 u away: another 16 u cell
    const glass = surface(buffer, 0, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false })) // no picture, normal blend
    node.add(a, b, c, max, far, glass)
    const draws = planGlowDraws([a, b, c, max, far, glass], 16)
    const sizes = draws.map((d) => d.meshes.length).sort()
    expect(sizes).toEqual([1, 1, 1, 2])
    expect(draws.find((d) => d.meshes.length === 2)?.meshes).toEqual([a, b])
    // One cell: the far one joins them.
    expect(planGlowDraws([a, b, c, max, far], 0).find((d) => d.meshes.length > 1)?.meshes).toEqual([a, b, far])
  })

  it('keeps apart surfaces of different nodes or render order', () => {
    const buffer = sharedBuffer(1)
    const [n1, n2] = [new THREE.Group(), new THREE.Group()]
    const a = surface(buffer, 0, glowMaterial(picture()))
    const b = surface(buffer, 0, glowMaterial(picture()))
    const c = surface(buffer, 0, glowMaterial(picture()))
    c.renderOrder = 1
    n1.add(a, c)
    n2.add(b)
    expect(planGlowDraws([a, b, c]).every((d) => d.meshes.length === 1)).toBe(true)
  })
})

describe('batchGlows', () => {
  function scene() {
    const buffer = sharedBuffer(3)
    const node = new THREE.Group()
    const shared = picture(4)
    const maps = [shared, shared.clone(), picture(4)] // a uv-animated copy shares its original's image
    maps[1].offset.set(0.25, 0.5)
    const meshes = maps.map((m, q) => surface(buffer, q, glowMaterial(m)))
    meshes[0].material.color.setRGB(2, 1, 0.5)
    node.add(...meshes)
    return { node, meshes, maps }
  }

  it('draws the group as one mesh with every member\'s triangles, and hides the members', () => {
    const { node, meshes } = scene()
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const batches = batchGlows(meshes, 0)
    info.mockRestore()
    const merged = node.children.filter((o) => o.name === GLOW_BATCH_NAME) as THREE.Mesh[]
    expect(merged).toHaveLength(1)
    expect(batches.stats).toMatchObject({ surfaces: 3, merged: 3, meshes: 1, arrays: 1 })
    expect(merged[0].geometry.index?.count).toBe(18)
    expect(merged[0].geometry.getAttribute('position').count).toBe(12)
    // Each member's vertices carry its row.
    expect([...(merged[0].geometry.getAttribute('glowRow').array as Float32Array)]).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2])
    expect(meshes.every((m) => !m.visible && drawnBy(m) === merged[0])).toBe(true)
    expect(window.__it3dGlowBatches).toBe(batches)
    // The A/B switch shows the originals again, and back.
    batches.enabled = false
    expect(merged[0].visible).toBe(false)
    expect(meshes.every((m) => m.visible)).toBe(true)
    batches.enabled = true
    batches.dispose()
    expect(node.children.some((o) => o.name === GLOW_BATCH_NAME)).toBe(false)
    expect(meshes.every((m) => m.visible && drawnBy(m) === null)).toBe(true)
    expect(window.__it3dGlowBatches).toBeUndefined()
  })

  it('reads its row texture: color, layer by image, and the uv transform; rewritten when the animator writes', () => {
    const { node, meshes, maps } = scene()
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    batchGlows(meshes, 0)
    info.mockRestore()
    const merged = node.children.find((o) => o.name === GLOW_BATCH_NAME) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
    const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.basic.vertexShader, fragmentShader: THREE.ShaderLib.basic.fragmentShader }
    merged.material.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
    const rows = shader.uniforms.uGlowRows.value as THREE.DataTexture
    const data = rows.image.data as unknown as Float32Array
    expect([...data.slice(0, 4)]).toEqual([2, 1, 0.5, 0])
    // The copy shares its original's layer; the other picture takes the next.
    expect([data[16 + 3], data[32 + 3]]).toEqual([0, 1])
    // Texels 1 to 3: three's mapTransform columns (offset in the third).
    maps[1].updateMatrix()
    expect([...data.slice(16 + 12, 16 + 15)]).toEqual([...maps[1].matrix.elements.slice(6, 9)].map(Math.fround))
    expect((shader.uniforms.uGlowMap.value as THREE.Texture).image.depth).toBe(2)
    // The animator's write reaches the row at the next render call, once.
    const version = rows.version
    meshes[2].material.color.setRGB(0.25, 0, 0)
    const renderer = { info: { render: { frame: 7 } } } as unknown as THREE.WebGLRenderer
    merged.onBeforeRender(renderer, new THREE.Scene(), new THREE.PerspectiveCamera(), merged.geometry, merged.material, null as unknown as THREE.Group)
    expect(data[32]).toBe(0.25)
    expect(rows.version).toBe(version + 1)
    merged.onBeforeRender(renderer, new THREE.Scene(), new THREE.PerspectiveCamera(), merged.geometry, merged.material, null as unknown as THREE.Group)
    expect(rows.version).toBe(version + 1)
    expect(writeRows({ data, members: meshes, layerOf: new Map([[maps[0].source, 0], [maps[2].source, 1]]) })).toBe(false)
  })

  it('writes each member\'s exposure-meter factor into its row (texel 1\'s spare channel) and reads it there', () => {
    const { node, meshes } = scene()
    setMeterGlow(meshes[1].material, 178.5)
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    batchGlows(meshes, 0)
    info.mockRestore()
    const merged = node.children.find((o) => o.name === GLOW_BATCH_NAME) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
    const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.basic.vertexShader, fragmentShader: THREE.ShaderLib.basic.fragmentShader }
    merged.material.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
    const data = (shader.uniforms.uGlowRows.value as THREE.DataTexture).image.data as unknown as Float32Array
    expect([data[7], data[16 + 7], data[32 + 7]]).toEqual([1, 178.5, 1])
    expect(shader.fragmentShader).toContain('#define METER_GLOW_K ( texelFetch( uGlowRows, ivec2( 1, int( vGlowRow + 0.5 ) ), 0 ).w )')
    expect(shader.fragmentShader).toContain('if ( uMeterPass > 0.5 )')
    expect(shader.uniforms.uMeterPass).toBe(meterPass)
  })

  it('merges holographic signs only when they share one border mask, and draws its coordinate set', () => {
    const buffer = sharedBuffer(4)
    const uv1 = new THREE.BufferAttribute(new Float32Array(buffer.uv.array), 2)
    const node = new THREE.Group()
    const source = new THREE.MeshStandardMaterial({ emissive: new THREE.Color(0.25, 0.22, 0), emissiveIntensity: 1000 })
    const decoded = picture(4)
    const signMask: SignMask = { texture: 0, texCoord: 1, scale: [0.25, 0.5], offset: [0, 0.5], srgb: true, minValue: 0, borderIntensity: 0 }
    const sign = (q: number, mask: THREE.Texture) => {
      const mesh = surface(buffer, q, glowMaterial(picture(4)))
      mesh.geometry.setAttribute('uv1', uv1)
      applySignMask(mesh.material, source, mask, signMask)
      return mesh
    }
    const shared = maskTexture(decoded, signMask)
    const a = sign(0, shared)
    const b = sign(1, shared)
    // The same image under another transform, and another image: their own draws.
    const shifted = sign(2, maskTexture(decoded, { ...signMask, offset: [0.5, 0.5] }))
    const other = sign(3, maskTexture(picture(4), signMask))
    const plain = surface(buffer, 0, glowMaterial(picture(4)))
    node.add(a, b, shifted, other, plain)
    expect([a, b, shifted, other].every((m) => glowCandidate(m))).toBe(true)
    const draws = planGlowDraws([a, b, shifted, other, plain], 0)
    expect(draws.map((d) => d.meshes.length).sort()).toEqual([1, 1, 1, 2])
    expect(draws.find((d) => d.meshes.length === 2)?.meshes).toEqual([a, b])
    // A sign without its coordinate set is no candidate.
    const bare = surface(buffer, 0, glowMaterial(picture(4)))
    applySignMask(bare.material, source, shared, signMask)
    expect(glowCandidate(bare)).toBe(false)
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const batches = batchGlows([a, b, shifted, other, plain], 0)
    info.mockRestore()
    const merged = node.children.find((o) => o.name === GLOW_BATCH_NAME) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
    expect(merged.material.aoMap).toBe(shared)
    expect(merged.geometry.getAttribute('uv1').count).toBe(8)
    const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.basic.vertexShader, fragmentShader: THREE.ShaderLib.basic.fragmentShader }
    merged.material.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
    expect(shader.fragmentShader).toContain('SIGN_DIFFUSE * max( uSignMinValue, uSignBorderIntensity * texture2D( aoMap, vAoMapUv ).g )')
    expect(shader.fragmentShader).toContain('#define SIGN_DIFFUSE glowRowTexel.rgb')
    batches.dispose()
  })

  it('rewrites three\'s basic shader at every line it replaces', () => {
    const shader = { vertexShader: THREE.ShaderLib.basic.vertexShader, fragmentShader: THREE.ShaderLib.basic.fragmentShader }
    expect(injectGlowRows(shader)).toBe(true)
    expect(shader.vertexShader).toContain('vMapUv = ( glowTransform * vec3( MAP_UV, 1 ) ).xy;')
    expect(shader.fragmentShader).toContain('texture( uGlowMap, vec3( vMapUv, glowRowTexel.w ) )')
    expect(shader.fragmentShader).not.toContain('vec4( diffuse, opacity )')
    expect(shader.fragmentShader).not.toContain('#include <map_fragment>')
    expect(injectGlowRows({ vertexShader: 'void main() {}', fragmentShader: 'void main() {}' })).toBe(false)
  })

  it('leaves a lone glow, and a rebuild at another cell splits the group', () => {
    const buffer = sharedBuffer(2)
    const node = new THREE.Group()
    const meshes = [0, 1].map((q) => surface(buffer, q, glowMaterial(picture())))
    node.add(...meshes)
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const batches = batchGlows(meshes, 0)
    expect(batches.stats.meshes).toBe(1)
    expect(batches.rebuild(16)).toMatchObject({ meshes: 0, merged: 0 })
    info.mockRestore()
    expect(meshes.every((m) => m.visible)).toBe(true)
    batches.dispose()
  })
})
