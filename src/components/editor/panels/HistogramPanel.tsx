'use client'

/**
 * HistogramPanel.tsx — 直方图面板：活动文档合成图的 R/G/B 256 级直方图
 * 通道以半透明填充路径叠加（lighter 混合，深色底近似 Photoshop 呈现）
 */
import { useEffect, useRef } from 'react'
import { useEditor } from '@/lib/editor/store'
import { compositeFlatten } from '@/lib/editor/render'
import { ctx2d } from '@/lib/editor/canvasUtil'

const W = 240
const H = 120
const BINS = 256

interface HistData {
  r: number[]
  g: number[]
  b: number[]
}

function buildHistogram(data: Uint8ClampedArray): HistData {
  const r = new Array<number>(BINS).fill(0)
  const g = new Array<number>(BINS).fill(0)
  const b = new Array<number>(BINS).fill(0)
  for (let i = 0; i < data.length; i += 4) {
    r[data[i]]++
    g[data[i + 1]]++
    b[data[i + 2]]++
  }
  return { r, g, b }
}

export function HistogramPanel() {
  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId) ?? null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const offRef = useRef<HTMLCanvasElement | null>(null)
  const version = doc?.version

  useEffect(() => {
    const cv = canvasRef.current
    if (!cv || !doc) return
    const ctx = cv.getContext('2d')
    if (!ctx) return

    // 直方图不需要全分辨率：先合成到降采样画布再统计。
    // 曾在每次 doc.version 变化（画笔每帧）都对全图 getImageData，
    // 4000×3000 文档每帧分配 48MB，与绘制循环严重争抢。
    const SAMPLE = 256
    const scale = Math.min(1, SAMPLE / Math.max(doc.width, doc.height))
    const sw = Math.max(1, Math.round(doc.width * scale))
    const sh = Math.max(1, Math.round(doc.height * scale))
    const off = offRef.current ?? document.createElement('canvas')
    offRef.current = off
    off.width = sw
    off.height = sh
    const offCtx = ctx2d(off)
    offCtx.clearRect(0, 0, sw, sh)
    offCtx.imageSmoothingEnabled = true
    offCtx.drawImage(compositeFlatten(doc, null), 0, 0, sw, sh)
    const hist = buildHistogram(offCtx.getImageData(0, 0, sw, sh).data)

    // 深色底 + 网格
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 1
    ctx.fillStyle = '#161616'
    ctx.fillRect(0, 0, W, H)
    ctx.strokeStyle = '#2c2c2c'
    ctx.lineWidth = 1
    for (let i = 1; i < 4; i++) {
      const gx = Math.floor((W / 4) * i) + 0.5
      ctx.beginPath()
      ctx.moveTo(gx, 0)
      ctx.lineTo(gx, H)
      ctx.stroke()
      const gy = Math.floor((H / 4) * i) + 0.5
      ctx.beginPath()
      ctx.moveTo(0, gy)
      ctx.lineTo(W, gy)
      ctx.stroke()
    }

    // 单通道：半透明填充 + 描边（sqrt 压缩峰值，避免纯黑/白主导）
    const drawChannel = (bins: number[], color: string) => {
      const max = Math.max(...bins, 1)
      ctx.globalCompositeOperation = 'lighter'
      ctx.beginPath()
      ctx.moveTo(0, H)
      for (let i = 0; i < BINS; i++) {
        const x = (i / (BINS - 1)) * W
        const y = H - Math.sqrt(bins[i] / max) * (H - 2)
        ctx.lineTo(x, y)
      }
      ctx.lineTo(W, H)
      ctx.closePath()
      ctx.globalAlpha = 0.5
      ctx.fillStyle = color
      ctx.fill()
      ctx.globalAlpha = 0.85
      ctx.strokeStyle = color
      ctx.lineWidth = 1
      ctx.stroke()
    }
    drawChannel(hist.r, '#e03a3a')
    drawChannel(hist.g, '#3ac96a')
    drawChannel(hist.b, '#4a7ddd')

    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 1
  }, [doc, version])

  if (!doc) return <div className="p-3 text-[11px] text-neutral-500">无文档</div>

  return (
    <div className="p-2.5 flex flex-col gap-1.5">
      <canvas
        ref={canvasRef}
        width={W}
        height={H}
        className="w-full h-[120px] rounded-sm border border-neutral-700"
        data-testid="histogram-canvas"
      />
      <div className="flex justify-between text-[10px] text-neutral-500 px-0.5">
        <span className="text-red-400">红</span>
        <span className="text-green-400">绿</span>
        <span className="text-blue-400">蓝</span>
      </div>
    </div>
  )
}
