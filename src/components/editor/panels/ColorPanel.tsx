'use client'

/**
 * ColorPanel.tsx — 颜色面板（前景/背景 + HSB 滑条 + Hex，对照 spec/panels.md）
 */
import { useState } from 'react'
import { ArrowSwapIcon } from './ColorIcons'
import { useEditor } from '@/lib/editor/store'
import { hexToRgb, hsvToRgb, rgbToHex, rgbToHsv } from '@/lib/editor/canvasUtil'
import { Slider } from '@/components/ui/slider'
import { Input } from '@/components/ui/input'

export function ColorPanel() {
  const foreground = useEditor(s => s.foreground)
  const background = useEditor(s => s.background)
  const setForeground = useEditor(s => s.setForeground)
  const setBackground = useEditor(s => s.setBackground)
  const swapColors = useEditor(s => s.swapColors)
  const resetColors = useEditor(s => s.resetColors)

  const [hsv, setHsv] = useState<[number, number, number]>(() => {
    const [r, g, b] = hexToRgb(foreground)
    return rgbToHsv(r, g, b)
  })
  const [hexInput, setHexInput] = useState(foreground)
  const [lastEdited, setLastEdited] = useState<'fg' | 'bg'>('fg')

  const applyHsv = (nh: number, ns: number, nv: number) => {
    setHsv([nh, ns, nv])
    const [r, g, b] = hsvToRgb(nh, ns, nv)
    const hex = rgbToHex(r, g, b)
    setHexInput(hex)
    if (lastEdited === 'bg') setBackground(hex)
    else setForeground(hex)
  }

  const setTarget = (t: 'fg' | 'bg') => {
    setLastEdited(t)
    const hex = t === 'fg' ? foreground : background
    const [r, g, b] = hexToRgb(hex)
    setHsv(rgbToHsv(r, g, b))
    setHexInput(hex)
  }

  return (
    <div className="p-2.5 flex flex-col gap-2" data-testid="color-panel">
      <div className="flex items-center">
        {/* 前景/背景色块（PS 布局） */}
        <div className="relative w-[52px] h-[52px]">
          <button
            type="button"
            className={cnSwatch(lastEdited === 'bg')}
            style={{ position: 'absolute', right: 0, bottom: 0, width: 34, height: 34, background }}
            onClick={() => setTarget('bg')}
            title="背景色"
            data-testid="bg-swatch"
          />
          <button
            type="button"
            className={cnSwatch(lastEdited === 'fg')}
            style={{ position: 'absolute', left: 0, top: 0, width: 34, height: 34, background: foreground }}
            onClick={() => setTarget('fg')}
            title="前景色"
            data-testid="fg-swatch"
          />
        </div>
        <div className="flex flex-col gap-1 ml-2">
          <button type="button" className="text-neutral-400 hover:text-neutral-100" title="交换前景/背景色 (X)" onClick={swapColors} data-testid="swap-colors">
            <ArrowSwapIcon />
          </button>
          <button type="button" className="text-neutral-400 hover:text-neutral-100 text-[10px]" title="默认黑/白 (D)" onClick={resetColors} data-testid="reset-colors">
            ◧
          </button>
        </div>
        <div className="ml-auto">
          <input
            type="color"
            value={lastEdited === 'bg' ? background : foreground}
            onChange={e => {
              if (lastEdited === 'bg') setBackground(e.target.value)
              else setForeground(e.target.value)
              const [r, g, b] = hexToRgb(e.target.value)
              setHsv(rgbToHsv(r, g, b))
              setHexInput(e.target.value)
            }}
            className="h-7 w-9 cursor-pointer bg-transparent"
            aria-label="拾色器"
          />
        </div>
      </div>
      <HSBRow label="H" value={hsv[0]} max={360} onChange={v => applyHsv(v, hsv[1], hsv[2])} />
      <HSBRow label="S" value={hsv[1]} max={100} onChange={v => applyHsv(hsv[0], v, hsv[2])} />
      <HSBRow label="B" value={hsv[2]} max={100} onChange={v => applyHsv(hsv[0], hsv[1], v)} />
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-neutral-400">Hex</span>
        <Input
          value={hexInput}
          onChange={e => setHexInput(e.target.value)}
          onBlur={() => {
            if (/^#?[0-9a-fA-F]{6}$/.test(hexInput)) {
              const hex = hexInput.startsWith('#') ? hexInput : `#${hexInput}`
              if (lastEdited === 'bg') setBackground(hex)
              else setForeground(hex)
              const [r, g, b] = hexToRgb(hex)
              setHsv(rgbToHsv(r, g, b))
            }
          }}
          onKeyDown={e => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            e.stopPropagation()
          }}
          className="h-6 text-[11px] bg-neutral-800 border-neutral-700 flex-1"
        />
      </div>
    </div>
  )
}

function cnSwatch(active: boolean): string {
  return `absolute rounded-[2px] border ${active ? 'ring-1 ring-amber-400 border-neutral-500' : 'border-neutral-500'}`
}

function HSBRow({ label, value, max, onChange }: { label: string; value: number; max: number; onChange: (v: number) => void }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-[10px] text-neutral-400 w-3">{label}</span>
      <Slider value={[value]} min={0} max={max} onValueChange={v => onChange(Math.round(v[0]))} className="flex-1" />
      <span className="text-[10px] text-neutral-300 w-7 text-right tabular-nums">{Math.round(value)}</span>
    </div>
  )
}
