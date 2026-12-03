/**
 * auto.ts — 自动色调 / 自动对比度 / 自动颜色 / 去色（对照 spec/dialogs.md §自动校正）
 * 纯函数：输入 ImageData 输出对应调整参数，供 store.applyAdjustmentDirect 复用。
 */

interface Histograms { r: Uint32Array; g: Uint32Array; b: Uint32Array }

function histograms(d: Uint8ClampedArray): Histograms {
  const r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256)
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue
    r[d[i]]++; g[d[i + 1]]++; b[d[i + 2]]++
  }
  return { r, g, b }
}

/** 裁掉两端 clip 比例像素后的极值 */
function clipBounds(hist: Uint32Array, total: number, clip: number): [number, number] {
  const cut = total * clip
  let lo = 0, acc = 0
  while (lo < 255 && acc + hist[lo] <= cut) { acc += hist[lo]; lo++ }
  let hi = 255; acc = 0
  while (hi > 0 && acc + hist[hi] <= cut) { acc += hist[hi]; hi-- }
  return [lo, hi]
}

/** 自动色调：逐通道拉伸（对应 PS Image > Auto Tone） */
export function autoLevelsParams(d: Uint8ClampedArray): { channel: 'rgb'; inBlack: number; inWhite: number } {
  const h = histograms(d)
  const total = h.r.reduce((a, b) => a + b, 0) || 1
  const [rl, rh] = clipBounds(h.r, total, 0.005)
  const [gl, gh] = clipBounds(h.g, total, 0.005)
  const [bl, bh] = clipBounds(h.b, total, 0.005)
  return { channel: 'rgb', inBlack: Math.min(rl, gl, bl), inWhite: Math.max(rh, gh, bh) }
}

/** 自动对比度：仅整体拉抻，不改色偏 */
export function autoContrastParams(d: Uint8ClampedArray): { channel: 'rgb'; inBlack: number; inWhite: number } {
  const h = histograms(d)
  const lum = new Uint32Array(256)
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue
    const l = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])
    lum[l]++
  }
  const total = lum.reduce((a, b) => a + b, 0) || 1
  const [lo, hi] = clipBounds(lum, total, 0.001)
  return { channel: 'rgb', inBlack: lo, inWhite: hi }
}

/** 自动颜色：中性灰校正（简化版——均值色偏反补偿），返回色彩平衡参数 */
export function autoColorParams(d: Uint8ClampedArray): { red: number; green: number; blue: number } {
  let rs = 0, gs = 0, bs = 0, n = 0
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue
    const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    // 仅统计中间调像素（避免极端高光/阴影主导均值）
    if (l < 40 || l > 220) continue
    rs += d[i]; gs += d[i + 1]; bs += d[i + 2]; n++
  }
  if (n === 0) return { red: 0, green: 0, blue: 0 }
  const rm = rs / n, gm = gs / n, bm = bs / n
  const m = (rm + gm + bm) / 3
  // 色偏越大补偿越强，上限 ±40
  const k = 0.9
  const red = Math.round(Math.max(-40, Math.min(40, (m - rm) * k)))
  const green = Math.round(Math.max(-40, Math.min(40, (m - gm) * k)))
  const blue = Math.round(Math.max(-40, Math.min(40, (m - bm) * k)))
  return { red, green, blue }
}

/** 去色：直接写入像素（保留 Alpha） */
export function autoDesaturate(d: Uint8ClampedArray): void {
  for (let i = 0; i < d.length; i += 4) {
    const l = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])
    d[i] = l; d[i + 1] = l; d[i + 2] = l
  }
}
