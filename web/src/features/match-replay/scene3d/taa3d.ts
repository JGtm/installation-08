// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
/**
 * taa3d.ts — THE GAME'S TEMPORAL ANTI-ALIASING, step 1 (Library frame-passes.md section 7).
 *
 * The game resolves every frame on the HDR image, after the exposure metering and before the
 * bloom, from three things it draws for that purpose:
 *  - a jittered projection: the Halton (2, 3) pair of frame & 7, as a sub-pixel offset of
 *    `h - 0.5` pixels (`taa_jitter_kernel` 3, `taa_jitter_scale` 1; exe `0x140722b10`);
 *  - a velocity buffer: the moving objects' own (`taaMovers3d`, from their previous transforms,
 *    where the game's draws set stencil bit 3), and elsewhere the camera's, from the depth
 *    reprojected through the previous frame's view (`GenerateVelocityBufferPass`, compute
 *    `1d61c96f`), in the game's own 10-bit square-root encoding (so a zero, an overflow and the
 *    quantization behave as the game's);
 *  - the resolve (`5970bd7a`, zone clip 1, variable blending), with the velocity dilation and the
 *    compressed depth (`4556a5e2`) folded into it: the dilation reads only the undilated depth
 *    and velocity of the pixel and its four neighbours, so the result is the same per pixel.
 *
 * The objects' velocity is step 2 (`taaMovers3d`): the Spartans, the first-person rig, the vehicles
 * and the projectiles. The reactive mask (velocity alpha 0) and the dithered timer (alpha 1/3) are
 * not written yet, so `a` and `t` stay 0 and the code paths that read them are the game's
 * constant-0 ones.
 *
 * DEV TOGGLE: off unless `window.__it3dTaa === true` (the anti-aliasing stays SMAA). The programs
 * are compiled and drawn once in the first composer render (the warm-up) whatever the toggle says,
 * so switching it on links nothing. The first frame after it (or any frame the TAA did not draw)
 * is a reset: the game's B-spline-filtered current frame, visibly soft. A still view converges
 * over some dozens of frames at b = 0.1, so a paused view must be awake (`window.__it3dWake`) for
 * them; `framesValid` counts them. No off switch ships: when the TAA is approved the toggle and
 * SMAA go in the same change.
 */
import * as THREE from 'three'
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js'
import { TAA_ENCODE_AXIS_GLSL, TaaMovers } from './taaMovers3d'

declare global {
  interface Window {
    /** Dev A/B: true draws the TAA (and skips SMAA); anything else keeps SMAA. */
    __it3dTaa?: boolean
  }
}

/** The x Halton table at `0x143cef660` (base 2, indices 1 to 8). */
export const TAA_HALTON_X = [0.5, 0.25, 0.75, 0.125, 0.625, 0.375, 0.875, 0.0625] as const
/** The y Halton table at `0x143cef620` (base 3, indices 1 to 8). */
export const TAA_HALTON_Y = [1 / 3, 2 / 3, 1 / 9, 4 / 9, 7 / 9, 2 / 9, 5 / 9, 8 / 9] as const

/** `taa_jitter_scale` (registered default 1). */
export const TAA_JITTER_SCALE = 1
/** `taa_blend_value` (0.1): tcBlendValue, the current frame's weight at rest. */
export const TAA_BLEND_VALUE = 0.1
/** `taa_antiflicker` (10): tcAntiFlicker. */
export const TAA_ANTIFLICKER = 10
/** `taa_antiflicker_history_bias` (0.8, registered at `0x1402cec00`): tcAntiFlickerHistoryBias. */
export const TAA_ANTIFLICKER_HISTORY_BIAS = 0.8
/** `taa_depth_occlusion` (0.02, registered at `0x1402cec30`): tcDepthOcclusion. */
export const TAA_DEPTH_OCCLUSION = 0.02
/**
 * tcHistorySharpness: `taa_sobel_sharpness` (1.8). INFERRED: no other registered value is near the
 * history unsharp step, but the setting's name says Sobel and no Sobel kernel is in the listings.
 */
export const TAA_HISTORY_SHARPNESS = 1.8

/** taaJitterPixels: the frame's jitter in pixels (x right, y up), `h - 0.5` of the Halton pair of `frame & 7`. */
export function taaJitterPixels(frame: number): [number, number] {
  const i = frame & 7
  return [(TAA_HALTON_X[i] - 0.5) * TAA_JITTER_SCALE, (TAA_HALTON_Y[i] - 0.5) * TAA_JITTER_SCALE]
}

/**
 * encodeTaaVelocity: one axis of the velocity buffer, in pixels, as the game stores it
 * (`1d61c96f`): `32 sign(v) sqrt|v| + 512` in a 10-bit unorm, as the integer 0 to 1023. Above
 * 1023 it is 0 (the shader's select), below 0 the unorm clamps it to 0: both read as invalid.
 */
export function encodeTaaVelocity(px: number): number {
  if (!Number.isFinite(px)) return 0
  const n = 32 * Math.sign(px) * Math.sqrt(Math.abs(px)) + 512
  return n > 1023 ? 0 : Math.floor(Math.min(1023, Math.max(0, n)) + 0.5)
}

/** decodeTaaVelocity: the resolve's decode (`5970bd7a`): `e = n - 512`, `sign(e) e^2 / 1024` pixels. */
export function decodeTaaVelocity(n: number): number {
  const e = n - 512
  return (Math.sign(e) * e * e) / 1024
}

/** taaWanted: the dev toggle. */
export function taaWanted(): boolean {
  return typeof window !== 'undefined' && window.__it3dTaa === true
}

const FULL_SCREEN_VERTEX = 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }'

/**
 * The camera velocity (`1d61c96f`): the pixel's depth, its jitter removed, reprojected by
 * `uReproject` (previous view-projection times the inverse of this one, both unjittered); the
 * screen delta in pixels per axis, and the change of sqrt reversed depth, each in the game's
 * 10-bit encoding (as integers); alpha 2 of 3 (the camera pass's 2/3). Only where no moving
 * object drew (`tObjects` alpha 0): the game's camera pass skips the pixels with stencil bit 3.
 */
const VELOCITY_FRAGMENT = /* glsl */ `
uniform highp sampler2D tDepth;
uniform highp sampler2D tObjects;
uniform mat4 uReproject;
uniform vec2 uJitterNdc;
uniform vec2 uSize;
uniform float uDepthScale;
layout(location = 0) out highp vec4 outVelocity;
${TAA_ENCODE_AXIS_GLSL}
void main() {
  vec4 moving = texelFetch(tObjects, ivec2(gl_FragCoord.xy), 0);
  if (moving.a > 0.5) { outVelocity = moving; return; }
  float d = texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).r;
  vec2 ndc = gl_FragCoord.xy / uSize * 2.0 - 1.0 - uJitterNdc;
  vec4 prev = uReproject * vec4(ndc, d * 2.0 - 1.0, 1.0);
  vec2 move = 0.5 * (prev.xy / prev.w - ndc) * uSize;
  // Reversed depth (near / distance, the game's convention): 1 - d (1 - near / far) here; the
  // previous frame's is this one over prev.w (the ratio of the two distances).
  float rev = 1.0 - d * uDepthScale;
  outVelocity = vec4(encodeAxis(move.x), encodeAxis(move.y), encodeDepthDelta(rev, rev / prev.w), 2.0);
}`

/**
 * The resolve (`5970bd7a`), with the dilation (`4556a5e2`) first. Line references are to the
 * DXIL listings in `%TEMP%\\infinite-library-dxc\\sweep\\`.
 */
const RESOLVE_FRAGMENT = /* glsl */ `
uniform highp sampler2D tColor;
uniform highp sampler2D tDepth;
uniform highp sampler2D tVelocity;
uniform highp sampler2D tHistory;
uniform highp sampler2D tHistoryAux;
uniform vec2 uSize;
uniform vec2 uJitterPx;
uniform float uDepthScale;
uniform float uBlendValue;
uniform float uAntiFlicker;
uniform float uHistoryBias;
uniform float uDepthOcclusion;
uniform float uHistorySharpness;
uniform float uFovChange;
uniform float uHistoryValid;
uniform float uExposure;
layout(location = 0) out highp vec4 outColor;
layout(location = 1) out highp vec4 outAux;

const vec3 LUMA = vec3(0.3086, 0.6094, 0.0820);

float decodeAxis(float n) { float e = n - 512.0; return sign(e) * e * e / 1024.0; }
float reversedDepth(ivec2 p, ivec2 hi) { return 1.0 - texelFetch(tDepth, clamp(p, ivec2(0), hi), 0).r * uDepthScale; }
// Colours are compared in the game's units: its frame is already exposed (pvExposure) when the
// TAA runs, ours is exposed after it, and the antiflicker (x10) and variable blending (x30) act on
// absolute differences.
vec3 colorAt(ivec2 p, ivec2 hi) { return texelFetch(tColor, clamp(p, ivec2(0), hi), 0).rgb * uExposure; }
vec3 historyAt(vec2 uv) { return textureLod(tHistory, uv, 0.0).rgb * uExposure; }
float unorm10(float v) { return floor(clamp(v, 0.0, 1.0) * 1023.0 + 0.5) / 1023.0; }

void main() {
  ivec2 hi = ivec2(uSize) - 1;
  ivec2 p = ivec2(gl_FragCoord.xy);

  // THE DILATION (4556a5e2). Per axis pair, the pixel keeps itself when it is at least about as
  // near as the pair's mean (> 0.495 of their sum), and is a thin feature when it is nearer than
  // both by 5%; else the nearer neighbour wins. The nearer axis result wins overall.
  float own = reversedDepth(p, hi);
  float dW = reversedDepth(p + ivec2(-1, 0), hi);
  float dE = reversedDepth(p + ivec2(1, 0), hi);
  float dA = reversedDepth(p + ivec2(0, 1), hi); // the row above on screen (the game's y - 1)
  float dB = reversedDepth(p + ivec2(0, -1), hi);
  float keyH = own; ivec2 offH = ivec2(0); bool thinH = false; float farH = 1.0;
  if (own > 0.495 * (dW + dE)) { thinH = 0.95 * own > dW && 0.95 * own > dE; if (thinH) farH = min(dW, dE); }
  else if (dW > dE) { keyH = dW; offH = ivec2(-1, 0); } else { keyH = dE; offH = ivec2(1, 0); }
  float keyV = own; ivec2 offV = ivec2(0); bool thinV = false; float farV = farH;
  if (own > 0.495 * (dA + dB)) { thinV = 0.95 * own > dA && 0.95 * own > dB; if (thinV) farV = min(dA, dB); }
  else if (dA > dB) { keyV = dA; offV = ivec2(0, 1); } else { keyV = dB; offV = ivec2(0, -1); }
  bool useH = keyH > keyV;
  float key = useH ? keyH : keyV;
  ivec2 off = useH ? offH : offV;
  vec4 vel = texelFetch(tVelocity, p, 0);
  vec2 ownPx = vec2(decodeAxis(vel.x), decodeAxis(vel.y));
  // CompressedDepth: x the winner's sqrt depth; y the pixel's own, or for a still thin feature the
  // farther neighbour's depth as the game stores it (not square-rooted, 4556a5e2 %309/%361).
  float cdX = sqrt(max(key, 0.0));
  float cdY = (thinH || thinV) && abs(ownPx.x) + abs(ownPx.y) < 0.3 ? farV : sqrt(max(own, 0.0));
  if (key > own) {
    vec4 nearer = texelFetch(tVelocity, clamp(p + off, ivec2(0), hi), 0);
    vec2 d = ownPx - vec2(decodeAxis(nearer.x), decodeAxis(nearer.y));
    float l1 = abs(d.x) + abs(d.y);
    if (l1 > 0.25) vel = nearer;
    if (l1 > 0.3) cdY = cdX;
  }

  // THE RESOLVE (5970bd7a).
  bool invalid = vel.x == 0.0 || vel.y == 0.0;
  bool noDelta = vel.z == 0.0;
  vec2 movePx = vec2(decodeAxis(vel.x), decodeAxis(vel.y));
  float m = max(abs(movePx.x), abs(movePx.y));
  vec2 texel = 1.0 / uSize;
  vec2 hUv = (vec2(p) + 0.5 + movePx) * texel;

  // The current 3x3 around the pixel (the jitter is under half a pixel: the read point is in it).
  vec3 c = colorAt(p, hi);
  vec3 cW = colorAt(p + ivec2(-1, 0), hi), cE = colorAt(p + ivec2(1, 0), hi);
  vec3 cB = colorAt(p + ivec2(0, -1), hi), cA = colorAt(p + ivec2(0, 1), hi);
  vec3 cBW = colorAt(p + ivec2(-1, -1), hi), cBE = colorAt(p + ivec2(1, -1), hi);
  vec3 cAW = colorAt(p + ivec2(-1, 1), hi), cAE = colorAt(p + ivec2(1, 1), hi);

  // History: bilinear centre and four taps one texel out, then the unsharp step (lines 536-605).
  vec3 h = historyAt(hUv);
  vec3 hA = historyAt(hUv + vec2(0.0, texel.y));
  vec3 hB = historyAt(hUv - vec2(0.0, texel.y));
  vec3 hE = historyAt(hUv + vec2(texel.x, 0.0));
  vec3 hW = historyAt(hUv - vec2(texel.x, 0.0));
  vec2 k2 = uHistorySharpness * abs(fract(hUv * uSize) - 0.5);
  vec3 hs = h + 0.5 * k2.x * (h - 0.5 * (hW + hE)) + 0.5 * k2.y * (h - 0.5 * (hA + hB));

  // Antiflicker terms on luma (lines 689-715, %568-%605): per axis the SMALLEST of the pixel's
  // differences (FMin, dx.op 36), so only a feature unlike both its neighbours (a one-pixel line or
  // dot) counts, never a one-sided edge.
  float lc = dot(c, LUMA), lW = dot(cW, LUMA), lE = dot(cE, LUMA), lA = dot(cA, LUMA), lB = dot(cB, LUMA);
  float cH = min(min(abs(lE - lc), abs(lW - lc)), abs(lc - 0.5 * (lW + lE)));
  float cV = min(min(abs(lA - lc), abs(lB - lc)), abs(lc - 0.5 * (lA + lB)));
  float lh = dot(h, LUMA);
  float hH = min(abs(dot(hW, LUMA) - lh), abs(dot(hE, LUMA) - lh));
  float hV = min(abs(dot(hB, LUMA) - lh), abs(dot(hA, LUMA) - lh));
  float flicker = clamp(uAntiFlicker * (abs(cH - cV) - uHistoryBias * (hH + hV)), 0.0, 1.0);

  // The blend: b is the current frame's weight.
  float b = uBlendValue;
  bool offscreen = abs(hUv.x - 0.5) > 0.5 || abs(hUv.y - 0.5) > 0.5;
  if (invalid || offscreen || uHistoryValid < 0.5) b = 1.0;
  b = min(1.0, b + uFovChange);
  vec4 aux = textureLod(tHistoryAux, hUv, 0.0);
  // Depth occlusion: the history's surface, carried to this frame by the depth delta, in front of
  // this pixel's dilated depth (reversed: larger is nearer) resets it.
  if (uDepthOcclusion > 0.0) {
    float carried = noDelta ? aux.z : aux.z + (vel.z - 512.0) / (1023.0 * 32.0);
    float o = noDelta ? uDepthOcclusion * 8.0 : uDepthOcclusion;
    if (carried - cdX > o * cdX + 1.0 / 1024.0) b = 1.0;
  }
  // Reactive (the mask is 0 without object velocity; the history's is read as the game does).
  float reactive = aux.y;
  b += (1.0 - b) * reactive;

  // The current colour at the unjittered point: f is where it falls between pixel centres.
  vec2 f = fract(vec2(p) + 0.5 + uJitterPx);
  vec2 g = 1.0 - f;
  vec2 qm = 0.5 * g * g, qp = 0.5 * f * f, qc = 1.0 - qm - qp;        // quadratic B-spline
  vec2 km = 0.5 * g * g * g, kp = 0.5 * f * f * f, kc = 1.0 - km - kp; // the sharper cubic
  vec3 spline = qm.y * (qm.x * cBW + qc.x * cB + qp.x * cBE) + qc.y * (qm.x * cW + qc.x * c + qp.x * cE) + qp.y * (qm.x * cAW + qc.x * cA + qp.x * cAE);
  vec3 cubic = km.y * (km.x * cBW + kc.x * cB + kp.x * cBE) + kc.y * (km.x * cW + kc.x * c + kp.x * cE) + kp.y * (km.x * cAW + kc.x * cA + kp.x * cAE);

  vec3 result;
  if (b == 1.0 && reactive < 0.5) {
    result = spline;
  } else {
    // Zone clip 1 (lines 806-912): the plus and the 3x3 boxes, each widened by k, mixed 0.6.
    float k = 3.0 - 2.0 * clamp((m - 1.0) * 0.5, 0.0, 1.0);
    vec3 pMin = min(c, min(min(cA, cE), min(cB, cW)));
    vec3 pMax = max(c, max(max(cA, cE), max(cB, cW)));
    vec3 bMin = min(pMin, min(min(cAE, cBE), min(cBW, cAW)));
    vec3 bMax = max(pMax, max(max(cAE, cBE), max(cBW, cAW)));
    vec3 pMid = 0.5 * (pMin + pMax), pHalf = 0.5 * (pMax - pMin) * k;
    vec3 bMid = 0.5 * (bMin + bMax), bHalf = 0.5 * (bMax - bMin) * k;
    vec3 plus = clamp(hs, pMid - pHalf, pMid + pHalf);
    vec3 box = clamp(hs, bMid - bHalf, bMid + bHalf);
    vec3 hc = mix(plus, box, 0.6);
    // Variable blending (lines 1069-1087), with the game's approximate reciprocal.
    if (reactive == 0.0) {
      vec3 moved = abs(hc - hs);
      b = clamp(b + 30.0 * max(moved.r, max(moved.g, moved.b)), 0.0, 1.0);
      float x = aux.x;
      b = max(b, uintBitsToFloat(0x7EF311C2u - floatBitsToUint(x + 1.0)) * x);
    }
    if (b < 1.0) b *= 1.0 - clamp(flicker + 0.035 * m * flicker, 0.0, 1.0);
    vec3 cur = b > 0.5 ? spline : (b > 0.2 ? cubic : c);
    result = mix(hc, cur, b);
  }
  // LOCAL GUARD (not the game's): a NaN or an overflow in the half-float image would stay in the
  // history for good; it is dropped to black (NaN) or the half-float maximum.
  if (any(isnan(result))) result = vec3(0.0);
  result = min(result / uExposure, vec3(65504.0));
  outColor = vec4(result, texelFetch(tColor, p, 0).a);
  // OutAux: (b, the reactive value, the depth + 0.5/1023, the dither timer), stored 10-bit with a
  // 2-bit timer as the game's (its +0.5/1023 and 1/3 steps).
  outAux = vec4(unorm10(b), 0.0, unorm10(cdY + 0.5 / 1023.0), 0.0);
}`

const COPY_FRAGMENT = /* glsl */ `
uniform highp sampler2D tSource;
layout(location = 0) out highp vec4 outColor;
void main() { outColor = texelFetch(tSource, ivec2(gl_FragCoord.xy), 0); }`

function material(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: FULL_SCREEN_VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false })
}

function historyTarget(): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(1, 1, { count: 2, type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
}

/**
 * TaaPass — the TAA on the frame's HDR image, in place (`needsSwap` false), before the particles
 * (`AfterAoPass`, drawn after the resolve and unjittered). `beginFrame` jitters the view camera
 * for the scene's draw (the scene pass calls it); `render` resolves and takes the jitter off;
 * `endFrame` takes it off whatever happened (the composer's render calls it last).
 */
export class TaaPass extends Pass {
  needsSwap = false
  private readonly camera: THREE.PerspectiveCamera
  private readonly depth: () => THREE.DepthTexture | null
  private readonly exposure: (renderer: THREE.WebGLRenderer) => number
  private readonly velocity = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
  private readonly history: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] = [historyTarget(), historyTarget()]
  private current = 0
  /** The moving objects' velocity draw (step 2). */
  readonly movers = new TaaMovers()
  /** The objects' velocity, one target per scene depth texture it shares (the compositor's two targets each carry their own). */
  private readonly objectTargets = new Map<THREE.DepthTexture, THREE.WebGLRenderTarget>()
  private readonly velocityUniforms = {
    tDepth: { value: null as THREE.Texture | null },
    tObjects: { value: null as THREE.Texture | null },
    uReproject: { value: new THREE.Matrix4() },
    uJitterNdc: { value: new THREE.Vector2() },
    uSize: { value: new THREE.Vector2(1, 1) },
    uDepthScale: { value: 1 },
  }
  private readonly resolveUniforms = {
    tColor: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    tVelocity: { value: null as THREE.Texture | null },
    tHistory: { value: null as THREE.Texture | null },
    tHistoryAux: { value: null as THREE.Texture | null },
    uSize: { value: new THREE.Vector2(1, 1) },
    uJitterPx: { value: new THREE.Vector2() },
    uDepthScale: { value: 1 },
    uBlendValue: { value: TAA_BLEND_VALUE },
    uAntiFlicker: { value: TAA_ANTIFLICKER },
    uHistoryBias: { value: TAA_ANTIFLICKER_HISTORY_BIAS },
    uDepthOcclusion: { value: TAA_DEPTH_OCCLUSION },
    uHistorySharpness: { value: TAA_HISTORY_SHARPNESS },
    // taaFovChange: its source is not read (BLOCKED); 0 adds nothing to the blend.
    uFovChange: { value: 0 },
    uHistoryValid: { value: 0 },
    uExposure: { value: 1 },
  }
  private readonly copyUniforms = { tSource: { value: null as THREE.Texture | null } }
  private readonly velocityQuad = new FullScreenQuad(material(VELOCITY_FRAGMENT, this.velocityUniforms))
  private readonly resolveQuad = new FullScreenQuad(material(RESOLVE_FRAGMENT, this.resolveUniforms))
  private readonly copyQuad = new FullScreenQuad(material(COPY_FRAGMENT, this.copyUniforms))
  private width = 1
  private height = 1
  /** Jittered frames drawn (the game's frame counter for the Halton index). */
  private frame = 0
  /** The history holds the previous frame, resolved at this size: false resets the next resolve. */
  private historyValid = false
  /** Frames resolved in a row on a valid history (a converged still view needs some dozens): read by the lead's live checks. */
  framesValid = 0
  /** The programs have been drawn once (the warm-up). */
  private drawnOnce = false
  /** The view-size targets are released (`releaseIdle`): the TAA is off. */
  private idle = false
  /** The camera carries this frame's jitter. */
  private jittered = false
  private readonly jitterPx: [number, number] = [0, 0]
  private readonly unjittered = new THREE.Matrix4()
  private readonly jitteredProjection = new THREE.Matrix4()
  private readonly viewProj = new THREE.Matrix4()
  private readonly prevViewProj = new THREE.Matrix4()
  private hasPrev = false
  private readonly inverse = new THREE.Matrix4()

  /**
   * `exposure`: the factor the frame is multiplied by after this pass (the game's pvExposure, which
   * its frame already carries when its TAA runs); 1 by default.
   */
  constructor(camera: THREE.PerspectiveCamera, depth: () => THREE.DepthTexture | null, exposure: (renderer: THREE.WebGLRenderer) => number = () => 1) {
    super()
    this.camera = camera
    this.depth = depth
    this.exposure = exposure
  }

  /** The pass draws this frame: on, in the chain, and the scene is drawn by its own camera. */
  private wanted(sceneCamera: THREE.Camera): boolean {
    return this.enabled && taaWanted() && sceneCamera === this.camera
  }

  /**
   * beginFrame puts this frame's jitter on the camera's projection when the TAA draws this frame
   * (the projection's x and y offsets: the image moves by the Halton pair, `h - 0.5` pixels).
   * A frame it does not draw leaves the history stale: the next one it draws resets.
   */
  beginFrame(sceneCamera: THREE.Camera): void {
    this.endFrame()
    if (!this.wanted(sceneCamera)) {
      this.historyValid = false
      this.hasPrev = false
      return
    }
    const [jx, jy] = taaJitterPixels(this.frame)
    this.jitterPx[0] = jx
    this.jitterPx[1] = jy
    this.unjittered.copy(this.camera.projectionMatrix)
    const e = this.camera.projectionMatrix.elements
    // ndc.x = -(e0 x + e8 z) / z: lowering e8 by j moves the image by +j in NDC.
    e[8] -= (2 * jx) / this.width
    e[9] -= (2 * jy) / this.height
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert()
    this.jitteredProjection.copy(this.camera.projectionMatrix)
    this.jittered = true
  }

  /**
   * The frame counter while this frame carries the jitter (the game's `0x14494ab0c`, which also
   * seeds its per-frame noise: the occlusion's, `gtaoNoiseOffset`), null on a frame the TAA does not draw.
   */
  get jitterFrame(): number | null {
    return this.jittered ? this.frame : null
  }

  /** endFrame takes the jitter off the camera (idempotent). */
  endFrame(): void {
    if (!this.jittered) return
    this.camera.projectionMatrix.copy(this.unjittered)
    this.camera.projectionMatrixInverse.copy(this.unjittered).invert()
    this.jittered = false
  }

  /** withoutJitter runs `draw` on the unjittered projection (a draw that must not move: the outline's mask). */
  withoutJitter(draw: () => void): void {
    if (!this.jittered) { draw(); return }
    this.camera.projectionMatrix.copy(this.unjittered)
    this.camera.projectionMatrixInverse.copy(this.unjittered).invert()
    try {
      draw()
    } finally {
      this.camera.projectionMatrix.copy(this.jitteredProjection)
      this.camera.projectionMatrixInverse.copy(this.jitteredProjection).invert()
    }
  }

  setSize(width: number, height: number): void {
    if (width === this.width && height === this.height) return
    this.width = width
    this.height = height
    if (!this.idle) {
      this.velocity.setSize(width, height)
      for (const t of this.history) t.setSize(width, height)
    }
    this.historyValid = false
    this.hasPrev = false
  }

  /**
   * releaseIdle: once the warm-up has drawn the programs and the TAA is off (the default, SMAA's
   * frames), its view-size targets go: the velocity, the two histories (two attachments each) and the
   * objects' velocity over each scene depth, about 147 MB at 2150 x 1209 that only the warm-up's one
   * draw used (rc.8, `theater.mjs heap gpu`, 2026-12-08). three frees a target resized to 1 x 1.
   * They come back at the view's size on the first frame the TAA draws (`wakeTargets`).
   */
  private releaseIdle(): void {
    if (this.idle || !this.drawnOnce) return
    this.velocity.setSize(1, 1)
    for (const t of this.history) t.setSize(1, 1)
    for (const t of this.objectTargets.values()) {
      // Disposing a target disposes its depth texture: detach the scene's first.
      t.depthTexture = null
      t.dispose()
    }
    this.objectTargets.clear()
    this.idle = true
  }

  /** wakeTargets: the targets at the view's size again, for a frame the TAA draws (its history starts over). */
  private wakeTargets(): void {
    if (!this.idle) return
    this.idle = false
    this.velocity.setSize(this.width, this.height)
    for (const t of this.history) t.setSize(this.width, this.height)
    this.historyValid = false
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    const depth = this.depth()
    if (!this.jittered || !depth) {
      // Off: the programs are still drawn once (the warm-up's render), into the pass's own targets
      // and the write buffer, which the next swapping pass overwrites.
      if (!this.drawnOnce && depth) {
        this.draw(renderer, readBuffer, depth, writeBuffer)
        this.hasPrev = false
      }
      this.historyValid = false
      this.endFrame()
      this.releaseIdle()
      return
    }
    this.wakeTargets()
    this.framesValid = this.historyValid ? this.framesValid + 1 : 0
    this.draw(renderer, readBuffer, depth, this.renderToScreen ? null : readBuffer)
    this.historyValid = true
    this.frame++
    this.endFrame()
  }

  private draw(renderer: THREE.WebGLRenderer, color: THREE.WebGLRenderTarget, depth: THREE.DepthTexture, out: THREE.WebGLRenderTarget | null): void {
    const w = this.width
    const h = this.height
    const cam = this.camera
    const depthScale = 1 - cam.near / cam.far
    this.viewProj.multiplyMatrices(this.jittered ? this.unjittered : cam.projectionMatrix, cam.matrixWorldInverse)
    const v = this.velocityUniforms
    if (this.hasPrev) v.uReproject.value.multiplyMatrices(this.prevViewProj, this.inverse.copy(this.viewProj).invert())
    else v.uReproject.value.identity()
    const [jx, jy] = this.jittered ? this.jitterPx : [0, 0]
    const objects = this.objectTarget(depth)
    this.movers.draw(renderer, cam, objects, this.viewProj, this.hasPrev ? this.prevViewProj : null, w, h)
    v.tDepth.value = depth
    v.tObjects.value = objects.texture
    v.uJitterNdc.value.set((2 * jx) / w, (2 * jy) / h)
    v.uSize.value.set(w, h)
    v.uDepthScale.value = depthScale
    const prev = this.history[this.current]
    const next = this.history[1 - this.current]
    const r = this.resolveUniforms
    r.tColor.value = color.texture
    r.tDepth.value = depth
    r.tVelocity.value = this.velocity.texture
    r.tHistory.value = prev.textures[0]
    r.tHistoryAux.value = prev.textures[1]
    r.uSize.value.set(w, h)
    r.uJitterPx.value.set(jx, jy)
    r.uDepthScale.value = depthScale
    r.uHistoryValid.value = this.historyValid ? 1 : 0
    const e = this.exposure(renderer)
    r.uExposure.value = Number.isFinite(e) && e > 1e-6 ? e : 1
    this.copyUniforms.tSource.value = next.textures[0]
    // Every draw covers its whole target; the copy must keep the frame's depth and stencil.
    const autoClear = renderer.autoClear
    renderer.autoClear = false
    try {
      renderer.setRenderTarget(this.velocity)
      this.velocityQuad.render(renderer)
      renderer.setRenderTarget(next)
      this.resolveQuad.render(renderer)
      renderer.setRenderTarget(out)
      this.copyQuad.render(renderer)
    } finally {
      renderer.autoClear = autoClear
    }
    this.current = 1 - this.current
    this.prevViewProj.copy(this.viewProj)
    this.hasPrev = true
    this.drawnOnce = true
  }

  /** objectTarget: the objects' velocity target over `depth` (made, or remade at a new size). */
  private objectTarget(depth: THREE.DepthTexture): THREE.WebGLRenderTarget {
    let t = this.objectTargets.get(depth)
    if (t && (t.width !== depth.image.width || t.height !== depth.image.height)) {
      // Disposing a target disposes its depth texture: detach the scene's first.
      t.depthTexture = null
      t.dispose()
      t = undefined
    }
    if (!t) {
      t = new THREE.WebGLRenderTarget(depth.image.width, depth.image.height, { type: THREE.HalfFloatType, depthBuffer: true, stencilBuffer: true, depthTexture: depth, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
      this.objectTargets.set(depth, t)
    }
    return t
  }

  dispose(): void {
    for (const t of this.objectTargets.values()) {
      t.depthTexture = null
      t.dispose()
    }
    this.objectTargets.clear()
    this.movers.dispose()
    this.velocity.dispose()
    for (const t of this.history) t.dispose()
    this.velocityQuad.dispose()
    this.resolveQuad.dispose()
    this.copyQuad.dispose()
    ;(this.velocityQuad.material as THREE.Material).dispose()
    ;(this.resolveQuad.material as THREE.Material).dispose()
    ;(this.copyQuad.material as THREE.Material).dispose()
  }
}
