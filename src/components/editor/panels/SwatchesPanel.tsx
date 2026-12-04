'use client'

/**
 * SwatchesPanel.tsx — 色板面板
 * 左键 = 设为前景色 · Alt+左键 = 设为背景色 · 右键 = 删除色板
 */
import { Plus } from 'lucide-react'
import { useEditor } from '@/lib/editor/store'
import { cn } from '@/lib/utils'

export function SwatchesPanel() {
  const swatches = useEditor(s => s.swatches)
  const foreground = useEditor(s => s.foreground)
  const setForeground = useEditor(s => s.setForeground)
  const setBackground = useEditor(s => s.setBackground)
  const addSwatch = useEditor(s => s.addSwatch)
  const removeSwatch = useEditor(s => s.removeSwatch)

  return (
    <div className="p-2.5 flex flex-col gap-2">
      <div className="grid grid-cols-8 gap-1" data-testid="swatches-grid">
        {swatches.map(hex => (
          <button
            key={hex}
            type="button"
            title={hex}
            aria-label={`色板 ${hex}`}
            className={cn(
              'h-6 w-full rounded-[2px] border transition-colors',
              foreground === hex
                ? 'border-amber-400 ring-1 ring-amber-400/80'
                : 'border-neutral-600 hover:border-neutral-300',
            )}
            style={{ background: hex }}
            onClick={e => {
              if (e.altKey) setBackground(hex)
              else setForeground(hex)
            }}
            onContextMenu={e => {
              e.preventDefault()
              // 右键删除需二次确认：色板删除不进历史、无法撤销，误触即永久丢失
              if (window.confirm(`删除色板 ${hex}？`)) removeSwatch(hex)
            }}
          />
        ))}
      </div>
      <button
        type="button"
        className="h-6 flex items-center justify-center gap-1 rounded-[2px] border border-neutral-700 bg-neutral-800/60 text-[11px] text-neutral-300 hover:bg-neutral-700/70"
        onClick={() => addSwatch(foreground)}
        data-testid="add-swatch"
      >
        <Plus size={11} />
        当前前景色
      </button>
      <div className="text-[10px] text-neutral-500 leading-4">左键 前景色 · Alt+左键 背景色 · 右键 删除色板</div>
    </div>
  )
}
