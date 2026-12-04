'use client'

/**
 * CanvasStage.tsx — 画布舞台：文档标签、标尺、缩放平移、蚂蚁线、
 * 裁剪/变换覆盖层、指针路由、文字编辑覆盖层（对照 spec/interactions.md §2§3§7§8）
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { X, Plus } from 'lucide-react'
import { useEditor } from '@/lib/editor/store'
import type { Doc, TransformState, ViewState } from '@/lib/editor/types'
import { PAINT_TOOLS, PAINT_OR_SHAPE_TOOLS } from '@/lib/editor/types'
import { compositeDoc } from '@/lib/editor/render'
import {
  beginToolSession, dragPreview, handlePenClick, handlePolyLassoClick, commitPen, commitPolyLasso,
  cancelPen, cancelPolyLasso, clearDragPreview, penState, polyLassoState, type CanvasContext, type ToolSession
} from '@/lib/editor/tools'
import { onViewCommand, type ViewCommand } from '@/lib/editor/viewBus'
import { registerMainCanvas, unregisterMainCanvas } from '@/lib/editor/canvasRegistry'
import { getLayer } from '@/lib/editor/layerTree'
import { clamp, pointInPoly } from '@/lib/editor/canvasUtil'
import { cn } from '@/lib/utils'

const RULER = 18

interface XformDrag {
  mode: 'move' | 'scale' | 'rotate'
  handle: string
  startDocX: number
  startDocY: number
  base: TransformState
  startAngle: number
}

interface CropDrag {
  mode: 'new' | 'move' | 'resize'
  handle: string
  startDocX: number
  startDocY: number
  orig: { x0: number; y0: number; x1: number; y1: number }
}

export function CanvasStage() {
  const areaRef = useRef<HTMLDivElement>(null)
  const mainRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const rulerTopRef = useRef<HTMLCanvasElement>(null)
  const rulerLeftRef = useRef<HTMLCanvasElement>(null)
  // 合成缓冲在 ref 初始化时创建：buildCtx 依赖它非空，
  // 若等到首帧 rAF 才创建，页面加载后 ~16ms 内的首次点击会被静默丢弃。
  const bufRef = useRef<HTMLCanvasElement | null>(
    typeof document !== 'undefined' ? document.createElement('canvas') : null,
  )
  const sessionRef = useRef<ToolSession | null>(null)
  const spacePanRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)
  const mouseRef = useRef<{ sx: number; sy: number; inside: boolean }>({ sx: 0, sy: 0, inside: false })
  const guideDragRef = useRef<{ id: string; orientation: 'h' | 'v' } | null>(null)
  const rulerDragRef = useRef<{ id: string; orientation: 'h' | 'v'; deletePending: boolean } | null>(null)
  const lastCursorUpdate = useRef(0)
  const xformDragRef = useRef<XformDrag | null>(null)
  const cropDragRef = useRef<CropDrag | null>(null)
  const lastTick = useRef({ version: -1, docId: '', zoom: -1, panX: -1, panY: -1, fp: -1, tr: -1 })
  const hiddenRef = useRef(false)
  const checkerPatternRef = useRef<CanvasPattern | null>(null)

  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId) ?? null)
  const view = useEditor(s => (s.activeDocId ? s.views[s.activeDocId] : undefined))
  const showRulers = useEditor(s => s.showRulers)
  const spaceHeld = useEditor(s => s.spaceHeld)
  const screenMode = useEditor(s => s.screenMode)
  const tool = useEditor(s => s.tool)
  const textEditing = useEditor(s => s.textEditing)
  const crop = useEditor(s => s.crop)
  const transform = useEditor(s => s.transform)
  const openDialog = useEditor(s => s.openDialog)
  const docsCount = useEditor(s => s.docs.length)

  // 视口尺寸由 rAF 渲染循环直接读 areaRef.clientWidth/Height，
  // 不需要 React state（曾有一个 viewport state 无任何消费点，每次 resize 都白白重渲染）。
  // 这里只在尺寸变化时标记「需要重新适配」，由下方 effect 消费。
  const needFitRef = useRef(false)
  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    const ro = new ResizeObserver(() => { needFitRef.current = true })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // 登记主画布（P2-29）：状态栏取色改从这里拿画布，不再 querySelector 穿透 DOM。
  // 渲染循环的 canvas 尺寸（含 dpr）也由本组件负责，所以采样坐标换算一并留在调用方。
  useEffect(() => {
    const cv = mainRef.current
    if (!cv) return
    registerMainCanvas(cv)
    return () => unregisterMainCanvas(cv)
  }, [])

  const zoomAt = useCallback((sx: number, sy: number, factor: number) => {
    const st = useEditor.getState()
    const d = st.docs.find(x => x.id === st.activeDocId)
    if (!d) return
    const v = st.views[d.id]
    if (!v) return
    const nz = clamp(v.zoom * factor, 1 / 32, 32)
    const rect = areaRef.current?.getBoundingClientRect()
    const mx = sx - (rect?.left ?? 0)
    const my = sy - (rect?.top ?? 0)
    const panX = mx - (mx - v.panX) * (nz / v.zoom)
    const panY = my - (my - v.panY) * (nz / v.zoom)
    st.setView(d.id, { zoom: nz, panX, panY })
  }, [])

  const handleViewCommand = useCallback((c: ViewCommand) => {
    const st = useEditor.getState()
    const d = st.docs.find(x => x.id === st.activeDocId)
    if (!d) return
    const el = areaRef.current
    if (!el) return
    if (c === 'fit') {
      st.fitToViewport(d.id, el.clientWidth - RULER, el.clientHeight - RULER)
    } else if (c === '100') {
      const v = st.views[d.id]
      if (v) {
        const cx = el.clientWidth / 2, cy = el.clientHeight / 2
        st.setView(d.id, {
          zoom: 1,
          panX: cx - (cx - v.panX) * (1 / v.zoom),
          panY: cy - (cy - v.panY) * (1 / v.zoom),
        })
      }
    } else if (c === 'in' || c === 'out') {
      const factor = c === 'in' ? 1.25 : 0.8
      const v = st.views[d.id]
      if (v) {
        const nz = clamp(v.zoom * factor, 1 / 32, 32)
        const cx = el.clientWidth / 2, cy = el.clientHeight / 2
        st.setView(d.id, {
          zoom: nz,
          panX: cx - (cx - v.panX) * (nz / v.zoom),
          panY: cy - (cy - v.panY) * (nz / v.zoom),
        })
      }
    }
  }, [])

  useEffect(() => onViewCommand(handleViewCommand), [handleViewCommand])

  // 首次打开文档自动适配（needsFit 标志位，替代易被滚轮破坏的 zoom===0 哨兵）
  useEffect(() => {
    if (doc && view?.needsFit) {
      const el = areaRef.current
      if (!el) return
      const st = useEditor.getState()
      st.fitToViewport(doc.id, el.clientWidth - RULER, el.clientHeight - RULER)
      st.setView(doc.id, { needsFit: false })
    }
  }, [doc, view])

  // ---------- 坐标换算 ----------
  const toDoc = useCallback((clientX: number, clientY: number) => {
    const st = useEditor.getState()
    const d = st.docs.find(x => x.id === st.activeDocId)
    const v = d ? st.views[d.id] : undefined
    const rect = areaRef.current?.getBoundingClientRect()
    const sx = clientX - (rect?.left ?? 0)
    const sy = clientY - (rect?.top ?? 0)
    const zoom = v?.zoom || 1
    return { x: (sx - (v?.panX ?? 0)) / zoom, y: (sy - (v?.panY ?? 0)) / zoom, sx, sy }
  }, [])

  const buildCtx = useCallback((e: { clientX: number; clientY: number; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey?: boolean }): CanvasContext | null => {
    const st = useEditor.getState()
    const d = st.docs.find(x => x.id === st.activeDocId)
    if (!d || !bufRef.current) return null
    const { x, y, sx, sy } = toDoc(e.clientX, e.clientY)
    return {
      store: st, doc: d, docX: x, docY: y, screenX: sx, screenY: sy,
      shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey === true,
      composite: bufRef.current, movementX: 0, movementY: 0,
    }
  }, [toDoc])

  // ---------- 指针事件 ----------
  const onPointerDown = useCallback((e: React.PointerEvent) => {
    const st = useEditor.getState()
    const d = st.docs.find(x => x.id === st.activeDocId)
    if (!d) return
    try {
      ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
    } catch {
      // 合成事件 pointerId 无效时忽略
    }
    const cx = buildCtx(e)
    if (!cx) return

    // 文字编辑中：先提交
    if (st.textEditing) {
      st.commitTextEdit()
    }

    // 空格平移 / 中键平移
    if (st.spaceHeld || e.button === 1) {
      const v = st.views[d.id]
      spacePanRef.current = { x: cx.screenX, y: cx.screenY, panX: v?.panX ?? 0, panY: v?.panY ?? 0 }
      return
    }
    if (e.button === 2) return // 右键留给自定义菜单/取消

    // 参考线拖拽（画布内拾取）
    if (st.showGuides && !st.quickMask.active && !st.transform?.active) {
      const zoom = st.views[d.id]?.zoom ?? 1
      const tol = 5 / zoom
      const hit = d.guides.find(g => g.orientation === 'v'
        ? Math.abs(cx.docX - g.pos) <= tol
        : Math.abs(cx.docY - g.pos) <= tol)
      if (hit) {
        guideDragRef.current = { id: hit.id, orientation: hit.orientation }
        return
      }
    }

    // 自由变换优先
    if (st.transform?.active) {
      const hit = hitTransformHandle(st.transform, cx, st.views[d.id]?.zoom ?? 1)
      const startAngle = Math.atan2(cx.docY - (st.transform.pivotY + st.transform.ty), cx.docX - (st.transform.pivotX + st.transform.tx))
      xformDragRef.current = {
        mode: hit ? 'scale' : (inTransformBody(st.transform, cx) ? 'move' : 'rotate'),
        handle: hit ?? '',
        startDocX: cx.docX, startDocY: cx.docY,
        base: { ...st.transform },
        startAngle,
      }
      return
    }

    // 裁剪工具
    if (st.tool === 'crop') {
      const c = st.crop
      let mode: CropDrag['mode'] = 'new'
      let handle = ''
      if (c) {
        const hit = hitCropHandle(c, cx, st.views[d.id]?.zoom ?? 1)
        if (hit) { mode = 'resize'; handle = hit }
        else if (insideCrop(c, cx)) mode = 'move'
      }
      cropDragRef.current = {
        mode, handle, startDocX: cx.docX, startDocY: cx.docY,
        orig: c ? { ...c } : { x0: cx.docX, y0: cx.docY, x1: cx.docX, y1: cx.docY },
      }
      if (mode === 'new') st.setCrop({ x0: cx.docX, y0: cx.docY, x1: cx.docX, y1: cx.docY })
      return
    }

    // 点击式工具：多边形套索 / 钢笔（每次单击加锚点）
    if (st.tool === 'lasso-poly') {
      handlePolyLassoClick(cx)
      return
    }
    if (st.tool === 'pen') {
      handlePenClick(cx)
      return
    }

    const session = beginToolSession(st.tool, cx)
    sessionRef.current = session
  }, [buildCtx])

  // 双击提交点击式工具（闭合多边形/路径）
  const onDoubleClick = useCallback(() => {
    const st = useEditor.getState()
    const d = st.docs.find(x => x.id === st.activeDocId)
    if (!d) return
    if (polyLassoState.active) commitPolyLasso(st, d)
    else if (penState.active) commitPen(st, d)
  }, [])

  // 指针取消（窗口外释放）：清理会话，避免 sessionRef 卡住（整改任务书 4.2）
  const onPointerCancel = useCallback(() => {
    sessionRef.current = null
    xformDragRef.current = null
    cropDragRef.current = null
    guideDragRef.current = null
    rulerDragRef.current = null
    spacePanRef.current = null
    cancelPen()
    cancelPolyLasso()
    clearDragPreview()
  }, [])

  // 右键上下文菜单（工具相关高频操作，整改任务书 4.2）
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null)
  const onCanvasContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    const st = useEditor.getState()
    if (st.dialog) return
    setCtxMenu({ x: e.clientX, y: e.clientY })
  }, [])
  const closeCtxMenu = useCallback(() => setCtxMenu(null), [])

  // 拖放图片到画布 → 置入活动文档（无文档则新建），自动适配视图
  const onDropFiles = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    const files = Array.from(e.dataTransfer.files)
    const imageFile = files.find(f => f.type.startsWith('image/'))
    if (!imageFile) return
    const url = URL.createObjectURL(imageFile)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      const st = useEditor.getState()
      const name = imageFile.name.replace(/\.[^.]+$/, '')
      if (st.docs.length === 0) {
        st.addDocFromImage(name, img)
      } else {
        st.placeImageIntoActive(img, name)
      }
      const s2 = useEditor.getState()
      if (s2.activeDocId) s2.fitToViewport(s2.activeDocId, window.innerWidth - 500, window.innerHeight - 220)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      useEditor.getState().setStatusHint('拖放的文件无法解码为图像')
    }
    img.src = url
  }, [])

  // 变换控制点悬停光标（nwse-resize 等）
  const [hoverCursor, setHoverCursor] = useState<string | null>(null)

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const st = useEditor.getState()
    const d = st.docs.find(x => x.id === st.activeDocId)
    if (!d) return
    const cx = buildCtx(e)
    if (!cx) return
    // 变换控制点悬停光标
    if (st.transform?.active && !xformDragRef.current) {
      const handle = hitTransformHandle(st.transform, cx, st.views[d.id]?.zoom ?? 1)
      const cur = handle === null ? null : handleCursor(handle)
      setHoverCursor(prev => (cur === prev ? prev : cur))
    } else {
      setHoverCursor(prev => (prev === null ? prev : null))
    }
    // 光标状态
    const now = performance.now()
    if (now - lastCursorUpdate.current > 80) {
      lastCursorUpdate.current = now
      st.setCursorPos({ x: cx.docX, y: cx.docY })
    }
    mouseRef.current = { sx: cx.screenX, sy: cx.screenY, inside: true }

    // 参考线拖拽
    if (guideDragRef.current) {
      const g = guideDragRef.current
      const outside = g.orientation === 'v' ? cx.docX < 0 || cx.docX > d.width : cx.docY < 0 || cx.docY > d.height
      if (outside) st.removeGuide(g.id)
      else st.moveGuide(g.id, g.orientation === 'v' ? cx.docX : cx.docY)
      return
    }
    // 空格平移
    if (spacePanRef.current) {
      const sp = spacePanRef.current
      st.setView(d.id, { panX: sp.panX + (cx.screenX - sp.x), panY: sp.panY + (cx.screenY - sp.y) })
      return
    }
    // 变换拖拽
    if (st.transform?.active && xformDragRef.current) {
      applyXformDrag(st.transform, xformDragRef.current, cx, e.shiftKey, e.altKey, st.updateTransform)
      return
    }
    // 裁剪拖拽
    if (st.tool === 'crop' && cropDragRef.current) {
      applyCropDrag(cropDragRef.current, cx, e.shiftKey, st.setCrop)
      return
    }
    // 工具会话
    if (sessionRef.current) sessionRef.current.onMove(cx)
  }, [buildCtx])

  const onPointerUp = useCallback((e: React.PointerEvent) => {
    const st = useEditor.getState()
    const d = st.docs.find(x => x.id === st.activeDocId)
    spacePanRef.current = null
    guideDragRef.current = null
    if (!d) return
    const cx = buildCtx(e)
    if (!cx) return
    if (st.transform?.active && xformDragRef.current) {
      xformDragRef.current = null
      return
    }
    if (st.tool === 'crop' && cropDragRef.current) {
      cropDragRef.current = null
      return
    }
    if (sessionRef.current) {
      sessionRef.current.onUp(cx)
      sessionRef.current = null
    }
  }, [buildCtx])

  // 滚轮：原生非 passive 监听（React 19 onWheel 为 passive，Ctrl+滚轮会缩放整个网页）
  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    const onWheelNative = (e: WheelEvent): void => {
      const st = useEditor.getState()
      const d = st.docs.find(x => x.id === st.activeDocId)
      if (!d) return
      e.preventDefault()
      if (e.ctrlKey || e.metaKey) {
        zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.15 : 1 / 1.15)
      } else {
        const v = st.views[d.id]
        if (v) st.setView(d.id, { panX: v.panX - e.deltaX, panY: v.panY - e.deltaY })
      }
    }
    el.addEventListener('wheel', onWheelNative, { passive: false })
    return () => el.removeEventListener('wheel', onWheelNative)
  }, [zoomAt])

  // ---------- 标尺拖拽生成参考线 ----------
  const startRulerDrag = useCallback((orientation: 'h' | 'v', clientPos: number, clientX: number, clientY: number) => {
    const st = useEditor.getState()
    const d = st.docs.find(x => x.id === st.activeDocId)
    if (!d) return
    const { x, y } = toDoc(clientX, clientY)
    const pos = orientation === 'v' ? x : y
    const id = st.addGuide(orientation, pos)
    rulerDragRef.current = { id, orientation, deletePending: false }
  }, [toDoc])

  const moveRulerDrag = useCallback((orientation: 'h' | 'v', clientPos: number, clientX: number, clientY: number) => {
    const st = useEditor.getState()
    const d = st.docs.find(x => x.id === st.activeDocId)
    const drag = rulerDragRef.current
    if (!d || !drag) return
    const { x, y } = toDoc(clientX, clientY)
    const pos = orientation === 'v' ? x : y
    const outside = orientation === 'v' ? pos < 0 || pos > d.width : pos < 0 || pos > d.height
    drag.deletePending = outside
    if (!outside) st.moveGuide(drag.id, pos)
  }, [toDoc])

  const endRulerDrag = useCallback(() => {
    const st = useEditor.getState()
    const drag = rulerDragRef.current
    rulerDragRef.current = null
    if (drag && drag.deletePending) st.removeGuide(drag.id)
    else if (drag) st.commit('新参考线')
  }, [])

  // ---------- 渲染循环 ----------
  // 页面隐藏时停帧（整改任务书 5.1）
  useEffect(() => {
    const onVis = (): void => { hiddenRef.current = document.hidden }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])
  useEffect(() => {
    if (!bufRef.current) bufRef.current = document.createElement('canvas')
    let raf = 0
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop)
      if (hiddenRef.current) return // 页面隐藏：只保留空轮询，不做任何绘制
      const st = useEditor.getState()
      const d = st.docs.find(x => x.id === st.activeDocId)
      const main = mainRef.current
      const overlay = overlayRef.current
      const el = areaRef.current
      if (!main || !overlay || !el) return
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const vw = el.clientWidth, vh = el.clientHeight
      if (main.width !== Math.floor(vw * dpr) || main.height !== Math.floor(vh * dpr)) {
        main.width = Math.floor(vw * dpr)
        main.height = Math.floor(vh * dpr)
        overlay.width = main.width
        overlay.height = main.height
      }
      const v = d ? (st.views[d.id] ?? { zoom: 1, panX: 0, panY: 0 }) : { zoom: 1, panX: 0, panY: 0 }
      const fpVersion = st.filterPreview ? 1 : 0
      const trActive = st.transform?.active ? 1 : 0

      // 主画布：脏检查
      const tick = { version: d?.version ?? -1, docId: d?.id ?? '', zoom: v.zoom, panX: v.panX, panY: v.panY, fp: fpVersion, tr: trActive }
      const lt = lastTick.current
      const dirty = tick.version !== lt.version || tick.docId !== lt.docId || tick.zoom !== lt.zoom
        || Math.abs(tick.panX - lt.panX) > 0.5 || Math.abs(tick.panY - lt.panY) > 0.5
        || tick.fp !== lt.fp || tick.tr !== lt.tr || !d
      if (dirty) {
        lastTick.current = tick
        const ctx = main.getContext('2d')
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          ctx.fillStyle = '#383838'
          ctx.fillRect(0, 0, vw, vh)
          if (d && bufRef.current) {
            // 合成
            if (bufRef.current.width !== d.width || bufRef.current.height !== d.height) {
              bufRef.current.width = d.width
              bufRef.current.height = d.height
            }
            compositeDoc(d, bufRef.current, {
              transform: st.transform,
              transformFloat: st.transformFloat,
              filterPreview: st.filterPreview,
              skipTextLayerId: st.textEditing?.layerId ?? null,
            })
            // 文档区域 + 透明棋盘（createPattern 一次性平铺，替代逐格 fillRect）
            const dx = v.panX, dy = v.panY
            const dw = d.width * v.zoom, dh = d.height * v.zoom
            ctx.save()
            ctx.beginPath()
            ctx.rect(dx, dy, dw, dh)
            ctx.clip()
            ctx.fillStyle = '#a0a0a0'
            ctx.fillRect(dx, dy, dw, dh)
            if (!checkerPatternRef.current) {
              const pc = document.createElement('canvas')
              pc.width = 16
              pc.height = 16
              const pctx = pc.getContext('2d')
              if (pctx) {
                pctx.fillStyle = '#c8c8c8'
                pctx.fillRect(0, 0, 16, 16)
                pctx.fillStyle = '#a8a8a8'
                pctx.fillRect(0, 0, 8, 8)
                pctx.fillRect(8, 8, 8, 8)
              }
              checkerPatternRef.current = ctx.createPattern(pc, 'repeat')
            }
            if (checkerPatternRef.current) {
              ctx.save()
              ctx.translate(dx, dy)
              ctx.fillStyle = checkerPatternRef.current
              ctx.fillRect(0, 0, dw, dh)
              ctx.restore()
            }
            ctx.imageSmoothingEnabled = v.zoom <= 1
            ctx.imageSmoothingQuality = 'high'
            ctx.drawImage(bufRef.current, dx, dy, dw, dh)
            ctx.restore()
            // 文档边框
            ctx.strokeStyle = 'rgba(255,255,255,0.18)'
            ctx.lineWidth = 1
            ctx.strokeRect(dx - 0.5, dy - 0.5, dw + 1, dh + 1)
          }
        }
      }

      // 覆盖层：每帧
      const octx = overlay.getContext('2d')
      if (octx) {
        octx.setTransform(dpr, 0, 0, dpr, 0, 0)
        octx.clearRect(0, 0, vw, vh)
        if (d) {
          drawQuickMask(octx, st.quickMask, d, v)
          drawGuides(octx, d, v, st.showGuides, guideDragRef.current ?? rulerDragRef.current)
          if (d.showGrid) drawGrid(octx, d, v)
          drawAnts(octx, d, v, t)
          drawDragPreview(octx, v)
          if (st.rulerMeasure) drawRulerMeasure(octx, st.rulerMeasure, v)
          if (st.crop) drawCropOverlay(octx, st.crop, v)
          if (st.transform?.active) drawXformOverlay(octx, st.transform, v)
          drawPathOverlay(octx, d, v)
          drawBrushCursor(octx, mouseRef.current, st, v)
        }
      }

      // 标尺
      if (st.showRulers) drawRulers(rulerTopRef.current, rulerLeftRef.current, d ?? null, v, vw, vh, dpr, mouseRef.current)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])

  // 光标样式
  const cursor = spaceHeld ? 'grabbing'
    : tool === 'hand' ? 'grab'
    : tool === 'zoom' ? 'zoom-in'
    : tool === 'text' ? 'text'
    : tool === 'move' ? 'move'
    : (PAINT_OR_SHAPE_TOOLS as readonly string[]).includes(tool) ? 'none'
    : 'crosshair'

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-[#1e1e1e]">
      {/* 文档标签（横向滚动 + 过多时下拉列表） */}
      <div className="h-8 shrink-0 flex items-end bg-[#1b1b1b] border-b border-neutral-800 px-1 gap-px" data-testid="doc-tabs">
        <div className="flex-1 min-w-0 flex items-end overflow-x-auto ps-scrollbar" style={{ scrollbarWidth: 'thin' }}>
          <Tabs />
        </div>
        {docsCount > 5 && <TabDropdown />}
        <button
          type="button"
          className="ml-1 mb-1 h-6 w-6 flex items-center justify-center rounded text-neutral-400 hover:bg-neutral-700 hover:text-neutral-100"
          title="新建文档"
          onClick={() => openDialog('new-doc')}
          aria-label="新建文档"
        >
          <Plus size={14} />
        </button>
        {docsCount > 1 && <span className="ml-auto mb-1 mr-2 text-[11px] text-neutral-400 shrink-0">{docsCount} 个文档</span>}
      </div>

      {/* 标尺 + 画布 */}
      <div className="flex-1 flex min-h-0">
        {showRulers && (
          <canvas
            ref={rulerLeftRef}
            className="w-[18px] shrink-0 bg-[#1b1b1b] border-r border-neutral-800 cursor-row-resize"
            style={{ height: '100%' }}
            aria-hidden
            onPointerDown={e => startRulerDrag('h', e.clientY, e.clientX, e.clientY)}
            onPointerMove={e => moveRulerDrag('h', e.clientY, e.clientX, e.clientY)}
            onPointerUp={endRulerDrag}
          />
        )}
        <div
          ref={areaRef}
          className="relative flex-1 overflow-hidden"
          style={{ cursor: hoverCursor ?? cursor }}
          data-testid="canvas-area"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onDoubleClick={onDoubleClick}
          onPointerLeave={() => { mouseRef.current.inside = false; setHoverCursor(null); useEditor.getState().setCursorPos(null) }}
          onContextMenu={onCanvasContextMenu}
          onDragOver={e => e.preventDefault()}
          onDrop={onDropFiles}
        >
          {showRulers && (
            <canvas
              ref={rulerTopRef}
              className="absolute top-0 left-0 right-0 h-[18px] bg-[#1b1b1b] border-b border-neutral-800 z-10 cursor-col-resize"
              aria-hidden
              onPointerDown={e => startRulerDrag('v', e.clientX, e.clientX, e.clientY)}
              onPointerMove={e => moveRulerDrag('v', e.clientX, e.clientX, e.clientY)}
              onPointerUp={endRulerDrag}
            />
          )}
          <canvas ref={mainRef} className="absolute inset-0 w-full h-full" data-canvas-main />
          <canvas ref={overlayRef} className="absolute inset-0 w-full h-full" style={{ pointerEvents: 'none' }} />
          {/* 文字编辑覆盖层 */}
          {textEditing && doc && view && <TextEditorOverlay />}
          {/* 无文档占位（可点击，整改任务书 4.2） */}
          {!doc && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-neutral-400 text-sm">
              <span>未打开文档</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="px-3 py-1.5 rounded bg-neutral-700 hover:bg-neutral-600 text-[12px]"
                  onClick={() => openDialog('new-doc')}
                >新建文档…</button>
                <button
                  type="button"
                  className="px-3 py-1.5 rounded bg-neutral-700 hover:bg-neutral-600 text-[12px]"
                  onClick={() => openDialog('open-file')}
                >打开文件…</button>
              </div>
            </div>
          )}
          {/* 右键上下文菜单 */}
          {ctxMenu && <CanvasContextMenu x={ctxMenu.x} y={ctxMenu.y} onClose={closeCtxMenu} />}
          {screenMode === 'full' && (
            <div className="absolute top-1 right-2 z-20 text-[10px] text-neutral-500">F 退出全屏模式</div>
          )}
        </div>
      </div>
      {/* 裁剪提示条 */}
      {crop && tool === 'crop' && (
        <div className="h-7 shrink-0 flex items-center gap-3 px-3 bg-[#2b2b2b] border-t border-neutral-800 text-[11px] text-neutral-300">
          <span>拖拽调整裁剪框 · Enter 提交 · Esc 取消</span>
          <button type="button" className="px-2 py-0.5 rounded bg-neutral-700 hover:bg-neutral-600" onClick={() => useEditor.getState().applyCrop()}>✓ 提交裁剪</button>
          <button type="button" className="px-2 py-0.5 rounded bg-neutral-700 hover:bg-neutral-600" onClick={() => useEditor.getState().setCrop(null)}>× 取消</button>
        </div>
      )}
      {transform?.active && (
        <div className="h-7 shrink-0 flex items-center gap-3 px-3 bg-[#2b2b2b] border-t border-neutral-800 text-[11px] text-neutral-300">
          <span>自由变换：拖拽控制点缩放 · 边外拖拽旋转 · Shift 等比 · Alt 中心缩放</span>
          <button type="button" className="px-2 py-0.5 rounded bg-neutral-700 hover:bg-neutral-600" onClick={() => useEditor.getState().commitTransform()}>✓ 提交 (Enter)</button>
          <button type="button" className="px-2 py-0.5 rounded bg-neutral-700 hover:bg-neutral-600" onClick={() => useEditor.getState().cancelTransform()}>× 取消 (Esc)</button>
        </div>
      )}
    </div>
  )
}

/** 文档过多时的下拉列表 */
function TabDropdown() {
  const docs = useEditor(s => s.docs)
  const activeId = useEditor(s => s.activeDocId)
  const setActiveDoc = useEditor(s => s.setActiveDoc)
  return (
    <select
      className="mb-1 mr-1 h-6 bg-neutral-800 border border-neutral-700 text-[11px] text-neutral-200 rounded px-1"
      value={activeId ?? ''}
      onChange={e => setActiveDoc(e.target.value)}
      aria-label="文档列表"
    >
      {docs.map(d => (
        <option key={d.id} value={d.id}>{d.dirty ? '* ' : ''}{d.name}</option>
      ))}
    </select>
  )
}

/** 画布右键上下文菜单（工具相关高频操作） */
function CanvasContextMenu({ x, y, onClose }: { x: number; y: number; onClose: () => void }) {
  // 菜单项的**显示状态**必须走订阅（否则打开期间状态变化不更新）；
  // 动作执行时再用 getState() 取最新值。
  const hasSel = useEditor(s => !!s.docs.find(d => d.id === s.activeDocId)?.selection)
  const transformActive = useEditor(s => !!s.transform?.active)
  const cropActive = useEditor(s => !!s.crop)
  const st = useEditor.getState()
  useEffect(() => {
    const close = (): void => onClose()
    window.addEventListener('pointerdown', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('blur', close)
    }
  }, [onClose])
  const run = (fn: () => void): void => {
    fn()
    onClose()
  }
  const items: Array<{ label: string; action: () => void; disabled?: boolean }> = [
    { label: '取消选择 (Ctrl+D)', action: () => run(() => st.deselect()), disabled: !hasSel },
    { label: transformActive ? '取消变换 (Esc)' : '自由变换 (Ctrl+T)', action: () => run(() => useEditor.getState().transform?.active ? useEditor.getState().cancelTransform() : useEditor.getState().beginTransform()) },
    { label: cropActive ? '取消裁剪 (Esc)' : '裁剪工具 (C)', action: () => run(() => useEditor.getState().crop ? useEditor.getState().setCrop(null) : useEditor.getState().setTool('crop')) },
    { label: '填充… (Shift+F5)', action: () => run(() => st.openDialog('fill')) },
    { label: '描边…', action: () => run(() => st.openDialog('stroke')), disabled: !hasSel },
    // 「取消裁剪」与上方裁剪项重复，去掉冗余项（原先会出现两条语义相同的菜单项）
  ]
  return (
    <div
      className="fixed z-50 min-w-[170px] bg-[#2b2b2b] border border-neutral-700 rounded shadow-lg py-1 text-[12px] text-neutral-200"
      style={{ left: x, top: y }}
      role="menu"
      onContextMenu={e => e.preventDefault()}
    >
      {items.filter(i => !i.disabled).map(i => (
        <button
          key={i.label}
          type="button"
          className={cn('w-full text-left px-3 py-1.5 hover:bg-neutral-700', i.disabled && 'text-neutral-600 pointer-events-none')}
          onClick={i.action}
          role="menuitem"
        >
          {i.label}
        </button>
      ))}
      <div className="border-t border-neutral-700 my-1" />
      <button type="button" className="w-full text-left px-3 py-1.5 hover:bg-neutral-700 text-neutral-300" onClick={() => run(() => st.runCommand('toggle-lock'))}>锁定/解锁图层</button>
      <button type="button" className="w-full text-left px-3 py-1.5 hover:bg-neutral-700 text-neutral-300" onClick={() => run(() => st.runCommand('toggle-clip'))}>剪贴蒙版</button>
    </div>
  )
}

/** 文档标签（关闭按钮常显 + 双击重命名 + dirty 圆点，整改任务书 4.2） */
function Tabs() {
  const docs = useEditor(s => s.docs)
  const activeId = useEditor(s => s.activeDocId)
  const setActiveDoc = useEditor(s => s.setActiveDoc)
  const closeDoc = useEditor(s => s.closeDoc)
  const renameDoc = useEditor(s => s.renameDoc)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  return (
    <>
      {docs.map(d => (
        <div
          key={d.id}
          className={cn(
            'group h-7 px-3 flex items-center gap-2 rounded-t text-[12px] cursor-pointer border-t border-x max-w-[180px] shrink-0',
            d.id === activeId
              ? 'bg-[#1e1e1e] border-neutral-700 text-neutral-100'
              : 'bg-[#242424] border-transparent text-neutral-400 hover:text-neutral-200',
          )}
          onClick={() => setActiveDoc(d.id)}
          onDoubleClick={(e) => { e.stopPropagation(); setRenameValue(d.name); setRenamingId(d.id) }}
          data-testid={`doc-tab-${d.name}`}
        >
          {d.dirty && <span className="size-1.5 rounded-full bg-amber-400 shrink-0" aria-label="未保存" title="未保存修改" />}
          {renamingId === d.id ? (
            <input
              autoFocus
              className="w-24 bg-neutral-800 text-[12px] px-1 rounded border border-neutral-600 outline-none"
              value={renameValue}
              onChange={e => setRenameValue(e.target.value)}
              onBlur={() => { renameDoc(d.id, renameValue || d.name); setRenamingId(null) }}
              onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
              onClick={e => e.stopPropagation()}
            />
          ) : (
            <span className="truncate">{d.name}</span>
          )}
          <button
            type="button"
            className="text-neutral-400 hover:text-neutral-100 shrink-0"
            onClick={(e) => { e.stopPropagation(); closeDoc(d.id) }}
            aria-label={`关闭 ${d.name}`}
          >
            <X size={12} />
          </button>
        </div>
      ))}
    </>
  )
}

/** 文字编辑覆盖层 */
function TextEditorOverlay() {
  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId) ?? null)
  const view = useEditor(s => (s.activeDocId ? s.views[s.activeDocId] : undefined))
  const layerId = useEditor(s => s.textEditing?.layerId ?? null)
  // 组内递归：曾用 doc.layers.find 只查顶层，图层组内的文字层无法进入编辑覆盖层
  const layer = doc ? getLayer(doc, layerId) : null
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    ref.current?.focus()
  }, [layerId])
  if (!doc || !view || !layer || layer.kind !== 'text') return null
  return (
    <textarea
      ref={ref}
      className="absolute z-30 bg-transparent outline-none resize-none border border-dashed border-sky-400/60 min-w-[120px]"
      style={{
        left: view.panX + layer.x * view.zoom,
        top: view.panY + layer.y * view.zoom,
        fontSize: layer.fontSize * view.zoom,
        lineHeight: 1.2,
        fontFamily: layer.fontFamily,
        fontWeight: layer.bold ? 700 : 400,
        fontStyle: layer.italic ? 'italic' : 'normal',
        color: layer.color,
        width: layer.paragraph ? Math.max(20, layer.boxW * view.zoom) : Math.max(160, 300 * view.zoom),
        height: Math.max(layer.fontSize * view.zoom * 1.6, 40),
        whiteSpace: layer.paragraph ? 'pre-wrap' : 'pre',
        textAlign: layer.align,
      }}
      value={layer.text}
      onChange={e => useEditor.getState().updateTextEdit(layer.id, { text: e.target.value })}
      onKeyDown={e => {
        if (e.key === 'Escape') {
          e.preventDefault()
          useEditor.getState().commitTextEdit()
        } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          useEditor.getState().commitTextEdit()
        }
        e.stopPropagation()
      }}
      onPointerDown={e => e.stopPropagation()}
      data-testid="text-editor"
    />
  )
}

// ---------- 绘制辅助 ----------
function docToScreen(v: { zoom: number; panX: number; panY: number }, x: number, y: number): [number, number] {
  return [x * v.zoom + v.panX, y * v.zoom + v.panY]
}

function applyM(t: TransformState, x: number, y: number): [number, number] {
  const dx = x - t.pivotX, dy = y - t.pivotY
  const c = Math.cos(t.rot), s = Math.sin(t.rot)
  let rx = dx * t.sx, ry = dy * t.sy
  if (t.mode === 'skew') {
    const nx = rx + t.skewX * ry
    const ny = ry + t.skewY * rx
    rx = nx; ry = ny
  }
  return [rx * c - ry * s + t.pivotX + t.tx, rx * s + ry * c + t.pivotY + t.ty]
}

function invM(t: TransformState, x: number, y: number): [number, number] {
  const dx = x - t.pivotX - t.tx, dy = y - t.pivotY - t.ty
  const c = Math.cos(-t.rot), s = Math.sin(-t.rot)
  let rx = dx * c - dy * s
  let ry = dx * s + dy * c
  if (t.mode === 'skew') {
    const det = 1 - t.skewX * t.skewY || 1e-6
    const nx = (rx - t.skewX * ry) / det
    const ny = (ry - t.skewY * rx) / det
    rx = nx; ry = ny
  }
  return [rx / (t.sx || 1e-6) + t.pivotX, ry / (t.sy || 1e-6) + t.pivotY]
}

type HandleName = 'nw' | 'ne' | 'se' | 'sw' | 'n' | 'e' | 's' | 'w'
const CORNER_NAMES: Array<'nw' | 'ne' | 'se' | 'sw'> = ['nw', 'ne', 'se', 'sw']
function isCornerName(n: string): n is 'nw' | 'ne' | 'se' | 'sw' {
  return n === 'nw' || n === 'ne' || n === 'se' || n === 'sw'
}

function transformCorner(t: TransformState, which: HandleName): [number, number] {
  const bx = which.includes('w') ? t.rx : t.rx + t.rw
  const by = which.includes('n') ? t.ry : t.ry + t.rh
  if ((t.mode === 'distort' || t.mode === 'perspective') && t.corners && isCornerName(which)) {
    const c = t.corners[which]
    return [bx + c.x + t.tx, by + c.y + t.ty]
  }
  return applyM(t, bx, by)
}

function hitTransformHandle(t: TransformState, cx: CanvasContext, zoom: number): string | null {
  const names: HandleName[] = ['nw', 'ne', 'se', 'sw', 'n', 'e', 's', 'w']
  const tol = 9 / zoom
  for (const which of names) {
    if ((t.mode === 'distort' || t.mode === 'perspective') && !isCornerName(which)) continue
    const [hx, hy] = transformCorner(t, which)
    if (Math.abs(cx.docX - hx) <= tol && Math.abs(cx.docY - hy) <= tol) return which
  }
  return null
}

function inTransformBody(t: TransformState, cx: CanvasContext): boolean {
  if (t.mode === 'distort' || t.mode === 'perspective') {
    const quad = [transformCorner(t, 'nw'), transformCorner(t, 'ne'), transformCorner(t, 'se'), transformCorner(t, 'sw')]
    return pointInPoly(cx.docX, cx.docY, quad.map(([x, y]) => ({ x, y })))
  }
  const [lx, ly] = invM(t, cx.docX, cx.docY)
  return lx >= t.rx && lx <= t.rx + t.rw && ly >= t.ry && ly <= t.ry + t.rh
}

function applyXformDrag(
  t: TransformState, drag: XformDrag, cx: CanvasContext,
  shift: boolean, alt: boolean,
  update: (t: Partial<TransformState>) => void,
): void {
  const dx = cx.docX - drag.startDocX
  const dy = cx.docY - drag.startDocY
  if (drag.mode === 'move') {
    update({ tx: drag.base.tx + dx, ty: drag.base.ty + dy })
    return
  }
  // 扭曲/透视：四角拖拽
  if ((t.mode === 'distort' || t.mode === 'perspective')) {
    if (drag.mode === 'scale' && ['nw', 'ne', 'se', 'sw'].includes(drag.handle) && t.corners) {
      const which = drag.handle as 'nw' | 'ne' | 'se' | 'sw'
      const baseC = drag.base.corners?.[which] ?? { x: 0, y: 0 }
      update({ corners: { ...t.corners, [which]: { x: baseC.x + dx, y: baseC.y + dy } } })
    }
    return
  }
  // 斜切：角点拖拽 → skewX/skewY
  if (t.mode === 'skew' && drag.mode === 'scale') {
    const b = drag.base
    let skewX = b.skewX + dx / Math.max(8, b.rh)
    let skewY = b.skewY + dy / Math.max(8, b.rw)
    if (shift) {
      // 吸附到 5% 步进
      skewX = Math.round(skewX * 20) / 20
      skewY = Math.round(skewY * 20) / 20
    }
    update({ skewX, skewY })
    return
  }
  if (drag.mode === 'rotate') {
    const a = Math.atan2(cx.docY - (t.pivotY + t.ty), cx.docX - (t.pivotX + t.tx))
    let rot = drag.base.rot + (a - drag.startAngle)
    if (shift) rot = Math.round(rot / (Math.PI / 12)) * (Math.PI / 12)
    update({ rot })
    return
  }
  // scale
  const b = drag.base
  const [lx, ly] = invM(b, cx.docX, cx.docY)
  const handle = drag.handle
  let nsx = b.sx, nsy = b.sy
  const region = { x0: b.rx, y0: b.ry, x1: b.rx + b.rw, y1: b.ry + b.rh }
  let fixX = region.x0, fixY = region.y0
  if (handle.includes('e')) { fixX = region.x0 } else if (handle.includes('w')) { fixX = region.x1 } else { fixX = (region.x0 + region.x1) / 2 }
  if (handle.includes('s')) { fixY = region.y0 } else if (handle.includes('n')) { fixY = region.y1 } else { fixY = (region.y0 + region.y1) / 2 }
  if (alt) { fixX = b.pivotX; fixY = b.pivotY }
  const baseX = handle.includes('e') ? region.x1 : handle.includes('w') ? region.x0 : b.pivotX
  const baseY = handle.includes('s') ? region.y1 : handle.includes('n') ? region.y0 : b.pivotY
  let sx = (lx - fixX) / (baseX - fixX || 1e-6)
  let sy = (ly - fixY) / (baseY - fixY || 1e-6)
  const isCorner = handle.length === 2
  if (isCorner && shift) {
    const u = Math.abs(sx) >= Math.abs(sy) ? sx : sy
    sx = Math.sign(sx) * Math.abs(u)
    sy = Math.sign(sy) * Math.abs(u)
  }
  if (handle.includes('e') || handle.includes('w') || isCorner) nsx = b.sx * sx
  if (handle.includes('n') || handle.includes('s') || isCorner) nsy = b.sy * sy
  // 防翻转过零
  if (Math.abs(nsx) < 0.02) nsx = 0.02 * Math.sign(nsx || 1)
  if (Math.abs(nsy) < 0.02) nsy = 0.02 * Math.sign(nsy || 1)
  // 固定点约束（非 Alt 时固定对角）
  let ntx = b.tx, nty = b.ty
  if (!alt) {
    const [fx, fy] = applyM(b, fixX, fixY)
    const c = Math.cos(t.rot), s = Math.sin(t.rot)
    const qx = (fixX - t.pivotX) * nsx, qy = (fixY - t.pivotY) * nsy
    const rx = qx * c - qy * s, ry = qx * s + qy * c
    ntx = fx - (rx + t.pivotX)
    nty = fy - (ry + t.pivotY)
  }
  update({ sx: nsx, sy: nsy, tx: ntx, ty: nty })
}

function hitCropHandle(c: { x0: number; y0: number; x1: number; y1: number }, cx: CanvasContext, zoom: number): string | null {
  const x0 = Math.min(c.x0, c.x1), x1 = Math.max(c.x0, c.x1)
  const y0 = Math.min(c.y0, c.y1), y1 = Math.max(c.y0, c.y1)
  const corners: Array<[number, number, string]> = [
    [x0, y0, 'nw'], [x1, y0, 'ne'], [x1, y1, 'se'], [x0, y1, 'sw'],
    [(x0 + x1) / 2, y0, 'n'], [x1, (y0 + y1) / 2, 'e'], [(x0 + x1) / 2, y1, 's'], [x0, (y0 + y1) / 2, 'w'],
  ]
  const tol = 9 / zoom
  for (const [hx, hy, name] of corners) {
    if (Math.abs(cx.docX - hx) <= tol && Math.abs(cx.docY - hy) <= tol) return name
  }
  return null
}

function insideCrop(c: { x0: number; y0: number; x1: number; y1: number }, cx: CanvasContext): boolean {
  const x0 = Math.min(c.x0, c.x1), x1 = Math.max(c.x0, c.x1)
  const y0 = Math.min(c.y0, c.y1), y1 = Math.max(c.y0, c.y1)
  return cx.docX > x0 && cx.docX < x1 && cx.docY > y0 && cx.docY < y1
}

function applyCropDrag(
  drag: CropDrag, cx: CanvasContext, _shift: boolean,
  setCrop: (c: { x0: number; y0: number; x1: number; y1: number } | null) => void,
): void {
  const dx = cx.docX - drag.startDocX
  const dy = cx.docY - drag.startDocY
  const o = drag.orig
  if (drag.mode === 'new') {
    setCrop({ x0: drag.startDocX, y0: drag.startDocY, x1: cx.docX, y1: cx.docY })
  } else if (drag.mode === 'move') {
    setCrop({ x0: o.x0 + dx, y0: o.y0 + dy, x1: o.x1 + dx, y1: o.y1 + dy })
  } else {
    let { x0, y0, x1, y1 } = o
    if (drag.handle.includes('w')) x0 = o.x0 + dx
    if (drag.handle.includes('e')) x1 = o.x1 + dx
    if (drag.handle.includes('n')) y0 = o.y0 + dy
    if (drag.handle.includes('s')) y1 = o.y1 + dy
    setCrop({ x0, y0, x1, y1 })
  }
}


/** 快速蒙版红膜覆盖 */
const qmTint = { canvas: null as HTMLCanvasElement | null }
function drawQuickMask(octx: CanvasRenderingContext2D, qm: { active: boolean; canvas: HTMLCanvasElement | null }, d: Doc, v: ViewState): void {
  if (!qm.active || !qm.canvas) return
  const [dx, dy] = [v.panX, v.panY]
  const dw = d.width * v.zoom, dh = d.height * v.zoom
  if (!qmTint.canvas) qmTint.canvas = document.createElement('canvas')
  const tint = qmTint.canvas
  if (tint.width !== d.width || tint.height !== d.height) {
    tint.width = d.width
    tint.height = d.height
  }
  const tctx = tint.getContext('2d')
  if (!tctx) return
  tctx.save()
  tctx.globalCompositeOperation = 'source-over'
  tctx.clearRect(0, 0, tint.width, tint.height)
  tctx.fillStyle = 'rgba(255,0,0,1)'
  tctx.fillRect(0, 0, tint.width, tint.height)
  tctx.globalCompositeOperation = 'destination-in'
  tctx.drawImage(qm.canvas, 0, 0)
  tctx.restore()
  octx.save()
  octx.globalAlpha = 0.5
  octx.imageSmoothingEnabled = v.zoom <= 1
  octx.drawImage(tint, dx, dy, dw, dh)
  octx.restore()
}

/** 网格（视图▸显示▸网格） */
function drawGrid(ctx: CanvasRenderingContext2D, d: Doc, v: ViewState): void {
  const step = 64
  ctx.save()
  ctx.strokeStyle = 'rgba(128,128,128,0.35)'
  ctx.lineWidth = 1
  const [sx0, sy0] = docToScreen(v, 0, 0)
  const [sx1, sy1] = docToScreen(v, d.width, d.height)
  for (let x = 0; x <= d.width; x += step) {
    const [sx] = docToScreen(v, x, 0)
    ctx.beginPath()
    ctx.moveTo(sx + 0.5, Math.max(0, sy0))
    ctx.lineTo(sx + 0.5, Math.min(sy1, ctx.canvas.height))
    ctx.stroke()
  }
  for (let y = 0; y <= d.height; y += step) {
    const [, sy] = docToScreen(v, 0, y)
    ctx.beginPath()
    ctx.moveTo(Math.max(0, sx0), sy + 0.5)
    ctx.lineTo(Math.min(sx1, ctx.canvas.width), sy + 0.5)
    ctx.stroke()
  }
  ctx.restore()
}

/** 标尺工具测量线：距离/角度标注 */
function drawRulerMeasure(ctx: CanvasRenderingContext2D, m: { x0: number; y0: number; x1: number; y1: number }, v: ViewState): void {
  const [x0, y0] = docToScreen(v, m.x0, m.y0)
  const [x1, y1] = docToScreen(v, m.x1, m.y1)
  ctx.save()
  ctx.strokeStyle = '#00e5ff'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(x0, y0)
  ctx.lineTo(x1, y1)
  ctx.stroke()
  for (const [px, py] of [[x0, y0], [x1, y1]]) {
    ctx.fillStyle = '#00e5ff'
    ctx.beginPath()
    ctx.arc(px, py, 3, 0, Math.PI * 2)
    ctx.fill()
  }
  const dx = m.x1 - m.x0, dy = m.y1 - m.y0
  const len = Math.hypot(dx, dy)
  const ang = Math.atan2(dy, dx) * 180 / Math.PI
  ctx.fillStyle = '#ffffff'
  ctx.font = '11px sans-serif'
  ctx.fillText(`W ${Math.abs(Math.round(dx))}  H ${Math.abs(Math.round(dy))}  L ${len.toFixed(1)}  A ${ang.toFixed(1)}°`, x1 + 8, y1 - 8)
  ctx.restore()
}

/** 路径叠加：绘制文档中的路径轮廓与锚点（钢笔/多边形套索进行中也可视化） */
function drawPathOverlay(ctx: CanvasRenderingContext2D, d: Doc, v: ViewState): void {
  ctx.save()
  const activePath = d.paths.find(p => p.id === d.activePathId)
  if (activePath) {
    ctx.strokeStyle = 'rgba(0,183,200,0.9)'
    ctx.lineWidth = 1
    for (const ct of activePath.contours) {
      if (ct.pts.length < 2) continue
      ctx.beginPath()
      const [sx0, sy0] = docToScreen(v, ct.pts[0].x, ct.pts[0].y)
      ctx.moveTo(sx0, sy0)
      for (let i = 1; i < ct.pts.length; i++) {
        const [sx, sy] = docToScreen(v, ct.pts[i].x, ct.pts[i].y)
        ctx.lineTo(sx, sy)
      }
      if (ct.closed) ctx.closePath()
      ctx.stroke()
      for (const p of ct.pts) {
        const [sx, sy] = docToScreen(v, p.x, p.y)
        ctx.fillStyle = '#ffffff'
        ctx.strokeStyle = '#000000'
        ctx.beginPath()
        ctx.rect(sx - 2.5, sy - 2.5, 5, 5)
        ctx.fill()
        ctx.stroke()
      }
    }
  }
  // 进行中的多边形套索/钢笔轮廓
  const pending = polyLassoState.active?.pts ?? penState.active?.pts ?? null
  if (pending && pending.length >= 1) {
    ctx.strokeStyle = penState.active ? 'rgba(0,183,200,0.9)' : '#ffffff'
    ctx.setLineDash([4, 3])
    ctx.beginPath()
    const [sx0, sy0] = docToScreen(v, pending[0].x, pending[0].y)
    ctx.moveTo(sx0, sy0)
    for (let i = 1; i < pending.length; i++) {
      const [sx, sy] = docToScreen(v, pending[i].x, pending[i].y)
      ctx.lineTo(sx, sy)
    }
    ctx.stroke()
    ctx.setLineDash([])
    for (const p of pending) {
      const [sx, sy] = docToScreen(v, p.x, p.y)
      ctx.fillStyle = '#ffffff'
      ctx.strokeStyle = '#000000'
      ctx.beginPath()
      ctx.rect(sx - 2.5, sy - 2.5, 5, 5)
      ctx.fill()
      ctx.stroke()
    }
  }
  ctx.restore()
}

/** 参考线（青色实线） */
function drawGuides(octx: CanvasRenderingContext2D, d: Doc, v: ViewState, show: boolean, dragging: { id: string; orientation: 'h' | 'v' } | null): void {
  if (!show) return
  octx.save()
  octx.strokeStyle = 'rgba(0,183,200,0.85)'
  octx.lineWidth = 1
  for (const g of d.guides) {
    octx.beginPath()
    if (g.orientation === 'v') {
      const [sx] = docToScreen(v, g.pos, 0)
      octx.moveTo(sx + 0.5, 0)
      octx.lineTo(sx + 0.5, octx.canvas.height)
    } else {
      const [, sy] = docToScreen(v, 0, g.pos)
      octx.moveTo(0, sy + 0.5)
      octx.lineTo(octx.canvas.width, sy + 0.5)
    }
    octx.stroke()
  }
  octx.restore()
}

function drawAnts(ctx: CanvasRenderingContext2D, d: NonNullable<ReturnType<typeof useEditor.getState>['docs'][number]>, v: { zoom: number; panX: number; panY: number }, t: number): void {
  if (!d.selection || d.selection.contours.length === 0) return
  const dash = 4
  const offset = ((t / 60) % (dash * 2)) * -1
  ctx.save()
  for (const pass of [0, 1]) {
    ctx.beginPath()
    for (const ct of d.selection.contours) {
      if (ct.pts.length < 2) continue
      const [sx0, sy0] = docToScreen(v, ct.pts[0].x, ct.pts[0].y)
      ctx.moveTo(sx0, sy0)
      for (let i = 1; i < ct.pts.length; i++) {
        const [sx, sy] = docToScreen(v, ct.pts[i].x, ct.pts[i].y)
        ctx.lineTo(sx, sy)
      }
      ctx.closePath()
    }
    if (pass === 0) {
      ctx.strokeStyle = 'rgba(0,0,0,0.9)'
      ctx.lineWidth = 1
      ctx.setLineDash([])
    } else {
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 1
      ctx.setLineDash([dash, dash])
      ctx.lineDashOffset = offset
    }
    ctx.stroke()
  }
  ctx.restore()
}

function drawDragPreview(ctx: CanvasRenderingContext2D, v: { zoom: number; panX: number; panY: number }): void {
  if (!dragPreview.active) return
  if (dragPreview.type === 'poly' || dragPreview.type === 'pen') return // 由 drawPathOverlay 绘制
  ctx.save()
  ctx.strokeStyle = '#ffffff'
  ctx.setLineDash([3, 3])
  ctx.lineWidth = 1
  if (dragPreview.type === 'marquee' || dragPreview.type === 'shape') {
    const [x0, y0] = docToScreen(v, dragPreview.x0, dragPreview.y0)
    const [x1, y1] = docToScreen(v, dragPreview.x1, dragPreview.y1)
    ctx.beginPath()
    if (dragPreview.shape === 'line') {
      ctx.moveTo(x0, y0)
      ctx.lineTo(x1, y1)
    } else if (dragPreview.shape === 'ellipse' && dragPreview.type === 'marquee') {
      ctx.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, 0, 0, Math.PI * 2)
    } else {
      ctx.rect(x0, y0, x1 - x0, y1 - y0)
    }
    ctx.stroke()
    ctx.setLineDash([])
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'
    ctx.stroke()
  } else if (dragPreview.type === 'lasso' && dragPreview.pts) {
    ctx.beginPath()
    const [sx0, sy0] = docToScreen(v, dragPreview.pts[0].x, dragPreview.pts[0].y)
    ctx.moveTo(sx0, sy0)
    for (const p of dragPreview.pts.slice(1)) {
      const [sx, sy] = docToScreen(v, p.x, p.y)
      ctx.lineTo(sx, sy)
    }
    ctx.stroke()
  } else if (dragPreview.type === 'gradient') {
    ctx.setLineDash([])
    const [x0, y0] = docToScreen(v, dragPreview.x0, dragPreview.y0)
    const [x1, y1] = docToScreen(v, dragPreview.x1, dragPreview.y1)
    ctx.beginPath()
    ctx.moveTo(x0, y0)
    ctx.lineTo(x1, y1)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(x0, y0, 4, 0, Math.PI * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(x1, y1, 4, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.restore()
}

function drawCropOverlay(ctx: CanvasRenderingContext2D, c: { x0: number; y0: number; x1: number; y1: number }, v: { zoom: number; panX: number; panY: number }): void {
  const [sx0, sy0] = docToScreen(v, Math.min(c.x0, c.x1), Math.min(c.y0, c.y1))
  const [sx1, sy1] = docToScreen(v, Math.max(c.x0, c.x1), Math.max(c.y0, c.y1))
  const [dx0, dy0] = docToScreen(v, 0, 0)
  const [dx1, dy1] = docToScreen(v, 1e6, 1e6)
  ctx.save()
  ctx.fillStyle = 'rgba(0,0,0,0.55)'
  ctx.fillRect(dx0, dy0, dx1 - dx0, sy0 - dy0)
  ctx.fillRect(dx0, sy1, dx1 - dx0, dy1 - sy1)
  ctx.fillRect(dx0, sy0, sx0 - dx0, sy1 - sy0)
  ctx.fillRect(sx1, sy0, dx1 - sx1, sy1 - sy0)
  // 边框
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 1
  ctx.strokeRect(sx0, sy0, sx1 - sx0, sy1 - sy0)
  // 三分线
  ctx.strokeStyle = 'rgba(255,255,255,0.3)'
  for (let i = 1; i <= 2; i++) {
    const gx = sx0 + ((sx1 - sx0) * i) / 3
    ctx.beginPath(); ctx.moveTo(gx, sy0); ctx.lineTo(gx, sy1); ctx.stroke()
    const gy = sy0 + ((sy1 - sy0) * i) / 3
    ctx.beginPath(); ctx.moveTo(sx0, gy); ctx.lineTo(sx1, gy); ctx.stroke()
  }
  // 控制点
  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = '#000000'
  const pts: Array<[number, number]> = [
    [sx0, sy0], [sx1, sy0], [sx1, sy1], [sx0, sy1],
    [(sx0 + sx1) / 2, sy0], [sx1, (sy0 + sy1) / 2], [(sx0 + sx1) / 2, sy1], [sx0, (sy0 + sy1) / 2],
  ]
  for (const [px, py] of pts) {
    ctx.beginPath()
    ctx.rect(px - 4, py - 4, 8, 8)
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
}

function drawXformOverlay(ctx: CanvasRenderingContext2D, t: TransformState, v: { zoom: number; panX: number; panY: number }): void {
  ctx.save()
  const isQuad = t.mode === 'distort' || t.mode === 'perspective'
  // 变换区域边框
  const cs = CORNER_NAMES.map(n => transformCorner(t, n))
  ctx.beginPath()
  cs.forEach(([x, y], i) => {
    const [sx, sy] = docToScreen(v, x, y)
    if (i === 0) ctx.moveTo(sx, sy)
    else ctx.lineTo(sx, sy)
  })
  ctx.closePath()
  ctx.strokeStyle = '#ffffff'
  ctx.setLineDash([4, 3])
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.setLineDash([])
  // 中心点
  const [pvx, pvy] = docToScreen(v, t.pivotX + t.tx, t.pivotY + t.ty)
  ctx.strokeStyle = '#cccccc'
  ctx.beginPath()
  ctx.moveTo(pvx - 8, pvy); ctx.lineTo(pvx + 8, pvy)
  ctx.moveTo(pvx, pvy - 8); ctx.lineTo(pvx, pvy + 8)
  ctx.stroke()
  // 控制点（扭曲/透视仅四角；其余 8 点）
  const handles: Array<[number, number]> = cs.map(q => q as [number, number])
  if (!isQuad) {
    handles.push(
      applyM(t, t.rx + t.rw / 2, t.ry), applyM(t, t.rx + t.rw, t.ry + t.rh / 2),
      applyM(t, t.rx + t.rw / 2, t.ry + t.rh), applyM(t, t.rx, t.ry + t.rh / 2),
    )
  }
  for (const [x, y] of handles) {
    const [sx, sy] = docToScreen(v, x, y)
    ctx.fillStyle = '#ffffff'
    ctx.strokeStyle = '#000000'
    ctx.beginPath()
    ctx.rect(sx - 4, sy - 4, 8, 8)
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
}

/** 句柄 → 光标（整改任务书 4.2） */
function handleCursor(handle: string): string {
  switch (handle) {
    case 'nw': case 'se': return 'nwse-resize'
    case 'ne': case 'sw': return 'nesw-resize'
    case 'n': case 's': return 'ns-resize'
    case 'e': case 'w': return 'ew-resize'
    default: return 'move'
  }
}

function drawBrushCursor(ctx: CanvasRenderingContext2D, m: { sx: number; sy: number; inside: boolean }, st: ReturnType<typeof useEditor.getState>, v: { zoom: number; panX: number; panY: number }): void {
  if (!m.inside) return
  if (!(PAINT_TOOLS as readonly string[]).includes(st.tool)) return
  const r = Math.max(1, (st.brush.size / 2) * v.zoom)
  if (r < 2.5) return // 小笔刷显示系统光标
  ctx.save()
  ctx.beginPath()
  ctx.arc(m.sx, m.sy, r, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(0,0,0,0.85)'
  ctx.lineWidth = 1.6
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(m.sx, m.sy, r, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.restore()
}

function drawRulers(
  top: HTMLCanvasElement | null, left: HTMLCanvasElement | null,
  d: { width: number; height: number } | null,
  v: { zoom: number; panX: number; panY: number },
  vw: number, vh: number, dpr: number,
  mouse: { sx: number; sy: number; inside: boolean },
): void {
  const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000]
  const step = steps.find(s => s * v.zoom >= 48) ?? 2000
  if (top) {
    const w = Math.max(1, Math.floor(vw * dpr))
    if (top.width !== w || top.height !== Math.floor(18 * dpr)) {
      top.width = w
      top.height = Math.floor(18 * dpr)
    }
    const ctx = top.getContext('2d')
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, vw, 18)
      ctx.fillStyle = '#1b1b1b'
      ctx.fillRect(0, 0, vw, 18)
      ctx.strokeStyle = '#555'
      ctx.fillStyle = '#888'
      ctx.font = '9px sans-serif'
      if (d) {
        const startDoc = Math.floor((0 - v.panX) / v.zoom / step) * step
        const endDoc = Math.ceil((vw - v.panX) / v.zoom / step) * step
        for (let x = startDoc; x <= endDoc; x += step) {
          const sx = x * v.zoom + v.panX
          if (sx < 0 || sx > vw) continue
          ctx.beginPath()
          ctx.moveTo(sx + 0.5, 10)
          ctx.lineTo(sx + 0.5, 18)
          ctx.stroke()
          ctx.fillText(String(x), sx + 2, 9)
        }
      }
      // 指针指示
      if (mouse.inside) {
        ctx.fillStyle = '#d0d0d0'
        ctx.fillRect(mouse.sx - 0.5, 0, 1, 18)
      }
    }
  }
  if (left) {
    const h = Math.max(1, Math.floor(vh * dpr))
    if (left.width !== Math.floor(18 * dpr) || left.height !== h) {
      left.width = Math.floor(18 * dpr)
      left.height = h
    }
    const ctx = left.getContext('2d')
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, 18, vh)
      ctx.fillStyle = '#1b1b1b'
      ctx.fillRect(0, 0, 18, vh)
      ctx.strokeStyle = '#555'
      ctx.fillStyle = '#888'
      ctx.font = '9px sans-serif'
      if (d) {
        const startDoc = Math.floor((0 - v.panY) / v.zoom / step) * step
        const endDoc = Math.ceil((vh - v.panY) / v.zoom / step) * step
        for (let y = startDoc; y <= endDoc; y += step) {
          const sy = y * v.zoom + v.panY
          if (sy < 0 || sy > vh) continue
          ctx.beginPath()
          ctx.moveTo(10, sy + 0.5)
          ctx.lineTo(18, sy + 0.5)
          ctx.stroke()
          ctx.save()
          ctx.translate(9, sy - 2)
          ctx.rotate(-Math.PI / 2)
          ctx.fillText(String(y), 0, 0)
          ctx.restore()
        }
      }
      if (mouse.inside) {
        ctx.fillStyle = '#d0d0d0'
        ctx.fillRect(0, mouse.sy - 0.5, 18, 1)
      }
    }
  }
}

// 视图命令的外部消费（Editor 键盘）
export { }
