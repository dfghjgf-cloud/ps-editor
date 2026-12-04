/**
 * selection.ts — 选区引擎（对照 spec/tools 选区卡 + spec/interactions.md §1）
 * 统一表达：位掩码 + 轮廓多边形 + 边界盒 + 羽化
 */
import type { BBox, Contour, Selection } from './types'
import { clamp, createCanvas, ctx2d, pointInPoly, simplifyContour } from './canvasUtil'

export const MASK_ON = 255

export function emptyMask(w: number, h: number): Uint8ClampedArray {
  return new Uint8ClampedArray(w * h)
}

export function computeBounds(mask: Uint8ClampedArray, w: number, h: number): BBox | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x] > 8) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  }
  if (x1 < x0) return null
  return { x0, y0, x1: x1 + 1, y1: y1 + 1 }
}

/** 把轮廓集合栅格化为掩码（非零环绕） */
export function rasterizeContours(contours: Contour[], w: number, h: number): Uint8ClampedArray {
  const c = createCanvas(w, h)
  const ctx = ctx2d(c)
  ctx.fillStyle = '#fff'
  for (const ct of contours) {
    if (ct.pts.length < 2) continue
    ctx.beginPath()
    ctx.moveTo(ct.pts[0].x + 0.5, ct.pts[0].y + 0.5)
    for (let i = 1; i < ct.pts.length; i++) ctx.lineTo(ct.pts[i].x + 0.5, ct.pts[i].y + 0.5)
    ctx.closePath()
    ctx.fill()
  }
  const img = ctx.getImageData(0, 0, w, h)
  const mask = emptyMask(w, h)
  for (let i = 0; i < w * h; i++) mask[i] = img.data[i * 4 + 3]
  return mask
}

/** 由掩码生成轮廓（Moore 邻域边界追踪 + 共线简化） */
export function traceContours(mask: Uint8ClampedArray, w: number, h: number): Contour[] {
  const visited = new Uint8Array(w * h)
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= w || y >= h ? 0 : mask[y * w + x])
  const contours: Contour[] = []
  const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x] > 8 && !visited[y * w + x] && at(x - 1, y) <= 8) {
        // 边界起点，Moore 追踪
        const pts: Array<{ x: number; y: number }> = []
        let cx = x, cy = y
        let dir = 7 // 从上方开始顺时针找
        for (let step = 0; step < w * h * 4; step++) {
          visited[cy * w + cx] = 1
          pts.push({ x: cx, y: cy })
          let found = false
          for (let k = 0; k < 8; k++) {
            const nd = (dir + 6 + k) % 8 // 从回退方向顺时针
            const nx = cx + DIRS[nd][0], ny = cy + DIRS[nd][1]
            if (at(nx, ny) > 8) {
              // 未访问 或 是起点（闭合）
              cx = nx; cy = ny; dir = nd
              found = true
              break
            }
          }
          if (!found) break
          if (cx === x && cy === y) break
        }
        if (pts.length > 2) contours.push({ pts: simplifyContour(pts) })
      }
    }
  }
  return contours
}

export function featherMask(mask: Uint8ClampedArray, w: number, h: number, radius: number): Uint8ClampedArray {
  if (radius < 0.5) return mask
  const c = createCanvas(w, h)
  const ctx = ctx2d(c)
  const img = ctx.createImageData(w, h)
  for (let i = 0; i < w * h; i++) img.data[i * 4 + 3] = mask[i]
  ctx.putImageData(img, 0, 0)
  // 用 canvas 自带模糊（filter blur）近似高斯
  const c2 = createCanvas(w, h)
  const ctx2 = ctx2d(c2)
  ctx2.filter = `blur(${radius}px)`
  ctx2.drawImage(c, 0, 0)
  const out = emptyMask(w, h)
  const img2 = ctx2.getImageData(0, 0, w, h)
  for (let i = 0; i < w * h; i++) out[i] = img2.data[i * 4 + 3]
  return out
}

/**
 * 膨胀/腐蚀：真正的形态学算子（可分离的「行/列滑窗极值」实现）。
 *
 * 曾经的实现是 `blur(px) + 固定阈值(20/235)` 近似，实测**完全不可用**：
 *  - 半径 ≥ 8px 时模糊后的峰值已低于阈值 20，「扩展」连 1px 都扩不出去；
 *  - 「收缩」用的阈值 235 在任何半径下都达不到（模糊必然削弱峰值），永远返回空掩码。
 * 结果是「扩展选区 / 收缩选区 / 边界选区」三个菜单项静默失效。
 *
 * 正确语义：膨胀 = 每个像素取其 (2*px+1)² 邻域内的最大值；腐蚀 = 取最小值。
 * 两者对「先横后纵」可分离，因此复杂度 O(w*h*px) 而非 O(w*h*px²)。
 * 判定阈值沿用本模块统一的 `> 8` 有效位约定（见 computeBounds / borderMask）。
 */
function morphPass(mask: Uint8ClampedArray, w: number, h: number, px: number, dilate: boolean): Uint8ClampedArray {
  const src = mask
  const tmp = new Uint8ClampedArray(w * h)
  // 水平方向
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 0; x < w; x++) {
      let v = dilate ? 0 : 255
      const x0 = Math.max(0, x - px)
      const x1 = Math.min(w - 1, x + px)
      for (let xx = x0; xx <= x1; xx++) {
        const s = src[row + xx]
        if (dilate) { if (s > v) v = s } else { if (s < v) v = s }
      }
      tmp[row + x] = v
    }
  }
  // 垂直方向
  const out = new Uint8ClampedArray(w * h)
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let v = dilate ? 0 : 255
      const y0 = Math.max(0, y - px)
      const y1 = Math.min(h - 1, y + px)
      for (let yy = y0; yy <= y1; yy++) {
        const s = tmp[yy * w + x]
        if (dilate) { if (s > v) v = s } else { if (s < v) v = s }
      }
      out[y * w + x] = v
    }
  }
  return out
}

export function growMask(mask: Uint8ClampedArray, w: number, h: number, px: number, erode: boolean): Uint8ClampedArray {
  const r = Math.round(Math.abs(px))
  if (r < 1) return mask.slice()
  const morphed = morphPass(mask, w, h, r, !erode)
  // 保持与全模块一致的有效位语义：> 8 视为选中，其余归零
  const out = emptyMask(w, h)
  for (let i = 0; i < w * h; i++) out[i] = morphed[i] > 8 ? MASK_ON : 0
  return out
}

/** 边界选区：沿原选区边缘生成宽度 px 的带状选区（原选区 ∖ 向内收缩） */
export function borderMask(mask: Uint8ClampedArray, w: number, h: number, px: number): Uint8ClampedArray {
  const inner = growMask(mask, w, h, Math.max(1, px), true)
  const out = emptyMask(w, h)
  for (let i = 0; i < w * h; i++) out[i] = mask[i] > 8 && inner[i] <= 8 ? MASK_ON : 0
  return out
}

/** 平滑选区：多数表决（3×3 邻域 >4 票置 1），迭代 iterations 次 */
export function smoothMask(mask: Uint8ClampedArray, w: number, h: number, iterations: number): Uint8ClampedArray {
  let cur = mask
  for (let it = 0; it < Math.max(1, Math.min(16, iterations)); it++) {
    const next = emptyMask(w, h)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let votes = 0
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy
          if (yy < 0 || yy >= h) continue
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx
            if (xx < 0 || xx >= w) continue
            if (cur[yy * w + xx] > 8) votes++
          }
        }
        next[y * w + x] = votes >= 5 ? MASK_ON : 0
      }
    }
    cur = next
  }
  return cur
}

/** 仿射变换选区掩码（缩放/旋转/斜切/平移共用，用于“变换选区”） */
export function transformMaskAffine(
  mask: Uint8ClampedArray, w: number, h: number,
  m: { sx: number; sy: number; rot: number; skewX: number; skewY: number; tx: number; ty: number; pivotX: number; pivotY: number },
): Uint8ClampedArray {
  const src = createCanvas(w, h)
  const sctx = ctx2d(src)
  const img = sctx.createImageData(w, h)
  for (let i = 0; i < w * h; i++) img.data[i * 4 + 3] = mask[i]
  sctx.putImageData(img, 0, 0)
  const dst = createCanvas(w, h)
  const dctx = ctx2d(dst)
  dctx.save()
  dctx.translate(m.pivotX + m.tx, m.pivotY + m.ty)
  dctx.rotate(m.rot)
  dctx.transform(1, m.skewY, m.skewX, 1, 0, 0)
  dctx.scale(m.sx, m.sy)
  dctx.translate(-m.pivotX, -m.pivotY)
  dctx.drawImage(src, 0, 0)
  dctx.restore()
  const out = emptyMask(w, h)
  const dimg = dctx.getImageData(0, 0, w, h)
  for (let i = 0; i < w * h; i++) out[i] = dimg.data[i * 4 + 3]
  return out
}

/** 扩大选取/选取相似：以种子色做全局（或连续）色彩容差选取 */
export function growColorMask(
  data: Uint8ClampedArray, w: number, h: number,
  sx: number, sy: number, tolerance: number,
  baseLimit: Uint8ClampedArray | null, contiguous: boolean,
): Uint8ClampedArray {
  return floodSelect(data, w, h, sx, sy, tolerance, contiguous, baseLimit)
}

export function invertMask(mask: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h)
  for (let i = 0; i < w * h; i++) out[i] = mask[i] > 8 ? 0 : MASK_ON
  return out
}

/** 布尔运算：existing 与 incoming 组合 */
export function combineMasks(base: Uint8ClampedArray | null, incoming: Uint8ClampedArray, op: 'replace' | 'add' | 'subtract' | 'intersect', w: number, h: number): Uint8ClampedArray {
  if (op === 'replace' || !base) return incoming
  const out = new Uint8ClampedArray(w * h)
  for (let i = 0; i < w * h; i++) {
    const b = base[i], c = incoming[i]
    if (op === 'add') out[i] = b > 8 || c > 8 ? MASK_ON : 0
    else if (op === 'subtract') out[i] = b > 8 && c <= 8 ? MASK_ON : 0
    else out[i] = b > 8 && c > 8 ? MASK_ON : 0
  }
  return out
}

export function makeSelection(mask: Uint8ClampedArray, w: number, h: number, feather = 0): Selection | null {
  let m = mask
  if (feather > 0) m = featherMask(mask, w, h, feather)
  const bounds = computeBounds(m, w, h)
  if (!bounds) return null
  const contours = traceContours(m, w, h)
  return { mask: m, bounds, contours, feather }
}

export function rectContours(x0: number, y0: number, x1: number, y1: number): Contour[] {
  const ax = Math.min(x0, x1), ay = Math.min(y0, y1)
  const bx = Math.max(x0, x1), by = Math.max(y0, y1)
  return [{ pts: [{ x: ax, y: ay }, { x: bx, y: ay }, { x: bx, y: by }, { x: ax, y: by }] }]
}

export function ellipseContours(x0: number, y0: number, x1: number, y1: number): Contour[] {
  const ax = Math.min(x0, x1), ay = Math.min(y0, y1)
  const bx = Math.max(x0, x1), by = Math.max(y0, y1)
  const cx = (ax + bx) / 2, cy = (ay + by) / 2
  const rx = Math.max(0.5, (bx - ax) / 2), ry = Math.max(0.5, (by - ay) / 2)
  const pts: Array<{ x: number; y: number }> = []
  const N = Math.max(16, Math.round((rx + ry) * 2))
  for (let i = 0; i < N; i++) {
    const t = (i / N) * Math.PI * 2
    pts.push({ x: cx + Math.cos(t) * rx, y: cy + Math.sin(t) * ry })
  }
  return [{ pts }]
}

/** 洪泛填充掩码（魔棒）：从种子扩散，比较与种子色差 <= tolerance */
export function floodSelect(
  data: Uint8ClampedArray, w: number, h: number,
  sx: number, sy: number, tolerance: number, contiguous: boolean,
  limitMask: Uint8ClampedArray | null
): Uint8ClampedArray {
  const idx = (x: number, y: number) => (y * w + x) * 4
  const si = clamp(Math.floor(sy), 0, h - 1) * w + clamp(Math.floor(sx), 0, w - 1)
  const sr = data[si * 4], sg = data[si * 4 + 1], sb = data[si * 4 + 2], sa = data[si * 4 + 3]
  const tol2 = tolerance * tolerance * 3 // RGB 距离平方近似
  const dist2 = (i: number): number => {
    const dr = data[i * 4] - sr, dg = data[i * 4 + 1] - sg, db = data[i * 4 + 2] - sb, da = data[i * 4 + 3] - sa
    return dr * dr + dg * dg + db * db + da * da * 0.25
  }
  const out = emptyMask(w, h)
  if (limitMask && limitMask[si] <= 8) return out
  if (!contiguous) {
    for (let i = 0; i < w * h; i++) {
      if (limitMask && limitMask[i] <= 8) continue
      if (dist2(i) <= tol2) out[i] = MASK_ON
    }
    return out
  }
  const stack: number[] = [si]
  const seen = new Uint8Array(w * h)
  seen[si] = 1
  while (stack.length > 0) {
    const p = stack.pop() as number
    if (limitMask && limitMask[p] <= 8) continue
    if (dist2(p) > tol2) continue
    out[p] = MASK_ON
    const px = p % w, py = (p / w) | 0
    const push = (nx: number, ny: number) => {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) return
      const ni = ny * w + nx
      if (!seen[ni]) { seen[ni] = 1; stack.push(ni) }
    }
    push(px + 1, py); push(px - 1, py); push(px, py + 1); push(px, py - 1)
  }
  return out
}

/** 全局颜色距离掩码（色彩范围） */
export function colorRangeMask(data: Uint8ClampedArray, w: number, h: number, color: [number, number, number, number], tolerance: number): Uint8ClampedArray {
  const out = emptyMask(w, h)
  const tol2 = tolerance * tolerance * 3
  for (let i = 0; i < w * h; i++) {
    const dr = data[i * 4] - color[0], dg = data[i * 4 + 1] - color[1], db = data[i * 4 + 2] - color[2], da = data[i * 4 + 3] - color[3]
    if (dr * dr + dg * dg + db * db + da * da * 0.25 <= tol2) out[i] = MASK_ON
  }
  return out
}

/**
 * 按选区掩码把 filtered 线性混合回 orig：out = orig*(1-m/255) + filtered*(m/255)。
 *
 * 这是滤镜/调整作用于选区时的**唯一**语义（羽化边缘按 alpha 平滑过渡）。
 * 曾经主线程回退路径用 `mask <= 8` 硬阈值整像素回填，与 Worker 路径结果不一致。
 *
 * @param filtered 滤镜/调整后的像素（原地被覆盖为混合结果）
 * @param orig     原始像素快照（必须与 filtered 长度相同且未被修改）
 * @param mask     选区掩码（长度 = w*h），按行优先
 * @param w,h      处理区域尺寸（mask 也按这个尺寸索引）
 */
export function applyMaskMix(
  filtered: Uint8ClampedArray,
  orig: Uint8ClampedArray,
  mask: Uint8ClampedArray,
  w: number,
  h: number,
): void {
  const n = Math.min(filtered.length, orig.length, w * h * 4)
  for (let i = 0; i < w * h; i++) {
    const a = mask[i] / 255
    if (a >= 1) continue // 完全选中，保留 filtered
    const o = i * 4
    if (o + 3 >= n) break
    if (a <= 0) {
      // 完全未选中：还原原值
      filtered[o] = orig[o]
      filtered[o + 1] = orig[o + 1]
      filtered[o + 2] = orig[o + 2]
      filtered[o + 3] = orig[o + 3]
      continue
    }
    for (let k = 0; k < 4; k++) {
      filtered[o + k] = orig[o + k] * (1 - a) + filtered[o + k] * a
    }
  }
}

/** 点是否在选区内（掩码查询） */
export function inSelection(sel: Selection | null, w: number, x: number, y: number): boolean {
  if (!sel) return true
  const xi = Math.floor(x), yi = Math.floor(y)
  if (xi < 0 || yi < 0 || xi >= w) return false
  return sel.mask[yi * w + xi] > 8
}

/** 提取选区内像素为浮动位图（蒙版 alpha 应用） */
export function extractSelection(src: HTMLCanvasElement, sel: Selection): { canvas: HTMLCanvasElement; x: number; y: number } {
  const { x0, y0, x1, y1 } = sel.bounds
  const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0)
  const c = createCanvas(w, h)
  const ctx = ctx2d(c)
  // 绘制图层内容
  ctx.drawImage(src, -x0, -y0)
  // 应用掩码
  const maskCanvas = createCanvas(w, h)
  const mctx = ctx2d(maskCanvas)
  const img = mctx.createImageData(w, h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const m = sel.mask[(y + y0) * src.width + (x + x0)]
      img.data[(y * w + x) * 4 + 3] = m
    }
  }
  mctx.putImageData(img, 0, 0)
  ctx.globalCompositeOperation = 'destination-in'
  ctx.drawImage(maskCanvas, 0, 0)
  ctx.globalCompositeOperation = 'source-over'
  return { canvas: c, x: x0, y: y0 }
}

/** 用掩码清除图层像素（剪贴/删除） */
export function clearByMask(target: HTMLCanvasElement, mask: Uint8ClampedArray): void {
  const ctx = ctx2d(target)
  const w = target.width, h = target.height
  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data
  for (let i = 0; i < w * h; i++) {
    if (mask[i] > 8) {
      d[i * 4] = 0; d[i * 4 + 1] = 0; d[i * 4 + 2] = 0; d[i * 4 + 3] = 0
    }
  }
  ctx.putImageData(img, 0, 0)
}

/** 命中测试（蚂蚁线点击等）：仅轮廓近似 */
export function hitContour(sel: Selection, x: number, y: number, tol: number): boolean {
  for (const ct of sel.contours) {
    const pts = ct.pts
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length]
      if (distToSeg(x, y, a, b) <= tol) return true
    }
  }
  // 内部判定（多边形并集近似：任一多边形内部即命中）
  for (const ct of sel.contours) {
    if (pointInPoly(x, y, ct.pts)) return true
  }
  return false
}

function distToSeg(px: number, py: number, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x, dy = b.y - a.y
  const len2 = dx * dx + dy * dy || 1
  const t = clamp(((px - a.x) * dx + (py - a.y) * dy) / len2, 0, 1)
  const cx = a.x + t * dx, cy = a.y + t * dy
  return Math.hypot(px - cx, py - cy)
}
