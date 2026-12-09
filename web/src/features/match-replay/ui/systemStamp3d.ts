// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * systemStamp3d.ts — WHAT THE PAGE RUNS ON, for the load reports and freeze records: the WebView2
 * runtime (the `Edg/x.y.z.w` token of the user agent) and the WebGL renderer string
 * (`WEBGL_debug_renderer_info`, which names the adapter ANGLE uses). The host adds the adapters'
 * drivers and the Windows build (system_info.go). Each is read once; nothing here runs per frame.
 */

const gpuNames = new WeakMap<object, string>()
let lastGpu = ''

/**
 * gpuNameOf: the context's renderer string, read once per context and kept. `getParameter` is a
 * round trip to the GPU process, so it is asked at a load's start (LoadProfile3d.noteContext), never
 * at a report's write (it once waited 2.3 s there behind the GPU process's work).
 */
export function gpuNameOf(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
  let name = gpuNames.get(gl)
  if (name === undefined) {
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : ''
    gpuNames.set(gl, name)
  }
  if (name) lastGpu = name
  return name
}

/** webview2Version: the runtime's version from the user agent's `Edg/` token ('' when absent). */
export function webview2Version(ua: string = typeof navigator !== 'undefined' ? navigator.userAgent : ''): string {
  return /\bEdg\/(\d+(?:\.\d+)*)/.exec(ua)?.[1] ?? ''
}

/** pageSystem: the record's page half. `renderer`: the given one, else the last one read. */
export function pageSystem(renderer = ''): { webview2: string; renderer: string } {
  return { webview2: webview2Version(), renderer: renderer || lastGpu }
}

/** Test seam: forget the last renderer string read. */
export function resetSystemStampForTests(): void {
  lastGpu = ''
}
