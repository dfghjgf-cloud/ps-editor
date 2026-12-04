'use client'

/**
 * PropertiesPanel.tsx — 属性面板：调整图层参数编辑（含曲线编辑器）与图层信息
 */
import { useEffect, useRef, useState } from 'react'
import { useEditor } from '@/lib/editor/store'
import type { AdjustmentKind, CurvePoint } from '@/lib/editor/types'
import { ADJUSTMENTS } from '@/lib/editor/types'
import { Slider } from '@/components/ui/slider'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { buildCurveLut } from '@/lib/editor/adjustments'
import { cn } from '@/lib/utils'
import { getActiveLayer } from '@/lib/editor/layerTree'

interface ParamDef { key: string; label: string; min: number; max: number; step?: number }
const PARAM_DEFS: Record<AdjustmentKind, ParamDef[]> = {
  'brightness-contrast': [
    { key: 'brightness', label: '亮度', min: -150, max: 150 },
    { key: 'contrast', label: '对比度', min: -150, max: 150 },
  ],
  levels: [
    { key: 'inBlack', label: '输入黑场', min: 0, max: 254 },
    { key: 'gamma', label: 'Gamma', min: 0.1, max: 9.99, step: 0.01 },
    { key: 'inWhite', label: '输入白场', min: 1, max: 255 },
    { key: 'outBlack', label: '输出黑场', min: 0, max: 255 },
    { key: 'outWhite', label: '输出白场', min: 0, max: 255 },
  ],
  curves: [],
  exposure: [
    { key: 'exposure', label: '曝光度(EV)', min: -5, max: 5, step: 0.1 },
    { key: 'offset', label: '位移', min: -100, max: 100 },
    { key: 'gamma', label: 'Gamma', min: 0.1, max: 9.99, step: 0.01 },
  ],
  vibrance: [{ key: 'vibrance', label: '自然饱和度', min: -100, max: 100 }],
  'hue-saturation': [
    { key: 'hue', label: '色相', min: -180, max: 180 },
    { key: 'saturation', label: '饱和度', min: -100, max: 100 },
    { key: 'lightness', label: '明度', min: -100, max: 100 },
  ],
  'color-balance': [
    { key: 'red', label: '红色', min: -100, max: 100 },
    { key: 'green', label: '绿色', min: -100, max: 100 },
    { key: 'blue', label: '蓝色', min: -100, max: 100 },
  ],
  'black-white': [
    { key: 'red', label: '红', min: 0, max: 100 },
    { key: 'green', label: '绿', min: 0, max: 100 },
    { key: 'blue', label: '蓝', min: 0, max: 100 },
    { key: 'constant', label: '常数', min: -100, max: 100 },
  ],
  'photo-filter': [
    { key: 'hue', label: '色相', min: 0, max: 360 },
    { key: 'density', label: '密度', min: 0, max: 100 },
  ],
  invert: [],
  threshold: [{ key: 'level', label: '阈值色阶', min: 1, max: 255 }],
  posterize: [{ key: 'levels', label: '色阶数', min: 2, max: 255 }],
  'gradient-map': [],
  'channel-mixer': [
    { key: 'red', label: '红色', min: -200, max: 200 },
    { key: 'green', label: '绿色', min: -200, max: 200 },
    { key: 'blue', label: '蓝色', min: -200, max: 200 },
    { key: 'constant', label: '常数', min: -200, max: 200 },
  ],
  'selective-color': [
    { key: 'cyan', label: '青色', min: -100, max: 100 },
    { key: 'magenta', label: '洋红', min: -100, max: 100 },
    { key: 'yellow', label: '黄色', min: -100, max: 100 },
    { key: 'black', label: '黑色', min: -100, max: 100 },
  ],
}

/** 智能滤镜预设（filterOps 注册名 + 默认参数） */
const SMART_FILTER_PRESETS: Array<{ op: string; label: string; params: Record<string, number> }> = [
  { op: 'gaussian', label: '高斯模糊', params: { radius: 6 } },
  { op: 'motion', label: '动感模糊', params: { angle: 30, distance: 12 } },
  { op: 'usm', label: 'USM 锐化', params: { amount: 80, radius: 2 } },
  { op: 'noise', label: '添加杂色', params: { amount: 12, monochrome: 1 } },
  { op: 'mosaic', label: '马赛克', params: { size: 8 } },
  { op: 'emboss', label: '浮雕效果', params: { strength: 100 } },
  { op: 'highpass', label: '高反差保留', params: { radius: 4 } },
  { op: 'camera-raw', label: 'Camera Raw', params: { temp: 0, tint: 0, exposure: 0, contrast: 0, highlights: 0, shadows: 0, vibrance: 0, clarity: 0 } },
]

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

export function CurveEditor({ points, onChange }: { points: CurvePoint[]; onChange: (p: CurvePoint[]) => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const S = 200

  useEffect(() => {
    const c = ref.current
    if (!c) return
    const ctx = c.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, S, S)
    // 网格
    ctx.strokeStyle = '#3a3a3a'
    ctx.lineWidth = 1
    for (let i = 1; i < 4; i++) {
      ctx.beginPath(); ctx.moveTo((S / 4) * i, 0); ctx.lineTo((S / 4) * i, S); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(0, (S / 4) * i); ctx.lineTo(S, (S / 4) * i); ctx.stroke()
    }
    // 曲线
    const lut = buildCurveLut(points)
    ctx.strokeStyle = '#d9d9d9'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    for (let x = 0; x < 256; x++) {
      const px = (x / 255) * S
      const py = S - (lut[x] / 255) * S
      if (x === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.stroke()
    // 控制点
    for (const p of points) {
      ctx.fillStyle = '#f5a623'
      ctx.beginPath()
      ctx.arc((p.x / 255) * S, S - (p.y / 255) * S, 4.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = '#000'
      ctx.stroke()
    }
  }, [points])

  const toData = (e: React.PointerEvent): CurvePoint => {
    const rect = ref.current?.getBoundingClientRect()
    const x = clamp(Math.round(((e.clientX - (rect?.left ?? 0)) / (rect?.width ?? S)) * 255), 0, 255)
    const y = clamp(Math.round((1 - (e.clientY - (rect?.top ?? 0)) / (rect?.height ?? S)) * 255), 0, 255)
    return { x, y }
  }

  return (
    <div className="flex flex-col items-center gap-1">
      <canvas
        ref={ref}
        width={S}
        height={S}
        className="border border-neutral-700 cursor-crosshair rounded-sm"
        onPointerDown={e => {
          const p = toData(e)
          const idx = points.findIndex(pt => Math.abs(pt.x - p.x) < 12 && Math.abs(pt.y - p.y) < 12)
          if (idx >= 0) {
            setDragIdx(idx)
          } else {
            const next = [...points, p].sort((a, b) => a.x - b.x)
            onChange(next)
            setDragIdx(next.findIndex(pt => pt.x === p.x))
          }
          ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
        }}
        onPointerMove={e => {
          if (dragIdx === null) return
          const p = toData(e)
          const next = points.map((pt, i) => (i === dragIdx ? { x: i === 0 || i === points.length - 1 ? pt.x : p.x, y: p.y } : pt))
          next.sort((a, b) => a.x - b.x)
          onChange(next)
        }}
        onPointerUp={() => setDragIdx(null)}
        data-testid="curve-editor"
      />
      <div className="flex gap-1">
        <Button variant="outline" size="sm" className="h-6 text-[11px] border-neutral-600" onClick={() => onChange([{ x: 0, y: 0 }, { x: 255, y: 255 }])}>复位</Button>
        <Button
          variant="outline"
          size="sm"
          className="h-6 text-[11px] border-neutral-600"
          onClick={() => { if (points.length > 2) { const mid = [...points].sort((a, b) => a.x - b.x); mid.splice(Math.floor(mid.length / 2), 1); onChange(mid) } }}
        >删除点</Button>
      </div>
    </div>
  )
}

export function PropertiesPanel() {
  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId) ?? null)
  const setAdjustParams = useEditor(s => s.setAdjustParams)
  const setCurvePointsStore = useEditor(s => s.setCurvePoints)
  const commitAdjustParams = useEditor(s => s.commitAdjustParams)
  const [curveLocal, setCurveLocal] = useState<CurvePoint[] | null>(null)

  const activeLayerId = doc?.activeLayerId ?? null
  // 切换图层时必须清空本地曲线草稿，否则会显示上一个图层的曲线
  useEffect(() => { setCurveLocal(null) }, [activeLayerId])

  if (!doc) return <div className="p-3 text-[11px] text-neutral-500">未打开文档</div>
  // 组内递归：曾用 doc.layers.find 只查顶层，选中组内图层时属性面板恒提示「未选中图层」
  const layer = getActiveLayer(doc)

  if (!layer) return <div className="p-3 text-[11px] text-neutral-500">未选中图层</div>

  if (layer.kind === 'adjustment') {
    const defs = PARAM_DEFS[layer.adjustment]
    const pts: CurvePoint[] = curveLocal ?? ((layer as unknown as { curvePoints?: CurvePoint[] }).curvePoints ?? [{ x: 0, y: 0 }, { x: 255, y: 255 }])
    return (
      <div className="p-2.5 flex flex-col gap-2" data-testid="properties-adjustment">
        <div className="text-[12px] text-neutral-200 font-medium">{layer.name}</div>
        {layer.adjustment === 'curves' ? (
          <CurveEditor
            points={pts}
            onChange={(p) => {
              setCurveLocal(p)
              setCurvePointsStore(layer.id, p)
            }}
          />
        ) : defs.length === 0 ? (
          <div className="text-[11px] text-neutral-500">该调整无参数</div>
        ) : (
          defs.map(d => (
            <div key={d.key} className="flex items-center gap-2">
              <span className="text-[10px] text-neutral-400 w-[64px] shrink-0">{d.label}</span>
              <Slider
                value={[layer.params[d.key] ?? 0]}
                min={d.min}
                max={d.max}
                step={d.step ?? 1}
                onValueChange={v => setAdjustParams(layer.id, { [d.key]: v[0] })}
                onValueCommit={() => commitAdjustParams(layer.id)}
                className="flex-1"
              />
              <Input
                type="number"
                value={layer.params[d.key] ?? 0}
                step={d.step ?? 1}
                onChange={e => setAdjustParams(layer.id, { [d.key]: Number(e.target.value) })}
                onBlur={() => commitAdjustParams(layer.id)}
                className="h-6 w-14 text-[11px] bg-neutral-800 border-neutral-700 px-1"
              />
            </div>
          ))
        )}
        <Button
          variant="outline"
          size="sm"
          className="h-6 text-[11px] border-neutral-600 self-start"
          onClick={() => {
            // 复位为**该调整类型**的默认值（曾硬编码 brightness/contrast，
            // 对色阶/色相饱和度等既无效又会污染 params 写入无关键）
            const meta = ADJUSTMENTS.find(a => a.kind === layer.adjustment)
            if (meta) setAdjustParams(layer.id, { ...meta.defaults })
            setCurveLocal(null)
            commitAdjustParams(layer.id)
          }}
        >复位参数</Button>
      </div>
    )
  }

  return (
    <div className="p-2.5 flex flex-col gap-1.5 text-[11px] text-neutral-400" data-testid="properties-info">
      <div className="text-[12px] text-neutral-200 font-medium">{layer.name}</div>
      <InfoRow k="类型" v={layer.kind === 'pixel' ? '像素图层' : layer.kind === 'group' ? '图层组' : '文字图层'} />
      <InfoRow k="可见" v={layer.visible ? '是' : '否'} />
      <InfoRow k="不透明度" v={`${Math.round(layer.opacity)}%`} />
      {layer.kind === 'pixel' && (
        <div className="mt-2 border-t border-neutral-700 pt-2" data-testid="smart-filters">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-neutral-300 font-medium">智能滤镜</span>
            <select
              className="h-5 bg-neutral-800 border border-neutral-700 rounded text-[10px] text-neutral-200"
              aria-label="添加智能滤镜"
              value=""
              onChange={e => {
                const v = e.target.value
                if (!v) return
                const meta = SMART_FILTER_PRESETS.find(m => m.op === v)
                if (meta) useEditor.getState().addSmartFilter(meta.op, meta.label, { ...meta.params })
              }}
            >
              <option value="">添加滤镜…</option>
              {SMART_FILTER_PRESETS.map(m => (
                <option key={m.op} value={m.op}>{m.label}</option>
              ))}
            </select>
          </div>
          {(layer.smartFilters ?? []).map(f => (
            <div key={f.id} className="flex items-center gap-2 py-1 text-[11px]" data-testid={`smart-filter-${f.label}`}>
              <input
                type="checkbox"
                checked={f.enabled}
                aria-label={`启用 ${f.label}`}
                onChange={e => useEditor.getState().toggleSmartFilter(f.id, e.target.checked)}
                className="size-3"
              />
              <span className={cn('flex-1 truncate', !f.enabled && 'text-neutral-500 line-through')}>{f.label}</span>
              <button type="button" className="text-neutral-500 hover:text-red-400" aria-label={`删除 ${f.label}`} onClick={() => useEditor.getState().removeSmartFilter(f.id)}>✕</button>
            </div>
          ))}
          {(layer.smartFilters ?? []).length === 0 && <div className="text-[10px] text-neutral-500">无 — 添加后在内容上非破坏生效</div>}
        </div>
      )}
      <InfoRow k="混合模式" v={layer.blendMode} />
      {layer.kind === 'pixel' && <InfoRow k="画布" v={`${layer.canvas.width} × ${layer.canvas.height}`} />}
      {layer.kind === 'text' && <InfoRow k="字号" v={`${layer.fontSize}px`} />}
      {layer.kind === 'group' && <InfoRow k="子图层" v={String(layer.children.length)} />}
      <InfoRow k="文档" v={`${doc.width} × ${doc.height}`} />
      <div className="text-[10px] text-neutral-600 mt-1">调整图层可在“调整”面板创建</div>
    </div>
  )
}

function InfoRow({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between">
      <span>{k}</span>
      <span className={cn('text-neutral-300')}>{v}</span>
    </div>
  )
}
