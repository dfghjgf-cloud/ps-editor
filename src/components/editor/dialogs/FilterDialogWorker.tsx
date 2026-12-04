'use client'

/**
 * FilterDialogWorker.tsx — 滤镜对话框（整改任务书 2.4）
 * - 预览：降采样（最长边 ≤1024）+ requestAnimationFrame 节流，计算在 Web Worker
 * - 应用：全分辨率在 Worker 计算，"计算中…"禁用确定，可取消
 * - 预览与最终结果同一算子 + 同一选区 mask 语义（mask 一并传入 worker 混合）
 * - Worker 不可用时回退主线程同步计算（结果一致）
 */
import { useEffect, useRef, useState } from 'react'
import { useEditor } from '@/lib/editor/store'
import type { DialogId } from '@/lib/editor/types'
import { applyFilterOp } from '@/lib/editor/filterOps'
import { runFilterInWorker, cancelFilterWorker, downsampleCanvas } from '@/lib/editor/filterWorkerClient'
import { getLayer, getActivePixelLayer } from '@/lib/editor/layerTree'
import { notify } from '@/lib/editor/notify'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Slider } from '@/components/ui/slider'

export interface FilterParamDef { key: string; label: string; min: number; max: number; step?: number; def: number }
export interface FilterMetaDef { label: string; params: FilterParamDef[] }

export function FilterDialog({ id, meta }: { id: DialogId; meta: FilterMetaDef }) {
  const closeDialog = useEditor(s => s.closeDialog)
  const applyFilter = useEditor(s => s.applyFilter)
  const replaceActiveLayerCanvas = useEditor(s => s.replaceActiveLayerCanvas)
  const previewFilter = useEditor(s => s.previewFilter)
  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId))
  const [params, setParams] = useState<Record<string, number>>(() => {
    const out: Record<string, number> = {}
    meta.params.forEach(p => { out[p.key] = p.def })
    return out
  })
  const [preview, setPreview] = useState(true)
  const [computing, setComputing] = useState(false)
  const snapshotRef = useRef<HTMLCanvasElement | null>(null)
  const maskRef = useRef<Uint8ClampedArray | null>(null)
  const layerIdRef = useRef('')
  const rafRef = useRef(0)
  const filterId = id.replace('filter-', '')

  // 初始化快照（像素 + 选区 mask，全程同一份）
  useEffect(() => {
    const st = useEditor.getState()
    const d = st.docs.find(x => x.id === st.activeDocId)
    const layer = d ? getLayer(d, d.activeLayerId) : null
    if (!d || !layer || layer.kind !== 'pixel') return
    layerIdRef.current = layer.id
    const snap = document.createElement('canvas')
    snap.width = layer.canvas.width
    snap.height = layer.canvas.height
    snap.getContext('2d')?.drawImage(layer.canvas, 0, 0)
    snapshotRef.current = snap
    if (d.selection) {
      maskRef.current = d.selection.mask.slice()
    } else {
      maskRef.current = null
    }
    return () => {
      cancelAnimationFrame(rafRef.current)
      previewFilter(null)
    }
  }, [previewFilter])

  // mask 降采样（与图像降采样同比例，保持语义一致）
  const downsampleMask = (mask: Uint8ClampedArray, w: number, h: number, scale: number): Uint8ClampedArray => {
    if (scale === 1) return mask
    const mc = document.createElement('canvas')
    mc.width = w
    mc.height = h
    const mctx = mc.getContext('2d')
    if (!mctx) return mask
    const img = mctx.createImageData(w, h)
    for (let i = 0; i < w * h; i++) img.data[i * 4 + 3] = mask[i]
    mctx.putImageData(img, 0, 0)
    const small = downsampleCanvas(mc, 1024)
    const sctx = small.canvas.getContext('2d')
    if (!sctx) return mask
    const sData = sctx.getImageData(0, 0, small.canvas.width, small.canvas.height)
    return new Uint8ClampedArray(small.canvas.width * small.canvas.height).map((_, i) => sData.data[i * 4 + 3])
  }

  /**
   * 尺度类参数必须按降采样比例缩放，否则预览与实际结果不符。
   * 例：4000px 图在 1024px 预览上算「马赛克 cell=8」，放大回 4000 后实际格子约 31px。
   */
  const scaleParams = (p: Record<string, number>, scale: number): Record<string, number> => {
    if (scale === 1) return p
    const SCALED_KEYS = new Set(['radius', 'cell', 'distance', 'size', 'height', 'strength'])
    const out: Record<string, number> = { ...p }
    for (const k of Object.keys(out)) {
      if (SCALED_KEYS.has(k)) out[k] = Math.max(1, Math.round(out[k] * scale))
    }
    return out
  }

  const runPreview = async (): Promise<void> => {
    const snap = snapshotRef.current
    const st = useEditor.getState()
    const d = st.docs.find(x => x.id === st.activeDocId)
    const layer = d ? getLayer(d, layerIdRef.current) : null
    if (!snap || !d || !layer || layer.kind !== 'pixel') return
    const { canvas: small, scale } = downsampleCanvas(snap)
    const sctx = small.getContext('2d')
    if (!sctx) return
    const img = sctx.getImageData(0, 0, small.width, small.height)
    const mask = maskRef.current ? downsampleMask(maskRef.current, snap.width, snap.height, scale) : null
    // 预览用缩放后的参数，使预览画面与最终全分辨率结果一致
    const previewParams = scaleParams(params, scale)
    let out = await runFilterInWorker(filterId, small.width, small.height, img.data, mask, previewParams)
    if (!out) {
      // 回退：主线程同步（与 worker 同一算子 + mask 混合）
      if (mask) {
        const orig = new Uint8ClampedArray(img.data)
        applyFilterOp(filterId, img.data, small.width, small.height, previewParams)
        for (let i = 0; i < small.width * small.height; i++) {
          const m = mask[i] / 255
          if (m >= 1) continue
          const o = i * 4
          for (let k = 0; k < 4; k++) img.data[o + k] = orig[o + k] * (1 - m) + img.data[o + k] * m
        }
      } else {
        applyFilterOp(filterId, img.data, small.width, small.height, previewParams)
      }
      out = img.data
    }
    // worker 返回的是转移后的新缓冲；统一经 createImageData 拷贝回填
    const ri = sctx.createImageData(small.width, small.height)
    ri.data.set(out)
    sctx.putImageData(ri, 0, 0)
    const full = document.createElement('canvas')
    full.width = snap.width
    full.height = snap.height
    const fctx = full.getContext('2d')
    if (!fctx) return
    fctx.imageSmoothingEnabled = true
    fctx.imageSmoothingQuality = 'high'
    fctx.drawImage(small, 0, 0, full.width, full.height)
    previewFilter({ layerId: layer.id, canvas: full })
    st.markDirty()
  }

  // 预览调度：rAF 节流（连续拖动只保留最后一帧）
  useEffect(() => {
    if (!preview) {
      previewFilter(null)
      useEditor.getState().markDirty()
      return
    }
    cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(() => { void runPreview() })
    return () => cancelAnimationFrame(rafRef.current)
  }, [preview, params, id])

  const handleConfirm = async (): Promise<void> => {
    const snap = snapshotRef.current
    if (!snap) return
    setComputing(true)
    const ctx = snap.getContext('2d')
    if (!ctx) return
    const img = ctx.getImageData(0, 0, snap.width, snap.height)
    const out = await runFilterInWorker(filterId, snap.width, snap.height, img.data, maskRef.current, params)
    if (out) {
      const c = document.createElement('canvas')
      c.width = snap.width
      c.height = snap.height
      const cctx = c.getContext('2d')
      if (cctx) {
        const ri = cctx.createImageData(snap.width, snap.height)
        ri.data.set(out)
        cctx.putImageData(ri, 0, 0)
      }
      replaceActiveLayerCanvas(c, meta.label)
      notify('success', `${meta.label} 已应用`)
    } else {
      // 回退主线程（旧路径，遵守选区）
      previewFilter(null)
      applyFilter(filterId, params)
    }
    setComputing(false)
    closeDialog()
  }

  // 注意：必须用 getActivePixelLayer（组内递归）。曾用 doc.layers.find 只查顶层，
  // 导致「图层组内的像素层」被误判为不可滤镜，对话框常驻提示「滤镜需要选中像素图层」。
  const activeOk = !!doc && getActivePixelLayer(doc) !== null

  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[340px]" data-testid={`dialog-${id}`}>
        <DialogHeader><DialogTitle className="text-[14px]">{meta.label}</DialogTitle></DialogHeader>
        {!doc && <div className="text-[12px] text-amber-400/90">未打开文档</div>}
        {doc && !activeOk && <div className="text-[12px] text-amber-400/90">滤镜需要选中像素图层</div>}
        {computing && <div className="text-[12px] text-sky-400 animate-pulse" data-testid="filter-computing">计算中…（全分辨率，可取消）</div>}
        {meta.params.map(p => (
          <div key={p.key} className="flex items-center gap-3 py-1">
            <span className="text-[12px] text-neutral-400 w-[92px] shrink-0">{p.label}</span>
            <Slider
              value={[params[p.key] ?? p.def]}
              min={p.min}
              max={p.max}
              step={p.step ?? 1}
              disabled={computing}
              onValueChange={v => setParams(prev => ({ ...prev, [p.key]: v[0] }))}
              className="flex-1"
            />
            <span className="text-[11px] text-neutral-300 w-10 text-right tabular-nums">{Math.round((params[p.key] ?? p.def) * 100) / 100}</span>
          </div>
        ))}
        <label className="flex items-center gap-2 text-[12px]">
          <Checkbox checked={preview} disabled={computing} onCheckedChange={v => setPreview(!!v)} className="size-3.5" data-testid="filter-preview" />
          预览
        </label>
        <div className="text-[10px] text-neutral-500">预览与最终结果一致（含选区遮罩语义）</div>
        <DialogFooter>
          {computing ? (
            <Button variant="outline" className="h-7 text-[12px] border-neutral-600" data-testid="filter-cancel-compute" onClick={() => { cancelFilterWorker(); setComputing(false) }}>取消计算</Button>
          ) : (
            <>
              <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={closeDialog}>取消</Button>
              <Button className="h-7 text-[12px]" data-testid="filter-confirm" data-dialog-primary disabled={!activeOk} onClick={() => void handleConfirm()}>确定</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
