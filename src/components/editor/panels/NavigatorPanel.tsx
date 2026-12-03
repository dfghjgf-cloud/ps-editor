'use client'

/**
 * NavigatorPanel.tsx — 导航器面板：文档预览 + 视口红框 + 缩放控制 + 点击/拖拽平移
 * 红框 = 主画布可见区域（按 zoom/pan 换算到预览坐标）
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import { useEditor } from '@/lib/editor/store'
import { compositeDoc } from '@/lib/editor/render'
import { ZOOM_STEPS } from '@/lib/editor/types'
import { clamp } from '@/lib/editor/canvasUtil'
import { Slider } from '@/components/ui/slider'

const PREVIEW_W = 240
const PREVIEW_H = 140

/** 主画布视口尺寸：优先实测 canvas-area，退回停靠布局固定常量（工具箱 84 + 面板 260 / 上下 chrome 92） */
function stageSize(): { w: number; h: number } {
  const el = document.querySelector('[data-testid="canvas-area"]')
  if (el instanceof HTMLElement) return { w: el.clientWidth, h: el.clientHeight }
  return {
    w: Math.max(200, window.innerWidth - 84 - 260),
    h: Math.max(140, window.innerHeight - 32 - 32 - 28),
  }
}

/** 最接近当前缩放的档位索引（对数距离） */
function nearestStepIndex(zoom: number): number {
  let best = 0
  let bestDist = Infinity
  for (let i = 0; i < ZOOM_STEPS.length; i++) {
    const d = Math.abs(Math.log(ZOOM_STEPS[i]) - Math.log(zoom))
    if (d < bestDist) {
      bestDist = d
      best = i
    }
  }
  return best
}

export function NavigatorPanel() {
  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId) ?? null)
  const view = useEditor(s => (s.activeDocId ? s.views[s.activeDocId] : undefined))
  const setView = useEditor(s => s.setView)

  const compRef = useRef<HTMLCanvasElement | null>(null)
  const compVerRef = useRef(-1)
  const previewRef = useRef<HTMLCanvasElement>(null)
  const draggingRef = useRef(false)
  const [vpTick, setVpTick] = useState(0)

  const zoom = view?.zoom ?? 1
  const panX = view?.panX ?? 0
  const panY = view?.panY ?? 0
  const version = doc?.version

  // 窗口尺寸变化时重绘（红框依赖主视口大小）
  useEffect(() => {
    const onResize = () => setVpTick(t => t + 1)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // 合成活动文档到离屏画布（仅 version 变化时执行）
  useEffect(() => {
    if (!doc) {
      compRef.current = null
      compVerRef.current = -1
      return
    }
    if (compRef.current && compVerRef.current === doc.version) return
    const c = compRef.current ?? document.createElement('canvas')
    compositeDoc(doc, c)
    compRef.current = c
    compVerRef.current = doc.version
  }, [doc, version])

  // 预览绘制：letterbox 图像 + 视口红框
  useEffect(() => {
    const cv = previewRef.current
    if (!cv) return
    const ctx = cv.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = '#1b1b1b'
    ctx.fillRect(0, 0, PREVIEW_W, PREVIEW_H)
    const comp = compRef.current
    if (!comp || !doc) return
    const scale = Math.min(PREVIEW_W / doc.width, PREVIEW_H / doc.height)
    const dw = doc.width * scale
    const dh = doc.height * scale
    const ox = Math.floor((PREVIEW_W - dw) / 2)
    const oy = Math.floor((PREVIEW_H - dh) / 2)
    ctx.imageSmoothingEnabled = true
    ctx.drawImage(comp, ox, oy, dw, dh)
    // 视口区域：doc 坐标起点 (-panX/zoom, -panY/zoom)，尺寸 = 主视口/zoom
    const st = stageSize()
    const vx = ox - (panX / zoom) * scale
    const vy = oy - (panY / zoom) * scale
    const vw = (st.w / zoom) * scale
    const vh = (st.h / zoom) * scale
    ctx.strokeStyle = '#e04040'
    ctx.lineWidth = 1
    ctx.strokeRect(vx, vy, vw, vh)
  }, [doc, version, zoom, panX, panY, vpTick])

  /** 点击/拖拽预览：把点击点居中为主视口中心 */
  const panToPoint = useCallback((clientX: number, clientY: number) => {
    const cv = previewRef.current
    if (!cv || !doc || !view) return
    const rect = cv.getBoundingClientRect()
    const scale = Math.min(rect.width / doc.width, rect.height / doc.height)
    const ox = (rect.width - doc.width * scale) / 2
    const oy = (rect.height - doc.height * scale) / 2
    const docX = clamp((clientX - rect.left - ox) / scale, 0, doc.width)
    const docY = clamp((clientY - rect.top - oy) / scale, 0, doc.height)
    const st = stageSize()
    setView(doc.id, { panX: st.w / 2 - docX * view.zoom, panY: st.h / 2 - docY * view.zoom })
  }, [doc, view, setView])

  const zoomStep = (dir: 1 | -1) => {
    if (!doc || !view) return
    const i = clamp(nearestStepIndex(view.zoom) + dir, 0, ZOOM_STEPS.length - 1)
    setView(doc.id, { zoom: ZOOM_STEPS[i] })
  }

  if (!doc) return <div className="p-3 text-[11px] text-neutral-500">无文档</div>

  const stepIdx = nearestStepIndex(zoom)

  return (
    <div className="p-2.5 flex flex-col gap-2">
      <canvas
        ref={previewRef}
        width={PREVIEW_W}
        height={PREVIEW_H}
        className="w-full h-[140px] rounded-sm border border-neutral-700 cursor-pointer touch-none"
        data-testid="navigator-preview"
        onPointerDown={e => {
          draggingRef.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
          panToPoint(e.clientX, e.clientY)
        }}
        onPointerMove={e => {
          if (draggingRef.current) panToPoint(e.clientX, e.clientY)
        }}
        onPointerUp={e => {
          draggingRef.current = false
          if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
        }}
        onPointerCancel={() => {
          draggingRef.current = false
        }}
      />
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          title="缩小"
          aria-label="缩小"
          className="h-5 w-5 shrink-0 flex items-center justify-center rounded-[2px] border border-neutral-600 text-neutral-300 hover:bg-neutral-700"
          onClick={() => zoomStep(-1)}
          data-testid="zoom-out-btn"
        >
          <Minus size={11} />
        </button>
        <Slider
          value={[stepIdx]}
          min={0}
          max={ZOOM_STEPS.length - 1}
          step={1}
          onValueChange={v => setView(doc.id, { zoom: ZOOM_STEPS[clamp(Math.round(v[0]), 0, ZOOM_STEPS.length - 1)] })}
          className="flex-1"
          data-testid="zoom-slider"
        />
        <button
          type="button"
          title="放大"
          aria-label="放大"
          className="h-5 w-5 shrink-0 flex items-center justify-center rounded-[2px] border border-neutral-600 text-neutral-300 hover:bg-neutral-700"
          onClick={() => zoomStep(1)}
          data-testid="zoom-in-btn"
        >
          <Plus size={11} />
        </button>
        <span className="text-[10px] text-neutral-300 w-10 text-right tabular-nums" data-testid="zoom-label">
          {Math.round(zoom * 100)}%
        </span>
      </div>
    </div>
  )
}
