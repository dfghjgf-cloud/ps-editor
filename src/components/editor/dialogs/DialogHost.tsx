'use client'

/**
 * DialogHost.tsx — 对话框宿主（对照 spec/dialogs.md 全部对话框参数清单与默认值）
 * 滤镜/文件对话框已拆分至 FilterDialogWorker.tsx / FileDialogs.tsx（组件 ≤400 行约束）
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useEditor } from '@/lib/editor/store'
import { ADJUSTMENTS, type AdjustmentKind, type CurvePoint, type DialogId } from '@/lib/editor/types'
import { getLayer, getActiveLayer, getActiveTextLayer } from '@/lib/editor/layerTree'
import { SHORTCUT_GROUPS } from '@/lib/editor/shortcuts'
import { Slider } from '@/components/ui/slider'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CurveEditor } from '../panels/PropertiesPanel'
import { LiquifyDialog } from './LiquifyDialog'
import { LayerStyleDialog } from './LayerStyleDialog'
import { FilterDialog } from './FilterDialogWorker'
import { FileOpenDialog, RestoreSessionDialog, ConfirmCloseDialog } from './FileDialogs'
import { cn } from '@/lib/utils'

// ---------------- 通用控件 ----------------
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-1">
      <Label className="text-[12px] text-neutral-400 w-[92px] shrink-0">{label}</Label>
      <div className="flex-1 flex items-center gap-2">{children}</div>
    </div>
  )
}

function NumInput({ value, onChange, min, max, step = 1, className }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; className?: string }) {
  return (
    <Input
      type="number"
      value={value}
      min={min}
      max={max}
      step={step}
      onChange={e => onChange(Number(e.target.value))}
      className={cn('h-7 text-[12px] bg-neutral-800 border-neutral-700 w-full', className)}
    />
  )
}

function SliderNum({ value, onChange, min, max, step = 1 }: { value: number; onChange: (v: number) => void; min: number; max: number; step?: number }) {
  return (
    <>
      <Slider value={[value]} min={min} max={max} step={step} onValueChange={v => onChange(v[0])} className="flex-1" />
      <span className="text-[11px] text-neutral-300 w-10 text-right tabular-nums">{Math.round(value * 100) / 100}</span>
    </>
  )
}

// ---------------- 对话框组件 ----------------
function NewDocDialog() {
  const closeDialog = useEditor(s => s.closeDialog)
  const newDoc = useEditor(s => s.newDoc)
  const [name, setName] = useState('')
  const [w, setW] = useState(1280)
  const [h, setH] = useState(800)
  const [bg, setBg] = useState<string>('white')
  const [customColor, setCustomColor] = useState('#3a3a3a')

  const presets: Array<{ label: string; w: number; h: number }> = [
    { label: '默认 Photoshop 大小', w: 1280, h: 800 },
    { label: '640 × 480', w: 640, h: 480 },
    { label: '800 × 600', w: 800, h: 600 },
    { label: '1920 × 1080', w: 1920, h: 1080 },
    { label: '2048 × 2048', w: 2048, h: 2048 },
  ]

  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[380px]" data-testid="dialog-new-doc">
        <DialogHeader><DialogTitle className="text-[14px]">新建文档</DialogTitle></DialogHeader>
        <Row label="名称"><Input value={name} onChange={e => setName(e.target.value)} placeholder="未标题-1" className="h-7 text-[12px] bg-neutral-800 border-neutral-700" /></Row>
        <Row label="预设大小">
          <Select onValueChange={v => { const p = presets.find(x => x.label === v); if (p) { setW(p.w); setH(p.h) } }}>
            <SelectTrigger className="h-7 text-[12px] bg-neutral-800 border-neutral-700"><SelectValue placeholder="自定" /></SelectTrigger>
            <SelectContent className="bg-[#2b2b2b] border-neutral-700 text-[12px]">
              {presets.map(p => <SelectItem key={p.label} value={p.label}>{p.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </Row>
        <Row label="宽度 (px)"><NumInput value={w} onChange={v => setW(Math.max(16, Math.min(4096, v)))} min={16} max={4096} /></Row>
        <Row label="高度 (px)"><NumInput value={h} onChange={v => setH(Math.max(16, Math.min(4096, v)))} min={16} max={4096} /></Row>
        <Row label="分辨率"><span className="text-[12px] text-neutral-400">72 PPI（Web）</span></Row>
        <Row label="颜色模式"><span className="text-[12px] text-neutral-400">RGB / 8 位</span></Row>
        <Row label="背景内容">
          <RadioGroup value={bg} onValueChange={setBg} className="flex gap-3">
            <label className="flex items-center gap-1 text-[12px]"><RadioGroupItem value="white" className="size-3.5" />白色</label>
            <label className="flex items-center gap-1 text-[12px]"><RadioGroupItem value="black" className="size-3.5" />黑色</label>
            <label className="flex items-center gap-1 text-[12px]"><RadioGroupItem value="transparent" className="size-3.5" />透明</label>
            <label className="flex items-center gap-1 text-[12px]"><RadioGroupItem value="custom" className="size-3.5" />自定</label>
          </RadioGroup>
          {bg === 'custom' && <input type="color" value={customColor} onChange={e => setCustomColor(e.target.value)} className="h-7 w-8 bg-transparent" aria-label="自定背景色" />}
        </Row>
        <DialogFooter>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={closeDialog}>取消</Button>
          <Button
            className="h-7 text-[12px]"
            data-testid="new-doc-confirm"
            onClick={() => {
              const st = useEditor.getState()
              const bgHex = bg === 'white' ? '#ffffff' : bg === 'black' ? '#000000' : bg === 'custom' ? customColor : null
              st.newDoc(name || `未标题-${st.docCounter}`, w, h, bgHex)
              closeDialog()
            }}
          >创建</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ImageSizeDialog() {
  const closeDialog = useEditor(s => s.closeDialog)
  const imageSize = useEditor(s => s.imageSize)
  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId))
  const [w, setW] = useState(doc?.width ?? 1000)
  const [h, setH] = useState(doc?.height ?? 1000)
  const [lock, setLock] = useState(true)
  if (!doc) return null
  const ratio = doc.width / doc.height
  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[340px]">
        <DialogHeader><DialogTitle className="text-[14px]">图像大小</DialogTitle></DialogHeader>
        <div className="text-[11px] text-neutral-400">当前：{doc.width} × {doc.height} px</div>
        <Row label="宽度 (px)">
          <NumInput value={w} onChange={v => { setW(v); if (lock) setH(Math.round(v / ratio)) }} min={1} max={4096} />
        </Row>
        <Row label="高度 (px)">
          <NumInput value={h} onChange={v => { setH(v); if (lock) setW(Math.round(v * ratio)) }} min={1} max={4096} />
        </Row>
        <label className="flex items-center gap-2 text-[12px]">
          <Checkbox checked={lock} onCheckedChange={v => setLock(!!v)} className="size-3.5" />保持比例
        </label>
        <div className="text-[11px] text-neutral-500">缩放方法：两次立方（较好）</div>
        <DialogFooter>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={closeDialog}>取消</Button>
          <Button className="h-7 text-[12px]" onClick={() => { imageSize(Math.max(1, Math.min(4096, w)), Math.max(1, Math.min(4096, h))); closeDialog() }}>确定</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CanvasSizeDialog() {
  const closeDialog = useEditor(s => s.closeDialog)
  const canvasSize = useEditor(s => s.canvasSize)
  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId))
  const [w, setW] = useState(doc?.width ?? 1000)
  const [h, setH] = useState(doc?.height ?? 1000)
  const [anchor, setAnchor] = useState('center')
  if (!doc) return null
  const anchors = ['nw', 'n', 'ne', 'w', 'center', 'e', 'sw', 's', 'se']
  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[340px]">
        <DialogHeader><DialogTitle className="text-[14px]">画布大小</DialogTitle></DialogHeader>
        <div className="text-[11px] text-neutral-400">当前：{doc.width} × {doc.height} px（不重采样）</div>
        <Row label="宽度 (px)"><NumInput value={w} onChange={v => setW(Math.max(1, Math.min(4096, v)))} min={1} max={4096} /></Row>
        <Row label="高度 (px)"><NumInput value={h} onChange={v => setH(Math.max(1, Math.min(4096, v)))} min={1} max={4096} /></Row>
        <Row label="定位">
          <div className="grid grid-cols-3 gap-0.5">
            {anchors.map(a => (
              <button
                key={a}
                type="button"
                className={cn('w-7 h-7 rounded-sm border text-[10px]', anchor === a ? 'bg-neutral-500 border-neutral-400' : 'bg-neutral-800 border-neutral-700 hover:bg-neutral-700')}
                onClick={() => setAnchor(a)}
                aria-label={`锚点 ${a}`}
              >▣</button>
            ))}
          </div>
        </Row>
        <DialogFooter>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={closeDialog}>取消</Button>
          <Button className="h-7 text-[12px]" onClick={() => { canvasSize(w, h, anchor as 'nw'); closeDialog() }}>确定</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ExportDialog() {
  const closeDialog = useEditor(s => s.closeDialog)
  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId))
  const [format, setFormat] = useState<'png' | 'jpeg' | 'webp'>('png')
  const [quality, setQuality] = useState(90)
  const [scale, setScale] = useState(100)
  const [name, setName] = useState('')
  const [bg, setBg] = useState('#ffffff')
  const [selectionOnly, setSelectionOnly] = useState(false)
  const [estimate, setEstimate] = useState<string | null>(null)
  if (!doc) return null

  const doExport = (): void => {
    // 导出参数：文件名 / 缩放 / 垫底色 / 选区导出（P1.10）
    useEditor.getState().exportAs(format, quality, {
      filename: (name.trim() || doc.name),
      scalePct: scale,
      background: format === 'png' ? null : bg,
      selectionBounds: selectionOnly && doc.selection ? doc.selection.bounds : null,
    })
    closeDialog()
  }

  const runEstimate = (): void => {
    // 体积预估：按导出参数生成一次 Blob 读 size（不落盘）
    const st = useEditor.getState()
    st.exportAs(format, quality, {
      filename: '',
      scalePct: scale,
      background: format === 'png' ? null : bg,
      selectionBounds: selectionOnly && doc.selection ? doc.selection.bounds : null,
      silent: true,
      onBlob: (blob: Blob) => setEstimate(`约 ${(blob.size / 1024).toFixed(0)} KB`),
    })
  }

  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[380px]" data-testid="dialog-export">
        <DialogHeader><DialogTitle className="text-[14px]">导出为</DialogTitle></DialogHeader>
        <Row label="文件名">
          <Input value={name} onChange={e => setName(e.target.value)} placeholder={doc.name} className="h-7 text-[12px] bg-neutral-800 border-neutral-700" />
        </Row>
        <Row label="格式">
          <Select value={format} onValueChange={v => setFormat(v as 'png')}>
            <SelectTrigger className="h-7 text-[12px] bg-neutral-800 border-neutral-700"><SelectValue /></SelectTrigger>
            <SelectContent className="bg-[#2b2b2b] border-neutral-700 text-[12px]">
              <SelectItem value="png">PNG（含透明）</SelectItem>
              <SelectItem value="jpeg">JPEG</SelectItem>
              <SelectItem value="webp">WebP</SelectItem>
            </SelectContent>
          </Select>
        </Row>
        {format !== 'png' && (
          <Row label="质量"><SliderNum value={quality} onChange={setQuality} min={1} max={100} /></Row>
        )}
        {format !== 'png' && (
          <Row label="垫底色">
            <input type="color" value={bg} onChange={e => setBg(e.target.value)} aria-label="JPEG/WebP 垫底色" className="h-7 w-10 bg-transparent cursor-pointer" />
          </Row>
        )}
        <Row label="缩放"><SliderNum value={scale} onChange={setScale} min={10} max={400} /></Row>
        <label className="flex items-center gap-2 text-[12px]">
          <Checkbox checked={selectionOnly} onCheckedChange={v => setSelectionOnly(v === true)} disabled={!doc.selection} className="size-3.5" />
          仅导出选区（{doc.selection ? `${Math.round(doc.selection.bounds.x1 - doc.selection.bounds.x0)}×${Math.round(doc.selection.bounds.y1 - doc.selection.bounds.y0)}` : '无选区'}）
        </label>
        <div className="text-[11px] text-neutral-500">
          尺寸：{Math.round(doc.width * scale / 100)} × {Math.round(doc.height * scale / 100)}
          {estimate && <span className="ml-2 text-sky-400">{estimate}</span>}
        </div>
        <DialogFooter>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={runEstimate}>估算体积</Button>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={closeDialog}>取消</Button>
          <Button className="h-7 text-[12px]" data-testid="export-confirm" data-dialog-primary onClick={doExport}>导出</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function FillDialog() {
  const closeDialog = useEditor(s => s.closeDialog)
  const fill = useEditor(s => s.fill)
  const foreground = useEditor(s => s.foreground)
  const background = useEditor(s => s.background)
  const [choice, setChoice] = useState('fg')
  const [custom, setCustom] = useState('#808080')
  const map: Record<string, string> = { fg: foreground, bg: background, black: '#000000', white: '#ffffff', gray: '#808080', custom }
  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[320px]">
        <DialogHeader><DialogTitle className="text-[14px]">填充</DialogTitle></DialogHeader>
        <Row label="内容">
          <RadioGroup value={choice} onValueChange={setChoice} className="grid grid-cols-3 gap-2">
            <label className="flex items-center gap-1 text-[12px]"><RadioGroupItem value="fg" className="size-3.5" />前景色</label>
            <label className="flex items-center gap-1 text-[12px]"><RadioGroupItem value="bg" className="size-3.5" />背景色</label>
            <label className="flex items-center gap-1 text-[12px]"><RadioGroupItem value="black" className="size-3.5" />黑色</label>
            <label className="flex items-center gap-1 text-[12px]"><RadioGroupItem value="white" className="size-3.5" />白色</label>
            <label className="flex items-center gap-1 text-[12px]"><RadioGroupItem value="gray" className="size-3.5" />50%灰</label>
            <label className="flex items-center gap-1 text-[12px]"><RadioGroupItem value="custom" className="size-3.5" />自定</label>
          </RadioGroup>
        </Row>
        {choice === 'custom' && <input type="color" value={custom} onChange={e => setCustom(e.target.value)} className="h-7 w-8 bg-transparent" aria-label="自定颜色" />}
        <div className="text-[11px] text-neutral-500">作用范围：选区（如有）或当前图层</div>
        <DialogFooter>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={closeDialog}>取消</Button>
          <Button className="h-7 text-[12px]" onClick={() => { fill(map[choice] ?? foreground); closeDialog() }}>填充</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function StrokeDialog() {
  const closeDialog = useEditor(s => s.closeDialog)
  const strokeSelection = useEditor(s => s.strokeSelection)
  const foreground = useEditor(s => s.foreground)
  const hasSelection = useEditor(s => !!s.docs.find(d => d.id === s.activeDocId)?.selection)
  const [width, setWidth] = useState(2)
  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[320px]">
        <DialogHeader><DialogTitle className="text-[14px]">描边</DialogTitle></DialogHeader>
        {!hasSelection && <div className="text-[12px] text-amber-400/90">需要先创建选区（描边沿选区轮廓）</div>}
        <Row label="宽度 (px)"><NumInput value={width} onChange={v => setWidth(Math.max(1, Math.min(64, v)))} min={1} max={64} /></Row>
        <Row label="颜色"><span className="text-[12px] text-neutral-300">前景色</span><span className="inline-block w-6 h-6 rounded-sm border border-neutral-500" style={{ background: foreground }} /></Row>
        <DialogFooter>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={closeDialog}>取消</Button>
          <Button className="h-7 text-[12px]" disabled={!hasSelection} onClick={() => { strokeSelection(foreground, width); closeDialog() }}>描边</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function FeatherDialog() {
  const closeDialog = useEditor(s => s.closeDialog)
  const featherSelection = useEditor(s => s.featherSelection)
  const [radius, setRadius] = useState(5)
  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[300px]">
        <DialogHeader><DialogTitle className="text-[14px]">羽化选区</DialogTitle></DialogHeader>
        <Row label="羽化半径"><SliderNum value={radius} onChange={setRadius} min={0} max={250} /></Row>
        <div className="text-[11px] text-neutral-500">对当前选区边缘应用羽化过渡</div>
        <DialogFooter>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={closeDialog}>取消</Button>
          <Button className="h-7 text-[12px]" onClick={() => { featherSelection(radius); closeDialog() }}>确定</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ColorRangeDialog() {
  const closeDialog = useEditor(s => s.closeDialog)
  const colorRangeSelect = useEditor(s => s.colorRangeSelect)
  const foreground = useEditor(s => s.foreground)
  const [tol, setTol] = useState(64)
  const rgb = useMemo(() => {
    const m = /^#?([0-9a-f]{6})$/i.exec(foreground)
    if (!m) return [0, 0, 0] as [number, number, number]
    const n = parseInt(m[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255] as [number, number, number]
  }, [foreground])
  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[340px]">
        <DialogHeader><DialogTitle className="text-[14px]">色彩范围</DialogTitle></DialogHeader>
        <Row label="取样颜色">
          <span className="inline-block w-7 h-7 rounded-sm border border-neutral-500" style={{ background: foreground }} />
          <span className="text-[11px] text-neutral-400">= 前景色（可先用吸管工具在画布上取色）</span>
        </Row>
        <Row label="容差"><SliderNum value={tol} onChange={setTol} min={0} max={255} /></Row>
        <DialogFooter>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={closeDialog}>取消</Button>
          <Button className="h-7 text-[12px]" onClick={() => { colorRangeSelect([rgb[0], rgb[1], rgb[2], 255], tol); closeDialog() }}>确定</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---------------- 调整对话框 ----------------
function AdjustmentDialog({ kind, mode }: { kind: AdjustmentKind; mode: 'layer' | 'direct' }) {
  const closeDialog = useEditor(s => s.closeDialog)
  const addAdjustmentLayer = useEditor(s => s.addAdjustmentLayer)
  const applyAdjustmentDirect = useEditor(s => s.applyAdjustmentDirect)
  const meta = ADJUSTMENTS.find(a => a.kind === kind)
  const [params, setParams] = useState<Record<string, number>>(() => ({ ...meta?.defaults }))
  const [curvePoints, setCurvePoints] = useState<CurvePoint[]>([{ x: 0, y: 0 }, { x: 255, y: 255 }])

  const PARAM_DEFS: Record<string, Array<{ key: string; label: string; min: number; max: number; step?: number }>> = {
    'brightness-contrast': [{ key: 'brightness', label: '亮度', min: -150, max: 150 }, { key: 'contrast', label: '对比度', min: -150, max: 150 }],
    levels: [{ key: 'inBlack', label: '输入黑场', min: 0, max: 254 }, { key: 'gamma', label: 'Gamma', min: 0.1, max: 9.99, step: 0.01 }, { key: 'inWhite', label: '输入白场', min: 1, max: 255 }, { key: 'outBlack', label: '输出黑场', min: 0, max: 255 }, { key: 'outWhite', label: '输出白场', min: 0, max: 255 }],
    exposure: [{ key: 'exposure', label: '曝光度(EV)', min: -5, max: 5, step: 0.1 }, { key: 'offset', label: '位移', min: -100, max: 100 }, { key: 'gamma', label: 'Gamma', min: 0.1, max: 9.99, step: 0.01 }],
    vibrance: [{ key: 'vibrance', label: '自然饱和度', min: -100, max: 100 }],
    'hue-saturation': [{ key: 'hue', label: '色相', min: -180, max: 180 }, { key: 'saturation', label: '饱和度', min: -100, max: 100 }, { key: 'lightness', label: '明度', min: -100, max: 100 }],
    'color-balance': [{ key: 'red', label: '红色', min: -100, max: 100 }, { key: 'green', label: '绿色', min: -100, max: 100 }, { key: 'blue', label: '蓝色', min: -100, max: 100 }],
    'black-white': [{ key: 'red', label: '红', min: 0, max: 100 }, { key: 'green', label: '绿', min: 0, max: 100 }, { key: 'blue', label: '蓝', min: 0, max: 100 }, { key: 'constant', label: '常数', min: -100, max: 100 }],
    'photo-filter': [{ key: 'hue', label: '色相', min: 0, max: 360 }, { key: 'density', label: '密度', min: 0, max: 100 }],
    threshold: [{ key: 'level', label: '阈值色阶', min: 1, max: 255 }],
    posterize: [{ key: 'levels', label: '色阶数', min: 2, max: 255 }],
    invert: [],
    curves: [],
    'gradient-map': [],
    'channel-mixer': [{ key: 'red', label: '红色', min: -200, max: 200 }, { key: 'green', label: '绿色', min: -200, max: 200 }, { key: 'blue', label: '蓝色', min: -200, max: 200 }, { key: 'constant', label: '常数', min: -200, max: 200 }],
    'selective-color': [{ key: 'cyan', label: '青色', min: -100, max: 100 }, { key: 'magenta', label: '洋红', min: -100, max: 100 }, { key: 'yellow', label: '黄色', min: -100, max: 100 }, { key: 'black', label: '黑色', min: -100, max: 100 }],
  }

  const onOk = () => {
    if (mode === 'layer') {
      addAdjustmentLayer(kind, params)
      if (kind === 'curves') {
        const st = useEditor.getState()
        const doc = st.docs.find(d => d.id === st.activeDocId)
        const layer = doc ? getLayer(doc, doc.activeLayerId) : null
        if (layer && layer.kind === 'adjustment') {
          ;(layer as unknown as { curvePoints?: CurvePoint[] }).curvePoints = curvePoints
          st.markDirty()
        }
      }
    } else {
      applyAdjustmentDirect(kind, params, kind === 'curves' ? curvePoints : undefined)
    }
    closeDialog()
  }

  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[380px]" data-testid={`dialog-adj-${kind}`}>
        <DialogHeader>
          <DialogTitle className="text-[14px]">{meta?.label}{mode === 'layer' ? '（新建调整图层）' : ''}</DialogTitle>
          <DialogDescription className="text-[11px] text-neutral-500">
            {mode === 'layer' ? '调整图层作用于其下方全部图层，参数永久可调' : '直接应用于当前像素图层（有选区限选区）'}
          </DialogDescription>
        </DialogHeader>
        {kind === 'curves' ? (
          <CurveEditor points={curvePoints} onChange={setCurvePoints} />
        ) : PARAM_DEFS[kind]?.length === 0 ? (
          <div className="text-[12px] text-neutral-400">该调整无参数，直接应用。</div>
        ) : (
          PARAM_DEFS[kind]?.map(d => (
            <Row key={d.key} label={d.label}>
              <SliderNum value={params[d.key] ?? 0} onChange={v => setParams(p => ({ ...p, [d.key]: v }))} min={d.min} max={d.max} step={d.step ?? 1} />
            </Row>
          ))
        )}
        <DialogFooter>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={closeDialog}>取消</Button>
          <Button className="h-7 text-[12px]" data-testid="adj-confirm" onClick={onOk}>确定</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---------------- 滤镜对话框 ----------------
const FILTER_META: Record<string, { label: string; params: Array<{ key: string; label: string; min: number; max: number; step?: number; def: number }> }> = {
  'filter-gaussian': { label: '高斯模糊', params: [{ key: 'radius', label: '半径', min: 0, max: 50, step: 0.5, def: 4 }] },
  'filter-motion': { label: '动感模糊', params: [{ key: 'angle', label: '角度', min: 0, max: 360, def: 0 }, { key: 'distance', label: '距离', min: 1, max: 100, def: 10 }] },
  'filter-usm': { label: 'USM 锐化', params: [{ key: 'amount', label: '数量%', min: 0, max: 300, def: 100 }, { key: 'radius', label: '半径', min: 0, max: 20, step: 0.5, def: 2 }] },
  'filter-sharpen': { label: '锐化', params: [] },
  'filter-noise': { label: '添加杂色', params: [{ key: 'amount', label: '数量%', min: 0, max: 200, def: 20 }] },
  'filter-mosaic': { label: '马赛克', params: [{ key: 'cell', label: '单元格大小', min: 1, max: 200, def: 8 }] },
  'filter-emboss': { label: '浮雕效果', params: [{ key: 'angle', label: '角度', min: -180, max: 180, def: 135 }, { key: 'height', label: '高度', min: 1, max: 100, def: 3 }, { key: 'amount', label: '数量%', min: 1, max: 500, def: 100 }] },
  'filter-find-edges': { label: '查找边缘', params: [] },
  'filter-highpass': { label: '高反差保留', params: [{ key: 'radius', label: '半径', min: 0, max: 50, step: 0.5, def: 3 }] },
  'filter-box-blur': { label: '方框模糊', params: [{ key: 'radius', label: '半径', min: 1, max: 50, step: 0.5, def: 5 }] },
  'filter-median': { label: '中间值', params: [{ key: 'radius', label: '半径', min: 1, max: 5, def: 1 }] },
  'filter-despeckle': { label: '去斑', params: [] },
  'filter-reduce-noise': { label: '减少杂色', params: [{ key: 'strength', label: '强度%', min: 0, max: 100, def: 50 }] },
  'filter-pointillize': { label: '点状化', params: [{ key: 'cell', label: '单元格大小', min: 3, max: 100, def: 10 }] },
  'filter-mezzotint': { label: '铜版画', params: [{ key: 'density', label: '密度%', min: 1, max: 100, def: 50 }] },
  'filter-wind': { label: '风', params: [{ key: 'strength', label: '强度', min: 1, max: 100, def: 50 }, { key: 'direction', label: '方向(0左1右)', min: 0, max: 1, def: 0 }] },
  'filter-ripple': { label: '波纹', params: [{ key: 'amount', label: '数量', min: -999, max: 999, def: 100 }, { key: 'size', label: '波纹大小', min: 1, max: 50, def: 8 }] },
  'filter-spherize': { label: '球面化', params: [{ key: 'amount', label: '数量%', min: -100, max: 100, def: 50 }] },
  'filter-pinch': { label: '挤压', params: [{ key: 'amount', label: '数量%', min: -100, max: 100, def: 50 }] },
  'filter-clouds': { label: '云彩', params: [] },
  'filter-difference-clouds': { label: '分层云彩', params: [] },
  'filter-lens-flare': { label: '镜头光晕', params: [{ key: 'x', label: '亮度X', min: 0, max: 100, def: 30 }, { key: 'y', label: '亮度Y', min: 0, max: 100, def: 30 }, { key: 'brightness', label: '亮度', min: 10, max: 200, def: 100 }] },
  'filter-offset': { label: '位移', params: [{ key: 'x', label: '水平', min: -500, max: 500, def: 0 }, { key: 'y', label: '垂直', min: -500, max: 500, def: 0 }] },
  'filter-maximum': { label: '最大值', params: [{ key: 'radius', label: '半径', min: 1, max: 5, def: 1 }] },
  'filter-minimum': { label: '最小值', params: [{ key: 'radius', label: '半径', min: 1, max: 5, def: 1 }] },
  'camera-raw': {
    label: 'Camera Raw 滤镜',
    params: [
      { key: 'temp', label: '色温', min: -100, max: 100, def: 0 },
      { key: 'tint', label: '色调', min: -100, max: 100, def: 0 },
      { key: 'exposure', label: '曝光度(EV)', min: -3, max: 3, step: 0.1, def: 0 },
      { key: 'contrast', label: '对比度', min: -100, max: 100, def: 0 },
      { key: 'highlights', label: '高光', min: -100, max: 100, def: 0 },
      { key: 'shadows', label: '阴影', min: -100, max: 100, def: 0 },
      { key: 'vibrance', label: '自然饱和度', min: -100, max: 100, def: 0 },
      { key: 'clarity', label: '清晰度', min: -100, max: 100, def: 0 },
    ],
  },
}

// ---------------- 新增对话框：文字变形 / 裁切 / 边界 / 平滑 / 渐变映射 ----------------
const WARP_STYLES: Array<{ id: 'arc' | 'arch' | 'bulge' | 'flag' | 'wave' | 'fish'; label: string }> = [
  { id: 'arc', label: '扇形（弧）' },
  { id: 'arch', label: '拱形' },
  { id: 'bulge', label: '凸出' },
  { id: 'flag', label: '旗帜' },
  { id: 'wave', label: '波浪' },
  { id: 'fish', label: '鱼形' },
]

function WarpTextDialog() {
  const closeDialog = useEditor(s => s.closeDialog)
  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId))
  const updateTextEdit = useEditor(s => s.updateTextEdit)
  const setWarpText = useEditor(s => s.setWarpText)
  // 组内递归：曾用 doc.layers.find 只查顶层，图层组内的文字层无法打开「文字变形」
  const textLayer = doc ? getActiveTextLayer(doc) : null
  const original = textLayer?.warp ?? null
  const [style, setStyle] = useState<'arc' | 'arch' | 'bulge' | 'flag' | 'wave' | 'fish'>(original?.style ?? 'arc')
  const [bend, setBend] = useState(original?.bend ?? 30)

  if (!doc) return null
  if (!textLayer) {
    return (
      <Dialog open onOpenChange={o => !o && closeDialog()}>
        <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[300px]">
          <DialogHeader><DialogTitle className="text-[14px]">文字变形</DialogTitle></DialogHeader>
          <div className="text-[12px] text-amber-400/90">需要选中文字图层</div>
          <DialogFooter><Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={closeDialog}>关闭</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  const applyLive = (s2: typeof style, b2: number): void => {
    updateTextEdit(textLayer.id, { warp: { style: s2, bend: b2 } })
  }

  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[340px]" data-testid="dialog-warp-text">
        <DialogHeader><DialogTitle className="text-[14px]">文字变形</DialogTitle></DialogHeader>
        <Row label="样式">
          <Select value={style} onValueChange={v => { setStyle(v as typeof style); applyLive(v as typeof style, bend) }}>
            <SelectTrigger className="h-7 text-[12px] bg-neutral-800 border-neutral-700"><SelectValue /></SelectTrigger>
            <SelectContent className="bg-[#2b2b2b] border-neutral-700 text-[12px]">
              {WARP_STYLES.map(ws => <SelectItem key={ws.id} value={ws.id}>{ws.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </Row>
        <Row label="弯曲">
          <SliderNum value={bend} onChange={v => { setBend(v); applyLive(style, v) }} min={-100} max={100} />
        </Row>
        <div className="text-[11px] text-neutral-500">实时预览；确定后写入文字图层</div>
        <DialogFooter>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={() => { updateTextEdit(textLayer.id, { warp: original }); closeDialog() }}>取消</Button>
          <Button className="h-7 text-[12px]" data-testid="warp-confirm" onClick={() => { setWarpText({ style, bend }); closeDialog() }}>确定</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function TrimDialog() {
  const closeDialog = useEditor(s => s.closeDialog)
  const runCommand = useEditor(s => s.runCommand)
  const [tol, setTol] = useState(8)
  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[320px]">
        <DialogHeader><DialogTitle className="text-[14px]">裁切</DialogTitle></DialogHeader>
        <Row label="容差">
          <SliderNum value={tol} onChange={setTol} min={0} max={64} />
        </Row>
        <div className="text-[11px] text-neutral-500">基于四角边缘颜色裁掉四周空白（透明或纯色边）</div>
        <DialogFooter>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={closeDialog}>取消</Button>
          <Button className="h-7 text-[12px]" data-testid="trim-confirm" onClick={() => { runCommand('trim', tol); closeDialog() }}>确定</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function RadiusSelectionDialog({ kind }: { kind: 'border' | 'smooth' | 'expand' | 'contract' }) {
  const closeDialog = useEditor(s => s.closeDialog)
  const borderSelection = useEditor(s => s.borderSelection)
  const smoothSelection = useEditor(s => s.smoothSelection)
  const expandContractSelection = useEditor(s => s.expandContractSelection)
  const hasSelection = useEditor(s => !!s.docs.find(d => d.id === s.activeDocId)?.selection)
  const [px, setPx] = useState(8)
  const title = kind === 'border' ? '边界选区' : kind === 'smooth' ? '平滑选区' : kind === 'expand' ? '扩展选区' : '收缩选区'
  const hint = kind === 'smooth'
    ? '按多数表决平滑选区边缘'
    : kind === 'expand'
      ? '按指定像素量向外扩展选区边缘'
      : kind === 'contract'
        ? '按指定像素量向内收缩选区边缘'
        : '沿原选区边缘生成指定宽度的带状选区'
  const amountLabel = kind === 'expand' ? '扩展量' : kind === 'contract' ? '收缩量' : '取样半径'
  // 直接调用 store action。曾误用 runCommand('border-selection')，
  // 而该命令的语义是「打开本对话框」，导致确定按钮实际什么都不做。
  const apply = (): void => {
    if (kind === 'border') borderSelection(px)
    else if (kind === 'smooth') smoothSelection(px)
    else expandContractSelection(px, kind === 'contract')
    closeDialog()
  }
  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[300px]">
        <DialogHeader><DialogTitle className="text-[14px]">{title}</DialogTitle></DialogHeader>
        {!hasSelection && <div className="text-[12px] text-amber-400/90">需要先创建选区</div>}
        <Row label={amountLabel}>
          <SliderNum value={px} onChange={setPx} min={1} max={kind === 'border' || kind === 'smooth' ? 64 : 100} />
        </Row>
        <div className="text-[10px] text-neutral-500 leading-snug">{hint}</div>
        <DialogFooter>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={closeDialog}>取消</Button>
          <Button
            className="h-7 text-[12px]"
            disabled={!hasSelection}
            data-testid={kind === 'border' ? 'border-confirm' : kind === 'smooth' ? 'smooth-confirm' : `${kind}-confirm`}
            onClick={apply}
          >确定</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function GradientMapDialog() {
  const closeDialog = useEditor(s => s.closeDialog)
  const addAdjustmentLayer = useEditor(s => s.addAdjustmentLayer)
  const applyAdjustmentDirect = useEditor(s => s.applyAdjustmentDirect)
  const [c1, setC1] = useState('#000000')
  const [c2, setC2] = useState('#ffffff')
  const [mode, setMode] = useState<'layer' | 'direct'>('layer')
  const hexToRgbArr = (hex: string): [number, number, number] => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex)
    if (!m) return [0, 0, 0]
    const n = parseInt(m[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  const params = (): Record<string, number> => {
    const [r1, g1, b1] = hexToRgbArr(c1)
    const [r2, g2, b2] = hexToRgbArr(c2)
    return { r1, g1, b1, r2, g2, b2 }
  }
  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[360px]" data-testid="dialog-gradient-map">
        <DialogHeader><DialogTitle className="text-[14px]">渐变映射</DialogTitle></DialogHeader>
        <Row label="映射方式">
          <Select value={mode} onValueChange={v => setMode(v as 'layer' | 'direct')}>
            <SelectTrigger className="h-7 text-[12px] bg-neutral-800 border-neutral-700"><SelectValue /></SelectTrigger>
            <SelectContent className="bg-[#2b2b2b] border-neutral-700 text-[12px]">
              <SelectItem value="layer">新建调整图层（可调）</SelectItem>
              <SelectItem value="direct">直接应用于像素图层</SelectItem>
            </SelectContent>
          </Select>
        </Row>
        <Row label="阴影色"><input type="color" value={c1} onChange={e => setC1(e.target.value)} className="h-7 w-10 bg-transparent" aria-label="阴影映射色" /><span className="text-[11px] text-neutral-400">{c1}</span></Row>
        <Row label="高光色"><input type="color" value={c2} onChange={e => setC2(e.target.value)} className="h-7 w-10 bg-transparent" aria-label="高光映射色" /><span className="text-[11px] text-neutral-400">{c2}</span></Row>
        <div className="text-[11px] text-neutral-500">按亮度（Rec.601）在两色间插值</div>
        <DialogFooter>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={closeDialog}>取消</Button>
          <Button
            className="h-7 text-[12px]" data-testid="gradient-map-confirm"
            onClick={() => {
              if (mode === 'layer') addAdjustmentLayer('gradient-map', params())
              else applyAdjustmentDirect('gradient-map', params())
              closeDialog()
            }}
          >确定</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---------------- 文件选择 ----------------
// ---------------- 关于 / 快捷键 ----------------
function AboutDialog() {
  const closeDialog = useEditor(s => s.closeDialog)
  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[420px]">
        <DialogHeader>
          <DialogTitle className="text-[14px]">关于 PS-Editor</DialogTitle>
          <DialogDescription className="text-[12px] text-neutral-400">版本 1.0（Web 适配版）</DialogDescription>
        </DialogHeader>
        <div className="text-[12px] text-neutral-300 leading-relaxed space-y-2">
          <p>PS-Editor 是按 Photoshop 交互规范实现的图像编辑器：图层树/图层组/剪贴蒙版/蒙版/27 种混合模式/15 种调整图层/37 个工具（钢笔·修复·液化等）/25+ 滤镜/快照历史/历史画笔/动作录制/全量快捷键。</p>
          <p className="text-neutral-500">本版本运行于浏览器（Next.js 16 + Canvas2D），并提供 Electron 桌面壳（desktop/ 目录，Windows 打包配置就绪）。已知限制见项目 CHANGELOG-DEV.md。</p>
          <p className="text-neutral-500">桌面原生菜单模型由 scripts/sync-menu.ts 生成（desktop/menu-model.json）。</p>
        </div>
        <DialogFooter>
          <Button className="h-7 text-[12px]" onClick={closeDialog}>确定</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ShortcutsDialog() {
  const closeDialog = useEditor(s => s.closeDialog)
  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[560px] max-h-[70vh] overflow-y-auto">
        <DialogHeader><DialogTitle className="text-[14px]">键盘快捷键</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-[12px]">
          {SHORTCUT_GROUPS.map(g => (
            <div key={g.title}>
              <div className="text-neutral-500 text-[11px] mb-1 border-b border-neutral-700 pb-0.5">{g.title}</div>
              {g.items.map((it, i) => (
                <div key={`${it.keys}-${i}`} className="flex justify-between py-0.5">
                  <span className="text-neutral-300">{it.label}</span>
                  <span className="text-neutral-500 font-mono text-[11px]">{it.keys}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button className="h-7 text-[12px]" onClick={closeDialog}>关闭</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---------------- 宿主 ----------------
export function DialogHost() {
  const dialog = useEditor(s => s.dialog)
  // 2.5：对话框打开时自动聚焦第一个输入框（Tab 循环由 Radix Dialog 内建 focus trap 提供）
  useEffect(() => {
    if (!dialog) return
    const t = window.setTimeout(() => {
      const content = document.querySelector('[data-slot="dialog-content"], [role="dialog"]')
      // 排除隐藏的 file input：文件对话框里它是 DOM 中第一个 input，
      // 会把焦点抢到不可见元素上（用户看不到焦点，键盘操作也会错位）。
      const first = content?.querySelector(
        'input:not([type="file"]):not([type="hidden"]), select, textarea, button[data-dialog-primary]',
      ) as HTMLElement | null
      first?.focus()
    }, 60)
    return () => window.clearTimeout(t)
  }, [dialog])
  if (!dialog) return null
  const id = dialog.id
  const payload = dialog.payload

  if (id === 'new-doc') return <NewDocDialog />
  if (id === 'open-file') return <FileOpenDialog mode="open" />
  if (id === 'place-file') return <FileOpenDialog mode="place" />
  if (id === 'restore-session') return <RestoreSessionDialog />
  if (id === 'confirm-close') return <ConfirmCloseDialog />
  if (id === 'image-size') return <ImageSizeDialog />
  if (id === 'canvas-size') return <CanvasSizeDialog />
  if (id === 'export') return <ExportDialog />
  if (id === 'fill') return <FillDialog />
  if (id === 'stroke') return <StrokeDialog />
  if (id === 'feather') return <FeatherDialog />
  if (id === 'color-range') return <ColorRangeDialog />
  if (id === 'about') return <AboutDialog />
  if (id === 'shortcuts') return <ShortcutsDialog />
  if (id === 'layer-style') return <LayerStyleDialog />
  if (id === 'warp-text') return <WarpTextDialog />
  if (id === 'trim') return <TrimDialog />
  if (id === 'border-sel') return <RadiusSelectionDialog kind="border" />
  if (id === 'smooth-sel') return <RadiusSelectionDialog kind="smooth" />
  if (id === 'expand-sel') return <RadiusSelectionDialog kind="expand" />
  if (id === 'contract-sel') return <RadiusSelectionDialog kind="contract" />
  if (id === 'gradient-map-cfg') return <GradientMapDialog />
  if (id === 'camera-raw') return <FilterDialog key={id} id={id} meta={FILTER_META[id]} />
  if (id.startsWith('adj-')) {
    const kind = id.slice(4) as AdjustmentKind
    const mode = (payload?.mode === 'direct' ? 'direct' : 'layer') as 'direct' | 'layer'
    return <AdjustmentDialog key={`${id}-${mode}`} kind={kind} mode={mode} />
  }
  if (id === 'liquify') return <LiquifyDialog />
  if (id.startsWith('filter-') && FILTER_META[id]) return <FilterDialog key={id} id={id} meta={FILTER_META[id]} />
  return null
}
