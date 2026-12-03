/**
 * adjustments.ts — 15 种调整算法（调整图层与 图像▸调整 直通共用）
 * 输入 RGBA ImageData，原地修改
 */
import type { AdjustmentKind, CurvePoint } from './types'
import { clamp } from './canvasUtil'

/** 曲线 LUT：Fritsch–Carlson 单调三次插值 */
export function buildCurveLut(points: CurvePoint[]): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256)
  const sorted = [...points].sort((a, b) => a.x - b.x)
  if (sorted.length === 0) {
    for (let i = 0; i < 256; i++) lut[i] = i
    return lut
  }
  if (sorted.length === 1) {
    for (let i = 0; i < 256; i++) lut[i] = clamp(sorted[0].y, 0, 255)
    return lut
  }
  const n = sorted.length
  const dx: number[] = [], slope: number[] = []
  for (let i = 0; i < n - 1; i++) {
    dx[i] = Math.max(1e-6, sorted[i + 1].x - sorted[i].x)
    slope[i] = (sorted[i + 1].y - sorted[i].y) / dx[i]
  }
  const m: number[] = new Array(n)
  m[0] = slope[0]
  m[n - 1] = slope[n - 2]
  for (let i = 1; i < n - 1; i++) {
    if (slope[i - 1] * slope[i] <= 0) m[i] = 0
    else m[i] = (slope[i - 1] + slope[i]) / 2
  }
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) { m[i] = 0; m[i + 1] = 0; continue }
    const a = m[i] / slope[i], b = m[i + 1] / slope[i]
    const s = a * a + b * b
    if (s > 9) {
      const t = 3 / Math.sqrt(s)
      m[i] = t * a * slope[i]
      m[i + 1] = t * b * slope[i]
    }
  }
  let seg = 0
  for (let x = 0; x < 256; x++) {
    while (seg < n - 2 && x > sorted[seg + 1].x) seg++
    const h = dx[seg]
    const t = clamp((x - sorted[seg].x) / h, 0, 1)
    const t2 = t * t, t3 = t2 * t
    const y =
      (2 * t3 - 3 * t2 + 1) * sorted[seg].y +
      (t3 - 2 * t2 + t) * h * m[seg] +
      (-2 * t3 + 3 * t2) * sorted[seg + 1].y +
      (t3 - t2) * h * m[seg + 1]
    lut[x] = clamp(Math.round(y), 0, 255)
  }
  return lut
}

function applyLut(data: Uint8ClampedArray, lut: Uint8ClampedArray, a0: number, a1: number, a2: number, a3: number, a4: number, a5: number, a6: number, a7: number): void {
  void a0; void a1; void a2; void a3; void a4; void a5; void a6; void a7
  for (let i = 0; i < data.length; i += 4) {
    data[i] = lut[data[i]]
    data[i + 1] = lut[data[i + 1]]
    data[i + 2] = lut[data[i + 2]]
  }
}

function contrastFn(v: number, c: number): number {
  // PS 近似：contrast -100..100 映射斜率 (1+c/100..) 用 (99+c)/(99-c) 曲线
  const t = c / 100
  const slope = t >= 0 ? (1 + t * 0.99) / (1 - t * 0.99) : 1 / ((1 - t) * 0.99 / (1 + t))
  return clamp((v - 127.5) * slope + 127.5, 0, 255)
}

export function applyAdjustment(kind: AdjustmentKind, data: Uint8ClampedArray, params: Record<string, number>, extra?: { curvePoints?: CurvePoint[] }): void {
  const n = data.length
  switch (kind) {
    case 'brightness-contrast': {
      const b = params.brightness ?? 0
      const c = params.contrast ?? 0
      for (let i = 0; i < n; i += 4) {
        for (let k = 0; k < 3; k++) {
          let v = data[i + k] + b * 1.5
          v = contrastFn(v, c)
          data[i + k] = clamp(v, 0, 255)
        }
      }
      break
    }
    case 'levels': {
      const iB = params.inBlack ?? 0, iW = params.inWhite ?? 255
      const oB = params.outBlack ?? 0, oW = params.outWhite ?? 255
      const g = clamp(params.gamma ?? 1, 0.01, 10)
      const lut = new Uint8ClampedArray(256)
      const range = Math.max(1, iW - iB)
      for (let v = 0; v < 256; v++) {
        let x = clamp((v - iB) / range, 0, 1)
        x = Math.pow(x, 1 / g)
        lut[v] = clamp(oB + x * (oW - oB), 0, 255)
      }
      applyLut(data, lut, 0, 0, 0, 0, 0, 0, 0, 0)
      break
    }
    case 'curves': {
      const lut = buildCurveLut(extra?.curvePoints ?? [{ x: 0, y: 0 }, { x: 255, y: 255 }])
      applyLut(data, lut, 0, 0, 0, 0, 0, 0, 0, 0)
      break
    }
    case 'exposure': {
      const e = Math.pow(2, params.exposure ?? 0)
      const off = (params.offset ?? 0) * 2.55
      const g = clamp(params.gamma ?? 1, 0.01, 10)
      const lut = new Uint8ClampedArray(256)
      for (let v = 0; v < 256; v++) {
        lut[v] = clamp(Math.pow(clamp(v * e + off, 0, 255) / 255, 1 / g) * 255, 0, 255)
      }
      applyLut(data, lut, 0, 0, 0, 0, 0, 0, 0, 0)
      break
    }
    case 'vibrance': {
      const amt = (params.vibrance ?? 0) / 100
      for (let i = 0; i < n; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2]
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
        const sat = (mx - mn) / 255
        const w = amt * (1 - sat) // 饱和处增益小（自然饱和度语义）
        const avg = (r + g + b) / 3
        data[i] = clamp(r + (r - avg) * w, 0, 255)
        data[i + 1] = clamp(g + (g - avg) * w, 0, 255)
        data[i + 2] = clamp(b + (b - avg) * w, 0, 255)
      }
      break
    }
    case 'hue-saturation': {
      const dh = params.hue ?? 0, ds = (params.saturation ?? 0) / 100, dl = (params.lightness ?? 0) / 100
      for (let i = 0; i < n; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2]
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
        const d = mx - mn
        let h = 0
        if (d !== 0) {
          if (mx === r) h = (((g - b) / d + (g < b ? 6 : 0)) * 60)
          else if (mx === g) h = (((b - r) / d + 2) * 60)
          else h = (((r - g) / d + 4) * 60)
        }
        h = (h + dh + 360) % 360
        let s = mx === 0 ? 0 : d / mx
        s = clamp(s * (1 + ds), 0, 1)
        let v = mx / 255
        v = dl >= 0 ? v + (1 - v) * dl : v * (1 + dl)
        const c = v * s
        const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
        const m = v - c
        let nr = 0, ng = 0, nb = 0
        if (h < 60) [nr, ng, nb] = [c, x, 0]
        else if (h < 120) [nr, ng, nb] = [x, c, 0]
        else if (h < 180) [nr, ng, nb] = [0, c, x]
        else if (h < 240) [nr, ng, nb] = [0, x, c]
        else if (h < 300) [nr, ng, nb] = [x, 0, c]
        else [nr, ng, nb] = [c, 0, x]
        data[i] = clamp((nr + m) * 255, 0, 255)
        data[i + 1] = clamp((ng + m) * 255, 0, 255)
        data[i + 2] = clamp((nb + m) * 255, 0, 255)
      }
      break
    }
    case 'color-balance': {
      const r = (params.red ?? 0) * 1.28, g = (params.green ?? 0) * 1.28, b = (params.blue ?? 0) * 1.28
      for (let i = 0; i < n; i += 4) {
        const l = (data[i] + data[i + 1] + data[i + 2]) / 3
        // 中间调权重（高光/阴影混合的简化）
        const w = 1 - Math.abs(l - 127.5) / 127.5
        data[i] = clamp(data[i] + r * w, 0, 255)
        data[i + 1] = clamp(data[i + 1] + g * w, 0, 255)
        data[i + 2] = clamp(data[i + 2] + b * w, 0, 255)
      }
      break
    }
    case 'black-white': {
      const wr = (params.red ?? 30) / 100, wg = (params.green ?? 59) / 100, wb = (params.blue ?? 11) / 100
      const k = (params.constant ?? 0) * 1.28
      const norm = wr + wg + wb || 1
      for (let i = 0; i < n; i += 4) {
        const v = data[i] * (wr / norm) + data[i + 1] * (wg / norm) + data[i + 2] * (wb / norm) + k
        data[i] = data[i + 1] = data[i + 2] = clamp(v, 0, 255)
      }
      break
    }
    case 'photo-filter': {
      const hue = params.hue ?? 30, den = (params.density ?? 25) / 100
      const rad = (hue * Math.PI) / 180
      // 用 HSL 圆环上取色
      const c = Math.cos(rad), s = Math.sin(rad)
      const fr = clamp(255 * (0.5 + 0.5 * c) + 0, 0, 255)
      const fg = clamp(255 * (0.5 + 0.35 * s), 0, 255)
      const fb = clamp(255 * (0.5 - 0.5 * c), 0, 255)
      for (let i = 0; i < n; i += 4) {
        data[i] = clamp(data[i] * (1 - den) + fr * den, 0, 255)
        data[i + 1] = clamp(data[i + 1] * (1 - den) + fg * den, 0, 255)
        data[i + 2] = clamp(data[i + 2] * (1 - den) + fb * den, 0, 255)
      }
      break
    }
    case 'invert': {
      for (let i = 0; i < n; i += 4) {
        data[i] = 255 - data[i]
        data[i + 1] = 255 - data[i + 1]
        data[i + 2] = 255 - data[i + 2]
      }
      break
    }
    case 'threshold': {
      const lv = params.level ?? 128
      for (let i = 0; i < n; i += 4) {
        const v = 0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2] >= lv ? 255 : 0
        data[i] = data[i + 1] = data[i + 2] = v
      }
      break
    }
    case 'posterize': {
      const lv = clamp(Math.round(params.levels ?? 4), 2, 255)
      const step = 255 / (lv - 1)
      for (let i = 0; i < n; i += 4) {
        data[i] = clamp(Math.round(data[i] / step) * step, 0, 255)
        data[i + 1] = clamp(Math.round(data[i + 1] / step) * step, 0, 255)
        data[i + 2] = clamp(Math.round(data[i + 2] / step) * step, 0, 255)
      }
      break
    }
    case 'gradient-map': {
      // 亮度 L（Rec.601）在双色渐变间插值：out = c1 + (c2-c1)*L，默认黑→白
      const r1 = params.r1 ?? 0, g1 = params.g1 ?? 0, b1 = params.b1 ?? 0
      const r2 = params.r2 ?? 255, g2 = params.g2 ?? 255, b2 = params.b2 ?? 255
      for (let i = 0; i < n; i += 4) {
        const l = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255
        data[i] = clamp(r1 + (r2 - r1) * l, 0, 255)
        data[i + 1] = clamp(g1 + (g2 - g1) * l, 0, 255)
        data[i + 2] = clamp(b1 + (b2 - b1) * l, 0, 255)
      }
      break
    }
    case 'channel-mixer': {
      // 简化实现：单组系数同时作用于 R/G/B 三个输出通道（PS 为每通道独立系数矩阵），
      // 即 out_k = r*(red/100) + g*(green/100) + b*(blue/100) + constant*1.28 对三通道相同
      const wr = (params.red ?? 100) / 100
      const wg = (params.green ?? 0) / 100
      const wb = (params.blue ?? 0) / 100
      const k = (params.constant ?? 0) * 1.28
      for (let i = 0; i < n; i += 4) {
        const v = data[i] * wr + data[i + 1] * wg + data[i + 2] * wb + k
        data[i] = clamp(v, 0, 255)
        data[i + 1] = clamp(v, 0, 255)
        data[i + 2] = clamp(v, 0, 255)
      }
      break
    }
    case 'selective-color': {
      // 简化实现：CMY 近似模型——各油墨量按自身占比加权增减；黑版 K=min(C,M,Y) 参与推导，
      // 黑色参数的最终效果以亮度偏移表达（each channel -= black*0.6*lum/255）
      const ac = params.cyan ?? 0, am = params.magenta ?? 0, ay = params.yellow ?? 0, ab = params.black ?? 0
      for (let i = 0; i < n; i += 4) {
        let c = 255 - data[i]
        let m = 255 - data[i + 1]
        let y = 255 - data[i + 2]
        c += ac * 1.28 * (c / 255)
        m += am * 1.28 * (m / 255)
        y += ay * 1.28 * (y / 255)
        // 黑版量调整（黑色参数的实际渲染由下方亮度偏移表达，此处推导保留语义）
        let k = Math.min(c, m, y)
        k += ab * 1.28 * (k / 255)
        void k
        const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
        const off = ab * 0.6 * (lum / 255)
        data[i] = clamp(255 - c - off, 0, 255)
        data[i + 1] = clamp(255 - m - off, 0, 255)
        data[i + 2] = clamp(255 - y - off, 0, 255)
      }
      break
    }
  }
}
