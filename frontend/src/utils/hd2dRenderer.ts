/* ==========================================================================
 * HD-2D 零依赖 WebGL2 打光台
 *
 * 约束：
 * - 不引入 three / pixi 等第三方库；仅原生 WebGL2 + 2D Canvas 兜底；
 * - 纯数学辅助（限幅 / 偶数尺寸 / 光角度映射 / lighting_hint 兜底）独立导出，
 *   便于 node 环境单元测试；
 * - renderFrame(phase = 0) 为确定性渲染入口：M2 恒传 0，Phase 2 预留时间相位；
 * - exportPng 会强制同步重绘一次，避免 preserveDrawingBuffer 语义差异导致黑屏；
 * - dispose 释放 GL 资源，Vue 侧在 onBeforeUnmount 调用。
 * ========================================================================== */

export interface Hd2dLightingHintInput {
  light_angle_deg?: unknown
  ambient_hex?: unknown
  rim_hex?: unknown
  shadow_opacity?: unknown
}

export interface Hd2dLightingHint {
  light_angle_deg: number
  ambient_hex: string
  rim_hex: string
  shadow_opacity: number
}

export interface Hd2dRenderSettings {
  /** 主光角度 0–360（0 指向右，逆时针为正） */
  lightAngle: number
  /** 阴影浓度 0–1 */
  shadowOpacity: number
  /** 移轴景深 0–1（0 为关闭） */
  tiltShift: number
  /** 小人缩放 0.5–1.6 */
  scale: number
  /** 水平翻转 */
  flip: boolean
  /** 逆光强度 0–1 */
  rimIntensity: number
  /** 逆光色温 -1（冷）…1（暖） */
  rimTemperature: number
  /** Bloom 强度 0–1 */
  bloom: number
  /** 暗角强度 0–1 */
  vignette: number
  ambientHex: string
  rimHex: string
}

export interface Hd2dSpritePose {
  /** 落脚点横向位置 0–1（画布左→右） */
  x: number
  /** 落脚点纵向位置 0–1（画布上→下） */
  y: number
}

export interface Hd2dRendererOptions {
  width?: number
  height?: number
}

export const DEFAULT_LIGHTING_HINT: Hd2dLightingHint = {
  light_angle_deg: 135,
  ambient_hex: "#7c8cff",
  rim_hex: "#f8fafc",
  shadow_opacity: 0.5,
}

const HEX_RE = /^#[0-9a-f]{6}$/i

const clampNumber = (value: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

const normalizeHex = (value: unknown, fallback: string): string => {
  const text = String(value ?? "").trim()
  return HEX_RE.test(text) ? text.toLowerCase() : fallback
}

/** 光角度归一化到 [0, 360) */
export function normalizeLightAngle(deg: unknown): number {
  const n = typeof deg === "number" ? deg : Number(deg)
  if (!Number.isFinite(n)) return DEFAULT_LIGHTING_HINT.light_angle_deg
  return ((n % 360) + 360) % 360
}

/** 缩放限幅到 0.5–1.6，步长 0.1 */
export function clampScale(value: unknown): number {
  const n = clampNumber(value, 0.5, 1.6, 1.0)
  return Math.round(n * 10) / 10
}

/** 导出尺寸偶数归一化（下限 2px；非法值回落 1280×720） */
export function normalizeEvenSize(
  width: unknown,
  height: unknown,
  fallback: { width: number; height: number } = { width: 1280, height: 720 }
): { width: number; height: number } {
  const even = (value: unknown, fb: number): number => {
    const n = typeof value === "number" ? value : Number(value)
    if (!Number.isFinite(n) || n < 1) return fb
    return Math.max(2, Math.round(n / 2) * 2)
  }
  return { width: even(width, fallback.width), height: even(height, fallback.height) }
}

/** 非法 / 缺省 lighting_hint 兜底并归一化 */
export function normalizeLightingHint(input: Hd2dLightingHintInput | null | undefined): Hd2dLightingHint {
  const src = input || {}
  return {
    light_angle_deg: normalizeLightAngle(src.light_angle_deg),
    ambient_hex: normalizeHex(src.ambient_hex, DEFAULT_LIGHTING_HINT.ambient_hex),
    rim_hex: normalizeHex(src.rim_hex, DEFAULT_LIGHTING_HINT.rim_hex),
    shadow_opacity: clampNumber(src.shadow_opacity, 0, 1, DEFAULT_LIGHTING_HINT.shadow_opacity),
  }
}

/** 屏幕坐标（y 向下）下的主光方向单位向量：0°→右，90°→上 */
export function lightVectorForAngle(deg: unknown): { x: number; y: number } {
  const rad = (normalizeLightAngle(deg) * Math.PI) / 180
  return { x: Math.cos(rad), y: -Math.sin(rad) }
}

/** 屏幕坐标（y 向下）下的投影方向：与主光相反 */
export function shadowVectorForAngle(deg: unknown): { x: number; y: number } {
  const light = lightVectorForAngle(deg)
  return { x: -light.x, y: -light.y }
}

/* ==========================================================================
 * 阴影软上限映射（与 SCENE_FRAG 内阴影段落常量保持同步）
 *
 * 外部 shadowOpacity 契约不变（0–1 输入、uniform 传原值），仅在着色器内部把有效遮蔽
 * 柔和封顶：接触影 ≤0.62、方向斜影 ≤0.55、非累加并集 ≤0.66，滑杆拉满时地面纹理仍透出。
 * ========================================================================== */

/** 脚底接触影软上限 */
export const SHADOW_CONTACT_CAP = 0.62
/** 方向斜影软上限 */
export const SHADOW_DIRECTIONAL_CAP = 0.55
/** 接触影 + 方向斜影非累加并集后的软封顶 */
export const SHADOW_COMBINED_CAP = 0.66

const smoothStep01 = (value: number): number => {
  const t = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0))
  return t * t * (3 - 2 * t)
}

/** 单通道覆盖强度：0–1 原始覆盖率平滑映射到 0–cap */
export function shadowChannelStrength(rawCoverage: unknown, cap: number): number {
  const capValue = Number.isFinite(cap) && cap > 0 ? cap : 1
  const coverage = typeof rawCoverage === "number" ? rawCoverage : Number(rawCoverage)
  return capValue * smoothStep01(coverage)
}

/**
 * 有效遮蔽强度：接触影与方向斜影各自软曲线封顶 → 非累加并集 → tanh 软封顶 → 乘 shadowOpacity。
 * 对 shadowOpacity 单调不减且平滑，最大值不超过 SHADOW_COMBINED_CAP。
 */
export function effectiveShadowStrength(
  contact: unknown,
  directional: unknown,
  opacity: unknown
): number {
  const contactStrength = shadowChannelStrength(contact, SHADOW_CONTACT_CAP)
  const directionalStrength = shadowChannelStrength(directional, SHADOW_DIRECTIONAL_CAP)
  const union = 1 - (1 - contactStrength) * (1 - directionalStrength)
  const capped = SHADOW_COMBINED_CAP * Math.tanh(union / SHADOW_COMBINED_CAP)
  return capped * clampNumber(opacity, 0, 1, 0)
}

/**
 * 2D fallback 双通道并集分配：先取接触影 / 方向斜影各自单通道有效强度，再等比缩放，
 * 使二者在 canvas source-over 合成（alpha 并集 = a + b - a*b）下的最坏重叠并集恰等于
 * `effectiveShadowStrength(1, 1, opacity)`——与 WebGL「先并集再 tanh 封顶」同口径。
 * 返回的 contact / directional 均已含 opacity，且 union(contact, directional) ≤ 组合封顶，
 * 杜绝旧版两通道各自封顶后再合成导致的最坏 ≈0.64 > WebGL ≈0.48 的口径漂移。
 */
export function twoChannelShadowAlphas(opacity: unknown): {
  contact: number
  directional: number
} {
  const contact = effectiveShadowStrength(1, 0, opacity)
  const directional = effectiveShadowStrength(0, 1, opacity)
  const target = effectiveShadowStrength(1, 1, opacity)
  const naiveUnion = contact + directional - contact * directional
  if (naiveUnion <= 1e-6 || target <= 1e-6) {
    return { contact, directional }
  }
  // 解 (c*s) + (d*s) - (c*s)*(d*s) = target 的正根 s∈(0,1]，使最坏叠加并集收敛到组合封顶
  const sum = contact + directional
  const prod = contact * directional
  const discriminant = sum * sum - 4 * prod * target
  if (discriminant <= 0) {
    return { contact, directional }
  }
  const scale = Math.min(1, (sum - Math.sqrt(discriminant)) / (2 * prod))
  return { contact: contact * scale, directional: directional * scale }
}

/** 由 lighting_hint 生成默认打光参数 */
export function defaultRenderSettings(hint?: Hd2dLightingHintInput | null): Hd2dRenderSettings {
  const normalized = normalizeLightingHint(hint)
  return {
    lightAngle: normalized.light_angle_deg,
    shadowOpacity: normalized.shadow_opacity,
    tiltShift: 0.45,
    scale: 1,
    flip: false,
    rimIntensity: 0.5,
    rimTemperature: 0,
    bloom: 0.45,
    vignette: 0.35,
    ambientHex: normalized.ambient_hex,
    rimHex: normalized.rim_hex,
  }
}

/** 缩放浮层读数，如 1.0x */
export function formatScaleLabel(value: unknown): string {
  return `${clampScale(value).toFixed(1)}x`
}

const hexToRgb = (hex: string): [number, number, number] => {
  const text = normalizeHex(hex, "#ffffff").slice(1)
  return [
    parseInt(text.slice(0, 2), 16) / 255,
    parseInt(text.slice(2, 4), 16) / 255,
    parseInt(text.slice(4, 6), 16) / 255,
  ]
}

/** 逆光色温：冷 → 蓝青，暖 → 橙金；返回 0–1 RGB */
export function rimColorForTemperature(baseHex: string, temperature: unknown): [number, number, number] {
  const base = hexToRgb(baseHex)
  const t = clampNumber(temperature, -1, 1, 0)
  const target: [number, number, number] = t >= 0 ? [1, 0.62, 0.3] : [0.42, 0.72, 1]
  const amount = Math.abs(t) * 0.65
  return [
    base[0] + (target[0] - base[0]) * amount,
    base[1] + (target[1] - base[1]) * amount,
    base[2] + (target[2] - base[2]) * amount,
  ]
}

const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = "anonymous"
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error("图片加载失败"))
    img.src = src
  })

const SCENE_VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`

const SCENE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uDiorama;
uniform sampler2D uSprite;
uniform vec2 uCanvas;
uniform vec2 uDioramaTexel;
uniform float uCanvasAspect;
uniform float uDioramaAspect;
uniform vec2 uSpriteOrigin;
uniform vec2 uSpriteSize;
uniform vec2 uSpriteTexel;
uniform float uFlip;
uniform vec2 uLightDir;
uniform vec2 uShadowVec;
uniform vec3 uRimColor;
uniform float uRimIntensity;
uniform float uShadowOpacity;
uniform vec3 uFootTint;
uniform float uTiltAmount;
uniform float uFocusCenter;
uniform float uFocusBand;

vec2 coverUv(vec2 uv) {
  vec2 p = uv - 0.5;
  float s = uCanvasAspect / max(uDioramaAspect, 0.0001);
  if (s > 1.0) p.y /= s;
  else p.x *= s;
  return p + 0.5;
}

vec4 spriteAt(vec2 uv) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0);
  vec2 suv = uv;
  if (uFlip < 0.0) suv.x = 1.0 - suv.x;
  return texture(uSprite, suv);
}

vec3 dioramaBlur(vec2 uv, float radius) {
  if (radius <= 0.00001) return texture(uDiorama, coverUv(uv)).rgb;
  // 采样步长随源图分辨率缩放：低分辨率时避免欠采样走样，高分辨率时保持柔和过渡。
  float texel = max(uDioramaTexel.x, uDioramaTexel.y);
  float stepPx = max(texel * 2.0, 0.000001);
  float inner = max(radius * 0.55, stepPx);
  float outer = max(radius, inner * 1.6);
  vec3 acc = texture(uDiorama, coverUv(uv)).rgb * 2.0;
  float weight = 2.0;
  // 内圈 6 向 + 外圈 8 向分离采样：覆盖更广半径，权重归一化避免亮部重影。
  for (int i = 0; i < 6; i++) {
    float a = float(i) * 1.0471976; // 60°
    vec2 off = vec2(cos(a), sin(a)) * inner;
    acc += texture(uDiorama, coverUv(uv + off)).rgb * 1.1;
    weight += 1.1;
  }
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.7853982 + 0.3926991; // 45°，错位
    vec2 off = vec2(cos(a), sin(a)) * outer;
    acc += texture(uDiorama, coverUv(uv + off)).rgb * 0.75;
    weight += 0.75;
  }
  return acc / weight;
}

void main() {
  vec2 uv = vUv;
  float dist = abs(uv.y - uFocusCenter);
  float blur = smoothstep(uFocusBand, uFocusBand + 0.40, dist) * uTiltAmount * 0.045;
  vec3 col = dioramaBlur(uv, blur);

  vec2 p = uv * uCanvas;
  vec2 foot = vec2(uSpriteOrigin.x + uSpriteSize.x * 0.5, uSpriteOrigin.y);

  // 随主光角度联动的方向斜影：沿 uShadowVec 密集采样 + 高斯权重连续衰减核。
  // 归一化后得到平滑的 alpha 覆盖率：脚底根部最实，沿光线自然淡出至零，
  // 消除旧版 7 点稀疏采样在高不透明度下分裂为错位剪影 / 远端硬轮廓的问题。
  float dirSum = 0.0;
  float dirWeight = 0.0;
  for (int i = 1; i <= 12; i++) {
    float t = float(i) / 12.0;
    vec2 sp = p + uShadowVec * (t * uSpriteSize.y * 0.46);
    vec2 local = (sp - uSpriteOrigin) / max(uSpriteSize, vec2(1.0));
    float w = exp(-2.6 * t * t) * (1.0 - smoothstep(0.78, 1.0, t));
    dirSum += spriteAt(local).a * w;
    dirWeight += w;
  }
  float directional = dirSum / max(dirWeight, 0.0001);

  // 脚底软接触影
  float ex = (p.x - foot.x) / max(uSpriteSize.x * 0.55, 1.0);
  float ey = (p.y - foot.y) / max(uSpriteSize.y * 0.075 + 4.0, 1.0);
  float contact = 1.0 - smoothstep(0.25, 1.0, length(vec2(ex, ey)));

  // 软上限 + 非累加并集（与 effectiveShadowStrength 同口径）：
  // 接触影封顶 0.62、方向斜影封顶 0.55，并集再 tanh 软封顶 0.66，
  // 杜绝脚底双重黑框；滑杆拉满 1.0 时有效遮蔽 ≈0.56*0.86，地面纹理仍透出。
  float contactShadow = 0.62 * smoothstep(0.0, 1.0, contact);
  float directionalShadow = 0.55 * smoothstep(0.0, 1.0, directional);
  float shadowUnion = 1.0 - (1.0 - contactShadow) * (1.0 - directionalShadow);
  float shadow = 0.66 * tanh(shadowUnion / 0.66) * uShadowOpacity;
  col = mix(col, vec3(0.015, 0.022, 0.04), shadow * 0.86);

  // 小人：NEAREST 采样 + Alpha 邻域梯度伪法线轮廓逆光
  vec2 localUv = (p - uSpriteOrigin) / max(uSpriteSize, vec2(1.0));
  vec4 s = spriteAt(localUv);
  if (s.a > 0.001) {
    float aL = spriteAt(localUv - vec2(uSpriteTexel.x, 0.0)).a;
    float aR = spriteAt(localUv + vec2(uSpriteTexel.x, 0.0)).a;
    float aU = spriteAt(localUv + vec2(0.0, uSpriteTexel.y)).a;
    float aD = spriteAt(localUv - vec2(0.0, uSpriteTexel.y)).a;
    vec2 n2 = vec2(aR - aL, aD - aU);
    vec3 normal = normalize(vec3(n2 * 2.2, 1.0));
    vec3 lightDir = normalize(vec3(uLightDir, 0.85));
    float edge = pow(1.0 - clamp(dot(normal, vec3(0.0, 0.0, 1.0)), 0.0, 1.0), 1.4);
    float facing = 0.35 + 0.65 * clamp(dot(normalize(n2 + vec2(0.00001, 0.0)), uLightDir), 0.0, 1.0);
    float rim = edge * facing * uRimIntensity;
    vec3 spriteCol = mix(s.rgb, s.rgb * uFootTint, 0.18);
    spriteCol += uRimColor * rim;
    col = mix(col, spriteCol, s.a);
  }

  outColor = vec4(col, 1.0);
}`

const POST_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uScene;
uniform vec2 uTexel;
uniform float uBloom;
uniform float uVignette;

void main() {
  vec3 base = texture(uScene, vUv).rgb;
  vec3 glow = vec3(0.0);
  // 两圈 12 向扩散采样：更宽的光晕半径 + soft-knee 阈值，避免硬边与过曝。
  vec2 taps[12];
  taps[0] = vec2(2.6, 0.0);
  taps[1] = vec2(-2.6, 0.0);
  taps[2] = vec2(0.0, 2.6);
  taps[3] = vec2(0.0, -2.6);
  taps[4] = vec2(1.9, 1.9);
  taps[5] = vec2(-1.9, 1.9);
  taps[6] = vec2(1.9, -1.9);
  taps[7] = vec2(-1.9, -1.9);
  taps[8] = vec2(4.6, 0.0);
  taps[9] = vec2(-4.6, 0.0);
  taps[10] = vec2(0.0, 4.6);
  taps[11] = vec2(0.0, -4.6);
  float threshold = 0.66;
  for (int i = 0; i < 12; i++) {
    vec3 c = texture(uScene, vUv + taps[i] * uTexel).rgb;
    float lum = max(max(c.r, c.g), c.b);
    float w = smoothstep(threshold, threshold + 0.22, lum);
    glow += c * w;
  }
  glow /= 12.0;
  // 柔和暖色溢光（暖金，不过曝糊屏）
  vec3 warm = vec3(1.0, 0.9, 0.76);
  vec3 col = base + glow * warm * (uBloom * 1.35);
  float v = length((vUv - 0.5) * vec2(1.12, 1.0));
  col *= 1.0 - smoothstep(0.42, 0.94, v) * uVignette;
  outColor = vec4(col, 1.0);
}`

interface GLHandle {
  program: WebGLProgram
  uniforms: Map<string, WebGLUniformLocation | null>
}

const compileShader = (gl: WebGL2RenderingContext, type: number, source: string): WebGLShader => {
  const shader = gl.createShader(type)
  if (!shader) throw new Error("无法创建着色器")
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || "着色器编译失败"
    gl.deleteShader(shader)
    throw new Error(log)
  }
  return shader
}

const createProgram = (gl: WebGL2RenderingContext, fragSource: string): GLHandle => {
  const vert = compileShader(gl, gl.VERTEX_SHADER, SCENE_VERT)
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, fragSource)
  const program = gl.createProgram()
  if (!program) throw new Error("无法创建着色器程序")
  gl.attachShader(program, vert)
  gl.attachShader(program, frag)
  gl.linkProgram(program)
  gl.deleteShader(vert)
  gl.deleteShader(frag)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || "着色器链接失败"
    gl.deleteProgram(program)
    throw new Error(log)
  }
  return { program, uniforms: new Map() }
}

export class Hd2dRenderer {
  readonly canvas: HTMLCanvasElement
  readonly mode: "webgl2" | "canvas2d" | "unsupported"

  private gl: WebGL2RenderingContext | null = null
  private ctx2d: CanvasRenderingContext2D | null = null
  private scene: GLHandle | null = null
  private post: GLHandle | null = null
  private quadBuffer: WebGLBuffer | null = null
  private dioramaTex: WebGLTexture | null = null
  private spriteTex: WebGLTexture | null = null
  private sceneTex: WebGLTexture | null = null
  private sceneFbo: WebGLFramebuffer | null = null
  private dioramaImage: HTMLImageElement | null = null
  private spriteImage: HTMLImageElement | null = null
  private targetWidth = 0
  private targetHeight = 0

  private settings: Hd2dRenderSettings = defaultRenderSettings()
  private pose: Hd2dSpritePose = { x: 0.5, y: 0.8 }
  private phase = 0
  private disposed = false

  constructor(canvas: HTMLCanvasElement, options: Hd2dRendererOptions = {}) {
    this.canvas = canvas
    const size = normalizeEvenSize(options.width ?? canvas.width ?? 1280, options.height ?? canvas.height ?? 720)
    canvas.width = size.width
    canvas.height = size.height

    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      preserveDrawingBuffer: true,
    })
    if (gl) {
      try {
        this.gl = gl
        this.initGL(gl)
        this.mode = "webgl2"
        return
      } catch {
        this.gl = null
      }
    }
    const ctx = canvas.getContext("2d")
    if (ctx) {
      this.ctx2d = ctx
      this.mode = "canvas2d"
    } else {
      this.mode = "unsupported"
    }
  }

  private initGL(gl: WebGL2RenderingContext): void {
    this.scene = createProgram(gl, SCENE_FRAG)
    this.post = createProgram(gl, POST_FRAG)

    const buffer = gl.createBuffer()
    if (!buffer) throw new Error("无法创建顶点缓冲")
    this.quadBuffer = buffer
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW)

    this.dioramaTex = this.createTexture(gl.LINEAR)
    this.spriteTex = this.createTexture(gl.NEAREST)
    this.fillDioramaPlaceholder(gl)
    this.fillSpritePlaceholder(gl)
    this.ensureTargets(gl)
  }

  private createTexture(filter: number): WebGLTexture {
    const gl = this.gl!
    const tex = gl.createTexture()
    if (!tex) throw new Error("无法创建纹理")
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return tex
  }

  private fillDioramaPlaceholder(gl: WebGL2RenderingContext): void {
    gl.bindTexture(gl.TEXTURE_2D, this.dioramaTex)
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([26, 32, 48, 255])
    )
  }

  private fillSpritePlaceholder(gl: WebGL2RenderingContext): void {
    gl.bindTexture(gl.TEXTURE_2D, this.spriteTex)
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 0])
    )
  }

  private ensureTargets(gl: WebGL2RenderingContext): void {
    const width = this.canvas.width
    const height = this.canvas.height
    if (this.sceneFbo && this.targetWidth === width && this.targetHeight === height) return
    this.targetWidth = width
    this.targetHeight = height
    if (this.sceneFbo) gl.deleteFramebuffer(this.sceneFbo)
    if (this.sceneTex) gl.deleteTexture(this.sceneTex)
    const tex = gl.createTexture()
    if (!tex) throw new Error("无法创建离屏纹理")
    this.sceneTex = tex
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    const fbo = gl.createFramebuffer()
    if (!fbo) throw new Error("无法创建离屏帧缓冲")
    this.sceneFbo = fbo
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  private uploadImage(texture: WebGLTexture | null, image: HTMLImageElement, filter: number): void {
    const gl = this.gl
    if (!gl || !texture) return
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0)
  }

  async setAssets(dioramaSrc: string, spriteSrc: string): Promise<void> {
    const [diorama, sprite] = await Promise.allSettled([loadImage(dioramaSrc), loadImage(spriteSrc)])
    if (this.disposed) return
    if (diorama.status === "fulfilled") {
      this.dioramaImage = diorama.value
      this.uploadImage(this.dioramaTex, diorama.value, this.gl?.LINEAR ?? 0)
      // 画幅自适应：箱庭图加载成功后按自然宽高比重设画布逻辑尺寸（跟随箱庭图自然尺寸（偶数取整），不额外缩放）
      this.applyDioramaSize(diorama.value)
    }
    if (sprite.status === "fulfilled") {
      this.spriteImage = sprite.value
      this.uploadImage(this.spriteTex, sprite.value, this.gl?.NEAREST ?? 0)
    }
    this.renderFrame(this.phase)
  }

  /** 以箱庭图自然尺寸重设画布逻辑尺寸；WebGL 主路径同步重建 FBO / viewport。 */
  private applyDioramaSize(image: HTMLImageElement): void {
    const naturalWidth = image.naturalWidth || image.width
    const naturalHeight = image.naturalHeight || image.height
    if (
      !Number.isFinite(naturalWidth) ||
      !Number.isFinite(naturalHeight) ||
      naturalWidth < 1 ||
      naturalHeight < 1
    ) {
      return
    }
    const size = normalizeEvenSize(naturalWidth, naturalHeight, {
      width: this.canvas.width,
      height: this.canvas.height,
    })
    if (size.width === this.canvas.width && size.height === this.canvas.height) return
    this.canvas.width = size.width
    this.canvas.height = size.height
    if (this.gl) {
      this.gl.viewport(0, 0, size.width, size.height)
      try {
        this.ensureTargets(this.gl)
      } catch (error) {
        // FBO 重建失败不阻断后续渲染：renderFrame 内会再尝试一次
        console.warn("HD-2D FBO 重建失败，renderFrame 将重试：", error)
      }
    }
  }

  setSettings(partial: Partial<Hd2dRenderSettings>): void {
    this.settings = {
      ...this.settings,
      ...partial,
      lightAngle: normalizeLightAngle(partial.lightAngle ?? this.settings.lightAngle),
      shadowOpacity: clampNumber(partial.shadowOpacity ?? this.settings.shadowOpacity, 0, 1, 0.5),
      tiltShift: clampNumber(partial.tiltShift ?? this.settings.tiltShift, 0, 1, 0.45),
      scale: clampScale(partial.scale ?? this.settings.scale),
      rimIntensity: clampNumber(partial.rimIntensity ?? this.settings.rimIntensity, 0, 1, 0.5),
      rimTemperature: clampNumber(partial.rimTemperature ?? this.settings.rimTemperature, -1, 1, 0),
      bloom: clampNumber(partial.bloom ?? this.settings.bloom, 0, 1, 0.45),
      vignette: clampNumber(partial.vignette ?? this.settings.vignette, 0, 1, 0.35),
      ambientHex: normalizeHex(partial.ambientHex ?? this.settings.ambientHex, DEFAULT_LIGHTING_HINT.ambient_hex),
      rimHex: normalizeHex(partial.rimHex ?? this.settings.rimHex, DEFAULT_LIGHTING_HINT.rim_hex),
    }
  }

  getSettings(): Hd2dRenderSettings {
    return { ...this.settings }
  }

  setSpritePose(pose: Partial<Hd2dSpritePose>): void {
    this.pose = {
      x: clampNumber(pose.x ?? this.pose.x, 0, 1, 0.5),
      y: clampNumber(pose.y ?? this.pose.y, 0, 1, 0.8),
    }
  }

  getSpritePose(): Hd2dSpritePose {
    return { ...this.pose }
  }

  private uniform(handle: GLHandle, name: string): WebGLUniformLocation | null {
    if (!handle.uniforms.has(name)) {
      handle.uniforms.set(name, this.gl!.getUniformLocation(handle.program, name))
    }
    return handle.uniforms.get(name) ?? null
  }

  renderFrame(phase: number = 0): void {
    if (this.disposed) return
    this.phase = Number.isFinite(phase) ? phase : 0
    if (this.mode === "canvas2d") {
      this.render2d()
      return
    }
    const gl = this.gl
    if (this.mode !== "webgl2" || !gl || !this.scene || !this.post || !this.sceneFbo || !this.sceneTex) return

    try {
      this.ensureTargets(gl)
    } catch {
      return
    }

    const width = this.canvas.width
    const height = this.canvas.height
    const canvasAspect = width / Math.max(1, height)
    const dioramaAspect = this.dioramaImage
      ? (this.dioramaImage.naturalWidth || this.dioramaImage.width) /
        Math.max(1, this.dioramaImage.naturalHeight || this.dioramaImage.height)
      : 16 / 9

    const spriteAspect = this.spriteImage
      ? (this.spriteImage.naturalWidth || this.spriteImage.width) /
        Math.max(1, this.spriteImage.naturalHeight || this.spriteImage.height)
      : 1
    const spriteHeight = height * 0.5 * this.settings.scale
    const spriteWidth = spriteHeight * spriteAspect
    const originX = this.pose.x * width - spriteWidth / 2
    // WebGL 纹理坐标原点在下：落脚点 y 从顶部归一化换算到 GL bottom-origin
    const originY = height - this.pose.y * height

    const light = lightVectorForAngle(this.settings.lightAngle)
    const shadow = shadowVectorForAngle(this.settings.lightAngle)
    const ambient = hexToRgb(this.settings.ambientHex)
    const rim = rimColorForTemperature(this.settings.rimHex, this.settings.rimTemperature)

    // Pass 1：场景离屏
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFbo)
    gl.viewport(0, 0, width, height)
    gl.useProgram(this.scene.program)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer)
    const aPos = gl.getAttribLocation(this.scene.program, "aPos")
    gl.enableVertexAttribArray(aPos)
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)

    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.dioramaTex)
    gl.uniform1i(this.uniform(this.scene, "uDiorama"), 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.spriteTex)
    gl.uniform1i(this.uniform(this.scene, "uSprite"), 1)

    gl.uniform2f(this.uniform(this.scene, "uCanvas"), width, height)
    gl.uniform1f(this.uniform(this.scene, "uCanvasAspect"), canvasAspect)
    gl.uniform1f(this.uniform(this.scene, "uDioramaAspect"), dioramaAspect)
    gl.uniform2f(
      this.uniform(this.scene, "uDioramaTexel"),
      1 / Math.max(1, this.dioramaImage?.naturalWidth || this.dioramaImage?.width || 1),
      1 / Math.max(1, this.dioramaImage?.naturalHeight || this.dioramaImage?.height || 1)
    )
    gl.uniform2f(this.uniform(this.scene, "uSpriteOrigin"), originX, originY)
    gl.uniform2f(this.uniform(this.scene, "uSpriteSize"), Math.max(1, spriteWidth), Math.max(1, spriteHeight))
    gl.uniform2f(
      this.uniform(this.scene, "uSpriteTexel"),
      1 / Math.max(1, this.spriteImage?.naturalWidth || this.spriteImage?.width || 1),
      1 / Math.max(1, this.spriteImage?.naturalHeight || this.spriteImage?.height || 1)
    )
    gl.uniform1f(this.uniform(this.scene, "uFlip"), this.settings.flip ? -1 : 1)
    gl.uniform2f(this.uniform(this.scene, "uLightDir"), light.x, -light.y)
    gl.uniform2f(this.uniform(this.scene, "uShadowVec"), shadow.x, -shadow.y)
    gl.uniform3f(this.uniform(this.scene, "uRimColor"), rim[0], rim[1], rim[2])
    gl.uniform1f(this.uniform(this.scene, "uRimIntensity"), this.settings.rimIntensity)
    gl.uniform1f(this.uniform(this.scene, "uShadowOpacity"), this.settings.shadowOpacity)
    // 落脚点环境色对小人轻度染色：环境色 + 中性偏移，避免整体过暗
    gl.uniform3f(
      this.uniform(this.scene, "uFootTint"),
      0.78 + ambient[0] * 0.32,
      0.78 + ambient[1] * 0.32,
      0.78 + ambient[2] * 0.32
    )
    gl.uniform1f(this.uniform(this.scene, "uTiltAmount"), this.settings.tiltShift)
    gl.uniform1f(this.uniform(this.scene, "uFocusCenter"), 0.62)
    gl.uniform1f(this.uniform(this.scene, "uFocusBand"), 0.18)
    gl.drawArrays(gl.TRIANGLES, 0, 6)

    // Pass 2：Bloom + 暗角
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, width, height)
    gl.useProgram(this.post.program)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer)
    const pPos = gl.getAttribLocation(this.post.program, "aPos")
    gl.enableVertexAttribArray(pPos)
    gl.vertexAttribPointer(pPos, 2, gl.FLOAT, false, 0, 0)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.sceneTex)
    gl.uniform1i(this.uniform(this.post, "uScene"), 0)
    gl.uniform2f(this.uniform(this.post, "uTexel"), 1 / width, 1 / height)
    gl.uniform1f(this.uniform(this.post, "uBloom"), this.settings.bloom)
    gl.uniform1f(this.uniform(this.post, "uVignette"), this.settings.vignette)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
  }

  private render2d(): void {
    const ctx = this.ctx2d
    if (!ctx) return
    const width = this.canvas.width
    const height = this.canvas.height
    ctx.clearRect(0, 0, width, height)

    const bg = ctx.createLinearGradient(0, 0, 0, height)
    bg.addColorStop(0, "#101728")
    bg.addColorStop(1, "#05070d")
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, width, height)

    if (this.dioramaImage) {
      const iw = this.dioramaImage.naturalWidth || this.dioramaImage.width
      const ih = this.dioramaImage.naturalHeight || this.dioramaImage.height
      const scale = Math.max(width / iw, height / ih)
      const dw = iw * scale
      const dh = ih * scale
      ctx.drawImage(this.dioramaImage, (width - dw) / 2, (height - dh) / 2, dw, dh)
    }

    const spriteHeight = height * 0.5 * this.settings.scale
    if (this.spriteImage) {
      const iw = this.spriteImage.naturalWidth || this.spriteImage.width
      const ih = this.spriteImage.naturalHeight || this.spriteImage.height
      const spriteWidth = spriteHeight * (iw / Math.max(1, ih))
      const footX = this.pose.x * width
      const footY = this.pose.y * height
      const left = footX - spriteWidth / 2
      const top = footY - spriteHeight

      // 阴影（与 WebGL 预览同口径）：先并集再统一封顶，两通道按并集分配后合成。
      // 最坏重叠并集被压在 SHADOW_COMBINED_CAP*0.86 ≈0.48 以内，与 WebGL 一致，滑杆拉满时地面纹理仍透出。
      const shadowDir = shadowVectorForAngle(this.settings.lightAngle)
      const shadowAlphas = twoChannelShadowAlphas(this.settings.shadowOpacity)
      const directionalAlpha = shadowAlphas.directional * 0.86
      const contactAlpha = shadowAlphas.contact * 0.86

      if (directionalAlpha > 0.004) {
        const smearRadius = Math.max(1, spriteWidth * 0.34 + spriteHeight * 0.46 * 0.55)
        const smearThickness = Math.max(1, spriteHeight * 0.075 + 3)
        ctx.save()
        ctx.translate(
          footX + shadowDir.x * (smearRadius * 0.32),
          footY + shadowDir.y * (smearRadius * 0.32)
        )
        ctx.rotate(Math.atan2(shadowDir.y, shadowDir.x))
        ctx.scale(1, smearThickness / smearRadius)
        const smear = ctx.createRadialGradient(0, 0, 1, 0, 0, smearRadius)
        smear.addColorStop(0, `rgba(0, 0, 0, ${directionalAlpha.toFixed(4)})`)
        smear.addColorStop(0.55, `rgba(0, 0, 0, ${(directionalAlpha * 0.38).toFixed(4)})`)
        smear.addColorStop(1, "rgba(0, 0, 0, 0)")
        ctx.fillStyle = smear
        ctx.beginPath()
        ctx.arc(0, 0, smearRadius, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }

      if (contactAlpha > 0.004) {
        const contactRadius = Math.max(1, spriteWidth * 0.42)
        const contactThickness = Math.max(1, spriteHeight * 0.05 + 3)
        ctx.save()
        ctx.translate(footX, footY + spriteHeight * 0.01)
        ctx.scale(1, contactThickness / contactRadius)
        const contactGrad = ctx.createRadialGradient(0, 0, 1, 0, 0, contactRadius)
        contactGrad.addColorStop(0, `rgba(0, 0, 0, ${contactAlpha.toFixed(4)})`)
        contactGrad.addColorStop(0.6, `rgba(0, 0, 0, ${(contactAlpha * 0.45).toFixed(4)})`)
        contactGrad.addColorStop(1, "rgba(0, 0, 0, 0)")
        ctx.fillStyle = contactGrad
        ctx.beginPath()
        ctx.arc(0, 0, contactRadius, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }

      ctx.save()
      ctx.imageSmoothingEnabled = false
      if (this.settings.flip) {
        ctx.translate(footX, 0)
        ctx.scale(-1, 1)
        ctx.drawImage(this.spriteImage, -spriteWidth / 2, top, spriteWidth, spriteHeight)
      } else {
        ctx.drawImage(this.spriteImage, left, top, spriteWidth, spriteHeight)
      }
      ctx.restore()
    }

    // 2D fallback 与 WebGL 预览观感对齐：柔和 Bloom 溢光 + 暖色补偿（无阈值，降级近似）
    if (this.settings.bloom > 0.01) {
      try {
        const bloomCanvas = document.createElement("canvas")
        bloomCanvas.width = Math.max(1, Math.round(width / 4))
        bloomCanvas.height = Math.max(1, Math.round(height / 4))
        const bctx = bloomCanvas.getContext("2d")
        if (bctx) {
          bctx.drawImage(this.canvas, 0, 0, bloomCanvas.width, bloomCanvas.height)
          ctx.save()
          ctx.globalCompositeOperation = "lighter"
          ctx.globalAlpha = Math.min(0.6, this.settings.bloom * 0.6)
          ctx.imageSmoothingEnabled = true
          ctx.drawImage(bloomCanvas, 0, 0, width, height)
          ctx.globalAlpha = Math.min(0.12, this.settings.bloom * 0.12)
          ctx.fillStyle = "#ffd7a8"
          ctx.fillRect(0, 0, width, height)
          ctx.restore()
        }
      } catch {
        // 2D 兜底：Bloom 合成失败绝不影响主画面导出
      }
    }

    const vignette = ctx.createRadialGradient(width / 2, height / 2, height * 0.18, width / 2, height / 2, width * 0.72)
    vignette.addColorStop(0, "rgba(0,0,0,0)")
    vignette.addColorStop(1, `rgba(0,0,0,${0.55 * this.settings.vignette})`)
    ctx.fillStyle = vignette
    ctx.fillRect(0, 0, width, height)
  }

  async exportPng(targetWidth?: number, targetHeight?: number): Promise<string> {
    if (this.disposed) throw new Error("渲染器已释放")
    if (this.mode === "unsupported") throw new Error("当前浏览器不支持 WebGL2 / Canvas 2D，无法导出打光成片")
    const prevWidth = this.canvas.width
    const prevHeight = this.canvas.height
    const size = normalizeEvenSize(
      targetWidth ?? prevWidth,
      targetHeight ?? prevHeight,
      { width: prevWidth, height: prevHeight }
    )
    if (size.width !== prevWidth || size.height !== prevHeight) {
      this.canvas.width = size.width
      this.canvas.height = size.height
      if (this.mode === "webgl2") {
        this.gl!.viewport(0, 0, size.width, size.height)
        this.ensureTargets(this.gl!)
      }
    }
    // 强制同步重绘，避免离屏/合成顺序导致黑屏
    this.renderFrame(0)
    const data = this.canvas.toDataURL("image/png")
    if (size.width !== prevWidth || size.height !== prevHeight) {
      this.canvas.width = prevWidth
      this.canvas.height = prevHeight
      if (this.mode === "webgl2") {
        this.gl!.viewport(0, 0, prevWidth, prevHeight)
        this.ensureTargets(this.gl!)
      }
      this.renderFrame(0)
    }
    return data
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    const gl = this.gl
    if (!gl) {
      this.ctx2d = null
      this.dioramaImage = null
      this.spriteImage = null
      return
    }
    if (this.sceneFbo) gl.deleteFramebuffer(this.sceneFbo)
    if (this.sceneTex) gl.deleteTexture(this.sceneTex)
    if (this.dioramaTex) gl.deleteTexture(this.dioramaTex)
    if (this.spriteTex) gl.deleteTexture(this.spriteTex)
    if (this.quadBuffer) gl.deleteBuffer(this.quadBuffer)
    if (this.scene) gl.deleteProgram(this.scene.program)
    if (this.post) gl.deleteProgram(this.post.program)
    this.gl = null
    this.sceneFbo = null
    this.sceneTex = null
    this.dioramaTex = null
    this.spriteTex = null
    this.quadBuffer = null
    this.dioramaImage = null
    this.spriteImage = null
  }
}
