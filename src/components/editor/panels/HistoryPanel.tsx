'use client'

/**
 * HistoryPanel.tsx — 历史记录面板（快照跳转 + 历史画笔源设置）
 */
import { ArrowLeft, ArrowRight, Brush } from 'lucide-react'
import { useEditor } from '@/lib/editor/store'
import { cn } from '@/lib/utils'

export function HistoryPanel() {
  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId) ?? null)
  const undo = useEditor(s => s.undo)
  const redo = useEditor(s => s.redo)
  const jumpHistory = useEditor(s => s.jumpHistory)
  const historyBrush = useEditor(s => s.historyBrush)
  const setHistoryBrush = useEditor(s => s.setHistoryBrush)

  if (!doc) return <div className="p-3 text-[11px] text-neutral-500">未打开文档</div>
  const brushIdx = historyBrush[doc.id] ?? 0

  return (
    <div className="flex flex-col" data-testid="history-panel">
      <div className="h-7 flex items-center gap-1 px-2 border-b border-neutral-800">
        <button
          type="button"
          className="h-5 w-5 flex items-center justify-center rounded text-neutral-400 hover:bg-neutral-700 disabled:opacity-30"
          onClick={undo}
          disabled={doc.historyIndex <= 0}
          title="后退一步"
        >
          <ArrowLeft size={13} />
        </button>
        <button
          type="button"
          className="h-5 w-5 flex items-center justify-center rounded text-neutral-400 hover:bg-neutral-700 disabled:opacity-30"
          onClick={redo}
          disabled={doc.historyIndex >= doc.history.length - 1}
          title="前进一步"
        >
          <ArrowRight size={13} />
        </button>
        <span className="text-[10px] text-neutral-500 ml-1">历史画笔源：图标所在快照</span>
        <span className="ml-auto text-[10px] text-neutral-500">{doc.historyIndex + 1} / {doc.history.length}</span>
      </div>
      <div className="max-h-[200px] overflow-y-auto">
        {doc.history.map((h, i) => (
          // 用 div role=button 而非 <button>：内部还有「历史画笔源」按钮，button 不能嵌套 button
          <div
            key={i}
            role="button"
            tabIndex={0}
            aria-current={i === doc.historyIndex}
            className={cn(
              'w-full text-left px-3 py-1 text-[12px] flex items-center gap-2 cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-sky-500',
              i === doc.historyIndex ? 'bg-neutral-600/50 text-neutral-100' : 'text-neutral-400 hover:bg-neutral-700/40',
              i > doc.historyIndex && 'text-neutral-600',
            )}
            onClick={() => jumpHistory(i)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                jumpHistory(i)
              }
            }}
            data-testid={`history-item-${h.label}`}
          >
            <button
              type="button"
              className={cn('w-4 text-center', brushIdx === i ? 'text-sky-400' : 'text-neutral-700 hover:text-neutral-400')}
              title="设置历史画笔源（Y 工具将从此快照取像素）"
              onClick={(e) => { e.stopPropagation(); setHistoryBrush(doc.id, i) }}
            >
              <Brush size={11} />
            </button>
            <span className="text-[9px] text-neutral-500 w-5 tabular-nums">{i + 1}</span>
            <span className="truncate flex-1">{h.label}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
