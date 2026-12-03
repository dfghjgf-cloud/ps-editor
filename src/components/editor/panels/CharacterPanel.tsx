'use client'

/**
 * CharacterPanel.tsx — 字符面板：编辑活动文字图层
 * 字体 / 字号（滑条+数字输入）/ 加粗斜体 / 对齐 / 颜色（应用前景色）
 */
import { useState } from 'react'
import type { ReactNode } from 'react'
import { AlignCenter, AlignLeft, AlignRight } from 'lucide-react'
import { useEditor } from '@/lib/editor/store'
import type { Layer } from '@/lib/editor/types'
import { clamp } from '@/lib/editor/canvasUtil'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

const FONTS: Array<{ label: string; value: string }> = [
  { label: 'Arial', value: 'Arial' },
  { label: 'Helvetica', value: 'Helvetica' },
  { label: 'Georgia', value: 'Georgia' },
  { label: 'Times New Roman', value: '"Times New Roman"' },
  { label: 'Courier New', value: '"Courier New"' },
  { label: 'Monospace', value: 'monospace' },
  { label: '宋体 SimSun', value: 'SimSun' },
  { label: '黑体 SimHei', value: 'SimHei' },
  { label: '楷体 KaiTi', value: 'KaiTi' },
  { label: '微软雅黑 Microsoft YaHei', value: '"Microsoft YaHei"' },
]

/** 归一化字体名：去引号、取逗号前主族名（兼容 'SimSun, serif' 等值） */
function normFont(f: string): string {
  return f.replace(/["']/g, '').split(',')[0].trim().toLowerCase()
}

function ToggleButton({
  active,
  title,
  testid,
  onClick,
  children,
}: {
  active: boolean
  title: string
  testid: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      data-testid={testid}
      className={cn(
        'h-6 w-7 flex items-center justify-center rounded-[2px] border text-[11px] transition-colors',
        active
          ? 'bg-neutral-600/60 border-amber-400 text-neutral-100'
          : 'border-neutral-700 bg-neutral-800/60 text-neutral-300 hover:bg-neutral-700/70',
      )}
    >
      {children}
    </button>
  )
}

export function CharacterPanel() {
  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId) ?? null)
  const foreground = useEditor(s => s.foreground)
  const updateTextEdit = useEditor(s => s.updateTextEdit)
  const commit = useEditor(s => s.commit)

  const layer: Layer | null = doc ? doc.layers.find(l => l.id === doc.activeLayerId) ?? null : null
  const text = layer !== null && layer.kind === 'text' ? layer : null

  const [sizeInput, setSizeInput] = useState<string>(text ? String(text.fontSize) : '')
  const [syncedLayer, setSyncedLayer] = useState<Layer | null>(text)

  // 渲染期同步：活动文字图层切换/撤销恢复（引用变化）时重置字号输入框
  if (text !== syncedLayer) {
    setSyncedLayer(text)
    setSizeInput(text ? String(text.fontSize) : '')
  }

  if (!doc) return <div className="p-3 text-[11px] text-neutral-500">未打开文档</div>
  if (!text) return <div className="p-3 text-[11px] text-neutral-500">选择文字图层后可编辑</div>

  // 字体下拉项：当前字体不在预设列表时动态追加，保证回显
  const matched = FONTS.find(f => normFont(f.value) === normFont(text.fontFamily))
  const fontItems = matched ? FONTS : [{ label: text.fontFamily, value: text.fontFamily }, ...FONTS]
  const selectVal = matched ? matched.value : text.fontFamily

  return (
    <div className="p-2.5 flex flex-col gap-2" data-testid="character-controls">
      <div className="text-[12px] text-neutral-200 font-medium truncate">{text.name}</div>

      {/* 字体 */}
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-neutral-400 w-10 shrink-0">字体</span>
        <Select
          value={selectVal}
          onValueChange={v => {
            updateTextEdit(text.id, { fontFamily: v })
            commit('字符')
          }}
        >
          <SelectTrigger className="h-6 flex-1 text-[11px] bg-neutral-800 border-neutral-700 px-1.5" data-testid="font-family-select">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="bg-[#2b2b2b] border-neutral-700 text-[12px] max-h-72">
            {fontItems.map(f => (
              <SelectItem key={f.value} value={f.value} style={{ fontFamily: f.value }}>
                {f.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* 字号 */}
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-neutral-400 w-10 shrink-0">字号</span>
        <Slider
          value={[clamp(text.fontSize, 6, 300)]}
          min={6}
          max={300}
          onValueChange={v => {
            const n = Math.round(v[0])
            setSizeInput(String(n))
            updateTextEdit(text.id, { fontSize: n })
          }}
          onValueCommit={() => commit('字符')}
          className="flex-1"
          data-testid="font-size-slider"
        />
        <Input
          type="number"
          min={6}
          max={300}
          value={sizeInput}
          onChange={e => {
            const raw = e.target.value
            setSizeInput(raw)
            const n = Number(raw)
            if (Number.isFinite(n) && n >= 6 && n <= 300) updateTextEdit(text.id, { fontSize: Math.round(n) })
          }}
          onBlur={() => {
            const n = Number(sizeInput)
            if (Number.isFinite(n) && n >= 6 && n <= 300) {
              updateTextEdit(text.id, { fontSize: Math.round(n) })
              commit('字符')
            } else {
              setSizeInput(String(text.fontSize))
            }
          }}
          onKeyDown={e => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            e.stopPropagation()
          }}
          className="h-6 w-14 text-[11px] bg-neutral-800 border-neutral-700 px-1"
          data-testid="font-size-input"
        />
      </div>

      {/* 样式 + 对齐 */}
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-neutral-400 w-10 shrink-0">样式</span>
        <ToggleButton
          active={text.bold}
          title="加粗"
          testid="text-bold"
          onClick={() => {
            updateTextEdit(text.id, { bold: !text.bold })
            commit('字符')
          }}
        >
          <span className="font-bold">B</span>
        </ToggleButton>
        <ToggleButton
          active={text.italic}
          title="斜体"
          testid="text-italic"
          onClick={() => {
            updateTextEdit(text.id, { italic: !text.italic })
            commit('字符')
          }}
        >
          <span className="italic">I</span>
        </ToggleButton>
        <div className="w-px h-4 bg-neutral-700 mx-0.5" />
        <ToggleButton
          active={text.align === 'left'}
          title="左对齐"
          testid="text-align-left"
          onClick={() => {
            updateTextEdit(text.id, { align: 'left' })
            commit('字符')
          }}
        >
          <AlignLeft size={12} />
        </ToggleButton>
        <ToggleButton
          active={text.align === 'center'}
          title="居中对齐"
          testid="text-align-center"
          onClick={() => {
            updateTextEdit(text.id, { align: 'center' })
            commit('字符')
          }}
        >
          <AlignCenter size={12} />
        </ToggleButton>
        <ToggleButton
          active={text.align === 'right'}
          title="右对齐"
          testid="text-align-right"
          onClick={() => {
            updateTextEdit(text.id, { align: 'right' })
            commit('字符')
          }}
        >
          <AlignRight size={12} />
        </ToggleButton>
      </div>

      {/* 字符间距 / 行距 / 基线偏移（P1.6） */}
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-neutral-400 w-10 shrink-0">间距</span>
        <input
          type="number"
          value={text.letterSpacing ?? 0}
          min={-20}
          max={100}
          aria-label="字符间距"
          onChange={e => updateTextEdit(text.id, { letterSpacing: Math.max(-20, Math.min(100, Number(e.target.value))) })}
          onBlur={() => commit('字符')}
          className="h-6 w-16 text-[11px] bg-neutral-800 border border-neutral-700 rounded px-1 text-neutral-200"
        />
        <span className="text-[10px] text-neutral-400 w-8">行距</span>
        <input
          type="number"
          value={text.lineHeight ?? 1.2}
          min={0.8}
          max={3}
          step={0.05}
          aria-label="行距倍数"
          onChange={e => updateTextEdit(text.id, { lineHeight: Math.max(0.8, Math.min(3, Number(e.target.value))) })}
          onBlur={() => commit('字符')}
          className="h-6 w-16 text-[11px] bg-neutral-800 border border-neutral-700 rounded px-1 text-neutral-200"
        />
        <span className="text-[10px] text-neutral-400 w-8">基线</span>
        <input
          type="number"
          value={text.baselineShift ?? 0}
          min={-50}
          max={50}
          aria-label="基线偏移"
          onChange={e => updateTextEdit(text.id, { baselineShift: Math.max(-50, Math.min(50, Number(e.target.value))) })}
          onBlur={() => commit('字符')}
          className="h-6 w-14 text-[11px] bg-neutral-800 border border-neutral-700 rounded px-1 text-neutral-200"
        />
      </div>

      {/* 颜色：点击文字色块 = 应用前景色 */}
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-neutral-400 w-10 shrink-0">颜色</span>
        <button
          type="button"
          title={`文字颜色 ${text.color} — 点击应用前景色`}
          data-testid="apply-fg-color"
          className="h-6 w-8 rounded-[2px] border border-amber-400/80"
          style={{ background: text.color }}
          onClick={() => {
            updateTextEdit(text.id, { color: foreground })
            commit('字符')
          }}
        />
        <span className="text-[10px] text-neutral-500">← 应用前景色</span>
        <span
          className="h-6 w-8 rounded-[2px] border border-neutral-700 ml-auto"
          style={{ background: foreground }}
          title={`前景色 ${foreground}`}
        />
      </div>
    </div>
  )
}
