'use client'

/**
 * ToolBox.tsx — 双列工具箱 + 长按/右键隐藏组（对照 spec/tools/README.md）
 */
import { useEffect, useRef, useState } from 'react'
import {
  Move, BoxSelect, CircleDot, Minus, GripVertical, Lasso, Triangle, Wand2, Crop, Pipette,
  Stamp, SprayCan, Bandage, Sparkles, History, Brush, Pencil, Paintbrush2, Blend,
  Eraser, SquareDashed, SquareDashedBottomCode, Droplet, PaintBucket, Droplets, Focus, CloudDrizzle,
  Sun, Flame, Waves, PenTool, Type, Square, Circle, Slash, Ruler, Hand, ZoomIn,
  type LucideIcon,
} from 'lucide-react'
import { useEditor } from '@/lib/editor/store'
import { TOOLS, type ToolId } from '@/lib/editor/types'
import { cn } from '@/lib/utils'

const ICONS: Record<ToolId, LucideIcon> = {
  move: Move,
  'marquee-rect': BoxSelect,
  'marquee-ellipse': CircleDot,
  'marquee-row': Minus,
  'marquee-col': GripVertical,
  lasso: Lasso,
  'lasso-poly': Triangle,
  'magic-wand': Wand2,
  crop: Crop,
  eyedropper: Pipette,
  'clone-stamp': Stamp,
  'pattern-stamp': SprayCan,
  'heal-spot': Bandage,
  'heal-brush': Sparkles,
  'history-brush': History,
  brush: Brush,
  pencil: Pencil,
  'color-replace': Paintbrush2,
  mixer: Blend,
  eraser: Eraser,
  'eraser-bg': SquareDashedBottomCode,
  'eraser-magic': SquareDashed,
  gradient: Droplet,
  bucket: PaintBucket,
  blur: Droplets,
  sharpen: Focus,
  smudge: CloudDrizzle,
  dodge: Sun,
  burn: Flame,
  sponge: Waves,
  pen: PenTool,
  text: Type,
  'shape-rect': Square,
  'shape-ellipse': Circle,
  'shape-line': Slash,
  ruler: Ruler,
  hand: Hand,
  zoom: ZoomIn,
}

/** 工具组（每个单元格 = 一组，flyout 展开组内隐藏工具） */
const GROUPS: ToolId[][] = [
  ['move'],
  ['marquee-rect', 'marquee-ellipse', 'marquee-row', 'marquee-col'],
  ['lasso', 'lasso-poly', 'magic-wand'],
  ['crop', 'eyedropper'],
  ['clone-stamp', 'pattern-stamp'],
  ['heal-spot', 'heal-brush'],
  ['history-brush'],
  ['brush', 'pencil', 'color-replace', 'mixer'],
  ['eraser', 'eraser-bg', 'eraser-magic'],
  ['gradient', 'bucket'],
  ['blur', 'sharpen', 'smudge'],
  ['dodge', 'burn', 'sponge'],
  ['pen'],
  ['text'],
  ['shape-rect', 'shape-ellipse', 'shape-line'],
  ['ruler'],
  ['hand'],
  ['zoom'],
]

function meta(id: ToolId) {
  return TOOLS.find(t => t.id === id)
}

export function ToolBox() {
  const tool = useEditor(s => s.tool)
  const setTool = useEditor(s => s.setTool)
  const cycleGroupTool = useEditor(s => s.cycleGroupTool)
  const [flyout, setFlyout] = useState<{ group: ToolId[]; cellIndex: number } | null>(null)
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pressOriginRef = useRef<{ x: number; y: number } | null>(null)
  // 长按展开 flyout 后吞掉本次 click，避免顺带切换工具（整改任务书 4.3）
  const suppressClickRef = useRef(false)
  const quickMaskActive = useEditor(st => st.quickMask.active)
  const rootRef = useRef<HTMLDivElement>(null)
  const [singleColumn, setSingleColumn] = useState(false)

  // mousedown 关闭 flyout：只依赖 []，通过 ref 读最新 flyout，避免每次切工具都重挂监听
  const flyoutRef = useRef<{ group: ToolId[]; cellIndex: number } | null>(null)
  flyoutRef.current = flyout
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (flyoutRef.current === null) return
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setFlyout(null)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  // flyout 键盘支持：Esc 关闭 / 方向键在组内切换（整改任务书 4.3）
  // 依赖里不能放 tool：tool 每次切换都变 → 每次切工具都重挂 keydown 监听。
  // 改用 ref 读最新 tool，effect 只在 flyout 开关时挂载/卸载。
  const toolRef = useRef(tool)
  toolRef.current = tool
  useEffect(() => {
    if (!flyout) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFlyout(null)
        e.preventDefault()
        return
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const ids = flyout.group
        const idx = ids.indexOf(toolRef.current)
        const next = e.key === 'ArrowDown' ? (idx + 1) % ids.length : (idx - 1 + ids.length) % ids.length
        setTool(ids[next])
        e.preventDefault()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [flyout, setTool])

  const groupCell = (group: ToolId[], cellIndex: number) => {
    const active = group.includes(tool) ? tool : group[0]
    const Icon = ICONS[active]
    const m = meta(active)
    return (
      <div key={cellIndex} className="relative">
        <button
          type="button"
          aria-label={m?.label}
          aria-pressed={group.includes(tool)}
          title={`${m?.label}${m?.shortcut && m.shortcut !== '无' ? ` (${m.shortcut})` : ''}${group.length > 1 ? '　长按/右键展开隐藏组' : ''}`}
          className={cn(
            'w-9 h-9 flex items-center justify-center rounded-[3px] transition-colors',
            group.includes(tool) ? 'bg-neutral-600/80 text-white' : 'text-neutral-400 hover:bg-neutral-700/60 hover:text-neutral-100',
          )}
          data-testid={`tool-${active}`}
          onClick={() => {
            if (suppressClickRef.current) {
              suppressClickRef.current = false
              setFlyout(null)
              return
            }
            // PS 语义：单击当前组内的工具格 = 循环到组内下一个工具
            // （曾对组内非首工具单击时跳回 group[0]，与循环语义矛盾）
            if (group.length > 1) cycleGroupTool(group)
            else setTool(group[0])
            setFlyout(null)
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            if (group.length > 1) setFlyout({ group, cellIndex })
          }}
          onMouseDown={(e) => {
            if (e.button === 0 && group.length > 1) {
              pressOriginRef.current = { x: e.clientX, y: e.clientY }
              longPressTimer.current = setTimeout(() => {
                suppressClickRef.current = true
                setFlyout({ group, cellIndex })
              }, 500)
            }
          }}
          onMouseUp={() => {
            if (longPressTimer.current) {
              clearTimeout(longPressTimer.current)
              longPressTimer.current = null
            }
          }}
          onMouseMove={(e) => {
            // 只有指针真正移出容差（>5px）才取消长按。
            // 原先绑定 onMouseLeave，鼠标 1px 抖动就会让长按失败。
            const o = pressOriginRef.current
            if (!o || !longPressTimer.current) return
            if (Math.hypot(e.clientX - o.x, e.clientY - o.y) > 5) {
              clearTimeout(longPressTimer.current)
              longPressTimer.current = null
            }
          }}
        >
          <Icon size={18} strokeWidth={1.6} />
          {group.length > 1 && (
            <span className="absolute bottom-[1px] right-[2px] text-[8px] leading-none text-neutral-400">◢</span>
          )}
        </button>
        {flyout?.cellIndex === cellIndex && (
          <div className="absolute left-[38px] top-0 z-50 bg-[#2b2b2b] border border-neutral-700 rounded shadow-lg py-1 min-w-[150px]">
            {flyout.group.map(id => {
              const M = ICONS[id]
              const mm = meta(id)
              return (
                <button
                  key={id}
                  type="button"
                  className={cn(
                    'w-full flex items-center gap-2 px-3 py-1.5 text-[12px] text-left',
                    id === tool ? 'bg-neutral-600/70 text-white' : 'text-neutral-300 hover:bg-neutral-700',
                  )}
                  onClick={() => {
                    setTool(id)
                    setFlyout(null)
                  }}
                >
                  <M size={15} strokeWidth={1.6} />
                  <span className="flex-1">{mm?.label}</span>
                  {id === tool && <span className="text-sky-400 text-[11px]" aria-label="当前工具">✓</span>}
                  {mm?.shortcut && mm.shortcut !== '无' && <span className="text-neutral-400 text-[11px]">{mm.shortcut}</span>}
                </button>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  return (
    <div
      ref={rootRef}
      data-testid="toolbox"
      className="w-[84px] shrink-0 bg-[#252525] border-r border-neutral-800 py-2"
      style={{ display: 'grid', gridTemplateColumns: singleColumn ? '36px' : '36px 36px', gap: '3px', justifyContent: 'center', alignContent: 'start' }}
    >
      {GROUPS.map((group, idx) => groupCell(group, idx))}
      <div className={cn('flex justify-center gap-[3px] pt-2 mt-1 border-t border-neutral-800', singleColumn ? 'col-span-1 flex-col items-center' : 'col-span-2')}>
        {/* 快速蒙版两枚按钮：虚线方框（标准） / 红色方框（快速蒙版），视觉可分（整改任务书 4.3） */}
        <button
          type="button"
          title="以标准模式编辑 (Q)"
          aria-label="标准模式"
          aria-pressed={!quickMaskActive}
          data-testid="quick-mask-off"
          onClick={() => { if (useEditor.getState().quickMask.active) useEditor.getState().toggleQuickMask() }}
          className={cn(
            'size-[34px] flex items-center justify-center rounded',
            !quickMaskActive ? 'bg-neutral-700 text-neutral-100' : 'text-neutral-400 hover:bg-neutral-800',
          )}
        >
          <Square size={16} className="border border-dashed border-neutral-300 rounded-[2px]" />
        </button>
        <button
          type="button"
          title="以快速蒙版模式编辑 (Q)"
          aria-label="快速蒙版模式"
          aria-pressed={quickMaskActive}
          data-testid="quick-mask-on"
          onClick={() => { if (!useEditor.getState().quickMask.active) useEditor.getState().toggleQuickMask() }}
          className={cn(
            'size-[34px] flex items-center justify-center rounded',
            quickMaskActive ? 'bg-neutral-700' : 'text-neutral-400 hover:bg-neutral-800',
          )}
        >
          <span className={cn('size-4 rounded-[2px] border', quickMaskActive ? 'border-red-400 bg-red-500/70' : 'border-neutral-400 bg-red-900/50')} />
        </button>
        <button
          type="button"
          title={singleColumn ? '切换为双列工具箱' : '切换单列工具箱'}
          aria-label="切换单列/双列工具箱"
          aria-pressed={singleColumn}
          onClick={() => setSingleColumn(v => !v)}
          className="size-[34px] flex items-center justify-center rounded text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100 text-[10px]"
        >
          {singleColumn ? '1×' : '2×'}
        </button>
      </div>
    </div>
  )
}
