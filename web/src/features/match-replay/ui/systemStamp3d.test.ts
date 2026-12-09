// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
import { afterEach, describe, expect, it } from 'vitest'

import { gpuNameOf, pageSystem, resetSystemStampForTests, webview2Version } from './systemStamp3d'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 Edg/158.0.4370.61'

describe('systemStamp3d', () => {
  afterEach(() => resetSystemStampForTests())

  it('reads the WebView2 version from the Edg token', () => {
    expect(webview2Version(UA)).toBe('158.0.4370.61')
    expect(webview2Version('Mozilla/5.0 Chrome/158.0.0.0')).toBe('')
  })

  it('reads the renderer string once per context and remembers the last', () => {
    let asked = 0
    const gl = {
      getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 0x9246 }),
      getParameter: () => { asked++; return 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 Direct3D11)' },
    } as unknown as WebGL2RenderingContext
    expect(pageSystem().renderer).toBe('')
    expect(gpuNameOf(gl)).toContain('RTX 4080')
    gpuNameOf(gl)
    expect(asked).toBe(1)
    expect(pageSystem().renderer).toContain('RTX 4080')
    expect(pageSystem('other').renderer).toBe('other')
  })
})
