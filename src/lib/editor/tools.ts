/**
 * tools.ts — 工具状态机（对照 spec/tools/README.md 每张工具卡）
 * 指针事件 → 会话对象；预览绘制通过 dragPreview 单例供 CanvasStage 覆盖层渲染
 */
import type { Doc, Layer, ToolId } from './types'
import type { EditorStore } from './store'
import { getActiveLayer } from './layerTree'
import {
  clamp, createCanvas, ctx2d, hexToRgb, rgbToHex
} from './canvasUtil'
import {
  MASK_ON, ellipseContours, extractSelection, floodSelect, makeSelection,
  rasterizeContours, rectContours, clearByMask
} from './selection'
import {
  brushRetouch, smudgeStamp, healSpotStamp, healCloneStamp, patternStamp, colorReplaceStamp
} from './filters'
import { compositeDoc } from './render'
import { emitViewCommand } from './viewBus'

export interface DragPreview {
  active: boolean
  type: 'none' | 'marquee' | 'lasso' | 'poly' | 'pen' | 'gradient' | 'shape' | 'ruler'
  shape?: 'rect' | 'ellipse' | 'line'
  x0: number; y0: number; x1: number; y1: number
  pts?: Array<{ x: number; y: number }>
  op?: 'replace' | 'add' | 'subtract' | 'intersect'
}
export const dragPreview: DragPreview = { active: false, type: 'none', x0: 0, y0: 0, x1: 0, y1: 0 }

export function clearDragPreview(): void {
  dragPreview.active = false
  dragPreview.type = 'none'
  dragPreview.pts = undefined
}

/**
 * 点击式工具（多边形套索 / 钢笔）的「点回起点即闭合」判定容差（屏幕像素 → 文档像素）。
 *
 * 必须用 `zoom || 1` 而不是 `zoom ?? 1`：新建文档时 views[id].zoom 初始为 **0**
 * （`newDoc` 里的待 fit 状态），`??` 只挡 null/undefined，0 会漏过去 →
 * `8 / 0 = Infinity` → 任意位置的第二次点击都会被判为「回到起点」，
 * 多边形套索与钢笔在多边形没画完时就立刻闭合，功能实际不可用。
 * 同时下限钳到 ZOOM_MIN，避免极端缩放下容差爆炸。
 */
const CLOSE_TOL_PX = 8
function closeTolerance(cx: CanvasContext): number {
  const z = cx.store.views[cx.doc.id]?.zoom
  const zoom = typeof z === 'number' && Number.isFinite(z) && z > 0 ? z : 1
  return CLOSE_TOL_PX / Math.max(1 / 32, zoom)
}

// ---------- 点击式工具的持久状态（多边形套索 / 钢笔） ----------
export interface PolyLassoState { pts: Array<{ x: number; y: number }>; op: 'replace' | 'add' | 'subtract' | 'intersect' }
export interface PenState { pts: Array<{ x: number; y: number }> }
export const polyLassoState: { active: PolyLassoState | null } = { active: null }
export const penState: { active: PenState | null } = { active: null }

/** 多边形套索：单击加一个顶点；距起点 8px 内单击闭合 */
export function handlePolyLassoClick(cx: CanvasContext): void {
  const st = polyLassoState.active
  if (!st) {
    polyLassoState.active = { pts: [{ x: cx.docX, y: cx.docY }], op: selectionOp(cx) }
    dragPreview.active = true
    dragPreview.type = 'poly'
    dragPreview.pts = polyLassoState.active.pts
    dragPreview.op = polyLassoState.active.op
    cx.store.repaint()
    return
  }
  const first = st.pts[0]
  if (st.pts.length >= 3 && Math.hypot(cx.docX - first.x, cx.docY - first.y) < closeTolerance(cx)) {
    commitPolyLasso(cx.store, cx.doc)
    return
  }
  st.pts.push({ x: cx.docX, y: cx.docY })
  cx.store.repaint()
}

export function commitPolyLasso(store: EditorStore, doc: Doc): void {
  const st = polyLassoState.active
  polyLassoState.active = null
  clearDragPreview()
  if (!st || st.pts.length < 3) return
  const mask = rasterizeContours([{ pts: st.pts }], doc.width, doc.height)
  const base = doc.selection ? doc.selection.mask : null
  const mask2 = base ? combine(base, mask, st.op, doc.width, doc.height) : mask
  store.setSelection(makeSelection(mask2, doc.width, doc.height, store.brush.featherPx))
  store.repaint()
}

export function cancelPolyLasso(): void {
  polyLassoState.active = null
  clearDragPreview()
}

/** 钢笔：单击加锚点；闭合条件同多边形套索；Enter 提交开放路径（自动闭合） */
export function handlePenClick(cx: CanvasContext): void {
  const st = penState.active
  if (!st) {
    penState.active = { pts: [{ x: cx.docX, y: cx.docY }] }
    dragPreview.active = true
    dragPreview.type = 'pen'
    dragPreview.pts = penState.active.pts
    cx.store.repaint()
    return
  }
  const first = st.pts[0]
  if (st.pts.length >= 3 && Math.hypot(cx.docX - first.x, cx.docY - first.y) < closeTolerance(cx)) {
    commitPen(cx.store, cx.doc)
    return
  }
  st.pts.push({ x: cx.docX, y: cx.docY })
  cx.store.repaint()
}

export function commitPen(store: EditorStore, doc: Doc): void {
  const st = penState.active
  penState.active = null
  clearDragPreview()
  if (!st || st.pts.length < 2) return
  if (store.brush.penMode === 'shape') {
    // 形状模式：以前景色填充多边形
    const node = getActiveLayer(doc)
    if (!node || node.kind !== 'pixel') {
      store.setStatusHint('钢笔（形状）需要像素图层')
      return
    }
    const ctx = ctx2d(node.canvas)
    ctx.save()
    ctx.fillStyle = store.foreground
    ctx.beginPath()
    ctx.moveTo(st.pts[0].x, st.pts[0].y)
    for (let i = 1; i < st.pts.length; i++) ctx.lineTo(st.pts[i].x, st.pts[i].y)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
    store.bumpLayerVersion(doc.activeLayerId ?? '')
    store.commit('钢笔形状')
  } else {
    store.addPathContours([{ pts: st.pts.map(p => ({ ...p })), closed: true }], '钢笔路径')
  }
  store.repaint()
}

export function cancelPen(): void {
  penState.active = null
  clearDragPreview()
}

export interface CanvasContext {
  store: EditorStore
  doc: Doc
  docX: number
  docY: number
  screenX: number
  screenY: number
  shift: boolean
  alt: boolean
  ctrl: boolean
  composite: HTMLCanvasElement // 合成缓冲（吸管用）
  movementX: number
  movementY: number
}

export interface ToolSession {
  onMove: (cx: CanvasContext) => void
  onUp: (cx: CanvasContext) => void
}

// ---------- 笔刷印章 ----------
function stampBrush(
  ctx: CanvasRenderingContext2D, x: number, y: number,
  size: number, hardness: number, color: string, alpha: number, eraser: boolean
): void {
  const r = Math.max(0.5, size / 2)
  ctx.save()
  ctx.globalAlpha = clamp(alpha, 0, 1)
  if (eraser) ctx.globalCompositeOperation = 'destination-out'
  if (hardness >= 99) {
    ctx.fillStyle = eraser ? '#000' : color
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  } else {
    const g = ctx.createRadialGradient(x, y, r * clamp(hardness / 100, 0, 0.98), x, y, r)
    const [cr, cg, cb] = hexToRgb(color)
    g.addColorStop(0, `rgba(${cr},${cg},${cb},1)`)
    g.addColorStop(1, `rgba(${cr},${cg},${cb},0)`)
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

function stampSegment(
  ctx: CanvasRenderingContext2D,
  x0: number, y0: number, x1: number, y1: number,
  size: number, hardness: number, color: string, alpha: number, eraser: boolean
): void {
  const dist = Math.hypot(x1 - x0, y1 - y0)
  const spacing = Math.max(1, size * 0.12)
  const steps = Math.max(1, Math.ceil(dist / spacing))
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    stampBrush(ctx, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, size, hardness, color, alpha, eraser)
  }
}

/** 绘制目标（像素层 canvas 或蒙版）与颜色；锁定图层返回 null */
function paintTarget(cx: CanvasContext): { canvas: HTMLCanvasElement; color: string; isMask: boolean } | null {
  const { doc } = cx
  const l = getActiveLayer(doc)
  if (!l || l.kind !== 'pixel') return null
  if (l.locked) {
    cx.store.setStatusHint('图层已锁定，无法编辑')
    return null
  }
  if (l.editingMask && l.mask) {
    return { canvas: l.mask, color: cx.alt ? '#000000' : '#ffffff', isMask: true }
  }
  return { canvas: l.canvas, color: cx.store.foreground, isMask: false }
}

function selectionLimitedFill(cx: CanvasContext, canvas: HTMLCanvasElement, draw: (c: HTMLCanvasElement) => void): void {
  const sel = cx.doc.selection
  if (!sel) {
    draw(canvas)
    return
  }
  const tmp = createCanvas(cx.doc.width, cx.doc.height)
  draw(tmp)
  const tctx = ctx2d(tmp)
  // 限制在选区内
  const maskCanvas = createCanvas(cx.doc.width, cx.doc.height)
  const mctx = ctx2d(maskCanvas)
  const img = mctx.createImageData(cx.doc.width, cx.doc.height)
  for (let i = 0; i < cx.doc.width * cx.doc.height; i++) img.data[i * 4 + 3] = sel.mask[i]
  mctx.putImageData(img, 0, 0)
  tctx.globalCompositeOperation = 'destination-in'
  tctx.drawImage(maskCanvas, 0, 0)
  ctx2d(canvas).drawImage(tmp, 0, 0)
}

function selectionOp(cx: CanvasContext): 'replace' | 'add' | 'subtract' | 'intersect' {
  const has = !!cx.doc.selection
  if (cx.shift && cx.alt && has) return 'intersect'
  if (cx.shift && has) return 'add'
  if (cx.alt && has) return 'subtract'
  return 'replace'
}

function combineAndSet(cx: CanvasContext, incomingMask: Uint8ClampedArray, feather: number): void {
  combineAndSetMask(cx, incomingMask, feather, selectionOp(cx))
}

function combineAndSetMask(cx: CanvasContext, incomingMask: Uint8ClampedArray, feather: number, op: 'replace' | 'add' | 'subtract' | 'intersect'): void {
  const { doc, store } = cx
  const base = doc.selection ? doc.selection.mask : null
  const mask = base ? combine(base, incomingMask, op, doc.width, doc.height) : incomingMask
  const sel = makeSelection(mask, doc.width, doc.height, feather)
  store.setSelection(sel)
}

function combine(base: Uint8ClampedArray, inc: Uint8ClampedArray, op: string, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h)
  for (let i = 0; i < w * h; i++) {
    const b = base[i], c = inc[i]
    if (op === 'add') out[i] = b > 8 || c > 8 ? MASK_ON : 0
    else if (op === 'subtract') out[i] = b > 8 && c <= 8 ? MASK_ON : 0
    else if (op === 'intersect') out[i] = b > 8 && c > 8 ? MASK_ON : 0
    else out[i] = c
  }
  return out
}

// ---------- 快速蒙版绘制会话 ----------
function maskPaintSession(cx: CanvasContext, mode: 'add' | 'remove'): ToolSession {
  const qm = cx.store.quickMask
  const canvas = qm.canvas
  let last: { x: number; y: number } | null = null
  const opts = cx.store.brush
  const paint = (x: number, y: number) => {
    if (!canvas) return
    const ctx = ctx2d(canvas)
    if (mode === 'add') {
      stampSegment(ctx, last?.x ?? x, last?.y ?? y, x, y, opts.size, opts.hardness, '#ffffff', opts.opacity / 100, false)
    } else {
      stampSegment(ctx, last?.x ?? x, last?.y ?? y, x, y, opts.size, opts.hardness, '#000000', opts.opacity / 100, true)
    }
  }
  return {
    onMove: (c) => {
      paint(c.docX, c.docY)
      last = { x: c.docX, y: c.docY }
      cx.store.repaint()
    },
    onUp: () => {
      cx.store.repaint()
    },
  }
}

// ---------- 会话开始 ----------
export function beginToolSession(tool: ToolId, cx: CanvasContext): ToolSession | null {
  // 快速蒙版模式：画笔/铅笔往蒙版涂抹（增加蒙版），橡皮擦除蒙版（扩大选区）
  if (cx.store.quickMask.active && (tool === 'brush' || tool === 'pencil' || tool === 'eraser')) {
    // PS 语义：黑色/深色前景涂抹红膜（脱离选区），白色前景或橡皮擦擦除红膜（进入选区）
    const fgLight = (() => {
      const [r, g, b] = hexToRgb(cx.store.foreground)
      return 0.299 * r + 0.587 * g + 0.114 * b > 127
    })()
    return maskPaintSession(cx, tool === 'eraser' || fgLight ? 'remove' : 'add')
  }
  switch (tool) {
    case 'move': return moveSession(cx)
    case 'marquee-rect': return marqueeSession(cx, 'rect')
    case 'marquee-ellipse': return marqueeSession(cx, 'ellipse')
    case 'marquee-row': return marqueeRowColSession(cx, 'row')
    case 'marquee-col': return marqueeRowColSession(cx, 'col')
    case 'lasso': return lassoSession(cx)
    case 'lasso-poly': return null // 点击式：CanvasStage 调 handlePolyLassoClick
    case 'pen': return null // 点击式：CanvasStage 调 handlePenClick
    case 'magic-wand': return wandSession(cx)
    case 'crop': return cropSession(cx)
    case 'eyedropper': return eyedropperSession(cx)
    case 'brush': return paintSession(cx, 'brush')
    case 'pencil': return paintSession(cx, 'pencil')
    case 'eraser': return paintSession(cx, 'eraser')
    case 'eraser-bg': return eraserBgSession(cx)
    case 'eraser-magic': return eraserMagicSession(cx)
    case 'clone-stamp': return cloneSession(cx)
    case 'pattern-stamp': return patternStampSession(cx)
    case 'heal-spot': return healSpotSession(cx)
    case 'heal-brush': return healBrushSession(cx)
    case 'history-brush': return historyBrushSession(cx)
    case 'color-replace': return colorReplaceSession(cx)
    case 'mixer': return mixerSession(cx)
    case 'gradient': return gradientSession(cx)
    case 'bucket': return bucketSession(cx)
    case 'blur': return retouchSession(cx, 'blur')
    case 'sharpen': return retouchSession(cx, 'sharpen')
    case 'smudge': return smudgeSession(cx)
    case 'dodge': return retouchSession(cx, 'dodge')
    case 'burn': return retouchSession(cx, 'burn')
    case 'sponge': return retouchSession(cx, cx.store.brush.spongeMode === 'saturate' ? 'saturate' : 'desaturate')
    case 'text': return textSession(cx)
    case 'shape-rect': return shapeSession(cx, 'rect')
    case 'shape-ellipse': return shapeSession(cx, 'ellipse')
    case 'shape-line': return shapeLineSession(cx)
    case 'ruler': return rulerSession(cx)
    case 'hand': return handSession(cx)
    case 'zoom': return zoomSession(cx)
    default: return null
  }
}

// ---------- 移动 ----------
function moveSession(cx: CanvasContext): ToolSession {
  const { doc, store } = cx
  const layer = getActiveLayer(doc)
  if (layer && layer.locked) {
    store.setStatusHint('图层已锁定，无法移动')
    return { onMove: () => {}, onUp: () => {} }
  }
  const startX = cx.docX, startY = cx.docY
  let float = false
  let floatBase: { x: number; y: number } = { x: 0, y: 0 }
  if (doc.selection && layer && layer.kind === 'pixel') {
    const { canvas, x, y } = extractSelection(layer.canvas, doc.selection)
    floatBase = { x, y }
    store.setTransformFloat({ canvas, x, y, ox: x, oy: y, layerId: layer.id })
    float = true
  }
  const startOffset = layer && (layer.kind === 'pixel' || layer.kind === 'text')
    ? { x: layer.x, y: layer.y } : { x: 0, y: 0 }
  return {
    onMove: (c) => {
      const dx = c.docX - startX, dy = c.docY - startY
      if (float) {
        const st = c.store
        const f = st.transformFloat
        if (f) {
          st.setTransformFloat({ ...f, x: floatBase.x + dx, y: floatBase.y + dy })
        }
        st.repaint()
      } else if (layer && (layer.kind === 'pixel' || layer.kind === 'text')) {
        c.store.setLayerOffset(layer.id, Math.round(startOffset.x + dx), Math.round(startOffset.y + dy))
      }
    },
    onUp: (c) => {
      const dx = Math.round(c.docX - startX), dy = Math.round(c.docY - startY)
      const st = c.store
      if (float && st.transformFloat && layer && layer.kind === 'pixel') {
        const f = st.transformFloat
        ctx2d(layer.canvas).drawImage(f.canvas, f.x, f.y)
        layer.version++
        st.setTransformFloat(null)
        if (dx !== 0 || dy !== 0) st.moveSelectionBy(dx, dy)
        st.commit('移动选区')
      } else {
        st.commit('移动图层')
      }
    },
  }
}

// ---------- 选框 ----------
function marqueeSession(cx: CanvasContext, shape: 'rect' | 'ellipse'): ToolSession {
  const startX = cx.docX, startY = cx.docY
  dragPreview.active = true
  dragPreview.type = 'marquee'
  dragPreview.shape = shape
  dragPreview.x0 = startX; dragPreview.y0 = startY
  dragPreview.x1 = startX; dragPreview.y1 = startY
  dragPreview.op = selectionOp(cx)
  return {
    onMove: (c) => {
      let x1 = c.docX, y1 = c.docY
      if (c.shift && !c.doc.selection) {
        const s = Math.max(Math.abs(x1 - startX), Math.abs(y1 - startY))
        x1 = startX + Math.sign(x1 - startX || 1) * s
        y1 = startY + Math.sign(y1 - startY || 1) * s
      }
      dragPreview.x1 = x1
      dragPreview.y1 = y1
      c.store.repaint()
    },
    onUp: (c) => {
      const { doc } = c
      const x0 = clamp(Math.round(Math.min(dragPreview.x0, dragPreview.x1)), 0, doc.width)
      const y0 = clamp(Math.round(Math.min(dragPreview.y0, dragPreview.y1)), 0, doc.height)
      const x1 = clamp(Math.round(Math.max(dragPreview.x0, dragPreview.x1)), 0, doc.width)
      const y1 = clamp(Math.round(Math.max(dragPreview.y0, dragPreview.y1)), 0, doc.height)
      clearDragPreview()
      const contours = shape === 'rect' ? rectContours(x0, y0, x1, y1) : ellipseContours(x0, y0, x1, y1)
      const mask = rasterizeContours(contours, doc.width, doc.height)
      combineAndSet(c, mask, c.store.brush.featherPx)
      c.store.repaint()
    },
  }
}

// ---------- 套索 ----------
function lassoSession(cx: CanvasContext): ToolSession {
  const pts: Array<{ x: number; y: number }> = [{ x: cx.docX, y: cx.docY }]
  dragPreview.active = true
  dragPreview.type = 'lasso'
  dragPreview.pts = pts
  dragPreview.op = selectionOp(cx)
  return {
    onMove: (c) => {
      const last = pts[pts.length - 1]
      if (Math.hypot(c.docX - last.x, c.docY - last.y) > 2) pts.push({ x: c.docX, y: c.docY })
      c.store.repaint()
    },
    onUp: (c) => {
      const { doc } = c
      clearDragPreview()
      if (pts.length >= 3) {
        const mask = rasterizeContours([{ pts }], doc.width, doc.height)
        combineAndSet(c, mask, c.store.brush.featherPx)
      }
      c.store.repaint()
    },
  }
}

// ---------- 魔棒 ----------
function wandSession(cx: CanvasContext): ToolSession {
  const { doc, store } = cx
  const startX = cx.docX, startY = cx.docY
  return {
    onMove: () => {},
    onUp: (c) => {
      const l = getActiveLayer(doc)
      if (!l || l.kind !== 'pixel') {
        store.setStatusHint('魔棒需要选中像素图层')
        return
      }
      const data = ctx2d(l.canvas).getImageData(0, 0, doc.width, doc.height)
      const mask = floodSelect(
        data.data, doc.width, doc.height,
        startX, startY, store.brush.tolerance, store.brush.contiguous,
        doc.selection ? doc.selection.mask : null
      )
      combineAndSet(c, mask, store.brush.featherPx)
      store.repaint()
    },
  }
}

// ---------- 裁剪 ----------
function cropSession(cx: CanvasContext): ToolSession {
  const startX = cx.docX, startY = cx.docY
  return {
    onMove: (c) => {
      c.store.setCrop({ x0: startX, y0: startY, x1: c.docX, y1: c.docY })
    },
    onUp: (c) => {
      if (!c.store.crop) c.store.setCrop({ x0: startX, y0: startY, x1: c.docX, y1: c.docY })
    },
  }
}

// ---------- 吸管 ----------
function eyedropperSession(cx: CanvasContext): ToolSession {
  const { store } = cx
  return {
    onMove: () => {},
    onUp: (c) => {
      const x = clamp(Math.round(c.docX), 0, c.composite.width - 1)
      const y = clamp(Math.round(c.docY), 0, c.composite.height - 1)
      const d = ctx2d(c.composite).getImageData(x, y, 1, 1).data
      const hex = rgbToHex(d[0], d[1], d[2])
      if (c.alt) store.setBackground(hex)
      else store.setForeground(hex)
    },
  }
}

// ---------- 画笔/铅笔/橡皮 ----------
function paintSession(cx: CanvasContext, kind: 'brush' | 'pencil' | 'eraser'): ToolSession {
  const target = paintTarget(cx)
  if (!target) {
    cx.store.setStatusHint(kind === 'eraser' ? '橡皮擦需要像素图层' : '绘画需要像素图层')
    return { onMove: () => {}, onUp: () => {} }
  }
  const b = cx.store.brush
  const ctx = ctx2d(target.canvas)
  let lastX = cx.docX, lastY = cx.docY
  const lineStart = { x: cx.docX, y: cx.docY }
  const shiftLine = cx.shift
  const paint = (c: CanvasContext, fromX: number, fromY: number, toX: number, toY: number): void => {
    const color = target.isMask ? (c.alt ? '#000000' : '#ffffff') : c.store.foreground
    if (kind === 'eraser') {
      stampSegment(ctx, fromX, fromY, toX, toY, b.size, b.hardness, '#000000', b.opacity / 100, true)
    } else if (kind === 'pencil') {
      stampSegment(ctx, fromX, fromY, toX, toY, b.size, 100, color, b.opacity / 100, false)
    } else {
      stampSegment(ctx, fromX, fromY, toX, toY, b.size, b.hardness, color, (b.flow / 100) * (b.opacity / 100), false)
    }
  }
  if (!shiftLine) paint(cx, lastX, lastY, cx.docX + 0.01, cx.docY)
  return {
    onMove: (c) => {
      if (shiftLine) return
      paint(c, lastX, lastY, c.docX, c.docY)
      lastX = c.docX; lastY = c.docY
      c.store.repaint()
    },
    onUp: (c) => {
      if (shiftLine) paint(c, lineStart.x, lineStart.y, c.docX, c.docY)
      c.store.bumpLayerVersion(c.doc.activeLayerId ?? '')
      c.store.commit(kind === 'eraser' ? '橡皮擦' : kind === 'pencil' ? '铅笔' : '画笔')
    },
  }
}

// ---------- 仿制图章 ----------
function cloneSession(cx: CanvasContext): ToolSession {
  const { doc, store } = cx
  const layer = getActiveLayer(doc)
  if (!layer || layer.kind !== 'pixel') {
    store.setStatusHint('仿制图章需要像素图层')
    return { onMove: () => {}, onUp: () => {} }
  }
  let source: { x: number; y: number } | null = store.cloneSource
  const downX = cx.docX, downY = cx.docY
  let lastX = cx.docX, lastY = cx.docY
  const b = store.brush
  if (cx.alt) {
    // 定义源点
    return {
      onMove: () => {},
      onUp: (c) => {
        store.setCloneSource({ x: c.docX, y: c.docY })
        store.setStatusHint('源点已定义：按住拖拽复制')
      },
    }
  }
  if (!source) {
    store.setStatusHint('请先按住 Alt 单击定义源点')
    return { onMove: () => {}, onUp: () => {} }
  }
  const offset = { x: source.x - downX, y: source.y - downY }
  const stamp = (x: number, y: number): void => {
    const r = Math.max(1, b.size / 2)
    const sx = Math.round(x + offset.x), sy = Math.round(y + offset.y)
    const region = createCanvas(Math.ceil(b.size), Math.ceil(b.size))
    const rctx = ctx2d(region)
    rctx.drawImage(layer.canvas, sx - r, sy - r, b.size, b.size, 0, 0, b.size, b.size)
    // 软边
    if (b.hardness < 99) {
      rctx.globalCompositeOperation = 'destination-in'
      const g = rctx.createRadialGradient(r, r, r * (b.hardness / 100), r, r, r)
      g.addColorStop(0, 'rgba(0,0,0,1)')
      g.addColorStop(1, 'rgba(0,0,0,0)')
      rctx.fillStyle = g
      rctx.fillRect(0, 0, b.size, b.size)
    }
    const ctx = ctx2d(layer.canvas)
    ctx.save()
    ctx.globalAlpha = b.opacity / 100
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.clip()
    ctx.drawImage(region, x - r, y - r)
    ctx.restore()
  }
  return {
    onMove: (c) => {
      stampSegmentRaw(stamp, lastX, lastY, c.docX, c.docY, b.size)
      lastX = c.docX; lastY = c.docY
      c.store.repaint()
    },
    onUp: (c) => {
      c.store.bumpLayerVersion(c.doc.activeLayerId ?? '')
      c.store.commit('仿制图章')
    },
  }
}

function stampSegmentRaw(stamp: (x: number, y: number) => void, x0: number, y0: number, x1: number, y1: number, size: number): void {
  const dist = Math.hypot(x1 - x0, y1 - y0)
  const spacing = Math.max(1, size * 0.12)
  const steps = Math.max(1, Math.ceil(dist / spacing))
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    stamp(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t)
  }
}

// ---------- 渐变 ----------
function gradientSession(cx: CanvasContext): ToolSession {
  const startX = cx.docX, startY = cx.docY
  dragPreview.active = true
  dragPreview.type = 'gradient'
  dragPreview.x0 = startX; dragPreview.y0 = startY
  dragPreview.x1 = startX; dragPreview.y1 = startY
  return {
    onMove: (c) => {
      dragPreview.x1 = c.docX
      dragPreview.y1 = c.docY
      c.store.repaint()
    },
    onUp: (c) => {
      const { doc } = c
      clearDragPreview()
      const target = paintTarget(c)
      if (!target) return
      const b = c.store.brush
      const draw = (canvas: HTMLCanvasElement) => {
        const ctx = ctx2d(canvas)
        ctx.save()
        ctx.globalAlpha = b.gradientOpacity / 100
        let g: CanvasGradient
        const fg = target.isMask ? '#ffffff' : c.store.foreground
        const bg = target.isMask ? '#000000' : c.store.background
        if (b.gradientType === 'linear') {
          g = ctx.createLinearGradient(dragPreview.x0, dragPreview.y0, dragPreview.x1, dragPreview.y1)
        } else {
          const r = Math.hypot(dragPreview.x1 - dragPreview.x0, dragPreview.y1 - dragPreview.y0)
          g = ctx.createRadialGradient(dragPreview.x0, dragPreview.y0, 0, dragPreview.x0, dragPreview.y0, Math.max(1, r))
        }
        g.addColorStop(0, fg)
        if (b.gradientMode === 'fg-bg') g.addColorStop(1, bg)
        else g.addColorStop(1, hexWithAlpha(fg, 0))
        ctx.fillStyle = g
        ctx.fillRect(0, 0, doc.width, doc.height)
        ctx.restore()
      }
      selectionLimitedFill(c, target.canvas, draw)
      c.store.bumpLayerVersion(c.doc.activeLayerId ?? '')
      c.store.commit('渐变')
    },
  }
}

function hexWithAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex)
  return `rgba(${r},${g},${b},${alpha})`
}

// ---------- 油漆桶 ----------
function bucketSession(cx: CanvasContext): ToolSession {
  return {
    onMove: () => {},
    onUp: (c) => {
      const { doc, store } = c
      const target = paintTarget(c)
      if (!target) {
        store.setStatusHint('油漆桶需要像素图层')
        return
      }
      const data = ctx2d(target.canvas).getImageData(0, 0, doc.width, doc.height)
      const mask = floodSelect(
        data.data, doc.width, doc.height, c.docX, c.docY,
        store.brush.tolerance, store.brush.contiguous,
        doc.selection ? doc.selection.mask : null
      )
      const color = target.isMask ? (c.alt ? '#000000' : '#ffffff') : store.foreground
      const [r, g, b2] = hexToRgb(color)
      const draw = (canvas: HTMLCanvasElement) => {
        // 必须画到临时画布再 drawImage 叠加：
        // putImageData 是覆盖语义（不混合），会清掉填充区域之外所有像素的 alpha。
        const tmp = createCanvas(doc.width, doc.height)
        const tctx = ctx2d(tmp)
        const img = tctx.createImageData(doc.width, doc.height)
        for (let i = 0; i < doc.width * doc.height; i++) {
          if (mask[i] > 8) {
            img.data[i * 4] = r
            img.data[i * 4 + 1] = g
            img.data[i * 4 + 2] = b2
            img.data[i * 4 + 3] = 255
          }
        }
        tctx.putImageData(img, 0, 0)
        ctx2d(canvas).drawImage(tmp, 0, 0)
      }
      selectionLimitedFill(c, target.canvas, draw)
      store.bumpLayerVersion(doc.activeLayerId ?? '')
      store.commit('油漆桶')
    },
  }
}

// ---------- 修饰笔刷（模糊/锐化/减淡/加深/海绵） ----------
function retouchSession(cx: CanvasContext, kind: 'blur' | 'sharpen' | 'dodge' | 'burn' | 'saturate' | 'desaturate'): ToolSession {
  const { doc, store } = cx
  const layer = getActiveLayer(doc)
  if (!layer || layer.kind !== 'pixel') {
    store.setStatusHint('该工具需要像素图层')
    return { onMove: () => {}, onUp: () => {} }
  }
  if (layer.locked) {
    store.setStatusHint('图层已锁定，无法编辑')
    return { onMove: () => {}, onUp: () => {} }
  }
  const b = store.brush
  let lastX = cx.docX, lastY = cx.docY
  const apply = (x: number, y: number): void => {
    brushRetouch(layer.canvas, x, y, b.size / 2, kind, b.strength / 100)
  }
  apply(cx.docX, cx.docY)
  return {
    onMove: (c) => {
      // 沿路径应用
      const dist = Math.hypot(c.docX - lastX, c.docY - lastY)
      const steps = Math.max(1, Math.ceil(dist / (b.size * 0.25)))
      for (let i = 1; i <= steps; i++) {
        const t = i / steps
        apply(lastX + (c.docX - lastX) * t, lastY + (c.docY - lastY) * t)
      }
      lastX = c.docX; lastY = c.docY
      c.store.repaint()
    },
    onUp: (c) => {
      c.store.bumpLayerVersion(c.doc.activeLayerId ?? '')
      c.store.commit('修饰笔刷')
    },
  }
}

// ---------- 文字 ----------
function textSession(cx: CanvasContext): ToolSession {
  const downX = cx.docX, downY = cx.docY
  return {
    onMove: () => {},
    onUp: (c) => {
      const st = c.store
      if (st.textEditing) {
        st.commitTextEdit()
      }
      if (Math.hypot(c.docX - downX, c.docY - downY) < 4) {
        st.beginTextEdit(c.docX, c.docY)
      }
    },
  }
}

// ---------- 形状 ----------
function shapeSession(cx: CanvasContext, shape: 'rect' | 'ellipse'): ToolSession {
  const startX = cx.docX, startY = cx.docY
  dragPreview.active = true
  dragPreview.type = 'shape'
  dragPreview.shape = shape
  dragPreview.x0 = startX; dragPreview.y0 = startY
  dragPreview.x1 = startX; dragPreview.y1 = startY
  const { doc, store } = cx
  return {
    onMove: (c) => {
      let x1 = c.docX, y1 = c.docY
      if (c.shift) {
        const s = Math.max(Math.abs(x1 - startX), Math.abs(y1 - startY))
        x1 = startX + Math.sign(x1 - startX || 1) * s
        y1 = startY + Math.sign(y1 - startY || 1) * s
      }
      dragPreview.x1 = x1
      dragPreview.y1 = y1
      c.store.repaint()
    },
    onUp: (c) => {
      const st = c.store
      clearDragPreview()
      const d = st.docs.find(x => x.id === doc.id)
      if (!d) return
      let layer: Layer | null = getActiveLayer(d)
      if (!layer || layer.kind !== 'pixel') {
        st.addLayer(`${shape === 'rect' ? '矩形' : '椭圆'} ${d.layers.filter(l => l.kind === 'pixel').length + 1}`)
        const d2 = st.docs.find(x => x.id === doc.id)
        layer = d2 ? getActiveLayer(d2) : null
        if (!layer || layer.kind !== 'pixel') return
      }
      const ctx = ctx2d(layer.canvas)
      const b = st.brush
      const x0 = Math.min(dragPreview.x0, dragPreview.x1), y0 = Math.min(dragPreview.y0, dragPreview.y1)
      const x1 = Math.max(dragPreview.x0, dragPreview.x1), y1 = Math.max(dragPreview.y0, dragPreview.y1)
      ctx.save()
      ctx.fillStyle = st.foreground
      ctx.beginPath()
      if (shape === 'rect') ctx.rect(x0, y0, x1 - x0, y1 - y0)
      else ctx.ellipse((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2, 0, 0, Math.PI * 2)
      ctx.fill()
      if (b.shapeStrokeEnabled && b.shapeStrokeWidth > 0) {
        ctx.strokeStyle = st.background
        ctx.lineWidth = b.shapeStrokeWidth
        ctx.stroke()
      }
      ctx.restore()
      st.bumpLayerVersion(d.activeLayerId ?? '')
      st.commit(shape === 'rect' ? '矩形' : '椭圆')
    },
  }
}

// ---------- 抓手 ----------
function handSession(cx: CanvasContext): ToolSession {
  const startPan = { x: cx.store.views[cx.doc.id]?.panX ?? 0, y: cx.store.views[cx.doc.id]?.panY ?? 0 }
  const startX = cx.screenX, startY = cx.screenY
  return {
    onMove: (c) => {
      const dx = c.screenX - startX, dy = c.screenY - startY
      c.store.setView(c.doc.id, { panX: startPan.x + dx, panY: startPan.y + dy })
    },
    onUp: () => {},
  }
}

// ---------- 单行/单列选框 ----------
function marqueeRowColSession(cx: CanvasContext, kind: 'row' | 'col'): ToolSession {
  return {
    onMove: () => {},
    onUp: (c) => {
      const { doc } = c
      const mask = new Uint8ClampedArray(doc.width * doc.height)
      if (kind === 'row') {
        const y = clamp(Math.round(c.docY), 0, doc.height - 1)
        for (let x = 0; x < doc.width; x++) mask[y * doc.width + x] = MASK_ON
      } else {
        const x = clamp(Math.round(c.docX), 0, doc.width - 1)
        for (let y = 0; y < doc.height; y++) mask[y * doc.width + x] = MASK_ON
      }
      combineAndSet(c, mask, 0)
      c.store.repaint()
    },
  }
}

// ---------- 仿制图章的锁定检查 ----------
function lockedLayerHint(cx: CanvasContext): boolean {
  const l = getActiveLayer(cx.doc)
  if (l && l.kind === 'pixel' && l.locked) {
    cx.store.setStatusHint('图层已锁定，无法编辑')
    return true
  }
  return false
}

// ---------- 图案图章 ----------
function patternStampSession(cx: CanvasContext): ToolSession {
  const { doc, store } = cx
  if (lockedLayerHint(cx)) return { onMove: () => {}, onUp: () => {} }
  const layer = getActiveLayer(doc)
  if (!layer || layer.kind !== 'pixel') {
    store.setStatusHint('图案图章需要像素图层')
    return { onMove: () => {}, onUp: () => {} }
  }
  const pattern = store.patterns[store.patterns.length - 1]
  if (!pattern) {
    store.setStatusHint('请先定义图案（编辑▸定义图案）')
    return { onMove: () => {}, onUp: () => {} }
  }
  const b = store.brush
  let lastX = cx.docX, lastY = cx.docY
  const stamp = (x: number, y: number): void => {
    patternStamp(layer.canvas, x, y, Math.max(1, b.size / 2), pattern.canvas, b.opacity)
  }
  stamp(cx.docX, cx.docY)
  return {
    onMove: (c) => {
      stampSegmentRaw(stamp, lastX, lastY, c.docX, c.docY, b.size)
      lastX = c.docX; lastY = c.docY
      c.store.repaint()
    },
    onUp: (c) => {
      c.store.bumpLayerVersion(c.doc.activeLayerId ?? '')
      c.store.commit('图案图章')
    },
  }
}

// ---------- 污点修复 ----------
function healSpotSession(cx: CanvasContext): ToolSession {
  const { doc, store } = cx
  if (lockedLayerHint(cx)) return { onMove: () => {}, onUp: () => {} }
  const layer = getActiveLayer(doc)
  if (!layer || layer.kind !== 'pixel') {
    store.setStatusHint('污点修复需要像素图层')
    return { onMove: () => {}, onUp: () => {} }
  }
  const b = store.brush
  let lastX = cx.docX, lastY = cx.docY
  const stamp = (x: number, y: number): void => {
    healSpotStamp(layer.canvas, x, y, Math.max(2, b.size / 2))
  }
  stamp(cx.docX, cx.docY)
  return {
    onMove: (c) => {
      stampSegmentRaw(stamp, lastX, lastY, c.docX, c.docY, b.size)
      lastX = c.docX; lastY = c.docY
      c.store.repaint()
    },
    onUp: (c) => {
      c.store.bumpLayerVersion(c.doc.activeLayerId ?? '')
      c.store.commit('污点修复')
    },
  }
}

// ---------- 修复画笔（Alt 定义源点） ----------
function healBrushSession(cx: CanvasContext): ToolSession {
  const { doc, store } = cx
  if (lockedLayerHint(cx)) return { onMove: () => {}, onUp: () => {} }
  const layer = getActiveLayer(doc)
  if (!layer || layer.kind !== 'pixel') {
    store.setStatusHint('修复画笔需要像素图层')
    return { onMove: () => {}, onUp: () => {} }
  }
  const b = store.brush
  if (cx.alt) {
    return {
      onMove: () => {},
      onUp: (c) => {
        store.setCloneSource({ x: c.docX, y: c.docY })
        store.setStatusHint('修复源点已定义：按住拖拽修复')
      },
    }
  }
  const source = store.cloneSource
  if (!source) {
    store.setStatusHint('请先按住 Alt 单击定义修复源点')
    return { onMove: () => {}, onUp: () => {} }
  }
  const downX = cx.docX, downY = cx.docY
  const offset = { x: source.x - downX, y: source.y - downY }
  let lastX = cx.docX, lastY = cx.docY
  const stamp = (x: number, y: number): void => {
    healCloneStamp(layer.canvas, x, y, Math.max(2, b.size / 2), offset.x, offset.y, 0.85)
  }
  stamp(cx.docX, cx.docY)
  return {
    onMove: (c) => {
      stampSegmentRaw(stamp, lastX, lastY, c.docX, c.docY, b.size)
      lastX = c.docX; lastY = c.docY
      c.store.repaint()
    },
    onUp: (c) => {
      c.store.bumpLayerVersion(c.doc.activeLayerId ?? '')
      c.store.commit('修复画笔')
    },
  }
}

// ---------- 历史记录画笔 ----------
function historyBrushSession(cx: CanvasContext): ToolSession {
  const { doc, store } = cx
  const layer = getActiveLayer(doc)
  if (!layer || layer.kind !== 'pixel') {
    store.setStatusHint('历史画笔需要像素图层')
    return { onMove: () => {}, onUp: () => {} }
  }
  const srcIdx = store.historyBrush[doc.id] ?? 0
  // 差分历史：物化快照为独立 Doc（从最近 full 重放 delta）
  const snapDoc = store.getHistorySnapshotDoc(doc.id, srcIdx)
  if (!snapDoc) {
    store.setStatusHint('无可用历史快照')
    return { onMove: () => {}, onUp: () => {} }
  }
  // 源像素 = 快照合成（缓存一次）
  const srcCanvas = createCanvas(doc.width, doc.height)
  compositeSnapshot(snapDoc, srcCanvas)
  const b = store.brush
  let lastX = cx.docX, lastY = cx.docY
  const stamp = (x: number, y: number): void => {
    const r = Math.max(1, b.size / 2)
    const ctx = ctx2d(layer.canvas)
    ctx.save()
    ctx.globalAlpha = b.opacity / 100
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.clip()
    ctx.drawImage(srcCanvas, 0, 0)
    ctx.restore()
  }
  stamp(cx.docX, cx.docY)
  return {
    onMove: (c) => {
      stampSegmentRaw(stamp, lastX, lastY, c.docX, c.docY, b.size)
      lastX = c.docX; lastY = c.docY
      c.store.repaint()
    },
    onUp: (c) => {
      c.store.bumpLayerVersion(c.doc.activeLayerId ?? '')
      c.store.commit('历史记录画笔')
    },
  }
}

function compositeSnapshot(snapDoc: Doc, target: HTMLCanvasElement): void {
  compositeDoc(snapDoc, target)
}

// ---------- 颜色替换 ----------
function colorReplaceSession(cx: CanvasContext): ToolSession {
  const { doc, store } = cx
  if (lockedLayerHint(cx)) return { onMove: () => {}, onUp: () => {} }
  const layer = getActiveLayer(doc)
  if (!layer || layer.kind !== 'pixel') {
    store.setStatusHint('颜色替换需要像素图层')
    return { onMove: () => {}, onUp: () => {} }
  }
  const b = store.brush
  const from = store.background
  let lastX = cx.docX, lastY = cx.docY
  const stamp = (x: number, y: number): void => {
    colorReplaceStamp(layer.canvas, x, y, Math.max(1, b.size / 2), from, store.foreground, b.tolerance, b.protectTone)
  }
  stamp(cx.docX, cx.docY)
  return {
    onMove: (c) => {
      stampSegmentRaw(stamp, lastX, lastY, c.docX, c.docY, b.size)
      lastX = c.docX; lastY = c.docY
      c.store.repaint()
    },
    onUp: (c) => {
      c.store.bumpLayerVersion(c.doc.activeLayerId ?? '')
      c.store.commit('颜色替换')
    },
  }
}

// ---------- 混合器画笔（湿画混合） ----------
function mixerSession(cx: CanvasContext): ToolSession {
  const { doc, store } = cx
  if (lockedLayerHint(cx)) return { onMove: () => {}, onUp: () => {} }
  const layer = getActiveLayer(doc)
  if (!layer || layer.kind !== 'pixel') {
    store.setStatusHint('混合器画笔需要像素图层')
    return { onMove: () => {}, onUp: () => {} }
  }
  const b = store.brush
  let lastX = cx.docX, lastY = cx.docY
  // 采样当前颜色与前景色按“混合”比例调出画布色
  const mixColor = (x: number, y: number): string => {
    const xi = clamp(Math.round(x), 0, doc.width - 1)
    const yi = clamp(Math.round(y), 0, doc.height - 1)
    const d = ctx2d(layer.canvas).getImageData(xi, yi, 1, 1).data
    const mix = b.mixerMix / 100
    const [fr, fg, fb] = hexToRgb(store.foreground)
    const r = fr * (1 - mix) + d[0] * mix
    const g = fg * (1 - mix) + d[1] * mix
    const bl = fb * (1 - mix) + d[2] * mix
    return rgbToHex(r, g, bl)
  }
  const paint = (c: CanvasContext, x: number, y: number): void => {
    const color = mixColor(x, y)
    stampSegment(ctx2d(layer.canvas), lastX, lastY, x, y, b.size, Math.max(5, 100 - b.mixerWet), color, (b.flow / 100) * (b.opacity / 100), false)
  }
  paint(cx, cx.docX, cx.docY)
  return {
    onMove: (c) => {
      paint(c, c.docX, c.docY)
      lastX = c.docX; lastY = c.docY
      c.store.repaint()
    },
    onUp: (c) => {
      c.store.bumpLayerVersion(c.doc.activeLayerId ?? '')
      c.store.commit('混合器画笔')
    },
  }
}

// ---------- 背景橡皮擦 ----------
function eraserBgSession(cx: CanvasContext): ToolSession {
  const { doc, store } = cx
  if (lockedLayerHint(cx)) return { onMove: () => {}, onUp: () => {} }
  const layer = getActiveLayer(doc)
  if (!layer || layer.kind !== 'pixel') {
    store.setStatusHint('背景橡皮擦需要像素图层')
    return { onMove: () => {}, onUp: () => {} }
  }
  const b = store.brush
  let lastX = cx.docX, lastY = cx.docY
  const stamp = (x: number, y: number): void => {
    const r = Math.max(2, b.size / 2)
    const ctx = ctx2d(layer.canvas)
    // 以笔刷中心取样保护色，容差内擦除
    const xi = clamp(Math.round(x), 0, layer.canvas.width - 1)
    const yi = clamp(Math.round(y), 0, layer.canvas.height - 1)
    const sw = ctx.getImageData(xi, yi, 1, 1).data
    const x0 = clamp(Math.floor(x - r), 0, layer.canvas.width)
    const y0 = clamp(Math.floor(y - r), 0, layer.canvas.height)
    const x1 = clamp(Math.ceil(x + r), 0, layer.canvas.width)
    const y1 = clamp(Math.ceil(y + r), 0, layer.canvas.height)
    const w = x1 - x0, h = y1 - y0
    if (w <= 0 || h <= 0) return
    const img = ctx.getImageData(x0, y0, w, h)
    const d = img.data
    const tol2 = b.eraserBgTolerance * b.eraserBgTolerance * 3
    for (let yy = 0; yy < h; yy++) {
      for (let xx = 0; xx < w; xx++) {
        const px = xx + x0 - x, py = yy + y0 - y
        const dist = Math.hypot(px, py)
        if (dist >= r) continue
        const i = (yy * w + xx) * 4
        const dr = d[i] - sw[0], dg = d[i + 1] - sw[1], db = d[i + 2] - sw[2]
        const dist2 = dr * dr + dg * dg + db * db
        if (dist2 > tol2) continue
        d[i + 3] = Math.min(d[i + 3], Math.round((1 - dist / r) * 255))
        if (dist < r * 0.6) d[i + 3] = 0
      }
    }
    ctx.putImageData(img, x0, y0)
  }
  stamp(cx.docX, cx.docY)
  return {
    onMove: (c) => {
      stampSegmentRaw(stamp, lastX, lastY, c.docX, c.docY, b.size)
      lastX = c.docX; lastY = c.docY
      c.store.repaint()
    },
    onUp: (c) => {
      c.store.bumpLayerVersion(c.doc.activeLayerId ?? '')
      c.store.commit('背景橡皮擦')
    },
  }
}

// ---------- 魔术橡皮擦 ----------
function eraserMagicSession(cx: CanvasContext): ToolSession {
  return {
    onMove: () => {},
    onUp: (c) => {
      const { doc, store } = c
      if (lockedLayerHint(c)) return
      const layer = getActiveLayer(doc)
      if (!layer || layer.kind !== 'pixel') {
        store.setStatusHint('魔术橡皮擦需要像素图层')
        return
      }
      const data = ctx2d(layer.canvas).getImageData(0, 0, doc.width, doc.height)
      const mask = floodSelect(
        data.data, doc.width, doc.height,
        c.docX, c.docY, store.brush.tolerance, store.brush.contiguous,
        doc.selection ? doc.selection.mask : null
      )
      clearByMask(layer.canvas, mask)
      layer.version++
      store.repaint()
      store.commit('魔术橡皮擦')
    },
  }
}

// ---------- 涂抹 ----------
function smudgeSession(cx: CanvasContext): ToolSession {
  const { doc, store } = cx
  if (lockedLayerHint(cx)) return { onMove: () => {}, onUp: () => {} }
  const layer = getActiveLayer(doc)
  if (!layer || layer.kind !== 'pixel') {
    store.setStatusHint('涂抹需要像素图层')
    return { onMove: () => {}, onUp: () => {} }
  }
  const b = store.brush
  let lastX = cx.docX, lastY = cx.docY
  return {
    onMove: (c) => {
      const dx = c.docX - lastX, dy = c.docY - lastY
      const dist = Math.hypot(dx, dy)
      const steps = Math.max(1, Math.ceil(dist / (b.size * 0.2)))
      for (let i = 1; i <= steps; i++) {
        const t = i / steps
        smudgeStamp(layer.canvas, lastX + dx * t, lastY + dy * t, Math.max(2, b.size / 2), dx, dy, b.strength / 100)
      }
      lastX = c.docX; lastY = c.docY
      c.store.repaint()
    },
    onUp: (c) => {
      c.store.bumpLayerVersion(c.doc.activeLayerId ?? '')
      c.store.commit('涂抹')
    },
  }
}

// ---------- 直线形状 ----------
function shapeLineSession(cx: CanvasContext): ToolSession {
  const startX = cx.docX, startY = cx.docY
  dragPreview.active = true
  dragPreview.type = 'shape'
  dragPreview.shape = 'line'
  dragPreview.x0 = startX; dragPreview.y0 = startY
  dragPreview.x1 = startX; dragPreview.y1 = startY
  return {
    onMove: (c) => {
      let x1 = c.docX, y1 = c.docY
      if (c.shift) {
        // 45° 吸附
        const dx = x1 - startX, dy = y1 - startY
        const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
        const len = Math.hypot(dx, dy)
        x1 = startX + Math.cos(ang) * len
        y1 = startY + Math.sin(ang) * len
      }
      dragPreview.x1 = x1
      dragPreview.y1 = y1
      c.store.repaint()
    },
    onUp: (c) => {
      const st = c.store
      const doc = c.doc
      clearDragPreview()
      let node = getActiveLayer(doc)
      if (!node || node.kind !== 'pixel' || node.locked) {
        if (node && node.locked) {
          st.setStatusHint('图层已锁定，无法绘制')
          return
        }
        st.addLayer('直线 1')
        const d2 = st.docs.find(x => x.id === doc.id)
        node = d2 ? getActiveLayer(d2) : null
        if (!node || node.kind !== 'pixel') return
      }
      const ctx = ctx2d(node.canvas)
      ctx.save()
      ctx.strokeStyle = st.foreground
      ctx.lineWidth = Math.max(1, st.brush.shapeStrokeWidth)
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(dragPreview.x0, dragPreview.y0)
      ctx.lineTo(dragPreview.x1, dragPreview.y1)
      ctx.stroke()
      ctx.restore()
      st.bumpLayerVersion(doc.activeLayerId ?? '')
      st.commit('直线')
    },
  }
}

// ---------- 标尺 ----------
function rulerSession(cx: CanvasContext): ToolSession {
  return {
    onMove: (c) => {
      c.store.setRulerMeasure({ x0: cx.docX, y0: cx.docY, x1: c.docX, y1: c.docY })
      c.store.repaint()
    },
    onUp: (c) => {
      c.store.setRulerMeasure({ x0: cx.docX, y0: cx.docY, x1: c.docX, y1: c.docY })
    },
  }
}

// ---------- 缩放（点击/Alt 点击缩小） ----------
function zoomSession(cx: CanvasContext): ToolSession {
  return {
    onMove: () => {},
    onUp: (c) => {
      if (c.alt) emitViewCommand('out')
      else emitViewCommand('in')
    },
  }
}

/** 清除选区像素导出（供内部） */
export function clearMaskExport(target: HTMLCanvasElement, mask: Uint8ClampedArray): void {
  clearByMask(target, mask)
}
