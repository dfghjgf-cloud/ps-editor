'use client'

// 接线：在 DialogHost.tsx 中 if (id === 'layer-style') return <LayerStyleDialog />

/**
 * LayerStyleDialog.tsx — 图层样式对话框（投影 / 外发光 / 描边，对照 spec/dialogs.md §图层样式）
 * 独立组件：由集成方按 DialogId 条件渲染，本组件内部再做 open 兼容校验。
 */
import { useState } from 'react'
import { useEditor } from '@/lib/editor/store'
import type { LayerStyle } from '@/lib/editor/types'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Checkbox } from '@/components/ui/checkbox'
import { Slider } from '@/components/ui/slider'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { getActiveLayer } from '@/lib/editor/layerTree'

interface DropShadowForm { color: string; blur: number; offsetX: number; offsetY: number; opacity: number }
interface OuterGlowForm { color: string; blur: number; opacity: number }
interface StrokeForm { color: string; width: number }

const DS_DEFAULT: DropShadowForm = { color: '#000000', blur: 10, offsetX: 5, offsetY: 5, opacity: 75 }
const OG_DEFAULT: OuterGlowForm = { color: '#ffff66', blur: 12, opacity: 60 }
const STROKE_DEFAULT: StrokeForm = { color: '#ff0000', width: 3 }

function clampNum(v: number, lo: number, hi: number): number {
  return Number.isNaN(v) ? lo : Math.max(lo, Math.min(hi, v))
}

/** 从 store 读取当前活动像素图层的样式（无/非像素层 → null） */
function readActiveStyle(): { style: LayerStyle | null; isPixel: boolean } {
  const root = useEditor.getState()
  const doc = root.docs.find(d => d.id === root.activeDocId)
  const layer = doc ? getActiveLayer(doc) : undefined
  if (layer && layer.kind === 'pixel') return { style: layer.style, isPixel: true }
  return { style: null, isPixel: false }
}

interface InnerShadowForm { color: string; blur: number; offsetX: number; offsetY: number; opacity: number }
interface InnerGlowForm { color: string; blur: number; opacity: number }
interface BevelForm { depth: number; opacity: number }
interface ColorOverlayForm { color: string; opacity: number }
interface GradientOverlayForm { colorA: string; colorB: string; opacity: number; angle: number }
interface SatinForm { color: string; opacity: number; offsetX: number; offsetY: number }

const IS_DEFAULT: InnerShadowForm = { color: '#000000', blur: 10, offsetX: 4, offsetY: 4, opacity: 60 }
const IG_DEFAULT: InnerGlowForm = { color: '#a0d8ff', blur: 10, opacity: 50 }
const BEVEL_DEFAULT: BevelForm = { depth: 60, opacity: 70 }
const CO_DEFAULT: ColorOverlayForm = { color: '#ff8800', opacity: 70 }
const GO_DEFAULT: GradientOverlayForm = { colorA: '#ffcc00', colorB: '#8833cc', opacity: 80, angle: 90 }
const SATIN_DEFAULT: SatinForm = { color: '#440000', opacity: 45, offsetX: 8, offsetY: 8 }

interface StyleForm {
  ds: DropShadowForm
  og: OuterGlowForm
  stroke: StrokeForm
  is: InnerShadowForm
  ig: InnerGlowForm
  bevel: BevelForm
  co: ColorOverlayForm
  go: GradientOverlayForm
  satin: SatinForm
  enDs: boolean
  enOg: boolean
  enStroke: boolean
  enIs: boolean
  enIg: boolean
  enBevel: boolean
  enCo: boolean
  enGo: boolean
  enSatin: boolean
}

/** 表单初始值：有样式则启用对应节，无样式则全部未启用并用默认值 */
function formsFromStyle(style: LayerStyle | null): StyleForm {
  return {
    ds: style?.dropShadow ? { ...style.dropShadow } : { ...DS_DEFAULT },
    og: style?.outerGlow ? { ...style.outerGlow } : { ...OG_DEFAULT },
    stroke: style?.stroke ? { ...style.stroke } : { ...STROKE_DEFAULT },
    is: style?.innerShadow ? { ...style.innerShadow } : { ...IS_DEFAULT },
    ig: style?.innerGlow ? { ...style.innerGlow } : { ...IG_DEFAULT },
    bevel: style?.bevel ? { ...style.bevel } : { ...BEVEL_DEFAULT },
    co: style?.colorOverlay ? { ...style.colorOverlay } : { ...CO_DEFAULT },
    go: style?.gradientOverlay ? { ...style.gradientOverlay } : { ...GO_DEFAULT },
    satin: style?.satin ? { ...style.satin } : { ...SATIN_DEFAULT },
    enDs: !!style?.dropShadow,
    enOg: !!style?.outerGlow,
    enStroke: !!style?.stroke,
    enIs: !!style?.innerShadow,
    enIg: !!style?.innerGlow,
    enBevel: !!style?.bevel,
    enCo: !!style?.colorOverlay,
    enGo: !!style?.gradientOverlay,
    enSatin: !!style?.satin,
  }
}

function ColorRow({ label, value, onChange, disabled }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center gap-2 py-1">
      <span className="text-[12px] text-neutral-400 w-[60px] shrink-0">{label}</span>
      <input
        type="color"
        value={value}
        disabled={disabled}
        onChange={e => onChange(e.target.value)}
        aria-label={label}
        className={cn('h-7 w-9 rounded bg-transparent cursor-pointer', disabled && 'opacity-40 cursor-not-allowed')}
      />
      <span className="text-[11px] text-neutral-400 font-mono">{value}</span>
    </div>
  )
}

function SliderRow({ label, value, min, max, onChange, disabled }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center gap-2 py-1">
      <span className="text-[12px] text-neutral-400 w-[60px] shrink-0">{label}</span>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={1}
        disabled={disabled}
        onValueChange={v => onChange(clampNum(v[0], min, max))}
        className="flex-1"
      />
      <Input
        type="number"
        value={value}
        min={min}
        max={max}
        disabled={disabled}
        onChange={e => onChange(clampNum(Number(e.target.value), min, max))}
        className="h-7 w-14 text-[12px] bg-neutral-800 border-neutral-700"
      />
    </div>
  )
}

function StyleSection({ label, checked, onCheckedChange, children }: { label: string; checked: boolean; onCheckedChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <div className={cn('border rounded p-3', checked ? 'border-neutral-600' : 'border-neutral-700')}>
      <label className="flex items-center gap-2 text-[12px] text-neutral-200 cursor-pointer select-none">
        <Checkbox checked={checked} onCheckedChange={v => onCheckedChange(v === true)} className="size-3.5" aria-label={`启用${label}`} />
        {label}
      </label>
      <div className={cn('mt-2 border-t border-neutral-700 pt-1', !checked && 'pointer-events-none opacity-40')}>
        {children}
      </div>
    </div>
  )
}

export function LayerStyleDialog() {
  const dialog = useEditor(s => s.dialog)
  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId))
  const closeDialog = useEditor(s => s.closeDialog)
  const setLayerStyle = useEditor(s => s.setLayerStyle)

  // 组内递归：曾用 doc.layers.find 只查顶层，图层组内的像素层读不到样式（表单恒为空）
  const layer = doc ? getActiveLayer(doc) : null
  const isPixel = layer?.kind === 'pixel'
  const open = dialog?.id === 'layer-style'

  const [form, setForm] = useState<StyleForm>(() => formsFromStyle(readActiveStyle().style))
  const [lastOpen, setLastOpen] = useState(open)

  // 对话框打开瞬间按当前图层样式重置表单（渲染期状态调整模式，兼容两种接线方式：
  // 按 DialogId 条件挂载与持续挂载，参见 React 文档 "You Might Not Need an Effect"）
  if (open !== lastOpen) {
    setLastOpen(open)
    if (open) setForm(formsFromStyle(readActiveStyle().style))
  }

  if (!open) return null

  const handleConfirm = () => {
    if (!layer || layer.kind !== 'pixel') return
    let style: LayerStyle | null = null
    const anyOn = form.enDs || form.enOg || form.enStroke || form.enIs || form.enIg || form.enBevel || form.enCo || form.enGo || form.enSatin
    if (anyOn) {
      style = {}
      if (form.enDs) style.dropShadow = { color: form.ds.color, blur: form.ds.blur, offsetX: form.ds.offsetX, offsetY: form.ds.offsetY, opacity: form.ds.opacity }
      if (form.enOg) style.outerGlow = { color: form.og.color, blur: form.og.blur, opacity: form.og.opacity }
      if (form.enStroke) style.stroke = { color: form.stroke.color, width: form.stroke.width }
      if (form.enIs) style.innerShadow = { ...form.is }
      if (form.enIg) style.innerGlow = { ...form.ig }
      if (form.enBevel) style.bevel = { ...form.bevel }
      if (form.enCo) style.colorOverlay = { ...form.co }
      if (form.enGo) style.gradientOverlay = { ...form.go }
      if (form.enSatin) style.satin = { ...form.satin }
    }
    setLayerStyle(layer.id, style)
    closeDialog()
  }

  return (
    <Dialog open onOpenChange={o => { if (!o) closeDialog() }}>
      <DialogContent
        aria-describedby={undefined}
        className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[420px] max-h-[85vh] overflow-y-auto"
        data-testid="dialog-layer-style"
      >
        <DialogHeader><DialogTitle className="text-[14px]">图层样式</DialogTitle></DialogHeader>
        <div className="space-y-2">
          <StyleSection label="投影" checked={form.enDs} onCheckedChange={v => setForm({ ...form, enDs: v })}>
            <ColorRow label="颜色" value={form.ds.color} onChange={v => setForm({ ...form, ds: { ...form.ds, color: v } })} disabled={!form.enDs} />
            <SliderRow label="模糊" value={form.ds.blur} min={0} max={50} onChange={v => setForm({ ...form, ds: { ...form.ds, blur: v } })} disabled={!form.enDs} />
            <SliderRow label="X 位移" value={form.ds.offsetX} min={-50} max={50} onChange={v => setForm({ ...form, ds: { ...form.ds, offsetX: v } })} disabled={!form.enDs} />
            <SliderRow label="Y 位移" value={form.ds.offsetY} min={-50} max={50} onChange={v => setForm({ ...form, ds: { ...form.ds, offsetY: v } })} disabled={!form.enDs} />
            <SliderRow label="不透明度" value={form.ds.opacity} min={0} max={100} onChange={v => setForm({ ...form, ds: { ...form.ds, opacity: v } })} disabled={!form.enDs} />
          </StyleSection>
          <StyleSection label="外发光" checked={form.enOg} onCheckedChange={v => setForm({ ...form, enOg: v })}>
            <ColorRow label="颜色" value={form.og.color} onChange={v => setForm({ ...form, og: { ...form.og, color: v } })} disabled={!form.enOg} />
            <SliderRow label="模糊" value={form.og.blur} min={0} max={50} onChange={v => setForm({ ...form, og: { ...form.og, blur: v } })} disabled={!form.enOg} />
            <SliderRow label="不透明度" value={form.og.opacity} min={0} max={100} onChange={v => setForm({ ...form, og: { ...form.og, opacity: v } })} disabled={!form.enOg} />
          </StyleSection>
          <StyleSection label="描边" checked={form.enStroke} onCheckedChange={v => setForm({ ...form, enStroke: v })}>
            <ColorRow label="颜色" value={form.stroke.color} onChange={v => setForm({ ...form, stroke: { ...form.stroke, color: v } })} disabled={!form.enStroke} />
            <SliderRow label="宽度" value={form.stroke.width} min={1} max={20} onChange={v => setForm({ ...form, stroke: { ...form.stroke, width: v } })} disabled={!form.enStroke} />
          </StyleSection>
          <StyleSection label="内阴影" checked={form.enIs} onCheckedChange={v => setForm({ ...form, enIs: v })}>
            <ColorRow label="颜色" value={form.is.color} onChange={v => setForm({ ...form, is: { ...form.is, color: v } })} />
            <SliderRow label="模糊" value={form.is.blur} min={0} max={50} onChange={v => setForm({ ...form, is: { ...form.is, blur: v } })} />
            <SliderRow label="X 位移" value={form.is.offsetX} min={-50} max={50} onChange={v => setForm({ ...form, is: { ...form.is, offsetX: v } })} />
            <SliderRow label="Y 位移" value={form.is.offsetY} min={-50} max={50} onChange={v => setForm({ ...form, is: { ...form.is, offsetY: v } })} />
            <SliderRow label="不透明度" value={form.is.opacity} min={0} max={100} onChange={v => setForm({ ...form, is: { ...form.is, opacity: v } })} />
          </StyleSection>
          <StyleSection label="内发光" checked={form.enIg} onCheckedChange={v => setForm({ ...form, enIg: v })}>
            <ColorRow label="颜色" value={form.ig.color} onChange={v => setForm({ ...form, ig: { ...form.ig, color: v } })} />
            <SliderRow label="模糊" value={form.ig.blur} min={0} max={50} onChange={v => setForm({ ...form, ig: { ...form.ig, blur: v } })} />
            <SliderRow label="不透明度" value={form.ig.opacity} min={0} max={100} onChange={v => setForm({ ...form, ig: { ...form.ig, opacity: v } })} />
          </StyleSection>
          <StyleSection label="斜面浮雕（简化）" checked={form.enBevel} onCheckedChange={v => setForm({ ...form, enBevel: v })}>
            <SliderRow label="深度" value={form.bevel.depth} min={1} max={100} onChange={v => setForm({ ...form, bevel: { ...form.bevel, depth: v } })} />
            <SliderRow label="不透明度" value={form.bevel.opacity} min={0} max={100} onChange={v => setForm({ ...form, bevel: { ...form.bevel, opacity: v } })} />
          </StyleSection>
          <StyleSection label="颜色叠加" checked={form.enCo} onCheckedChange={v => setForm({ ...form, enCo: v })}>
            <ColorRow label="颜色" value={form.co.color} onChange={v => setForm({ ...form, co: { ...form.co, color: v } })} />
            <SliderRow label="不透明度" value={form.co.opacity} min={0} max={100} onChange={v => setForm({ ...form, co: { ...form.co, opacity: v } })} />
          </StyleSection>
          <StyleSection label="渐变叠加" checked={form.enGo} onCheckedChange={v => setForm({ ...form, enGo: v })}>
            <div className="flex items-center gap-2 py-1">
              <input type="color" aria-label="渐变起始色" value={form.go.colorA} onChange={e => setForm({ ...form, go: { ...form.go, colorA: e.target.value } })} className="h-7 w-9 rounded bg-transparent cursor-pointer" />
              <span className="text-[11px] text-neutral-500">→</span>
              <input type="color" aria-label="渐变结束色" value={form.go.colorB} onChange={e => setForm({ ...form, go: { ...form.go, colorB: e.target.value } })} className="h-7 w-9 rounded bg-transparent cursor-pointer" />
            </div>
            <SliderRow label="角度" value={form.go.angle} min={0} max={360} onChange={v => setForm({ ...form, go: { ...form.go, angle: v } })} />
            <SliderRow label="不透明度" value={form.go.opacity} min={0} max={100} onChange={v => setForm({ ...form, go: { ...form.go, opacity: v } })} />
          </StyleSection>
          <StyleSection label="光泽" checked={form.enSatin} onCheckedChange={v => setForm({ ...form, enSatin: v })}>
            <ColorRow label="颜色" value={form.satin.color} onChange={v => setForm({ ...form, satin: { ...form.satin, color: v } })} />
            <SliderRow label="X 位移" value={form.satin.offsetX} min={-50} max={50} onChange={v => setForm({ ...form, satin: { ...form.satin, offsetX: v } })} />
            <SliderRow label="Y 位移" value={form.satin.offsetY} min={-50} max={50} onChange={v => setForm({ ...form, satin: { ...form.satin, offsetY: v } })} />
            <SliderRow label="不透明度" value={form.satin.opacity} min={0} max={100} onChange={v => setForm({ ...form, satin: { ...form.satin, opacity: v } })} />
          </StyleSection>
        </div>
        {layer && !isPixel && <div className="text-[11px] text-neutral-500">图层样式仅支持像素图层</div>}
        <DialogFooter>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={closeDialog}>取消</Button>
          <Button
            className="h-7 text-[12px]"
            data-testid="layer-style-confirm"
            disabled={!isPixel}
            onClick={handleConfirm}
          >确定</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
