// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { BANNER_ID, installTextureUnitGuard, resetTextureUnitGuardForTests } from './textureUnitGuard3d'

describe('textureUnitGuard3d', () => {
  afterEach(() => resetTextureUnitGuardForTests())

  it("shows one banner on three's texture-unit warning and lets other warnings through", () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    installTextureUnitGuard()
    console.warn('some other warning')
    expect(document.getElementById(BANNER_ID)).toBeNull()
    console.warn('THREE.WebGLTextures: Trying to use 17 texture units while this GPU supports only 16')
    console.warn('THREE.WebGLTextures: Trying to use 17 texture units while this GPU supports only 16')
    const banners = document.querySelectorAll(`#${BANNER_ID}`)
    expect(banners).toHaveLength(1)
    expect(banners[0].textContent).toContain('17 texture units')
    expect(error).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })
})
