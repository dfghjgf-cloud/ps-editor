'use client'

/**
 * OptionsBar.tsx — 选项栏随工具切换（对照 spec/tools 工具卡选项栏字段）
 * 滑杆均带可编辑数值（失焦/回车提交）；数字框空值回退；文字颜色独立字段；
 * 系统字体枚举（queryLocalFonts 可用时）。
 */
import { useEffect, useState } from 'react'
import { useEditor } from '@/lib/editor/store'
import { TOOLS } from '@/lib/editor/types'
import { Slider } from '@/components/ui/slider'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/lib/utils'

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={cn('flex items-center gap-1.5', wide && 'min-w-[150px]')}>
      <span className="text-[11px] text-neutral-400 whitespace-nowrap">{label}</span>
      {children}
    </div>
  )
}

function NumField({ label, value, onChange, min, max, step = 1, width = 56 }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; width?: number }) {
  // 失焦提交、空值回退原值（整改任务书 4.4）
  const [draft, setDraft] = useState<string | null>(null)
  // 外部值变化（快捷键 [ ]、撤销、切换工具/文档）时必须丢弃草稿，
  // 否则输入框会一直显示过期值。
  useEffect(() => { setDraft(null) }, [value])
  const commit = (): void => {
    if (draft === null) return
    const n = Number(draft)
    if (draft !== '' && Number.isFinite(n)) onChange(Math.max(min, Math.min(max, n)))
    setDraft(null)
  }
  return (
    <Field label={label}>
      <Input
        type="number"
        value={draft ?? value}
        min={min}
        max={max}
        step={step}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
        className="h-6 text-[11px] bg-neutral-800 border-neutral-700 px-1.5"
        style={{ width }}
      />
    </Field>
  )
}

/** 滑杆 + 可编辑数值（点击数值可输入，回车/失焦生效） */
function SliderField({ label, value, onChange, min, max, step = 1, width = 110 }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; width?: number }) {
  const [draft, setDraft] = useState<string | null>(null)
  // 同上：外部值变化时丢弃草稿
  useEffect(() => { setDraft(null) }, [value])
  const commit = (): void => {
    if (draft === null) return
    const n = Number(draft)
    if (draft !== '' && Number.isFinite(n)) onChange(Math.max(min, Math.min(max, n)))
    setDraft(null)
  }
  return (
    <Field label={label} wide>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={v => onChange(v[0])}
        className={cn('flex-1 [&_[data-slot=slider-track]]:h-2')}
        style={{ width }}
      />
      <input
        type="number"
        value={draft ?? Math.round(value * 100) / 100}
        min={min}
        max={max}
        step={step}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
        className="h-5 w-11 text-[11px] text-neutral-200 bg-neutral-800 border border-neutral-700 rounded px-1 text-right tabular-nums"
        aria-label={`${label} 数值`}
      />
    </Field>
  )
}

/** 系统字体枚举：queryLocalFonts 可用时全量枚举，否则用常用字体回退列表 */
function useFontList(): string[] {
  const [fonts, setFonts] = useState<string[]>(() => ['Arial', 'Georgia', 'Courier New', 'Times New Roman', 'Verdana', 'SimSun', 'Microsoft YaHei', 'KaiTi'])
  useEffect(() => {
    let cancelled = false
    const qf = (window as unknown as { queryLocalFonts?: () => Promise<Array<{ family: string }>> }).queryLocalFonts
    if (qf) {
      qf()
        .then(list => {
          if (cancelled) return
          const fams = [...new Set(list.map(f => f.family))].sort()
          if (fams.length > 0) setFonts(fams)
        })
        .catch(() => { /* 权限拒绝保持回退列表 */ })
    }
    return () => { cancelled = true }
  }, [])
  return fonts
}

export function OptionsBar() {
  const tool = useEditor(s => s.tool)
  const brush = useEditor(s => s.brush)
  const setBrush = useEditor(s => s.setBrush)
  const crop = useEditor(s => s.crop)
  const setCrop = useEditor(s => s.setCrop)
  const applyCrop = useEditor(s => s.applyCrop)
  const beginTransform = useEditor(s => s.beginTransform)
  const meta = TOOLS.find(t => t.id === tool)
  const fontList = useFontList()

  const brushTools = ['brush', 'pencil', 'eraser', 'clone-stamp', 'pattern-stamp', 'eraser-bg', 'color-replace', 'mixer', 'heal-spot', 'heal-brush', 'history-brush']
  const retouchTool = ['blur', 'sharpen', 'smudge', 'dodge', 'burn', 'sponge'].includes(tool)
  const selTool = ['marquee-rect', 'marquee-ellipse', 'marquee-row', 'marquee-col', 'lasso', 'lasso-poly', 'magic-wand'].includes(tool)
  const shapeTool = ['shape-rect', 'shape-ellipse', 'shape-line'].includes(tool)

  return (
    <div className="h-9 shrink-0 flex items-center gap-3 px-3 bg-[#2b2b2b] border-b border-neutral-800 text-[12px] overflow-x-auto" data-testid="optionsbar">
      <span className="text-neutral-300 font-medium whitespace-nowrap">{meta?.label}</span>
      <span className="h-5 w-px bg-neutral-700" />

      {brushTools.includes(tool) && (
        <>
          <SliderField label="大小" value={brush.size} onChange={v => setBrush({ size: v })} min={1} max={500} />
          {tool !== 'pencil' && <SliderField label="硬度" value={brush.hardness} onChange={v => setBrush({ hardness: v })} min={0} max={100} />}
          <SliderField label="不透明度" value={brush.opacity} onChange={v => setBrush({ opacity: v })} min={1} max={100} />
          {(tool === 'brush' || tool === 'mixer') && <SliderField label="流量" value={brush.flow} onChange={v => setBrush({ flow: v })} min={1} max={100} />}
          {tool === 'clone-stamp' && (
            <>
              <span className="text-[11px] text-neutral-500">Alt+单击 定义源点</span>
              <label className="flex items-center gap-1 text-[11px] text-neutral-400">
                <Checkbox checked={brush.aligned} onCheckedChange={v => setBrush({ aligned: !!v })} className="size-3.5" />
                对齐
              </label>
              <label className="flex items-center gap-1 text-[11px] text-neutral-400">
                <Checkbox checked={brush.sampleAllLayers} onCheckedChange={v => setBrush({ sampleAllLayers: !!v })} className="size-3.5" />
                所有图层取样
              </label>
            </>
          )}
          {tool === 'pattern-stamp' && <span className="text-[11px] text-neutral-500">先在 编辑▸定义图案 定义图案，再在画布上平铺</span>}
          {tool === 'heal-brush' && <span className="text-[11px] text-neutral-500">Alt+单击 定义修复源点</span>}
          {tool === 'heal-spot' && <span className="text-[11px] text-neutral-500">在污点上单击或拖拽，自动用邻域修复</span>}
          {tool === 'history-brush' && <span className="text-[11px] text-neutral-500">从历史面板选择的快照取像素（默认“新建/打开”）</span>}
          {tool === 'color-replace' && (
            <>
              <NumField label="容差" value={brush.tolerance} onChange={v => setBrush({ tolerance: Math.max(0, Math.min(255, v)) })} min={0} max={255} />
              <label className="flex items-center gap-1 text-[11px] text-neutral-400">
                <Checkbox checked={brush.protectTone} onCheckedChange={v => setBrush({ protectTone: !!v })} className="size-3.5" />
                保护明暗（背景=取样色，前景=替换色）
              </label>
            </>
          )}
          {tool === 'mixer' && (
            <>
              <SliderField label="湿度" value={brush.mixerWet} onChange={v => setBrush({ mixerWet: v })} min={0} max={100} width={90} />
              <SliderField label="混合" value={brush.mixerMix} onChange={v => setBrush({ mixerMix: v })} min={0} max={100} width={90} />
            </>
          )}
          {tool === 'eraser-bg' && <NumField label="容差" value={brush.eraserBgTolerance} onChange={v => setBrush({ eraserBgTolerance: Math.max(0, Math.min(255, v)) })} min={0} max={255} />}
        </>
      )}

      {(tool === 'magic-wand' || tool === 'bucket' || tool === 'eraser-magic') && (
        <>
          <NumField label="容差" value={brush.tolerance} onChange={v => setBrush({ tolerance: Math.max(0, Math.min(255, v)) })} min={0} max={255} />
          <label className="flex items-center gap-1 text-[11px] text-neutral-400">
            <Checkbox checked={brush.contiguous} onCheckedChange={v => setBrush({ contiguous: !!v })} className="size-3.5" />
            连续
          </label>
        </>
      )}

      {retouchTool && (
        <>
          <SliderField label="大小" value={brush.size} onChange={v => setBrush({ size: v })} min={1} max={300} />
          <SliderField label={tool === 'dodge' || tool === 'burn' ? '曝光度' : '强度'} value={brush.strength} onChange={v => setBrush({ strength: v })} min={1} max={100} />
          {tool === 'sponge' && (
            <Select value={brush.spongeMode} onValueChange={v => setBrush({ spongeMode: v as 'desaturate' | 'saturate' })}>
              <SelectTrigger className="h-6 w-[90px] text-[11px] bg-neutral-800 border-neutral-700"><SelectValue /></SelectTrigger>
              <SelectContent className="bg-[#2b2b2b] border-neutral-700 text-[12px]">
                <SelectItem value="desaturate">去色</SelectItem>
                <SelectItem value="saturate">加色</SelectItem>
              </SelectContent>
            </Select>
          )}
          {tool === 'smudge' && <span className="text-[11px] text-neutral-500">沿拖拽方向推挤像素</span>}
        </>
      )}

      {selTool && (
        <>
          {(tool === 'marquee-rect' || tool === 'marquee-ellipse' || tool === 'lasso' || tool === 'lasso-poly') && (
            <NumField label="羽化" value={brush.featherPx} onChange={v => setBrush({ featherPx: Math.max(0, Math.min(250, v)) })} min={0} max={250} />
          )}
          <span className="text-[11px] text-neutral-500">Shift 加选 · Alt 减选 · Shift+Alt 交集</span>
          {(tool === 'lasso-poly' || tool === 'marquee-row' || tool === 'marquee-col') && (
            <span className="text-[11px] text-neutral-500">
              {tool === 'lasso-poly' ? '单击加顶点 · 双击/Enter 闭合 · Esc 取消' : '单击创建单行/单列选区'}
            </span>
          )}
        </>
      )}

      {tool === 'pen' && (
        <>
          <Field label="绘制为">
            <Select value={brush.penMode} onValueChange={v => setBrush({ penMode: v as 'shape' | 'path' })}>
              <SelectTrigger className="h-6 w-[100px] text-[11px] bg-neutral-800 border-neutral-700"><SelectValue /></SelectTrigger>
              <SelectContent className="bg-[#2b2b2b] border-neutral-700 text-[12px]">
                <SelectItem value="path">路径（存入路径面板）</SelectItem>
                <SelectItem value="shape">形状（前景色填充）</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <span className="text-[11px] text-neutral-500">单击加锚点 · 双击/Enter 闭合 · Esc 取消</span>
        </>
      )}

      {tool === 'gradient' && (
        <>
          <Field label="类型">
            <Select value={brush.gradientType} onValueChange={v => setBrush({ gradientType: v as 'linear' | 'radial' })}>
              <SelectTrigger className="h-6 w-[80px] text-[11px] bg-neutral-800 border-neutral-700"><SelectValue /></SelectTrigger>
              <SelectContent className="bg-[#2b2b2b] border-neutral-700 text-[12px]">
                <SelectItem value="linear">线性</SelectItem>
                <SelectItem value="radial">径向</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label="模式">
            <Select value={brush.gradientMode} onValueChange={v => setBrush({ gradientMode: v as 'fg-bg' | 'fg-transparent' })}>
              <SelectTrigger className="h-6 w-[120px] text-[11px] bg-neutral-800 border-neutral-700"><SelectValue /></SelectTrigger>
              <SelectContent className="bg-[#2b2b2b] border-neutral-700 text-[12px]">
                <SelectItem value="fg-bg">前景色到背景色</SelectItem>
                <SelectItem value="fg-transparent">前景色到透明</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <SliderField label="不透明度" value={brush.gradientOpacity} onChange={v => setBrush({ gradientOpacity: v })} min={1} max={100} />
        </>
      )}

      {tool === 'text' && (
        <>
          <Field label="字体">
            <Select value={brush.textFont} onValueChange={v => setBrush({ textFont: v })}>
              <SelectTrigger className="h-6 w-[130px] text-[11px] bg-neutral-800 border-neutral-700"><SelectValue /></SelectTrigger>
              <SelectContent className="bg-[#2b2b2b] border-neutral-700 text-[12px] max-h-64">
                {fontList.map(f => (
                  <SelectItem key={f} value={f}>{f}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <NumField label="大小" value={brush.textSize} onChange={v => setBrush({ textSize: Math.max(4, Math.min(400, v)) })} min={4} max={400} />
          <button
            type="button"
            className={cn('h-6 px-2 rounded text-[11px] font-bold', brush.textStyleBold ? 'bg-neutral-600 text-white' : 'bg-neutral-800 text-neutral-300')}
            aria-pressed={brush.textStyleBold}
            aria-label="粗体"
            onClick={() => setBrush({ textStyleBold: !brush.textStyleBold })}
          >B</button>
          <button
            type="button"
            className={cn('h-6 px-2 rounded text-[11px] italic', brush.textStyleItalic ? 'bg-neutral-600 text-white' : 'bg-neutral-800 text-neutral-300')}
            aria-pressed={brush.textStyleItalic}
            aria-label="斜体"
            onClick={() => setBrush({ textStyleItalic: !brush.textStyleItalic })}
          >I</button>
          {/* 文字颜色独立字段（不再副作用改全局前景色，整改任务书 4.4） */}
          <Field label="颜色">
            <input
              type="color"
              value={brush.textColor}
              onChange={e => setBrush({ textColor: e.target.value })}
              className="h-6 w-8 bg-transparent cursor-pointer"
              aria-label="文字颜色"
              data-testid="text-color"
            />
          </Field>
        </>
      )}

      {shapeTool && (
        <>
          {tool !== 'shape-line' && (
            <label className="flex items-center gap-1 text-[11px] text-neutral-400">
              <Checkbox checked={brush.shapeStrokeEnabled} onCheckedChange={v => setBrush({ shapeStrokeEnabled: !!v })} className="size-3.5" />
              描边（背景色）
            </label>
          )}
          <NumField label={tool === 'shape-line' ? '线宽' : '描边宽'} value={brush.shapeStrokeWidth} onChange={v => setBrush({ shapeStrokeWidth: Math.max(1, Math.min(64, v)) })} min={1} max={64} />
          <span className="text-[11px] text-neutral-500">填充=前景色 · Shift 等比{tool === 'shape-line' ? '（45° 吸附）' : ''}</span>
        </>
      )}

      {tool === 'crop' && (
        <>
          <span className="text-[11px] text-neutral-400">{crop ? '拖拽调整裁剪框' : '在画布上拖拽出裁剪区域'}</span>
          <Button size="sm" variant="outline" className="h-6 text-[11px] border-neutral-600" disabled={!crop} onClick={() => applyCrop()}>✓ 提交</Button>
          <Button size="sm" variant="outline" className="h-6 text-[11px] border-neutral-600" disabled={!crop} onClick={() => setCrop(null)}>× 取消</Button>
        </>
      )}

      {tool === 'move' && <span className="text-[11px] text-neutral-500">拖拽移动图层；有选区时移动选区内像素</span>}
      {tool === 'hand' && <span className="text-[11px] text-neutral-500">拖拽平移视图（空格键临时抓手）</span>}
      {tool === 'zoom' && <span className="text-[11px] text-neutral-500">单击放大 / Alt+单击缩小 / Ctrl+0 适配屏幕</span>}
      {tool === 'eyedropper' && <span className="text-[11px] text-neutral-500">单击取前景色 / Alt+单击取背景色</span>}
      {tool === 'ruler' && <span className="text-[11px] text-neutral-500">拖拽测量距离与角度（W/H/L/A）</span>}
      {selTool && <span className="text-[11px] text-neutral-500">Ctrl+D 取消选择 · Ctrl+Shift+I 反选</span>}

      <span className="ml-auto text-[11px] text-neutral-500 whitespace-nowrap">{meta?.shortcut && meta.shortcut !== '无' ? `快捷键 ${meta.shortcut}` : ''}</span>
      {tool === 'brush' && <Button size="sm" variant="outline" className="h-6 text-[11px] border-neutral-600" onClick={() => beginTransform()}>自由变换</Button>}
    </div>
  )
}
