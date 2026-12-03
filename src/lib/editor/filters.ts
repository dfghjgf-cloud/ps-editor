/**
 * filters.ts — 滤镜族（对照 spec/dialogs.md 滤镜参数）
 * 全部作用于 ImageData（可选 region），可预览
 */
import { clamp, createCanvas, ctx2d } from './canvasUtil'

export interface FilterParams { [key: string]: number }

/** 盒模糊（水平+垂直），radius 换算为 box 尺寸；对 alpha 通道保持 */
export function boxBlur(data: Uint8ClampedArray, w: number, h: number, radius: number, passes = 3): void {
  if (radius < 0.5) return
  const r = Math.max(1, Math.round(radius))
  const src = new Uint8ClampedArray(data)
  let cur = new Uint8ClampedArray(src)
  const tmp = new Uint8ClampedArray(src.length)
  for (let p = 0; p < passes; p++) {
    // 水平
    for (let y = 0; y < h; y++) {
      const row = y * w * 4
      for (let c = 0; c < 4; c++) {
        let sum = 0
        for (let k = -r; k <= r; k++) {
          const x = clamp(k, 0, w - 1)
          sum += cur[row + x * 4 + c]
        }
        for (let x = 0; x < w; x++) {
          tmp[row + x * 4 + c] = sum / (2 * r + 1)
          const addX = clamp(x + r + 1, 0, w - 1), subX = clamp(x - r, 0, w - 1)
          sum += cur[row + addX * 4 + c] - cur[row + subX * 4 + c]
        }
      }
    }
    // 垂直
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 4; c++) {
        let sum = 0
        for (let k = -r; k <= r; k++) {
          const y = clamp(k, 0, h - 1)
          sum += tmp[y * w * 4 + x * 4 + c]
        }
        for (let y = 0; y < h; y++) {
          cur[y * w * 4 + x * 4 + c] = sum / (2 * r + 1)
          const addY = clamp(y + r + 1, 0, h - 1), subY = clamp(y - r, 0, h - 1)
          sum += tmp[addY * w * 4 + x * 4 + c] - tmp[subY * w * 4 + x * 4 + c]
        }
      }
    }
  }
  data.set(cur)
  void src
}

export function gaussianBlurFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  boxBlur(data, w, h, Math.max(0, p.radius ?? 4), 3)
}

export function motionBlurFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  const angle = ((p.angle ?? 0) * Math.PI) / 180
  const dist = Math.max(1, Math.round(p.distance ?? 10))
  const dx = Math.cos(angle), dy = Math.sin(angle)
  const out = new Uint8ClampedArray(data.length)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0
      for (let k = 0; k < dist; k++) {
        const t = k - (dist - 1) / 2
        const sx = clamp(Math.round(x + dx * t), 0, w - 1)
        const sy = clamp(Math.round(y + dy * t), 0, h - 1)
        const idx = (sy * w + sx) * 4
        r += data[idx]; g += data[idx + 1]; b += data[idx + 2]; a += data[idx + 3]
      }
      const o = (y * w + x) * 4
      out[o] = r / dist; out[o + 1] = g / dist; out[o + 2] = b / dist; out[o + 3] = a / dist
    }
  }
  data.set(out)
}

export function usmSharpenFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  const amount = (p.amount ?? 100) / 100
  const blurred = new Uint8ClampedArray(data)
  boxBlur(blurred, w, h, Math.max(1, Math.round(p.radius ?? 2)), 2)
  for (let i = 0; i < data.length; i += 4) {
    for (let k = 0; k < 3; k++) {
      data[i + k] = clamp(data[i + k] + (data[i + k] - blurred[i + k]) * amount, 0, 255)
    }
  }
}

export function sharpenFilter(data: Uint8ClampedArray, w: number, h: number): void {
  usmSharpenFilter(data, w, h, { amount: 80, radius: 1.5 })
}

export function noiseFilter(data: Uint8ClampedArray, p: FilterParams): void {
  const amt = (p.amount ?? 20) * 1.28
  const mono = (p.monochrome ?? 1) > 0.5
  for (let i = 0; i < data.length; i += 4) {
    if (mono) {
      const nz = (Math.random() * 2 - 1) * amt
      data[i] = clamp(data[i] + nz, 0, 255)
      data[i + 1] = clamp(data[i + 1] + nz, 0, 255)
      data[i + 2] = clamp(data[i + 2] + nz, 0, 255)
    } else {
      data[i] = clamp(data[i] + (Math.random() * 2 - 1) * amt, 0, 255)
      data[i + 1] = clamp(data[i + 1] + (Math.random() * 2 - 1) * amt, 0, 255)
      data[i + 2] = clamp(data[i + 2] + (Math.random() * 2 - 1) * amt, 0, 255)
    }
  }
}

export function mosaicFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  const cell = Math.max(1, Math.round(p.cell ?? 8))
  const out = new Uint8ClampedArray(data)
  for (let by = 0; by < h; by += cell) {
    for (let bx = 0; bx < w; bx += cell) {
      let r = 0, g = 0, b = 0, a = 0, cnt = 0
      const ey = Math.min(h, by + cell), ex = Math.min(w, bx + cell)
      for (let y = by; y < ey; y++) {
        for (let x = bx; x < ex; x++) {
          const i = (y * w + x) * 4
          r += data[i]; g += data[i + 1]; b += data[i + 2]; a += data[i + 3]; cnt++
        }
      }
      r /= cnt; g /= cnt; b /= cnt; a /= cnt
      for (let y = by; y < ey; y++) {
        for (let x = bx; x < ex; x++) {
          const i = (y * w + x) * 4
          out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = a
        }
      }
    }
  }
  data.set(out)
}

export function embossFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  const angle = ((p.angle ?? 135) * Math.PI) / 180
  const height = Math.max(1, Math.round(p.height ?? 3))
  const amount = (p.amount ?? 100) / 100
  const dx = Math.round(Math.cos(angle) * height)
  const dy = Math.round(Math.sin(angle) * height)
  const src = new Uint8ClampedArray(data)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const sx = clamp(x + dx, 0, w - 1), sy = clamp(y + dy, 0, h - 1)
      const j = (sy * w + sx) * 4
      for (let k = 0; k < 3; k++) {
        const diff = src[i + k] - src[j + k]
        data[i + k] = clamp(128 + diff * amount, 0, 255)
      }
    }
  }
}

export function findEdgesFilter(data: Uint8ClampedArray, w: number, h: number): void {
  const src = new Uint8ClampedArray(data)
  const gray = (i: number) => 0.3 * src[i] + 0.59 * src[i + 1] + 0.11 * src[i + 2]
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const xl = clamp(x - 1, 0, w - 1), xr = clamp(x + 1, 0, w - 1)
      const yu = clamp(y - 1, 0, h - 1), yd = clamp(y + 1, 0, h - 1)
      const gx = gray((y * w + xr) * 4) - gray((y * w + xl) * 4)
      const gy = gray((yd * w + x) * 4) - gray((yu * w + x) * 4)
      const v = clamp(255 - Math.sqrt(gx * gx + gy * gy), 0, 255)
      data[i] = data[i + 1] = data[i + 2] = v
    }
  }
}

export function highPassFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  const blurred = new Uint8ClampedArray(data)
  boxBlur(blurred, w, h, Math.max(1, Math.round(p.radius ?? 3)), 3)
  for (let i = 0; i < data.length; i += 4) {
    for (let k = 0; k < 3; k++) {
      data[i + k] = clamp(data[i + k] - blurred[i + k] + 128, 0, 255)
    }
  }
}

/** 涂抹笔刷：把圆内像素沿 (dx,dy) 方向拖拽混合（双线性取样 + 径向衰减） */
export function smudgeStamp(
  canvas: HTMLCanvasElement,
  x: number, y: number, radius: number, dx: number, dy: number, strength: number
): void {
  const cx = Math.floor(x), cy = Math.floor(y)
  const x0 = clamp(cx - radius - 1, 0, canvas.width - 1)
  const y0 = clamp(cy - radius - 1, 0, canvas.height - 1)
  const x1 = clamp(cx + radius + 1, 0, canvas.width)
  const y1 = clamp(cy + radius + 1, 0, canvas.height)
  const w = x1 - x0, h = y1 - y0
  if (w <= 0 || h <= 0) return
  const ctx = ctx2d(canvas)
  const img = ctx.getImageData(x0, y0, w, h)
  const src = new Uint8ClampedArray(img.data)
  const d = img.data
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len, uy = dy / len
  for (let yy = 0; yy < h; yy++) {
    for (let xx = 0; xx < w; xx++) {
      const px = xx + x0 - x, py = yy + y0 - y
      const dist = Math.hypot(px, py)
      if (dist >= radius) continue
      const fall = (1 - dist / radius) * strength
      // 从 (x - ux*fall*radius*0.4) 处取样，模拟拖拽
      const sx = px - ux * fall * radius * 0.5
      const sy = py - uy * fall * radius * 0.5
      const cxl = clamp(sx + x, x0, x1 - 1), cyl = clamp(sy + y, y0, y1 - 1)
      const x0f = Math.floor(cxl - x0), y0f = Math.floor(cyl - y0)
      const x1f = Math.min(x0f + 1, w - 1), y1f = Math.min(y0f + 1, h - 1)
      const fxr = (cxl - x0) - x0f, fyr = (cyl - y0) - y0f
      const i = (yy * w + xx) * 4
      const i00 = (y0f * w + x0f) * 4, i10 = (y0f * w + x1f) * 4
      const i01 = (y1f * w + x0f) * 4, i11 = (y1f * w + x1f) * 4
      for (let k = 0; k < 4; k++) {
        const top = src[i00 + k] + (src[i10 + k] - src[i00 + k]) * fxr
        const bot = src[i01 + k] + (src[i11 + k] - src[i01 + k]) * fxr
        const v = top + (bot - top) * fyr
        d[i + k] = d[i + k] * (1 - fall) + v * fall
      }
    }
  }
  ctx.putImageData(img, x0, y0)
}

/** 污点修复：把笔刷圆内替换为邻域模糊色（保留边缘羽化过渡） */
export function healSpotStamp(canvas: HTMLCanvasElement, x: number, y: number, radius: number): void {
  const cx = Math.floor(x), cy = Math.floor(y)
  const x0 = clamp(cx - radius - 2, 0, canvas.width - 1)
  const y0 = clamp(cy - radius - 2, 0, canvas.height - 1)
  const x1 = clamp(cx + radius + 2, 0, canvas.width)
  const y1 = clamp(cy + radius + 2, 0, canvas.height)
  const w = x1 - x0, h = y1 - y0
  if (w <= 0 || h <= 0) return
  const ctx = ctx2d(canvas)
  const img = ctx.getImageData(x0, y0, w, h)
  const blurred = new Uint8ClampedArray(img.data)
  boxBlur(blurred, w, h, Math.max(2, Math.round(radius / 2)), 2)
  const d = img.data
  for (let yy = 0; yy < h; yy++) {
    for (let xx = 0; xx < w; xx++) {
      const px = xx + x0 - x, py = yy + y0 - y
      const dist = Math.hypot(px, py)
      if (dist >= radius) continue
      const fall = (1 - dist / radius) * 0.9 + 0.1
      const i = (yy * w + xx) * 4
      for (let k = 0; k < 4; k++) d[i + k] = d[i + k] * (1 - fall) + blurred[i + k] * fall
    }
  }
  ctx.putImageData(img, x0, y0)
}

/** 修复画笔：从源偏移位置复制纹理并保留目标明暗（亮度守恒混合） */
export function healCloneStamp(canvas: HTMLCanvasElement, x: number, y: number, radius: number, srcDx: number, srcDy: number, strength: number): void {
  const cx = Math.floor(x), cy = Math.floor(y)
  const x0 = clamp(cx - radius - 1, 0, canvas.width - 1)
  const y0 = clamp(cy - radius - 1, 0, canvas.height - 1)
  const x1 = clamp(cx + radius + 1, 0, canvas.width)
  const y1 = clamp(cy + radius + 1, 0, canvas.height)
  const w = x1 - x0, h = y1 - y0
  if (w <= 0 || h <= 0) return
  const ctx = ctx2d(canvas)
  const img = ctx.getImageData(x0, y0, w, h)
  const src = new Uint8ClampedArray(img.data)
  const d = img.data
  for (let yy = 0; yy < h; yy++) {
    for (let xx = 0; xx < w; xx++) {
      const px = xx + x0 - x, py = yy + y0 - y
      const dist = Math.hypot(px, py)
      if (dist >= radius) continue
      const fall = (1 - dist / radius) * strength
      const sx = clamp(Math.round(xx + srcDx), 0, w - 1)
      const sy = clamp(Math.round(yy + srcDy), 0, h - 1)
      const i = (yy * w + xx) * 4
      const si = (sy * w + sx) * 4
      // 亮度守恒：目标明暗 + 源纹理色度
      const dLum = 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2]
      const sLum = 0.299 * src[si] + 0.587 * src[si + 1] + 0.114 * src[si + 2]
      const k = (dLum - sLum) / 255
      for (let c = 0; c < 3; c++) {
        const v = src[si + c] * (1 + k)
        d[i + c] = clamp(d[i + c] * (1 - fall) + v * fall, 0, 255)
      }
    }
  }
  ctx.putImageData(img, x0, y0)
}

/** 图案图章：以 (x,y) 为锚点在笔刷圆内平铺图案 */
export function patternStamp(
  canvas: HTMLCanvasElement, x: number, y: number, radius: number,
  pattern: HTMLCanvasElement, opacity: number
): void {
  const cx = Math.floor(x), cy = Math.floor(y)
  const x0 = clamp(cx - radius, 0, canvas.width - 1)
  const y0 = clamp(cy - radius, 0, canvas.height - 1)
  const x1 = clamp(cx + radius + 1, 0, canvas.width)
  const y1 = clamp(cy + radius + 1, 0, canvas.height)
  const w = x1 - x0, h = y1 - y0
  if (w <= 0 || h <= 0) return
  const pctx = ctx2d(pattern)
  const pw = pattern.width, ph = pattern.height
  const pData = pctx.getImageData(0, 0, pw, ph).data
  const ctx = ctx2d(canvas)
  const img = ctx.getImageData(x0, y0, w, h)
  const d = img.data
  for (let yy = 0; yy < h; yy++) {
    for (let xx = 0; xx < w; xx++) {
      const px = xx + x0 - x, py = yy + y0 - y
      const dist = Math.hypot(px, py)
      if (dist >= radius) continue
      const fall = (1 - dist / radius) * (opacity / 100)
      const i = (yy * w + xx) * 4
      const si = ((Math.floor((yy + y0) % ph)) * pw + (Math.floor((xx + x0) % pw))) * 4
      for (let k = 0; k < 4; k++) d[i + k] = d[i + k] * (1 - fall) + pData[si + k] * fall
    }
  }
  ctx.putImageData(img, x0, y0)
}

/** 颜色替换：圆内与背景色色相相近的像素替换为前景色（保留明暗） */
export function colorReplaceStamp(
  canvas: HTMLCanvasElement, x: number, y: number, radius: number,
  fromColor: string, toColor: string, tolerance: number, protectTone: boolean
): void {
  const cx = Math.floor(x), cy = Math.floor(y)
  const x0 = clamp(cx - radius, 0, canvas.width - 1)
  const y0 = clamp(cy - radius, 0, canvas.height - 1)
  const x1 = clamp(cx + radius + 1, 0, canvas.width)
  const y1 = clamp(cy + radius + 1, 0, canvas.height)
  const w = x1 - x0, h = y1 - y0
  if (w <= 0 || h <= 0) return
  const [fr, fg2, fb] = hexToRgb(fromColor)
  const [tr, tg, tb] = hexToRgb(toColor)
  const ctx = ctx2d(canvas)
  const img = ctx.getImageData(x0, y0, w, h)
  const d = img.data
  const tol2 = tolerance * tolerance * 3
  for (let yy = 0; yy < h; yy++) {
    for (let xx = 0; xx < w; xx++) {
      const px = xx + x0 - x, py = yy + y0 - y
      const dist = Math.hypot(px, py)
      if (dist >= radius) continue
      const i = (yy * w + xx) * 4
      const dr = d[i] - fr, dg = d[i + 1] - fg2, db = d[i + 2] - fb
      if (dr * dr + dg * dg + db * db > tol2) continue
      const fall = (1 - dist / radius)
      const lum = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255
      const scale = protectTone ? (lum * 255) / (0.299 * tr + 0.587 * tg + 0.114 * tb || 1) : 1
      const nr = tr * scale, ng = tg * scale, nb = tb * scale
      d[i] = clamp(d[i] * (1 - fall) + nr * fall, 0, 255)
      d[i + 1] = clamp(d[i + 1] * (1 - fall) + ng * fall, 0, 255)
      d[i + 2] = clamp(d[i + 2] * (1 - fall) + nb * fall, 0, 255)
    }
  }
  ctx.putImageData(img, x0, y0)
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return [0, 0, 0]
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** 画笔类工具的局部笔刷效果（模糊/锐化/减淡/加深/海绵），作用于子区域 */export function brushRetouch(
  canvas: HTMLCanvasElement,
  x: number, y: number, radius: number,
  kind: 'blur' | 'sharpen' | 'dodge' | 'burn' | 'saturate' | 'desaturate',
  strength: number // 0..1
): void {
  const cx = Math.floor(x), cy = Math.floor(y)
  const x0 = clamp(cx - radius - 1, 0, canvas.width - 1)
  const y0 = clamp(cy - radius - 1, 0, canvas.height - 1)
  const x1 = clamp(cx + radius + 1, 0, canvas.width)
  const y1 = clamp(cy + radius + 1, 0, canvas.height)
  const w = x1 - x0, h = y1 - y0
  if (w <= 0 || h <= 0) return
  const ctx = ctx2d(canvas)
  const img = ctx.getImageData(x0, y0, w, h)
  const d = img.data
  const r = Math.max(1, Math.round(radius / 2))
  if (kind === 'blur') {
    const tmp = new Uint8ClampedArray(d)
    boxBlur(tmp, w, h, r, 1)
    for (let yy = 0; yy < h; yy++) {
      for (let xx = 0; xx < w; xx++) {
        const f = falloff(xx + x0 - x, yy + y0 - y, radius) * strength
        const i = (yy * w + xx) * 4
        for (let k = 0; k < 4; k++) d[i + k] = clamp(d[i + k] * (1 - f) + tmp[i + k] * f, 0, 255)
      }
    }
  } else if (kind === 'sharpen') {
    const tmp = new Uint8ClampedArray(d)
    boxBlur(tmp, w, h, r, 1)
    for (let yy = 0; yy < h; yy++) {
      for (let xx = 0; xx < w; xx++) {
        const f = falloff(xx + x0 - x, yy + y0 - y, radius) * strength
        const i = (yy * w + xx) * 4
        for (let k = 0; k < 3; k++) d[i + k] = clamp(d[i + k] + (d[i + k] - tmp[i + k]) * f * 2, 0, 255)
      }
    }
  } else if (kind === 'dodge' || kind === 'burn') {
    const dir = kind === 'dodge' ? 1 : -1
    for (let yy = 0; yy < h; yy++) {
      for (let xx = 0; xx < w; xx++) {
        const f = falloff(xx + x0 - x, yy + y0 - y, radius) * strength
        const i = (yy * w + xx) * 4
        for (let k = 0; k < 3; k++) {
          const v = d[i + k] / 255
          // 减淡保护高光，加深保护阴影（PS 通行语义）
          const g = dir > 0 ? 1 - v : v
          const delta = dir * f * g * 96
          d[i + k] = clamp(d[i + k] + delta, 0, 255)
        }
      }
    }
  } else {
    // saturate / desaturate
    const dir = kind === 'saturate' ? 1 : -1
    for (let yy = 0; yy < h; yy++) {
      for (let xx = 0; xx < w; xx++) {
        const f = falloff(xx + x0 - x, yy + y0 - y, radius) * strength
        const i = (yy * w + xx) * 4
        const avg = (d[i] + d[i + 1] + d[i + 2]) / 3
        for (let k = 0; k < 3; k++) {
          d[i + k] = clamp(d[i + k] + (d[i + k] - avg) * dir * f * 1.6, 0, 255)
        }
      }
    }
  }
  ctx.putImageData(img, x0, y0)
}

function falloff(dx: number, dy: number, radius: number): number {
  const d = Math.sqrt(dx * dx + dy * dy)
  if (d >= radius) return 0
  const t = d / radius
  return (1 - t) * (1 - t) // 软衰减
}

// ================= 扩展滤镜引擎（任务 3-b：模糊 / 杂色 / 像素化 / 风格化 / 扭曲 / 渲染 / 其它） =================

/** 确定性伪随机数 [0,1)：保证滤镜预览与最终应用结果一致 */
function hash2(x: number, y: number, seed: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123
  return s - Math.floor(s)
}

/** 值噪声（格点哈希 + 平滑插值） */
function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y)
  const xf = x - xi, yf = y - yi
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf)
  const a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed)
  const c = hash2(xi, yi + 1, seed), d = hash2(xi + 1, yi + 1, seed)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

/** 分形布朗运动（多倍频值噪声），返回 [0,1] */
function fbm(x: number, y: number, seed: number, octaves: number): number {
  let sum = 0, amp = 1, norm = 0
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(x, y, seed + o * 17) * amp
    norm += amp
    amp *= 0.5
    x *= 2
    y *= 2
  }
  return sum / norm
}

/** 双线性取样（边缘钳制），写入 out[o..o+3] */
function sampleBilinear(src: Uint8ClampedArray, w: number, h: number, sx: number, sy: number, out: Uint8ClampedArray, o: number): void {
  const cx = clamp(sx, 0, w - 1), cy = clamp(sy, 0, h - 1)
  const x0 = Math.floor(cx), y0 = Math.floor(cy)
  const x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1)
  const fx = cx - x0, fy = cy - y0
  const i00 = (y0 * w + x0) * 4, i10 = (y0 * w + x1) * 4
  const i01 = (y1 * w + x0) * 4, i11 = (y1 * w + x1) * 4
  for (let k = 0; k < 4; k++) {
    const top = src[i00 + k] + (src[i10 + k] - src[i00 + k]) * fx
    const bot = src[i01 + k] + (src[i11 + k] - src[i01 + k]) * fx
    out[o + k] = top + (bot - top) * fy
  }
}

/** 窗口中值：小窗口插入排序，大窗口 256 桶直方图 */
function medianOf(win: Uint8Array, n: number, hist: Int32Array): number {
  if (n <= 25) {
    for (let i = 1; i < n; i++) {
      const v = win[i]
      let j = i - 1
      while (j >= 0 && win[j] > v) {
        win[j + 1] = win[j]
        j--
      }
      win[j + 1] = v
    }
    return win[n >> 1]
  }
  hist.fill(0)
  for (let i = 0; i < n; i++) hist[win[i]]++
  const half = (n + 1) >> 1
  let acc = 0
  for (let v = 0; v < 256; v++) {
    acc += hist[v]
    if (acc >= half) return v
  }
  return 255
}

/** 中值滤波核心：radius=窗口半径，blend=与原图混合系数（1=完全中值） */
function medianCore(data: Uint8ClampedArray, w: number, h: number, radius: number, blend: number): void {
  const r = Math.max(1, Math.min(5, Math.round(radius)))
  const src = new Uint8ClampedArray(data)
  const win = new Uint8Array(121)
  const hist = new Int32Array(256)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4
      for (let c = 0; c < 4; c++) {
        let n = 0
        for (let wy = -r; wy <= r; wy++) {
          const sy = clamp(y + wy, 0, h - 1)
          const row = sy * w
          for (let wx = -r; wx <= r; wx++) {
            win[n++] = src[(row + clamp(x + wx, 0, w - 1)) * 4 + c]
          }
        }
        const med = medianOf(win, n, hist)
        data[o + c] = blend >= 1 ? med : src[o + c] * (1 - blend) + med * blend
      }
    }
  }
}

/** 方框模糊：可分离盒模糊（水平+垂直 2 次），边缘钳制 */
export function boxBlurFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  boxBlur(data, w, h, clamp(p.radius ?? 5, 1, 50), 2)
}

/** 中间值：方形窗口逐通道中值滤波 */
export function medianFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  medianCore(data, w, h, p.radius ?? 1, 1)
}

/** 去斑：3×3 中值单次 */
export function despeckleFilter(data: Uint8ClampedArray, w: number, h: number): void {
  medianCore(data, w, h, 1, 1)
}

/** 减少杂色：3×3 中值结果按强度与原图混合 */
export function reduceNoiseFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  medianCore(data, w, h, 1, clamp((p.strength ?? 50) / 100, 0, 1))
}

/** 点状化：单元格均色填充 + 单元格内随机取样色圆点（确定性哈希） */
export function pointillizeFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  const cell = Math.max(3, Math.round(p.cell ?? 10))
  const src = new Uint8ClampedArray(data)
  // 第一遍：每个单元格填充平均色
  for (let by = 0; by < h; by += cell) {
    for (let bx = 0; bx < w; bx += cell) {
      const ex = Math.min(w, bx + cell), ey = Math.min(h, by + cell)
      let r = 0, g = 0, b = 0, a = 0, cnt = 0
      for (let y = by; y < ey; y++) {
        for (let x = bx; x < ex; x++) {
          const i = (y * w + x) * 4
          r += src[i]; g += src[i + 1]; b += src[i + 2]; a += src[i + 3]; cnt++
        }
      }
      r /= cnt; g /= cnt; b /= cnt; a /= cnt
      for (let y = by; y < ey; y++) {
        for (let x = bx; x < ex; x++) {
          const i = (y * w + x) * 4
          data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a
        }
      }
    }
  }
  // 第二遍：绘制随机圆点（可能跨单元格，故独立于填充遍）
  const rad = cell * 0.45
  for (let by = 0; by < h; by += cell) {
    for (let bx = 0; bx < w; bx += cell) {
      const ex = Math.min(w, bx + cell), ey = Math.min(h, by + cell)
      const cx = bx + cell * (0.25 + 0.5 * hash2(bx, by, 11))
      const cy = by + cell * (0.25 + 0.5 * hash2(by, bx, 23))
      const sx = clamp(Math.floor(bx + hash2(bx, by, 37) * Math.max(1, ex - bx - 1)), 0, w - 1)
      const sy = clamp(Math.floor(by + hash2(by, bx, 41) * Math.max(1, ey - by - 1)), 0, h - 1)
      const si = (sy * w + sx) * 4
      const x0 = Math.max(0, Math.floor(cx - rad)), x1 = Math.min(w - 1, Math.ceil(cx + rad))
      const y0 = Math.max(0, Math.floor(cy - rad)), y1 = Math.min(h - 1, Math.ceil(cy + rad))
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
          const cov = clamp(rad + 0.5 - dist, 0, 1)
          if (cov <= 0) continue
          const i = (y * w + x) * 4
          data[i] = data[i] * (1 - cov) + src[si] * cov
          data[i + 1] = data[i + 1] * (1 - cov) + src[si + 1] * cov
          data[i + 2] = data[i + 2] * (1 - cov) + src[si + 2] * cov
          data[i + 3] = data[i + 3] * (1 - cov) + src[si + 3] * cov
        }
      }
    }
  }
}

/** 铜版画：亮度阈值黑白 + 确定性黑白斑点 */
export function mezzotintFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  const density = clamp(p.density ?? 50, 1, 100)
  const pw = density / 500
  const pb = density / 250
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
      const r = hash2(x, y, 7)
      const v = r < pw ? 255 : r < pb ? 0 : lum >= 128 ? 255 : 0
      data[i] = data[i + 1] = data[i + 2] = v
    }
  }
}

/** 风：水平风纹（移位衰减最大值混合） */
export function windFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  const strength = clamp(p.strength ?? 50, 1, 100)
  const n = Math.max(1, Math.round(strength / 10))
  // 0=从左向右吹（风纹向右延伸，取样 x-k）；1=反向
  const sign = (p.direction ?? 0) < 0.5 ? -1 : 1
  const src = new Uint8ClampedArray(data)
  for (let y = 0; y < h; y++) {
    const row = y * w * 4
    for (let x = 0; x < w; x++) {
      const i = row + x * 4
      for (let k = 0; k < 4; k++) {
        let v = src[i + k]
        for (let s = 1; s <= n; s++) {
          const sx = clamp(x + sign * s, 0, w - 1)
          const cand = src[row + sx * 4 + k] * (1 - s / (n + 1))
          if (cand > v) v = cand
        }
        data[i + k] = v
      }
    }
  }
}

/** 波纹：按行正弦水平位移（双线性重采样） */
export function rippleFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  const amount = clamp(p.amount ?? 100, -999, 999) / 100
  const size = Math.max(1, p.size ?? 8)
  const src = new Uint8ClampedArray(data)
  for (let y = 0; y < h; y++) {
    const dx = amount * Math.sin((y / size) * Math.PI)
    for (let x = 0; x < w; x++) {
      sampleBilinear(src, w, h, x + dx, y, data, (y * w + x) * 4)
    }
  }
}

/** 球面化核心：径向重映射（a>0 凸出 / a<0 凹陷），双线性重采样 */
function spherizeCore(data: Uint8ClampedArray, w: number, h: number, a: number): void {
  const src = new Uint8ClampedArray(data)
  const cx = (w - 1) / 2, cy = (h - 1) / 2
  const R = Math.min(w, h) / 2
  if (R <= 0 || a === 0) return
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4
      const rx = x - cx, ry = y - cy
      const r = Math.hypot(rx, ry)
      if (r >= R || r < 1e-6) continue // 内切圆外保持原样；圆心不变
      const nr = r * (1 - a * (1 - r / R) * (1 - r / R))
      sampleBilinear(src, w, h, cx + (rx / r) * nr, cy + (ry / r) * nr, data, o)
    }
  }
}

/** 球面化：数量% 正=凸出 负=凹陷 */
export function spherizeFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  spherizeCore(data, w, h, clamp((p.amount ?? 50) / 100, -1, 1))
}

/** 挤压：球面化的反相实现 */
export function pinchFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  spherizeCore(data, w, h, -clamp((p.amount ?? 50) / 100, -1, 1))
}

/** 云彩：确定性值噪声 fBm 映射黑→白灰度渐变（滤镜签名无颜色上下文，以灰度代替前景/背景色） */
export function cloudsFilter(data: Uint8ClampedArray, w: number, h: number, _p: FilterParams): void {
  const base = Math.max(16, Math.min(w, h) / 8)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const g = clamp(fbm(x / base, y / base, 5, 4) * 255, 0, 255)
      const i = (y * w + x) * 4
      data[i] = data[i + 1] = data[i + 2] = g
      data[i + 3] = 255
    }
  }
}

/** 分层云彩：|云彩 - 原图| 逐通道差值 */
export function differenceCloudsFilter(data: Uint8ClampedArray, w: number, h: number, _p: FilterParams): void {
  const src = new Uint8ClampedArray(data)
  const base = Math.max(16, Math.min(w, h) / 8)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const g = fbm(x / base, y / base, 11, 4) * 255
      const i = (y * w + x) * 4
      data[i] = Math.abs(src[i] - g)
      data[i + 1] = Math.abs(src[i + 1] - g)
      data[i + 2] = Math.abs(src[i + 2] - g)
    }
  }
}

/** 镜头光晕：加色光斑（核心径向渐变 + 对角线 4 幻影圆 + 水平/垂直光条） */
export function lensFlareFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  const fx = (clamp(p.x ?? 30, 0, 100) / 100) * (w - 1)
  const fy = (clamp(p.y ?? 30, 0, 100) / 100) * (h - 1)
  const bright = clamp(p.brightness ?? 100, 10, 200) / 100
  const cx = (w - 1) / 2, cy = (h - 1) / 2
  const minDim = Math.min(w, h)
  const addPx = (x: number, y: number, dr: number, dg: number, db: number): void => {
    const xi = Math.round(x), yi = Math.round(y)
    if (xi < 0 || yi < 0 || xi >= w || yi >= h) return
    const i = (yi * w + xi) * 4
    data[i] += dr
    data[i + 1] += dg
    data[i + 2] += db
  }
  // 1) 主核心：大范围柔光 + 小热点
  const coreR = minDim * 0.22
  const bx0 = Math.max(0, Math.floor(fx - coreR)), bx1 = Math.min(w - 1, Math.ceil(fx + coreR))
  const by0 = Math.max(0, Math.floor(fy - coreR)), by1 = Math.min(h - 1, Math.ceil(fy + coreR))
  for (let y = by0; y <= by1; y++) {
    for (let x = bx0; x <= bx1; x++) {
      const d = Math.hypot(x - fx, y - fy) / coreR
      if (d >= 1) continue
      const glow = (1 - d) * (1 - d) * (1 - d) * bright * 190
      const i = (y * w + x) * 4
      data[i] += glow
      data[i + 1] += glow
      data[i + 2] += glow
      const hd = Math.hypot(x - fx, y - fy) / (minDim * 0.02 + 1)
      if (hd < 1) {
        const hot = (1 - hd) * bright * 255
        data[i] += hot
        data[i + 1] += hot
        data[i + 2] += hot
      }
    }
  }
  // 2) 对角线幻影圆（沿光晕中心→画面中心方向）
  const gx = cx - fx, gy = cy - fy
  const ghosts: Array<[number, number, number]> = [
    [0.4, minDim * 0.06, 70],
    [0.8, minDim * 0.1, 90],
    [1.3, minDim * 0.075, 80],
    [1.8, minDim * 0.12, 60],
  ]
  for (const [t, gr, gi] of ghosts) {
    const px = fx + gx * t, py = fy + gy * t
    const gx0 = Math.max(0, Math.floor(px - gr)), gx1 = Math.min(w - 1, Math.ceil(px + gr))
    const gy0 = Math.max(0, Math.floor(py - gr)), gy1 = Math.min(h - 1, Math.ceil(py + gr))
    for (let y = gy0; y <= gy1; y++) {
      for (let x = gx0; x <= gx1; x++) {
        const d = Math.hypot(x - px, y - py) / gr
        if (d >= 1) continue
        const v = (1 - d) * (1 - d) * gi * bright
        addPx(x, y, v * 0.85, v * 0.95, v) // 轻微冷色幻影
      }
    }
  }
  // 3) 水平/垂直光条
  const half = 2
  for (let x = 0; x < w; x++) {
    const fall = Math.max(0, 1 - Math.abs(x - fx) / (w * 0.5))
    if (fall <= 0) continue
    const v = fall * fall * fall * bright * 200
    for (let dy = -half; dy <= half; dy++) {
      const wy = Math.exp(-(dy * dy) / 2)
      addPx(x, fy + dy, v * wy, v * wy, v * wy)
    }
  }
  for (let y = 0; y < h; y++) {
    const fall = Math.max(0, 1 - Math.abs(y - fy) / (h * 0.5))
    if (fall <= 0) continue
    const v = fall * fall * fall * bright * 200
    for (let dx = -half; dx <= half; dx++) {
      const wx = Math.exp(-(dx * dx) / 2)
      addPx(fx + dx, y, v * wx, v * wx, v * wx)
    }
  }
}

/** 位移：回绕式平移 */
export function offsetFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  const dx = Math.round(clamp(p.x ?? 0, -500, 500))
  const dy = Math.round(clamp(p.y ?? 0, -500, 500))
  if (dx === 0 && dy === 0) return
  const src = new Uint8ClampedArray(data)
  const mw = ((dx % w) + w) % w
  const mh = ((dy % h) + h) % h
  for (let y = 0; y < h; y++) {
    const sy = (((y - mh) % h) + h) % h
    const srow = sy * w * 4
    for (let x = 0; x < w; x++) {
      const sx = (((x - mw) % w) + w) % w
      const o = (y * w + x) * 4
      const s = srow + sx * 4
      data[o] = src[s]
      data[o + 1] = src[s + 1]
      data[o + 2] = src[s + 2]
      data[o + 3] = src[s + 3]
    }
  }
}

/** 形态学核心：逐通道方形窗口极值（dilate=最大值 / erode=最小值） */
function morphCore(data: Uint8ClampedArray, w: number, h: number, p: FilterParams, dilate: boolean): void {
  const r = Math.max(1, Math.min(5, Math.round(p.radius ?? 1)))
  const src = new Uint8ClampedArray(data)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4
      for (let c = 0; c < 4; c++) {
        let ext = src[o + c]
        for (let wy = -r; wy <= r; wy++) {
          if (dilate ? ext >= 255 : ext <= 0) break
          const sy = clamp(y + wy, 0, h - 1)
          const row = sy * w
          for (let wx = -r; wx <= r; wx++) {
            const v = src[(row + clamp(x + wx, 0, w - 1)) * 4 + c]
            if (dilate ? v > ext : v < ext) ext = v
          }
        }
        data[o + c] = ext
      }
    }
  }
}

/** 最大值：逐通道膨胀 */
export function maximumFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  morphCore(data, w, h, p, true)
}

/** 最小值：逐通道腐蚀 */
export function minimumFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  morphCore(data, w, h, p, false)
}

/** Camera Raw 风格综合调整：色温/色调/曝光/对比度/高光/阴影/自然饱和度/清晰度 */
export function cameraRawFilter(data: Uint8ClampedArray, w: number, h: number, p: FilterParams): void {
  const temp = clamp(p.temp ?? 0, -100, 100)
  const tint = clamp(p.tint ?? 0, -100, 100)
  const exposure = p.exposure ?? 0
  const contrast = clamp(p.contrast ?? 0, -100, 100)
  const highlights = clamp(p.highlights ?? 0, -100, 100)
  const shadows = clamp(p.shadows ?? 0, -100, 100)
  const vibrance = (p.vibrance ?? 0) / 100
  const clarity = clamp(p.clarity ?? 0, -100, 100) / 100
  // 清晰度：局部对比度（大半径 USM）
  if (clarity !== 0) {
    const blurred = new Uint8ClampedArray(data)
    boxBlur(blurred, w, h, Math.max(2, Math.round(Math.min(w, h) / 40)), 1)
    for (let i = 0; i < data.length; i += 4) {
      for (let k = 0; k < 3; k++) data[i + k] = clamp(data[i + k] + (data[i + k] - blurred[i + k]) * clarity, 0, 255)
    }
  }
  const expMul = Math.pow(2, exposure)
  const t = contrast / 100
  const cSlope = t >= 0 ? (1 + t * 0.99) / (1 - t * 0.99) : 1 / ((1 - t) * 0.99 / (1 + t))
  const tintR = 1 + temp / 500 - tint / 700
  const tintG = 1 - tint / 450
  const tintB = 1 - temp / 500 - tint / 700
  for (let i = 0; i < data.length; i += 4) {
    let r = data[i] * expMul * tintR
    let g = data[i + 1] * expMul * tintG
    let b = data[i + 2] * expMul * tintB
    // 对比度
    r = (r - 127.5) * cSlope + 127.5
    g = (g - 127.5) * cSlope + 127.5
    b = (b - 127.5) * cSlope + 127.5
    // 高光/阴影：按亮度分区增益
    const lum = 0.299 * r + 0.587 * g + 0.114 * b
    const hw = Math.max(0, (lum - 128) / 127)
    const sw = Math.max(0, (128 - lum) / 128)
    const hDelta = highlights / 100 * hw * 80
    const sDelta = shadows / 100 * sw * 80
    r += hDelta + sDelta
    g += hDelta + sDelta
    b += hDelta + sDelta
    // 自然饱和度
    if (vibrance !== 0) {
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
      const sat = (mx - mn) / 255
      const wv = vibrance * (1 - sat)
      const avg = (r + g + b) / 3
      r += (r - avg) * wv
      g += (g - avg) * wv
      b += (b - avg) * wv
    }
    data[i] = clamp(r, 0, 255)
    data[i + 1] = clamp(g, 0, 255)
    data[i + 2] = clamp(b, 0, 255)
  }
}
