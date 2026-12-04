'use client'

/**
 * AdjustmentsPanel.tsx — 调整面板：单击创建调整图层（对照 spec/panels.md）
 */
import { useEditor } from '@/lib/editor/store'
import { ADJUSTMENTS, type AdjustmentKind } from '@/lib/editor/types'

const ICONS: Record<AdjustmentKind, string> = {
  'brightness-contrast': '☀',
  levels: '⋬',
  curves: '∿',
  exposure: '±',
  vibrance: '❋',
  'hue-saturation': '◐',
  'color-balance': '⚖',
  'black-white': '◐◑',
  'photo-filter': '▣',
  invert: '◔◕',
  threshold: '◑',
  'gradient-map': '▤',
  'channel-mixer': '◈',
  'selective-color': 'Ŋ',
  posterize: '≡',
}

export function AdjustmentsPanel() {
  const runCommand = useEditor(s => s.runCommand)
  const hasDocs = useEditor(s => s.docs.length > 0)
  return (
    <div className="p-2 grid grid-cols-4 gap-1" data-testid="adjustments-panel">
      {ADJUSTMENTS.map(a => (
        <button
          key={a.kind}
          type="button"
          title={a.label}
          disabled={!hasDocs}
          className="h-11 rounded bg-neutral-800/70 hover:bg-neutral-700 text-neutral-300 hover:text-white text-[15px] flex flex-col items-center justify-center gap-0.5 disabled:opacity-40"
          onClick={() => runCommand('adj-layer', { kind: a.kind })}
          data-testid={`adj-${a.kind}`}
        >
          <span>{ICONS[a.kind]}</span>
          {/* 面板宽度有限：长标签取「/」前的主名称（原先是 replace('/','/') 恒等操作） */}
          <span className="text-[8px] leading-none text-neutral-400 truncate max-w-full px-0.5">{a.label.split('/')[0]}</span>
        </button>
      ))}
    </div>
  )
}
