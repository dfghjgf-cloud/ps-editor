'use client'

/**
 * LiquifyDialog.tsx — 液化对话框（对照 spec 液化交互）
 * 工作于活动像素图层：文档分辨率 ImageData 缓冲，指针拖拽 = 前向扭曲
 * （画笔半径内沿拖拽位移向量 + 径向衰减 (1-d/r)^2 * 压力 双线性重采样）。
 * 性能策略：打开时一次 getImageData；每次移动仅处理受影响包围盒（含位移余量），
 * 并把包围盒内容 putImageData 回显示画布，≤2M 像素文档可流畅交互。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useEditor } from '@/lib/editor/store'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { Label } from '@/components/ui/label'
import type { PixelLayer } from '@/lib/editor/types'
import { getActivePixelLayer } from '@/lib/editor/layerTree'

interface DocDims { w: number; h: number }

export function LiquifyDialog() {
  const closeDialog = useEditor(s => s.closeDialog)
  const previewFilter = useEditor(s => s.previewFilter)
  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId))
  // 组内递归查找：曾用 doc.layers.find 只查顶层，图层组内的像素层会被误判为不可液化
  const pixelLayer: PixelLayer | null = doc ? getActivePixelLayer(doc) : null
  const lw = pixelLayer?.canvas.width ?? 0
  const lh = pixelLayer?.canvas.height ?? 0

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  // 缓冲：cur=当前状态；orig=打开时快照（重建用）；每次扭曲段再对包围盒做“移动前快照”取样
  const curRef = useRef<Uint8ClampedArray | null>(null)
  const origRef = useRef<Uint8ClampedArray | null>(null)
  const dimsRef = useRef<DocDims | null>(null)
  const draggingRef = useRef(false)
  const lastRef = useRef<{ x: number; y: number } | null>(null)
  const [brush, setBrush] = useState(60)
  const [pressure, setPressure] = useState(50)

  // 初始化缓冲并绘制到显示画布（层对象在对话框期间保持稳定，重复执行无害）
  const ensureBuffer = useCallback(() => {
    if (!pixelLayer || lw === 0 || lh === 0) return
    const lc = pixelLayer.canvas
    if (!curRef.current || curRef.current.length !== lw * lh * 4) {
      const lctx = lc.getContext('2d', { willReadFrequently: true })
      if (!lctx) return
      const img = lctx.getImageData(0, 0, lc.width, lc.height)
      origRef.current = new Uint8ClampedArray(img.data)
      curRef.current = new Uint8ClampedArray(img.data)
      dimsRef.current = { w: lc.width, h: lc.height }
    }
  }, [pixelLayer, lw, lh])

  const drawNow = useCallback(() => {
    const canvas = canvasRef.current
    const cur = curRef.current
    const dm = dimsRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !cur || !dm || !ctx) return
    const out = ctx.createImageData(dm.w, dm.h)
    out.data.set(cur)
    ctx.putImageData(out, 0, 0)
  }, [])

  // Portal 挂载时序：effect 可能先于 canvas ref 就绪执行，改由 ref 回调驱动首绘。
  // 不要再额外加一个 useEffect 首绘——两者会重复 putImageData 整幅图。
  const attachCanvas = useCallback((node: HTMLCanvasElement | null) => {
    canvasRef.current = node
    if (node) {
      ensureBuffer()
      drawNow()
    }
  }, [ensureBuffer, drawNow])

  // 卸载时清理预览
  useEffect(() => () => { previewFilter(null) }, [previewFilter])

  /** 单段扭曲：把 (px,py) 处画笔圆内像素沿 (dx,dy) 前向位移，包围盒外余量覆盖最大位移 */
  const applyWarp = useCallback((px: number, py: number, dx: number, dy: number, brushSize: number, press: number) => {
    const dm = dimsRef.current
    const buf = curRef.current
    if (!dm || !buf) return
    const { w, h } = dm
    if (dx === 0 && dy === 0) return
    const r = Math.max(5, brushSize / 2)
    const rSq = r * r
    const f = press / 100
    const margin = Math.ceil(Math.hypot(dx, dy)) + 2
    const bx0 = Math.max(0, Math.floor(px - r - margin))
    const by0 = Math.max(0, Math.floor(py - r - margin))
    const bx1 = Math.min(w, Math.ceil(px + r + margin))
    const by1 = Math.min(h, Math.ceil(py + r + margin))
    const bw = bx1 - bx0, bh = by1 - by0
    if (bw <= 0 || bh <= 0) return
    // 移动前快照（仅包围盒 + 余量），扭曲取样全部来自该副本
    const tmp = new Uint8ClampedArray(bw * bh * 4)
    for (let yy = 0; yy < bh; yy++) {
      const s = ((by0 + yy) * w + bx0) * 4
      tmp.set(buf.subarray(s, s + bw * 4), yy * bw * 4)
    }
    for (let yy = by0; yy < by1; yy++) {
      for (let xx = bx0; xx < bx1; xx++) {
        const ddx = xx - px, ddy = yy - py
        const d2 = ddx * ddx + ddy * ddy
        if (d2 >= rSq) continue
        const t = Math.sqrt(d2) / r
        const k = (1 - t) * (1 - t) * f
        // 目标像素采样自移动前的 (x - dx*k, y - dy*k)
        const cx = Math.min(Math.max(xx - dx * k - bx0, 0), bw - 1)
        const cy = Math.min(Math.max(yy - dy * k - by0, 0), bh - 1)
        const x0f = Math.floor(cx), y0f = Math.floor(cy)
        const x1f = Math.min(x0f + 1, bw - 1), y1f = Math.min(y0f + 1, bh - 1)
        const fxr = cx - x0f, fyr = cy - y0f
        const i00 = (y0f * bw + x0f) * 4, i10 = (y0f * bw + x1f) * 4
        const i01 = (y1f * bw + x0f) * 4, i11 = (y1f * bw + x1f) * 4
        const o = ((yy - by0) * bw + (xx - bx0)) * 4
        for (let ch = 0; ch < 4; ch++) {
          const top = tmp[i00 + ch] + (tmp[i10 + ch] - tmp[i00 + ch]) * fxr
          const bot = tmp[i01 + ch] + (tmp[i11 + ch] - tmp[i01 + ch]) * fxr
          buf[o + ch] = top + (bot - top) * fyr
        }
      }
    }
    // 仅回写包围盒
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!ctx) return
    const out = new Uint8ClampedArray(bw * bh * 4)
    for (let yy = 0; yy < bh; yy++) {
      const s = ((by0 + yy) * w + bx0) * 4
      out.set(buf.subarray(s, s + bw * 4), yy * bw * 4)
    }
    ctx.putImageData(new ImageData(out, bw, bh), bx0, by0)
  }, [])

  const toCanvasPos = useCallback((clientX: number, clientY: number): { x: number; y: number } | null => {
    const canvas = canvasRef.current
    const dm = dimsRef.current
    if (!canvas || !dm) return null
    const rect = canvas.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return null
    return {
      x: (clientX - rect.left) * (dm.w / rect.width),
      y: (clientY - rect.top) * (dm.h / rect.height),
    }
  }, [])

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pixelLayer) return
    const pos = toCanvasPos(e.clientX, e.clientY)
    if (!pos) return
    e.currentTarget.setPointerCapture(e.pointerId)
    draggingRef.current = true
    lastRef.current = pos
  }, [pixelLayer, toCanvasPos])

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingRef.current) return
    const pos = toCanvasPos(e.clientX, e.clientY)
    const last = lastRef.current
    if (!pos || !last) return
    // 长拖拽分多个子步插值，避免快速移动出现断层
    const segLen = Math.hypot(pos.x - last.x, pos.y - last.y)
    const maxStep = Math.max(4, brush / 4)
    const steps = Math.max(1, Math.ceil(segLen / maxStep))
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      applyWarp(
        last.x + (pos.x - last.x) * t,
        last.y + (pos.y - last.y) * t,
        (pos.x - last.x) / steps,
        (pos.y - last.y) / steps,
        brush,
        pressure,
      )
    }
    lastRef.current = pos
  }, [applyWarp, brush, pressure, toCanvasPos])

  const endDrag = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingRef.current) return
    draggingRef.current = false
    lastRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }, [])

  /** 重建：恢复打开时的快照 */
  const rebuild = useCallback(() => {
    const dm = dimsRef.current
    const orig = origRef.current
    const cur = curRef.current
    if (!dm || !orig || !cur) return
    cur.set(orig)
    const ctx = canvasRef.current?.getContext('2d')
    if (!ctx) return
    const out = ctx.createImageData(dm.w, dm.h)
    out.data.set(cur)
    ctx.putImageData(out, 0, 0)
  }, [])

  const onCancel = useCallback(() => {
    previewFilter(null)
    closeDialog()
  }, [closeDialog, previewFilter])

  const onConfirm = useCallback(() => {
    const st = useEditor.getState()
    const dm = dimsRef.current
    const cur = curRef.current
    if (dm && cur) {
      const c = document.createElement('canvas')
      c.width = dm.w
      c.height = dm.h
      const ctx = c.getContext('2d')
      if (ctx) {
        const out = ctx.createImageData(dm.w, dm.h)
        out.data.set(cur)
        ctx.putImageData(out, 0, 0)
      }
      st.replaceActiveLayerCanvas(c, '液化')
    }
    previewFilter(null)
    closeDialog()
  }, [closeDialog, previewFilter])

  // 适配显示：最大 700×480
  const scale = lw > 0 && lh > 0 ? Math.min(700 / lw, 480 / lh, 1) : 1

  return (
    <Dialog open onOpenChange={o => !o && onCancel()}>
      <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[820px]" data-testid="dialog-liquify">
        <DialogHeader>
          <DialogTitle className="text-[14px]">液化</DialogTitle>
        </DialogHeader>
        {!doc && <div className="text-[12px] text-amber-400/90">未打开文档</div>}
        {doc && !pixelLayer && (
          <div className="text-[12px] text-amber-400/90">液化需要选中像素图层</div>
        )}
        {doc && pixelLayer && lw > 0 && lh > 0 && (
          <>
            <div className="flex items-center gap-4 flex-wrap py-1">
              <div className="flex items-center gap-2 min-w-[220px] flex-1">
                <Label className="text-[12px] text-neutral-400 shrink-0">画笔大小</Label>
                <Slider value={[brush]} min={10} max={300} step={1} onValueChange={v => setBrush(v[0])} className="flex-1" data-testid="liquify-brush-size" />
                <span className="text-[11px] text-neutral-300 w-10 text-right tabular-nums">{brush}</span>
              </div>
              <div className="flex items-center gap-2 min-w-[200px] flex-1">
                <Label className="text-[12px] text-neutral-400 shrink-0">画笔压力</Label>
                <Slider value={[pressure]} min={10} max={100} step={1} onValueChange={v => setPressure(v[0])} className="flex-1" data-testid="liquify-brush-pressure" />
                <span className="text-[11px] text-neutral-300 w-10 text-right tabular-nums">{pressure}</span>
              </div>
              <div className="text-[11px] text-neutral-500">{lw} × {lh} px</div>
            </div>
            <div className="flex justify-center items-center rounded-sm border border-neutral-700 bg-neutral-900 overflow-auto" style={{ maxHeight: 500 }}>
              <canvas
                ref={attachCanvas}
                width={lw}
                height={lh}
                className="cursor-crosshair select-none touch-none"
                style={{
                  width: Math.round(lw * scale),
                  height: Math.round(lh * scale),
                  // 缩小显示时用浏览器平滑缩放；放大（scale=1）时保持像素锐利
                  imageRendering: scale < 1 ? 'auto' : 'pixelated',
                }}
                data-testid="liquify-canvas"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                aria-label="液化画布，按住拖动以推挤像素"
              />
            </div>
          </>
        )}
        <DialogFooter>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={rebuild} disabled={!pixelLayer} data-testid="liquify-rebuild">重建</Button>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={onCancel}>取消</Button>
          <Button className="h-7 text-[12px]" onClick={onConfirm} disabled={!pixelLayer} data-testid="liquify-confirm">确定</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
