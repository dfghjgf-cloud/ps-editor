/**
 * blend.ts — 27 种混合模式中 canvas 原生不支持的 11 种的自定义像素合成
 * 公式参照 W3C Compositing and Blending Level 1 + PS 通行定义
 * （对照 spec/coverage-report.md：dissolve/darker-color/linear-burn/lighter-color/
 *   vivid-light/linear-light/pin-light/hard-mix/subtract/divide + linear-dodge 用 lighter 实现）
 */
import type { BlendMode } from './types'

const L = 255

/**
 * 确定性伪随机 [0,1)：以像素字节偏移为种子。
 * dissolve 混合模式必须用它替代 Math.random()，否则每次重绘同一文档结果都不同，
 * 且滤镜预览与最终结果无法一致。
 */
function hashPixel(byteOffset: number): number {
  let h = (byteOffset | 0) * 2654435761
  h = (h ^ (h >>> 15)) >>> 0
  h = Math.imul(h, 2246822507) >>> 0
  h = (h ^ (h >>> 13)) >>> 0
  return h / 4294967296
}

function sat(r: number, g: number, b: number): number {
  return Math.max(r, g, b) - Math.min(r, g, b)
}
function lum(r: number, g: number, b: number): number {
  return 0.3 * r + 0.59 * g + 0.11 * b
}
function setLum(r: number, g: number, b: number, l: number): [number, number, number] {
  const d = l - lum(r, g, b)
  return [r + d, g + d, b + d]
}
function clipColor(r: number, g: number, b: number): [number, number, number] {
  const l = lum(r, g, b)
  const n = Math.min(r, g, b)
  const x = Math.max(r, g, b)
  let nr = r, ng = g, nb = b
  if (n < 0) { nr = l + ((nr - l) * l) / (l - n || 1); ng = l + ((ng - l) * l) / (l - n || 1); nb = l + ((nb - l) * l) / (l - n || 1) }
  if (x > L) { nr = l + ((nr - l) * (L - l)) / (x - l || 1); ng = l + ((ng - l) * (L - l)) / (x - l || 1); nb = l + ((nb - l) * (L - l)) / (x - l || 1) }
  return [nr, ng, nb]
}
function setSat(r: number, g: number, b: number, s: number): [number, number, number] {
  const arr: Array<[number, number]> = [[r, 0], [g, 1], [b, 2]]
  arr.sort((a, a2) => a[0] - a2[0])
  const [min, minIdx] = arr[0]
  const [mid, midIdx] = arr[1]
  const [max, maxIdx] = arr[2]
  const result = [0, 0, 0]
  result[minIdx] = 0
  if (max > min) {
    result[midIdx] = ((mid - min) * s) / (max - min)
    result[maxIdx] = s
  }
  return [result[0], result[1], result[2]]
}

/** 非分离混合（W3C） */
function blendNonSeparable(mode: BlendMode, cb: number, cs: number, src: [number, number, number], dst: [number, number, number]): [number, number, number] {
  if (mode === 'hue') {
    if (sat(src[0], src[1], src[2]) === 0) return [dst[0], dst[1], dst[2]]
    const [r, g, b] = setLum(src[0], src[1], src[2], lum(dst[0], dst[1], dst[2]))
    return clipColor(r, g, b)
  }
  if (mode === 'saturation') {
    if (lum(dst[0], dst[1], dst[2]) === 0 || lum(dst[0], dst[1], dst[2]) === 1) return [dst[0], dst[1], dst[2]]
    void cb; void cs
    const ss = setSat(src[0], src[1], src[2], sat(dst[0], dst[1], dst[2]))
    const [r, g, b] = setLum(ss[0], ss[1], ss[2], lum(dst[0], dst[1], dst[2]))
    return clipColor(r, g, b)
  }
  if (mode === 'color') {
    const [r, g, b] = setLum(src[0], src[1], src[2], lum(dst[0], dst[1], dst[2]))
    return clipColor(r, g, b)
  }
  // luminosity
  const [r, g, b] = setLum(dst[0], dst[1], dst[2], lum(src[0], src[1], src[2]))
  return clipColor(r, g, b)
}

export function blendColor(mode: BlendMode, cb: number, cs: number): number {
  const b = cb / L, s = cs / L
  let o = 0
  switch (mode) {
    case 'darken': o = Math.min(b, s); break
    case 'multiply': o = b * s; break
    case 'lighten': o = Math.max(b, s); break
    case 'screen': o = b + s - b * s; break
    case 'color-burn': o = s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s); break
    case 'color-dodge': o = b === 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s)); break
    case 'linear-burn': o = Math.max(0, b + s - 1); break
    case 'linear-dodge': o = Math.min(1, b + s); break
    case 'overlay': o = b <= 0.5 ? s * 2 * b : s + 2 * b - 1 - s * (2 * b - 1); break
    case 'hard-light': o = s <= 0.5 ? b * 2 * s : b + 2 * s - 1 - b * (2 * s - 1); break
    case 'soft-light': {
      const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b)
      o = s <= 0.5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * (d - b)
      break
    }
    case 'difference': o = Math.abs(b - s); break
    case 'exclusion': o = b + s - 2 * b * s; break
    case 'subtract': o = Math.max(0, b - s); break
    case 'divide': o = s <= 0 ? 1 : Math.min(1, b / s); break
    case 'vivid-light': o = s <= 0.5 ? (s <= 0 ? 0 : Math.max(0, 1 - (1 - b) / (2 * s))) : (s >= 1 ? 1 : Math.min(1, b / (2 * (1 - s)))); break
    case 'linear-light': o = Math.max(0, Math.min(1, s <= 0.5 ? b + 2 * s - 1 : b + 2 * (s - 0.5))); break
    case 'pin-light': o = s <= 0.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 1); break
    case 'hard-mix': o = (s <= 0.5 ? (s <= 0 ? 0 : Math.max(0, 1 - (1 - b) / (2 * s))) : (s >= 1 ? 1 : Math.min(1, b / (2 * (1 - s))))) < 0.5 ? 0 : 1; break
    // 注意：必须使用归一化后的 b/s（0..1），否则 return o * L 会溢出到 0..65025
    case 'darker-color': o = (b <= s) ? b : s; break
    case 'lighter-color': o = (b >= s) ? b : s; break
    default: o = s
  }
  return o * L
}

/**
 * 自定义混合：把 src 图层像素以 mode 混合到 dst 缓冲
 * dst/src 均为 RGBA ImageData 数据，等尺寸
 */
export function blendPixelsCustom(mode: BlendMode, dst: Uint8ClampedArray, src: Uint8ClampedArray): void {
  const n = dst.length
  if (mode === 'dissolve') {
    for (let i = 0; i < n; i += 4) {
      const sa = src[i + 3] / L
      if (sa <= 0) continue
      // 确定性伪随机：同一像素每次重绘结果恒定（避免画面抖动、预览与结果不一致）
      if (hashPixel(i) >= sa) continue // 未命中 → 保留 dst 原样
      // 命中 → 按 source-over 合成，保留 dst 已有半透明信息（不再强制拉满 alpha）
      const da = dst[i + 3] / L
      const ao = sa + da * (1 - sa)
      if (ao <= 0) continue
      for (let k = 0; k < 3; k++) {
        dst[i + k] = (sa * src[i + k] + (1 - sa) * da * dst[i + k]) / ao
      }
      dst[i + 3] = ao * L
    }
    return
  }
  const nonSeparable = mode === 'hue' || mode === 'saturation' || mode === 'color' || mode === 'luminosity'
  for (let i = 0; i < n; i += 4) {
    const da = dst[i + 3] / L, sa = src[i + 3] / L
    if (sa === 0) continue
    if (da === 0) {
      dst[i] = src[i]; dst[i + 1] = src[i + 1]; dst[i + 2] = src[i + 2]; dst[i + 3] = src[i + 3]
      continue
    }
    const cs: [number, number, number] = [src[i], src[i + 1], src[i + 2]]
    const cb: [number, number, number] = [dst[i], dst[i + 1], dst[i + 2]]
    let cr: [number, number, number]
    if (nonSeparable) {
      cr = blendNonSeparable(mode, 0, 0, cs, cb)
    } else {
      cr = [
        blendColor(mode, dst[i], src[i]),
        blendColor(mode, dst[i + 1], src[i + 1]),
        blendColor(mode, dst[i + 2], src[i + 2]),
      ]
    }
    // W3C 合成：Co = αs×(1−αb)×Cs + αs×αb×B(Cb,Cs) + (1−αs)×αb×Cb
    const ao = sa + da * (1 - sa)
    for (let k = 0; k < 3; k++) {
      dst[i + k] = (sa * (1 - da) * cs[k] + sa * da * cr[k] + (1 - sa) * da * cb[k]) / (ao || 1)
    }
    dst[i + 3] = ao * L
  }
}
