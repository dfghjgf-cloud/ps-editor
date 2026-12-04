'use client'

/**
 * CharacterPanel.tsx — 字符面板：编辑活动文字图层
 * 字体 / 字号（滑条+数字输入）/ 加粗斜体 / 对齐 / 颜色（应用前景色）
 */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { AlignCenter, AlignLeft, AlignRight } from 'lucide-react'
import { useEditor } from '@/lib/editor/store'
import type { Layer } from '@/lib/editor/types'
import { clamp } from '@/lib/editor/canvasUtil'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { getActiveTextLayer, getActiveLayer } from '@/lib/editor/layerTree'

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

// ---------- 数值字段草稿（P2-56） ----------
/**
 * 可草稿化的数值字段及其合法区间。
 * 逐字段而非一个联合体：各自独立提交，改字号不会把没改完的行距一起提交。
 *
 * round / outOfRange 逐字段沿用**原有**语义，不要顺手统一：
 *  - fontSize 原来就是 Math.round(n)，且超出 [6,300] 时**不写 store**、失焦回退原值
 *  - letterSpacing / lineHeight / baselineShift 原来只做 Math.max/Math.min 夹取，
 *    且允许小数（type=number 的 step 只约束微调按钮，用户手打 3.5 是合法输入）
 * 统一成一种反而会改变用户可见行为，属于超出本条的改动。
 */
const NUM_FIELDS = {
  fontSize: { min: 6, max: 300, round: true, outOfRange: 'reject' },
  letterSpacing: { min: -20, max: 100, round: false, outOfRange: 'clamp' },
  lineHeight: { min: 0.8, max: 3, round: false, outOfRange: 'clamp' },
  baselineShift: { min: -50, max: 50, round: false, outOfRange: 'clamp' },
} as const

type NumField = keyof typeof NUM_FIELDS
/** 未提交的输入文本；缺某个 key 表示该字段无草稿（显示 store 值） */
type TextDraft = Partial<Record<NumField, string>>

/** store 里该字段可能为 undefined 时的显示兜底（与 types.ts 的默认值一致） */
const FALLBACK: Record<NumField, number> = {
  fontSize: 48,
  letterSpacing: 0,
  lineHeight: 1.2,
  baselineShift: 0,
}

/** 解析；非法/越界（按该字段策略）返回 null，调用方据此回退显示 store 值 */
function parseNumField(key: NumField, raw: string): number | null {
  const n = Number(raw)
  if (raw.trim() === '' || !Number.isFinite(n)) return null
  const { min, max, round, outOfRange } = NUM_FIELDS[key]
  if (outOfRange === 'reject' && (n < min || n > max)) return null
  const clamped = clamp(n, min, max)
  return round ? Math.round(clamped) : clamped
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

  // 组内递归：曾用 doc.layers.find 只查顶层，图层组内的文字层在字符面板里读不到属性
  const layer: Layer | null = doc ? getActiveLayer(doc) : null
  const text = layer !== null && layer.kind === 'text' ? layer : null

  /**
   * P2-56：本地草稿（参考 PropertiesPanel 的 curveLocal / P1-34 的同一模式）。
   *
   * 之前每个数值输入都直接 updateTextEdit + 立即重排，敲 "48" 会依次写 4、48
   * 并触发两次重排；onBlur 的 commit 再把中间态收进撤销栈。
   * 现在输入只改本地文本，onBlur / Enter 才提交一次，Escape 直接丢弃。
   */
  const [draft, setDraft] = useState<TextDraft>({})
  const activeLayerId = doc?.activeLayerId ?? null

  // 切换图层必须清空草稿，否则会把上一个图层没提交的输入显示到新图层上
  // （与 PropertiesPanel 的 curveLocal 同一处理）
  useEffect(() => { setDraft({}) }, [activeLayerId])

  /** 显示值：有草稿用草稿，否则用 store 值 */
  const shownValue = (key: NumField): string =>
    draft[key] ?? String(text ? (text[key] as number | undefined) ?? FALLBACK[key] : FALLBACK[key])

  /** 提交一个字段：写 store + 一次 commit；非法输入则丢弃草稿回到 store 值 */
  const commitField = (key: NumField): void => {
    if (!text) return
    const raw = draft[key]
    if (raw === undefined) return // 没在编辑，不重复提交
    const n = parseNumField(key, raw)
    setDraft(d => { const next = { ...d }; delete next[key]; return next })
    if (n === null) return // 非法输入：不写 store，显示自动回落到 store 值
    if ((text[key] as number | undefined) === n) return // 值没变，不污染历史
    updateTextEdit(text.id, { [key]: n })
    commit('字符')
  }

  /** 输入框统一键盘行为：Enter 提交并失焦，Escape 丢弃草稿并失焦 */
  const onNumKeyDown = (key: NumField) => (e: React.KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation() // 否则会触发画布全局快捷键
    if (e.key === 'Enter') { commitField(key); (e.target as HTMLInputElement).blur() }
    if (e.key === 'Escape') {
      setDraft(d => { const next = { ...d }; delete next[key]; return next })
      ;(e.target as HTMLInputElement).blur()
    }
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

      {/* 字号：滑条保留「拖动实时预览、松手提交一条历史」——
          它本来就有明确的提交时机（onValueCommit），不属于本次要修的「每敲一个字符」问题。
          拖动时清掉字号草稿，否则草稿会盖住滑条写进 store 的值。 */}
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-neutral-400 w-10 shrink-0">字号</span>
        <Slider
          value={[clamp(text.fontSize, 6, 300)]}
          min={6}
          max={300}
          onValueChange={v => {
            const n = Math.round(v[0])
            setDraft(d => { if (d.fontSize === undefined) return d; const next = { ...d }; delete next.fontSize; return next })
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
          value={shownValue('fontSize')}
          onChange={e => setDraft(d => ({ ...d, fontSize: e.target.value }))}
          onBlur={() => commitField('fontSize')}
          onKeyDown={onNumKeyDown('fontSize')}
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

      {/* 字符间距 / 行距 / 基线偏移（P1.6）
          P2-56：这三个输入曾每敲一个字符就 updateTextEdit（一次重排）+ 失焦 commit，
          敲 "48" 会在撤销栈里留下 4、48 两条。现在只改本地草稿，onBlur / Enter 提交一次。 */}
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-neutral-400 w-10 shrink-0">间距</span>
        <input
          type="number"
          value={shownValue('letterSpacing')}
          min={-20}
          max={100}
          aria-label="字符间距"
          onChange={e => setDraft(d => ({ ...d, letterSpacing: e.target.value }))}
          onBlur={() => commitField('letterSpacing')}
          onKeyDown={onNumKeyDown('letterSpacing')}
          className="h-6 w-16 text-[11px] bg-neutral-800 border border-neutral-700 rounded px-1 text-neutral-200"
        />
        <span className="text-[10px] text-neutral-400 w-8">行距</span>
        <input
          type="number"
          value={shownValue('lineHeight')}
          min={0.8}
          max={3}
          step={0.05}
          aria-label="行距倍数"
          onChange={e => setDraft(d => ({ ...d, lineHeight: e.target.value }))}
          onBlur={() => commitField('lineHeight')}
          onKeyDown={onNumKeyDown('lineHeight')}
          className="h-6 w-16 text-[11px] bg-neutral-800 border border-neutral-700 rounded px-1 text-neutral-200"
        />
        <span className="text-[10px] text-neutral-400 w-8">基线</span>
        <input
          type="number"
          value={shownValue('baselineShift')}
          min={-50}
          max={50}
          aria-label="基线偏移"
          onChange={e => setDraft(d => ({ ...d, baselineShift: e.target.value }))}
          onBlur={() => commitField('baselineShift')}
          onKeyDown={onNumKeyDown('baselineShift')}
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
