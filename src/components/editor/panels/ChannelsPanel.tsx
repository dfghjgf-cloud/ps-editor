'use client'

/**
 * ChannelsPanel.tsx — 通道面板
 * RGB 复合通道 + R/G/B 灰度通道（display-only）+ 存储的 Alpha 通道（点击载入选区）
 */
import { useEffect, useRef } from 'react'
import { useEditor } from '@/lib/editor/store'
import { compositeDoc } from '@/lib/editor/render'
import { createCanvas, ctx2d } from '@/lib/editor/canvasUtil'
import { Button } from '@/components/ui/button'

const T = 28

/** 从缩小的合成图提取单通道灰度缩略图（透明区域按黑显示） */
function drawChannelThumb(cv: HTMLCanvasElement, src: ImageData, ch: number): void {
  const ctx = ctx2d(cv)
  const out = ctx.createImageData(T, T)
  for (let i = 0; i < src.data.length; i += 4) {
    const v = (src.data[i + ch] * src.data[i + 3]) / 255
    out.data[i] = out.data[i + 1] = out.data[i + 2] = v
    out.data[i + 3] = 255
  }
  ctx.putImageData(out, 0, 0)
}

/** Alpha 通道缩略图：文档尺寸掩码最近邻采样为白/黑 28×28 */
function MaskThumb({ mask, w, h }: { mask: Uint8ClampedArray; w: number; h: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current
    if (!cv) return
    const ctx = ctx2d(cv)
    const img = ctx.createImageData(T, T)
    for (let ty = 0; ty < T; ty++) {
      const sy = Math.min(h - 1, Math.floor((ty * h) / T))
      for (let tx = 0; tx < T; tx++) {
        const sx = Math.min(w - 1, Math.floor((tx * w) / T))
        const v = mask[sy * w + sx]
        const i = (ty * T + tx) * 4
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v
        img.data[i + 3] = 255
      }
    }
    ctx.putImageData(img, 0, 0)
  }, [mask, w, h])
  return <canvas ref={ref} width={T} height={T} className="rounded-[2px] border border-neutral-700 shrink-0" />
}

export function ChannelsPanel() {
  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId) ?? null)
  const loadSelection = useEditor(s => s.loadSelection)
  const saveSelection = useEditor(s => s.saveSelection)

  const rgbRef = useRef<HTMLCanvasElement>(null)
  const rRef = useRef<HTMLCanvasElement>(null)
  const gRef = useRef<HTMLCanvasElement>(null)
  const bRef = useRef<HTMLCanvasElement>(null)
  const version = doc?.version

  useEffect(() => {
    if (!doc) return
    const off = document.createElement('canvas')
    compositeDoc(doc, off)
    // 缩到 T×T 工作位图（黑底，透明 → 黑）
    const work = createCanvas(T, T)
    const wctx = ctx2d(work)
    wctx.fillStyle = '#000000'
    wctx.fillRect(0, 0, T, T)
    wctx.imageSmoothingEnabled = true
    wctx.drawImage(off, 0, 0, T, T)
    const src = wctx.getImageData(0, 0, T, T)
    if (rgbRef.current) ctx2d(rgbRef.current).drawImage(work, 0, 0)
    if (rRef.current) drawChannelThumb(rRef.current, src, 0)
    if (gRef.current) drawChannelThumb(gRef.current, src, 1)
    if (bRef.current) drawChannelThumb(bRef.current, src, 2)
  }, [doc, version])

  if (!doc) return <div className="p-3 text-[11px] text-neutral-500">无文档</div>

  return (
    <div className="p-2.5 flex flex-col gap-1">
      {/* RGB 复合通道（display-only） */}
      <div className="flex items-center gap-2 px-1 py-1 rounded" data-testid="channel-row-rgb">
        <canvas
          ref={rgbRef}
          width={T}
          height={T}
          className="rounded-[2px] border border-neutral-700 shrink-0"
          data-testid="channel-rgb-thumb"
        />
        <span className="text-[11px] text-neutral-200">RGB</span>
      </div>
      {/* R / G / B 通道（display-only） */}
      <div className="flex items-center gap-2 px-1 py-1 rounded" data-testid="channel-row-r">
        <canvas ref={rRef} width={T} height={T} className="rounded-[2px] border border-neutral-700 shrink-0" data-testid="channel-r-thumb" />
        <span className="text-[11px] text-red-400">R</span>
      </div>
      <div className="flex items-center gap-2 px-1 py-1 rounded" data-testid="channel-row-g">
        <canvas ref={gRef} width={T} height={T} className="rounded-[2px] border border-neutral-700 shrink-0" data-testid="channel-g-thumb" />
        <span className="text-[11px] text-green-400">G</span>
      </div>
      <div className="flex items-center gap-2 px-1 py-1 rounded" data-testid="channel-row-b">
        <canvas ref={bRef} width={T} height={T} className="rounded-[2px] border border-neutral-700 shrink-0" data-testid="channel-b-thumb" />
        <span className="text-[11px] text-blue-400">B</span>
      </div>

      {/* 存储的 Alpha 通道（点击载入选区） */}
      <div className="mt-1 pt-1.5 border-t border-neutral-800/80">
        <div className="px-1 pb-1 text-[10px] text-neutral-500">Alpha 通道（点击载入选区）</div>
        {doc.savedSelections.length === 0 && (
          <div className="px-1 pb-1 text-[10px] text-neutral-600">暂无存储的选区通道</div>
        )}
        {doc.savedSelections.map((s, i) => (
          <button
            key={`${i}-${s.name}`}
            type="button"
            className="w-full flex items-center gap-2 px-1 py-1 rounded hover:bg-neutral-700/40 text-left"
            onClick={() => loadSelection(s.name)}
            data-testid="channel-alpha-row"
          >
            <MaskThumb mask={s.mask} w={doc.width} h={doc.height} />
            <span className="text-[11px] text-neutral-300 truncate">{s.name}</span>
          </button>
        ))}
      </div>

      <div className="mt-1 pt-1.5 border-t border-neutral-800/80">
        <Button
          variant="outline"
          size="sm"
          disabled={!doc.selection}
          title={doc.selection ? '把当前选区存为 Alpha 通道' : '需要先创建选区'}
          onClick={() => saveSelection()}
          className="h-6 w-full text-[11px] border-neutral-700"
        >
          存储选区为通道
        </Button>
      </div>
    </div>
  )
}
