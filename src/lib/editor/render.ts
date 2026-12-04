/**
 * render.ts — 合成管线（对照 spec/interactions.md §4 与 spec/panels.md 图层语义）
 * 自底向上合成；调整图层作用于其下已合成像素；蒙版黑白灰语义；27 种混合模式；
 * 图层组（组内独立合成后按组混合叠加）；剪贴蒙版（内容裁剪到下方图层不透明区域）；
 * 段落文本换行与文字变形。
 */
import type { Doc, GroupLayer, Layer, PixelLayer, TextLayer, TextWarp, TransformFloat, TransformState } from './types'
import { blendPixelsCustom } from './blend'
import { applyAdjustment } from './adjustments'
import { applyFilterOp } from './filterOps'
import { applyMaskMix } from './selection'
import { createCanvas, ctx2d } from './canvasUtil'

/** 智能滤镜结果缓存：key = 图层内容版本 + 滤镜链 JSON */
const smartFilterCache = new WeakMap<HTMLCanvasElement, { key: string; out: HTMLCanvasElement }>()

/** 应用图层智能滤镜链（enabled 的按序执行），带缓存 */
function applySmartFilters(l: PixelLayer, src: HTMLCanvasElement): HTMLCanvasElement {
  const chain = l.smartFilters
  if (!chain || chain.length === 0) return src
  const key = `${l.version}|${chain.map(f => `${f.id}:${f.enabled ? 1 : 0}:${JSON.stringify(f.params)}`).join(';')}`
  const hit = smartFilterCache.get(src)
  if (hit && hit.key === key) return hit.out
  const out = createCanvas(src.width, src.height)
  const ctx = ctx2d(out)
  ctx.drawImage(src, 0, 0)
  const img = ctx.getImageData(0, 0, src.width, src.height)
  for (const f of chain) {
    if (!f.enabled) continue
    applyFilterOp(f.op, img.data, src.width, src.height, f.params)
  }
  ctx.putImageData(img, 0, 0)
  smartFilterCache.set(src, { key, out })
  return out
}

export interface RenderOptions {
  /** 变换预览：当前 Ctrl+T 状态 */
  transform?: TransformState | null
  /** 变换预览用的浮动位图（有选区时/移动选区时） */
  transformFloat?: TransformFloat | null
  /** 滤镜预览覆盖：layerId 渲染时改用 previewCanvas */
  filterPreview?: { layerId: string; canvas: HTMLCanvasElement } | null
  /** 文字编辑中的层在画布中隐藏（DOM 覆盖层显示） */
  skipTextLayerId?: string | null
}

/** 文字层渲染缓存（version 失效）：段落换行 + 文字变形 */
export function textBitmap(l: TextLayer): HTMLCanvasElement {
  if (l.cache && l.cache.dataset.v === String(l.version)) return l.cache
  const probe = ctx2d(createCanvas(4, 4))
  const fontStr = `${l.italic ? 'italic ' : ''}${l.bold ? 'bold ' : ''}${l.fontSize}px ${l.fontFamily}`
  probe.font = fontStr
  const lineH = l.fontSize * (l.lineHeight || 1.2)
  // —— 换行：段落文本按 boxW 换行（优先空格断词，CJK 逐字断行），点文本按 \n ——
  const wrapSegment = (seg: string, boxW: number): string[] => {
    if (boxW <= 0) return [seg]
    const out: string[] = []
    let cur = ''
    let curW = 0
    for (const ch of seg) {
      const w = probe.measureText(ch).width
      if (curW + w > boxW && cur !== '') {
        // 断词优先：英文单词不被拆开（回退最后一个空格）
        const sp = cur.lastIndexOf(' ')
        if (sp > 0 && /[\w]/.test(ch)) {
          out.push(cur.slice(0, sp))
          cur = cur.slice(sp + 1) + ch
          curW = probe.measureText(cur).width
        } else {
          out.push(cur)
          cur = ch
          curW = w
        }
      } else {
        cur += ch
        curW += w
      }
    }
    out.push(cur)
    return out
  }
  const rawLines = l.text.split('\n')
  const lines: string[] = []
  for (const seg of rawLines) {
    if (l.paragraph && l.boxW > 0) lines.push(...wrapSegment(seg, l.boxW))
    else lines.push(seg === '' ? ' ' : seg)
  }
  const measureLine = (ln: string): number => {
    const chars = [...ln]
    if (chars.length <= 1 || !l.letterSpacing) return probe.measureText(ln).width
    let w = 0
    for (const ch of chars) w += probe.measureText(ch).width + l.letterSpacing
    return Math.max(0, w - l.letterSpacing)
  }
  let maxW = 0
  for (const ln of lines) maxW = Math.max(maxW, measureLine(ln))
  const warp: TextWarp | null = l.warp
  const warped = !!warp && warp.bend !== 0
  const warpPad = warped ? Math.ceil(l.fontSize * 0.9 + Math.abs(warp.bend) / 100 * l.fontSize * 1.6) : 0
  const w = Math.max(1, Math.ceil(l.paragraph ? Math.max(l.boxW, maxW) : maxW) + 4 + warpPad)
  const h = Math.max(1, Math.ceil(lines.length * lineH + 4 + warpPad * 2))
  const c = createCanvas(w, h)
  const ctx = ctx2d(c)
  ctx.font = fontStr
  ctx.fillStyle = l.color
  ctx.textBaseline = 'top'
  if (warped && l.warp) {
    // 逐字符沿变形路径排布（弧/拱/凸出/旗帜/波浪/鱼形），避免逐行位移的撕裂
    lines.forEach((ln, i) => {
      drawWarpedLine(ctx, ln, l.fontSize, i * lineH + 2 + warpPad, l.warp as TextWarp, w)
    })
  } else {
    lines.forEach((ln, i) => {
      const lw = measureLine(ln)
      const chars = [...ln]
      const y = 2 + i * lineH - (l.baselineShift || 0)
      if (l.letterSpacing && chars.length > 1) {
        let x = 2
        if (!l.paragraph || l.align !== 'left') {
          if (l.align === 'center') x = (w - lw) / 2
          else if (l.align === 'right') x = w - lw - 2
        }
        for (const ch of chars) {
          ctx.fillText(ch, x, y)
          x += probe.measureText(ch).width + l.letterSpacing
        }
      } else {
        let x = 2
        if (!l.paragraph || l.align !== 'left') {
          if (l.align === 'center') x = (w - lw) / 2
          else if (l.align === 'right') x = w - lw - 2
        }
        ctx.fillText(ln, x, y)
      }
    })
  }
  c.dataset.v = String(l.version)
  l.cache = c
  return c
}

/** 单行文字的变形排布：逐字符定位 + 旋转（对照 PS 文字变形的简化实现） */
function drawWarpedLine(ctx: CanvasRenderingContext2D, text: string, fontSize: number, baseY: number, warp: TextWarp, canvasW: number): void {
  const chars = [...text]
  if (chars.length === 0) return
  const widths = chars.map(ch => ctx.measureText(ch).width)
  const totalW = widths.reduce((a, b) => a + b, 0) || 1
  const bend = warp.bend / 100 // -1..1
  const amp = Math.abs(bend) * fontSize * 1.1
  let x = (canvasW - totalW) / 2
  for (let i = 0; i < chars.length; i++) {
    const cw = widths[i]
    const u = (x + cw / 2) / totalW // 0..1
    const t = (u - 0.5) * 2 // -1..1
    ctx.save()
    if (warp.style === 'arc' || warp.style === 'arch' || warp.style === 'bulge') {
      // 沿圆弧排布：角度与旋转
      const span = Math.abs(bend) * 1.4 // 最大约 80°
      const R = span > 1e-3 ? (totalW / 2) / (2 * Math.sin(span / 4)) : 1e6
      const theta = span * (u - 0.5) * Math.sign(bend || 1)
      const lift = warp.style === 'arch' ? 0.5 : warp.style === 'bulge' ? 0.35 : 1
      const px = canvasW / 2 + Math.sin(theta) * R * (0.4 + 0.6 * lift)
      const py = baseY + R * (1 - Math.cos(theta)) * lift * (bend >= 0 ? 1 : -1)
      ctx.translate(px, py)
      ctx.rotate(theta * (bend >= 0 ? 1 : 1) * lift)
      ctx.fillText(chars[i], -cw / 2, -fontSize / 2)
    } else if (warp.style === 'flag' || warp.style === 'wave') {
      const periods = warp.style === 'flag' ? 1 : 2
      const py = baseY + Math.sin(u * Math.PI * 2 * periods) * amp * 0.8 * Math.sign(bend || 1)
      ctx.translate(x, py)
      ctx.fillText(chars[i], 0, 0)
    } else {
      // fish：垂直位移 + 中间水平压缩
      const py = baseY + Math.sin(u * Math.PI) * amp * 0.9 * Math.sign(bend || 1)
      const squeeze = 1 - Math.abs(bend) * 0.25 * (1 - Math.abs(t))
      ctx.translate(canvasW / 2 + (x + cw / 2 - canvasW / 2) * squeeze, py)
      ctx.fillText(chars[i], -cw / 2, 0)
    }
    ctx.restore()
    x += cw
  }
}

/** 像素层 → 合成用位图（含蒙版 + 滤镜预览/变换替换） */
function pixelLayerBitmap(l: PixelLayer, opts: RenderOptions, doc: Doc): { canvas: HTMLCanvasElement; ox: number; oy: number } {
  let src = l.canvas
  const ox = l.x, oy = l.y
  src = applySmartFilters(l, src)
  if (opts.filterPreview && opts.filterPreview.layerId === l.id) {
    src = opts.filterPreview.canvas
  }
  if (opts.transformFloat && opts.transformFloat.layerId === l.id) {
    const f = opts.transformFloat
    const t = opts.transform
    const c = createCanvas(doc.width, doc.height)
    const ctx = ctx2d(c)
    ctx.drawImage(l.canvas, 0, 0)
    // 抠掉原始位置的像素（固定 ox/oy）
    ctx.globalCompositeOperation = 'destination-out'
    ctx.drawImage(f.canvas, f.ox - ox, f.oy - oy)
    ctx.globalCompositeOperation = 'source-over'
    if (t && (t.mode === 'distort' || t.mode === 'perspective') && t.corners) {
      meshWarpRect(f.canvas, 0, 0, f.canvas.width, f.canvas.height,
        { nw: { x: t.rx + t.corners.nw.x, y: t.ry + t.corners.nw.y }, ne: { x: t.rx + t.rw + t.corners.ne.x, y: t.ry + t.corners.ne.y }, se: { x: t.rx + t.rw + t.corners.se.x, y: t.ry + t.rh + t.corners.se.y }, sw: { x: t.rx + t.corners.sw.x, y: t.ry + t.rh + t.corners.sw.y } },
        c, 0, 0)
    } else if (t) {
      ctx.save()
      ctx.translate(t.pivotX + t.tx, t.pivotY + t.ty)
      ctx.rotate(t.rot)
      if (t.mode === 'skew') ctx.transform(1, t.skewY, t.skewX, 1, 0, 0)
      ctx.scale(t.sx, t.sy)
      ctx.translate(-t.pivotX, -t.pivotY)
      ctx.drawImage(f.canvas, f.x, f.y)
      ctx.restore()
    } else {
      ctx.drawImage(f.canvas, f.x, f.y)
    }
    return { canvas: c, ox: 0, oy: 0 }
  }
  if (opts.transform && opts.transform.layerId === l.id && !opts.transform.hasSelection) {
    const t = opts.transform
    const c = createCanvas(doc.width, doc.height)
    const ctx = ctx2d(c)
    if ((t.mode === 'distort' || t.mode === 'perspective') && t.corners) {
      // 扭曲/透视：网格重映射预览
      meshWarpRect(src, 0, 0, src.width, src.height,
        quadFromCorners(t), c, 0, 0)
    } else {
      ctx.save()
      ctx.translate(t.pivotX + t.tx, t.pivotY + t.ty)
      ctx.rotate(t.rot)
      if (t.mode === 'skew') ctx.transform(1, t.skewY, t.skewX, 1, 0, 0)
      ctx.scale(t.sx, t.sy)
      ctx.translate(-t.pivotX, -t.pivotY)
      ctx.translate(ox, oy)
      ctx.drawImage(src, 0, 0)
      ctx.restore()
    }
    return { canvas: c, ox: 0, oy: 0 }
  }
  if (l.mask && l.maskEnabled) {
    const c = createCanvas(src.width, src.height)
    const ctx = ctx2d(c)
    ctx.drawImage(src, 0, 0)
    ctx.globalCompositeOperation = 'destination-in'
    ctx.drawImage(l.mask, 0, 0)
    return { canvas: c, ox, oy }
  }
  return { canvas: src, ox, oy }
}

function drawLayerOn(ctx: CanvasRenderingContext2D, bitmap: HTMLCanvasElement, ox: number, oy: number, opacity: number, blend: string, w: number, h: number): void {
  // 仅 'normal' 走 GPU source-over；其余模式统一走 W3C 公式像素合成
  // （Chromium 的原生混合模式在透明底上与 Photoshop 语义不一致，如 multiply→黑）
  if (blend === 'normal') {
    ctx.globalAlpha = opacity
    ctx.drawImage(bitmap, ox, oy)
    ctx.globalAlpha = 1
    return
  }
  // 自定义混合：逐像素
  let srcData: Uint8ClampedArray
  if (bitmap.width !== w || bitmap.height !== h || ox !== 0 || oy !== 0) {
    const holder = createCanvas(w, h)
    ctx2d(holder).drawImage(bitmap, ox, oy)
    srcData = ctx2d(holder).getImageData(0, 0, w, h).data
  } else {
    srcData = ctx2d(bitmap).getImageData(0, 0, w, h).data
  }
  if (opacity < 1) {
    const sa = srcData
    for (let i = 3; i < sa.length; i += 4) sa[i] *= opacity
  }
  const dst = ctx.getImageData(0, 0, w, h)
  blendPixelsCustom(blend as Parameters<typeof blendPixelsCustom>[0], dst.data, srcData)
  ctx.putImageData(dst, 0, 0)
}

// ---------- 图层样式（投影/外发光/描边） ----------
// PS 语义：样式围绕“蒙版后内容”绘制，位于内容之下（阴影最先、内容置顶）。
// 简化实现：① 描边仅外描边（内描边未实现）；② 样式与内容先在样式画布内压平，
// 再整体走图层的混合模式/不透明度（即样式光晕参与混合，与 PS“先样式后混合”一致）；
// ③ 所有尺寸均为文档空间像素，与视图缩放无关。

interface StyleCacheEntry {
  key: string
  styled: HTMLCanvasElement
  pad: number
  contentRef: HTMLCanvasElement // 绑定的图层位图（对象同一性）
  maskRef: HTMLCanvasElement | null // 绑定的蒙版（对象同一性）
}

/** 样式渲染缓存（模糊开销大）：key = style JSON + layer.version + 位图/蒙版对象同一性 */
const styleCache = new WeakMap<PixelLayer, StyleCacheEntry>()

function canvasHasOpaquePixel(c: HTMLCanvasElement): boolean {
  const d = ctx2d(c).getImageData(0, 0, c.width, c.height).data
  for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) return true
  return false
}

/** 剪影染色：以 sil 的 alpha 为形状填充纯色 */
function tintSilhouette(sil: HTMLCanvasElement, color: string): HTMLCanvasElement {
  const c = createCanvas(sil.width, sil.height)
  const ctx = ctx2d(c)
  ctx.drawImage(sil, 0, 0)
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = color
  ctx.fillRect(0, 0, c.width, c.height)
  return c
}

/** 绘制剪影派生形状（染色 + 可选模糊 + 透明度 + 偏移），投影/外发光共用 */
function drawTinted(ctx: CanvasRenderingContext2D, sil: HTMLCanvasElement, color: string, blurPx: number, alpha: number, dx: number, dy: number): void {
  if (alpha <= 0) return
  const tinted = tintSilhouette(sil, color)
  ctx.save()
  ctx.globalAlpha = alpha
  if (blurPx > 0) ctx.filter = `blur(${blurPx}px)` // blur 为 0 时跳过 filter
  ctx.drawImage(tinted, dx, dy)
  ctx.restore()
}

/** 应用图层样式：返回“投影→外发光→描边→内容”压平后的画布及其新偏移（缓存命中时复用） */
function styledPixelLayer(l: PixelLayer, content: HTMLCanvasElement, ox: number, oy: number, dynamic: boolean): { canvas: HTMLCanvasElement; ox: number; oy: number } {
  const style = l.style
  const hasOuter = !!(style?.dropShadow || style?.outerGlow || style?.stroke)
  const hasInner = !!(style?.innerShadow || style?.innerGlow || style?.bevel || style?.colorOverlay || style?.gradientOverlay || style?.satin)
  if (!style || (!hasOuter && !hasInner)) return { canvas: content, ox, oy }

  const maxBlur = Math.max(style.dropShadow?.blur ?? 0, style.outerGlow?.blur ?? 0, style.innerShadow?.blur ?? 0, style.innerGlow?.blur ?? 0)
  const maxOff = Math.max(Math.abs(style.dropShadow?.offsetX ?? 0), Math.abs(style.dropShadow?.offsetY ?? 0), Math.abs(style.innerShadow?.offsetX ?? 0), Math.abs(style.innerShadow?.offsetY ?? 0), Math.abs(style.satin?.offsetX ?? 0), Math.abs(style.satin?.offsetY ?? 0))
  const strokeW = style.stroke?.width ?? 0
  const pad = Math.ceil(maxBlur + maxOff + strokeW + 2) // 四周留白，容纳模糊扩散/位移/描边
  const key = `${JSON.stringify(style)}|${l.version}|${l.maskEnabled ? 1 : 0}`

  // 缓存以图层位图/蒙版对象同一性校验：蒙版合成后的 content 每帧新建，但其源不变即可复用
  const hit = dynamic ? undefined : styleCache.get(l)
  if (hit && hit.key === key && hit.pad === pad && hit.contentRef === l.canvas && hit.maskRef === l.mask) {
    return { canvas: hit.styled, ox: ox - hit.pad, oy: oy - hit.pad }
  }

  // 透明图层（无任何不透明像素）→ 剪影为空，直接返回原内容避免无效渲染
  if (!canvasHasOpaquePixel(content)) return { canvas: content, ox, oy }

  const W = content.width + pad * 2
  const H = content.height + pad * 2
  const out = createCanvas(W, H)
  const octx = ctx2d(out)

  // 剪影 = 内容 alpha 形状（白色填充便于后续染色）
  const sil = createCanvas(W, H)
  const sctx = ctx2d(sil)
  sctx.drawImage(content, pad, pad)
  sctx.globalCompositeOperation = 'source-in'
  sctx.fillStyle = '#ffffff'
  sctx.fillRect(0, 0, W, H)

  // 1) 投影：染色剪影 + blur(blur/2) + 不透明度，位移 (offsetX, offsetY)，最先绘制（最底层）
  if (style.dropShadow) {
    const ds = style.dropShadow
    drawTinted(octx, sil, ds.color, ds.blur / 2, ds.opacity / 100, ds.offsetX, ds.offsetY)
  }
  // 2) 外发光：染色剪影 + blur(blur/2) + 不透明度，居中无位移
  if (style.outerGlow) {
    const g = style.outerGlow
    drawTinted(octx, sil, g.color, g.blur / 2, g.opacity / 100, 0, 0)
  }
  // 3) 描边（仅外描边）：剪影沿圆周 12 方向平移取并集后染色，不透明度固定 1；
  //    原位补一份消除离散方向可能留下的针孔（位于内容之下不可见）
  if (style.stroke) {
    const w = Math.max(1, Math.round(style.stroke.width))
    const stk = createCanvas(W, H)
    const kctx = ctx2d(stk)
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2
      kctx.drawImage(sil, Math.cos(a) * w, Math.sin(a) * w)
    }
    kctx.drawImage(sil, 0, 0)
    kctx.globalCompositeOperation = 'source-in'
    kctx.fillStyle = style.stroke.color
    kctx.fillRect(0, 0, W, H)
    octx.drawImage(stk, 0, 0)
  }
  // 4) 内容置顶
  octx.drawImage(content, pad, pad)

  // 5) 内容之上/内部的样式：内阴影 / 内发光 / 斜面浮雕 / 颜色叠加 / 渐变叠加 / 光泽
  //    全部以内容 alpha（CA）为剪裁域，叠加在内容之上
  const ca = createCanvas(W, H)
  const cactx = ctx2d(ca)
  cactx.drawImage(content, pad, pad)

  const drawInside = (shape: HTMLCanvasElement): HTMLCanvasElement => {
    // shape ∩ CA（只保留内容内部的像素）
    const t = createCanvas(W, H)
    const tctx = ctx2d(t)
    tctx.drawImage(shape, 0, 0)
    tctx.globalCompositeOperation = 'destination-in'
    tctx.drawImage(ca, 0, 0)
    return t
  }
  const tinted = (color: string, blur: number, opacity: number, dx: number, dy: number): HTMLCanvasElement => {
    const t = createCanvas(W, H)
    const tctx = ctx2d(t)
    drawTinted(tctx, sil, color, blur, opacity, dx, dy)
    return t
  }
  // 内部边缘带 = CA − 腐蚀(CA)：blur 高阈值近似腐蚀
  const edgeBand = (radius: number): HTMLCanvasElement => {
    const blurred = createCanvas(W, H)
    const bctx = ctx2d(blurred)
    bctx.filter = `blur(${Math.max(1, radius)}px)`
    bctx.drawImage(ca, 0, 0)
    bctx.filter = 'none'
    const edge = createCanvas(W, H)
    const ectx = ctx2d(edge)
    ectx.drawImage(ca, 0, 0)
    ectx.globalCompositeOperation = 'destination-out'
    const eroded = createCanvas(W, H)
    const erctx = ctx2d(eroded)
    erctx.drawImage(blurred, 0, 0)
    // 阈值化腐蚀结果：alpha>235 才保留
    const erImg = erctx.getImageData(0, 0, W, H)
    for (let i = 3; i < erImg.data.length; i += 4) {
      if (erImg.data[i] < 235) erImg.data[i] = 0
    }
    erctx.putImageData(erImg, 0, 0)
    ectx.drawImage(eroded, 0, 0)
    return edge
  }
  if (style.innerShadow) {
    const is = style.innerShadow
    octx.drawImage(drawInside(tinted(is.color, is.blur / 2, is.opacity / 100, is.offsetX, is.offsetY)), 0, 0)
  }
  if (style.innerGlow) {
    const g = style.innerGlow
    const band = edgeBand(Math.max(2, g.blur / 2))
    const gcol = createCanvas(W, H)
    const gctx2 = ctx2d(gcol)
    gctx2.drawImage(band, 0, 0)
    gctx2.globalCompositeOperation = 'source-in'
    gctx2.fillStyle = g.color
    gctx2.fillRect(0, 0, W, H)
    gctx2.globalAlpha = g.opacity / 100
    gctx2.globalCompositeOperation = 'destination-over'
    gctx2.drawImage(createCanvas(1, 1), 0, 0) // noop 保持合成链
    octx.save()
    octx.globalAlpha = g.opacity / 100
    octx.drawImage(gcol, 0, 0)
    octx.restore()
  }
  if (style.bevel) {
    const b = style.bevel
    const band = edgeBand(Math.max(2, Math.round(b.depth / 6)))
    const hi = createCanvas(W, H)
    const hctx = ctx2d(hi)
    hctx.drawImage(band, 0, 0)
    hctx.globalCompositeOperation = 'destination-in'
    // 高光 = 边缘带 ∩ 内容右下位移副本
    const shifted = createCanvas(W, H)
    ctx2d(shifted).drawImage(ca, 2, -2)
    hctx.drawImage(shifted, 0, 0)
    hctx.globalCompositeOperation = 'source-in'
    hctx.fillStyle = '#ffffff'
    hctx.fillRect(0, 0, W, H)
    octx.save()
    octx.globalAlpha = (b.opacity / 100) * 0.9
    octx.drawImage(hi, 0, 0)
    octx.restore()
    const sh = createCanvas(W, H)
    const sctx2 = ctx2d(sh)
    sctx2.drawImage(band, 0, 0)
    sctx2.globalCompositeOperation = 'destination-in'
    const shifted2 = createCanvas(W, H)
    ctx2d(shifted2).drawImage(ca, -2, 2)
    sctx2.drawImage(shifted2, 0, 0)
    sctx2.globalCompositeOperation = 'source-in'
    sctx2.fillStyle = '#000000'
    sctx2.fillRect(0, 0, W, H)
    octx.save()
    octx.globalAlpha = (b.opacity / 100) * 0.9
    octx.drawImage(sh, 0, 0)
    octx.restore()
  }
  if (style.colorOverlay) {
    const co = style.colorOverlay
    const ov = createCanvas(W, H)
    const octx2 = ctx2d(ov)
    octx2.drawImage(ca, 0, 0)
    octx2.globalCompositeOperation = 'source-in'
    octx2.fillStyle = co.color
    octx2.fillRect(0, 0, W, H)
    octx.save()
    octx.globalAlpha = co.opacity / 100
    octx.drawImage(ov, 0, 0)
    octx.restore()
  }
  if (style.gradientOverlay) {
    const go = style.gradientOverlay
    const ov = createCanvas(W, H)
    const octx2 = ctx2d(ov)
    const rad = (go.angle * Math.PI) / 180
    const cx0 = W / 2 - Math.cos(rad) * W / 2
    const cy0 = H / 2 - Math.sin(rad) * H / 2
    const cx1 = W / 2 + Math.cos(rad) * W / 2
    const cy1 = H / 2 + Math.sin(rad) * H / 2
    const grad = octx2.createLinearGradient(cx0, cy0, cx1, cy1)
    grad.addColorStop(0, go.colorA)
    grad.addColorStop(1, go.colorB)
    octx2.drawImage(ca, 0, 0)
    octx2.globalCompositeOperation = 'source-in'
    octx2.fillStyle = grad
    octx2.fillRect(0, 0, W, H)
    octx.save()
    octx.globalAlpha = go.opacity / 100
    octx.drawImage(ov, 0, 0)
    octx.restore()
  }
  if (style.satin) {
    const s = style.satin
    octx.save()
    octx.globalCompositeOperation = 'source-atop'
    octx.globalAlpha = s.opacity / 100
    const sh = tinted(s.color, 4, 1, s.offsetX, s.offsetY)
    const inside = drawInside(sh)
    octx.drawImage(inside, 0, 0)
    octx.restore()
  }

  if (!dynamic) styleCache.set(l, { key, styled: out, pad, contentRef: l.canvas, maskRef: l.mask })
  return { canvas: out, ox: ox - pad, oy: oy - pad }
}

/** 像素层样式包装入口：无样式时零开销直通 */
function applyLayerStyle(l: PixelLayer, content: HTMLCanvasElement, ox: number, oy: number, opts: RenderOptions): { canvas: HTMLCanvasElement; ox: number; oy: number } {
  if (!l.style) return { canvas: content, ox, oy }
  // 变换/滤镜预览期间内容每帧变化且不走 version，绕过缓存逐帧重建
  const dynamic = opts.filterPreview?.layerId === l.id || opts.transformFloat?.layerId === l.id || opts.transform?.layerId === l.id
  return styledPixelLayer(l, content, ox, oy, dynamic)
}

/** 合成整份文档到目标画布（目标尺寸重置为文档尺寸） */
export function compositeDoc(doc: Doc, target: HTMLCanvasElement, opts: RenderOptions = {}): void {
  if (target.width !== doc.width || target.height !== doc.height) {
    target.width = doc.width
    target.height = doc.height
  }
  const ctx = ctx2d(target)
  ctx.clearRect(0, 0, doc.width, doc.height)
  compositeStackInto(doc.layers, ctx, doc, opts)
}

/**
 * 递归合成图层栈（含图层组与剪贴蒙版）到 ctx。
 *
 * baseMask 语义（PS）：当前栈内最近一个**未剪贴**的可见实色层的内容 alpha。
 * 它必须沿递归**显式传递**——作为局部变量会让组内首层拿不到基底（组内剪贴蒙版失效），
 * 也会让组本身错误地成为父级后续剪贴层的基底。
 *
 * @param parentBase 父级传入的初始基底（组内合成时传 null，实现"组内独立基底"）
 */
function compositeStackInto(
  layers: Layer[],
  ctx: CanvasRenderingContext2D,
  doc: Doc,
  opts: RenderOptions,
  parentBase: HTMLCanvasElement | null = null,
): void {
  const w = doc.width, h = doc.height
  // 剪贴蒙版基底：最近一个未剪贴的可见像素/文字/组层的内容 alpha（PS 语义）
  let baseMask: HTMLCanvasElement | null = parentBase
  const docSpace = (bitmap: HTMLCanvasElement, ox: number, oy: number): HTMLCanvasElement => {
    const c = createCanvas(w, h)
    ctx2d(c).drawImage(bitmap, ox, oy)
    return c
  }
  for (const layer of layers) {
    if (!layer.visible) continue
    if (opts.skipTextLayerId && layer.id === opts.skipTextLayerId) continue

    if (layer.kind === 'group') {
      const group = layer as GroupLayer
      const gCanvas = createCanvas(w, h)
      const gctx = ctx2d(gCanvas)
      // 组内从空白基底开始：组内剪贴蒙版只认组内的下层
      compositeStackInto(group.children, gctx, doc, opts, null)
      drawLayerOn(ctx, gCanvas, 0, 0, group.opacity / 100, group.blendMode, w, h)
      baseMask = gCanvas
      continue
    }

    if (layer.kind === 'adjustment') {
      const img = ctx.getImageData(0, 0, w, h)
      const orig = new Uint8ClampedArray(img.data)
      const extra = layer.adjustment === 'curves'
        ? { curvePoints: (layer as unknown as { curvePoints?: Array<{ x: number; y: number }> }).curvePoints }
        : undefined
      applyAdjustment(layer.adjustment, img.data, layer.params, extra)
      // 选区：调整图层应只作用于选区内（与「图像▸调整」直通路径语义一致）
      if (doc.selection) applyMaskMix(img.data, orig, doc.selection.mask, w, h)
      // 把结果放到独立画布，走与像素层相同的叠加路径，
      // 这样 opacity / blendMode / 剪贴蒙版才对调整图层生效（此前全部被忽略）。
      const out = createCanvas(w, h)
      ctx2d(out).putImageData(img, 0, 0)
      if (layer.clipped && baseMask) {
        const tmp = createCanvas(w, h)
        const tctx = ctx2d(tmp)
        tctx.drawImage(out, 0, 0)
        tctx.globalCompositeOperation = 'destination-in'
        tctx.drawImage(baseMask, 0, 0)
        drawLayerOn(ctx, tmp, 0, 0, layer.opacity / 100, layer.blendMode, w, h)
      } else {
        drawLayerOn(ctx, out, 0, 0, layer.opacity / 100, layer.blendMode, w, h)
      }
      // 调整层不产生新内容，baseMask 保持不变（保持 PS 语义：基底仍是下方最近的实色层）
      continue
    }

    // 像素/文字层
    let bitmap: HTMLCanvasElement
    let ox: number, oy: number
    if (layer.kind === 'text') {
      bitmap = textBitmap(layer)
      ox = layer.x; oy = layer.y
    } else {
      const r = pixelLayerBitmap(layer, opts, doc)
      bitmap = r.canvas; ox = r.ox; oy = r.oy
    }
    // 图层样式：包装蒙版后内容（仅像素层）
    if (layer.kind === 'pixel') {
      const styled = applyLayerStyle(layer, bitmap, ox, oy, opts)
      bitmap = styled.canvas; ox = styled.ox; oy = styled.oy
    }
    const content = docSpace(bitmap, ox, oy)
    // 剪贴蒙版：内容按基底图层 alpha 裁剪后叠加
    if (layer.clipped && baseMask) {
      const tmp = createCanvas(w, h)
      const tctx = ctx2d(tmp)
      tctx.drawImage(content, 0, 0)
      tctx.globalCompositeOperation = 'destination-in'
      tctx.drawImage(baseMask, 0, 0)
      drawLayerOn(ctx, tmp, 0, 0, layer.opacity / 100, layer.blendMode, w, h)
      continue
    }
    drawLayerOn(ctx, content, 0, 0, layer.opacity / 100, layer.blendMode, w, h)
    baseMask = content
  }
}

// ---------- 扭曲/透视：网格重映射 ----------

interface Quad { nw: { x: number; y: number }; ne: { x: number; y: number }; se: { x: number; y: number }; sw: { x: number; y: number } }

/** 变换区域四角（含角点位移与整体位移） */
function quadFromCorners(t: TransformState): Quad {
  const c = t.corners
  if (!c) return { nw: { x: t.rx, y: t.ry }, ne: { x: t.rx + t.rw, y: t.ry }, se: { x: t.rx + t.rw, y: t.ry + t.rh }, sw: { x: t.rx, y: t.ry + t.rh } }
  return {
    nw: { x: t.rx + c.nw.x + t.tx, y: t.ry + c.nw.y + t.ty },
    ne: { x: t.rx + t.rw + c.ne.x + t.tx, y: t.ry + c.ne.y + t.ty },
    se: { x: t.rx + t.rw + c.se.x + t.tx, y: t.ry + t.rh + c.se.y + t.ty },
    sw: { x: t.rx + c.sw.x + t.tx, y: t.ry + t.rh + c.sw.y + t.ty },
  }
}

function affineFromTriangles(s0: { x: number; y: number }, s1: { x: number; y: number }, s2: { x: number; y: number }, d0: { x: number; y: number }, d1: { x: number; y: number }, d2: { x: number; y: number }): { a: number; b: number; c: number; d: number; e: number; f: number } {
  const denom = (s1.x - s0.x) * (s2.y - s0.y) - (s2.x - s0.x) * (s1.y - s0.y) || 1e-9
  const a = ((d1.x - d0.x) * (s2.y - s0.y) - (d2.x - d0.x) * (s1.y - s0.y)) / denom
  const c = ((s1.x - s0.x) * (d2.x - d0.x) - (s2.x - s0.x) * (d1.x - d0.x)) / denom
  const b = ((d1.y - d0.y) * (s2.y - s0.y) - (d2.y - d0.y) * (s1.y - s0.y)) / denom
  const d = ((s1.x - s0.x) * (d2.y - d0.y) - (s2.x - s0.x) * (d1.y - d0.y)) / denom
  const e = d0.x - a * s0.x - c * s0.y
  const f = d0.y - b * s0.x - d * s0.y
  return { a, b, c, d, e, f }
}

function drawTri(ctx: CanvasRenderingContext2D, img: HTMLCanvasElement, s0: { x: number; y: number }, s1: { x: number; y: number }, s2: { x: number; y: number }, d0: { x: number; y: number }, d1: { x: number; y: number }, d2: { x: number; y: number }): void {
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(d0.x, d0.y)
  ctx.lineTo(d1.x, d1.y)
  ctx.lineTo(d2.x, d2.y)
  ctx.closePath()
  ctx.clip()
  const m = affineFromTriangles(s0, s1, s2, d0, d1, d2)
  ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0)
  ctx.restore()
}

/**
 * 网格重映射：把 src 中矩形 (sx0,sy0,sw,sh) 按四边形 quad（双线性插值）
 * 网格化绘制到 out 画布 (偏移 ox,oy)。grid 越大越平滑。
 */
export function meshWarpRect(src: HTMLCanvasElement, sx0: number, sy0: number, sw: number, sh: number, quad: Quad, out: HTMLCanvasElement, ox: number, oy: number, grid = 14): void {
  const ctx = ctx2d(out)
  const lerp = (p: { x: number; y: number }, q: { x: number; y: number }, t: number): { x: number; y: number } => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t })
  const cornerUV = (u: number, v: number): { x: number; y: number } => {
    const top = lerp(quad.nw, quad.ne, u)
    const bot = lerp(quad.sw, quad.se, u)
    return lerp(top, bot, v)
  }
  for (let j = 0; j < grid; j++) {
    for (let i = 0; i < grid; i++) {
      const u0 = i / grid, u1 = (i + 1) / grid
      const v0 = j / grid, v1 = (j + 1) / grid
      const d00 = { x: cornerUV(u0, v0).x + ox, y: cornerUV(u0, v0).y + oy }
      const d10 = { x: cornerUV(u1, v0).x + ox, y: cornerUV(u1, v0).y + oy }
      const d11 = { x: cornerUV(u1, v1).x + ox, y: cornerUV(u1, v1).y + oy }
      const d01 = { x: cornerUV(u0, v1).x + ox, y: cornerUV(u0, v1).y + oy }
      const s00 = { x: sx0 + sw * u0, y: sy0 + sh * v0 }
      const s10 = { x: sx0 + sw * u1, y: sy0 + sh * v0 }
      const s11 = { x: sx0 + sw * u1, y: sy0 + sh * v1 }
      const s01 = { x: sx0 + sw * u0, y: sy0 + sh * v1 }
      drawTri(ctx, src, s00, s10, s11, d00, d10, d11)
      drawTri(ctx, src, s00, s11, s01, d00, d11, d01)
    }
  }
}

/** 合成单一图层缩略图 */
export function compositeLayerThumb(layer: Layer, w: number, h: number): HTMLCanvasElement {
  const c = createCanvas(w, h)
  const ctx = ctx2d(c)
  if (layer.kind === 'group') {
    const g = layer as GroupLayer
    const inner = createCanvas(Math.max(8, g.children.length * 10), 10)
    // 组缩略图：按子层顺序叠加迷你色块
    const colors = ['#4f7cc0', '#7cc04f', '#c0a44f', '#c04f7c', '#7c4fc0', '#4fb0c0']
    let x = 2
    g.children.slice(0, 6).forEach((child, i) => {
      const tctx = ctx2d(inner)
      tctx.fillStyle = colors[i % colors.length]
      tctx.beginPath()
      tctx.roundRect(x, 1, 7, 8, 2)
      tctx.fill()
      void child
      x += 8
    })
    const s = Math.min(w / inner.width, h / inner.height)
    ctx.drawImage(inner, (w - inner.width * s) / 2, (h - inner.height * s) / 2, inner.width * s, inner.height * s)
    return c
  }
  if (layer.kind === 'pixel') {
    let bmp: HTMLCanvasElement = layer.canvas
    if (layer.mask && layer.maskEnabled) {
      const m = createCanvas(layer.canvas.width, layer.canvas.height)
      const mctx = ctx2d(m)
      mctx.drawImage(layer.canvas, 0, 0)
      mctx.globalCompositeOperation = 'destination-in'
      mctx.drawImage(layer.mask, 0, 0)
      bmp = m
    }
    const s = Math.min(w / bmp.width, h / bmp.height)
    ctx.drawImage(bmp, (w - bmp.width * s) / 2 + layer.x * s, (h - bmp.height * s) / 2 + layer.y * s, bmp.width * s, bmp.height * s)
  } else if (layer.kind === 'text') {
    const bmp = textBitmap(layer)
    const s = Math.min(w / Math.max(layer.x + bmp.width, 1), h / Math.max(layer.y + bmp.height, 1), 1)
    ctx.drawImage(bmp, layer.x * s, layer.y * s)
  } else {
    ctx.strokeStyle = '#8a8a8a'
    ctx.beginPath()
    ctx.arc(w / 2, h / 2, Math.min(w, h) / 3, 0, Math.PI * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(w / 2 - 4, h / 2)
    ctx.lineTo(w / 2 + 4, h / 2)
    ctx.moveTo(w / 2, h / 2 - 4)
    ctx.lineTo(w / 2, h / 2 + 4)
    ctx.stroke()
  }
  return c
}

/** 导出用：垫底合成 */
export function compositeFlatten(doc: Doc, bg: string | null, opts: RenderOptions = {}): HTMLCanvasElement {
  const out = createCanvas(doc.width, doc.height)
  if (bg) {
    const ctx = ctx2d(out)
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, doc.width, doc.height)
  }
  const docCanvas = createCanvas(doc.width, doc.height)
  compositeDoc(doc, docCanvas, opts)
  ctx2d(out).drawImage(docCanvas, 0, 0)
  return out
}
