'use client'

/**
 * StatusBar.tsx — 状态栏（缩放可编辑 / 文档尺寸 / 指针坐标与颜色 / 历史占用 / 工具提示）
 * 整改任务书 4.2（缩放输入 12.5%–3200%）与 4.6（内存读数 / 选区指示 / 光标颜色）
 */
import { useEffect, useState } from 'react'
import { useEditor, HISTORY_BUDGET_BYTES } from '@/lib/editor/store'
import { TOOLS, ZOOM_MIN, ZOOM_MAX } from '@/lib/editor/types'
import { formatBytes } from '@/lib/editor/historyCore'
import { clamp, rgbToHex } from '@/lib/editor/canvasUtil'
import { sampleMainCanvasPixel } from '@/lib/editor/canvasRegistry'
import { cn } from '@/lib/utils'

function ZoomInput({ docId }: { docId: string }) {
  const zoom = useEditor(s => (s.activeDocId ? s.views[s.activeDocId]?.zoom ?? 1 : 1))
  const setView = useEditor(s => s.setView)
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')

  const commit = (): void => {
    const pct = parseFloat(value.replace('%', ''))
    setEditing(false)
    if (!Number.isFinite(pct) || pct <= 0) return
    // 统一使用 ZOOM_MIN/ZOOM_MAX（曾在此硬编码 12.5%，与画布滚轮的 3.125% 不一致）
    const z = clamp(pct / 100, ZOOM_MIN, ZOOM_MAX)
    if (docId) setView(docId, { zoom: z })
  }

  if (editing) {
    return (
      <input
        autoFocus
        className="h-4 w-14 bg-neutral-800 border border-neutral-600 text-[11px] text-neutral-100 px-1 rounded outline-none"
        value={value}
        onChange={e => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={e => {
          if (e.key === 'Enter') commit()
          if (e.key === 'Escape') setEditing(false)
        }}
        aria-label={`缩放百分比（${Math.round(ZOOM_MIN * 100)}–${Math.round(ZOOM_MAX * 100)}）`}
      />
    )
  }
  return (
    <button
      type="button"
      className="tabular-nums hover:bg-neutral-800 px-1 rounded"
      title="双击输入缩放（12.5%–3200%）"
      onDoubleClick={() => { setValue(`${Math.round(zoom * 10000) / 100}%`); setEditing(true) }}
      data-testid="zoom-indicator"
    >
      {Math.round(zoom * 100)}%
    </button>
  )
}

/** 光标处颜色：从画布注册表取主画布（设备像素）按视图换算采样（P2-29） */
function useCursorColor(pos: { x: number; y: number } | null): string | null {
  const docId = useEditor(s => s.activeDocId)
  const view = useEditor(s => (s.activeDocId ? s.views[s.activeDocId] : undefined))
  const [sampled, setSampled] = useState<string | null>(null)
  useEffect(() => {
    if (!pos || !docId || !view) return
    // 防抖：pointermove 约 80ms 一次，30ms 延迟把连续移动合并成一次采样
    const t = window.setTimeout(() => {
      // 画布由 CanvasStage 登记；未挂载/尺寸为 0/越界/被污染时 sampleMainCanvasPixel 返回 null
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const px = sampleMainCanvasPixel(
        (view.panX + pos.x * view.zoom) * dpr,
        (view.panY + pos.y * view.zoom) * dpr,
      )
      if (px) setSampled(rgbToHex(px.r, px.g, px.b))
    }, 30)
    return () => window.clearTimeout(t)
  }, [pos, docId, view])
  // 无光标位置时派生为 null（不触发额外渲染）
  return pos && docId && view ? sampled : null
}

export function StatusBar() {
  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId))
  const cursorPos = useEditor(s => s.cursorPos)
  const statusHint = useEditor(s => s.statusHint)
  const tool = useEditor(s => s.tool)
  const meta = TOOLS.find(t => t.id === tool)
  const layerCount = doc?.layers.length ?? 0
  const adjCount = doc ? doc.layers.filter(l => l.kind === 'adjustment').length : 0
  const bytes = doc?.historyBytes ?? 0
  const over80 = bytes > HISTORY_BUDGET_BYTES * 0.8
  const cursorColor = useCursorColor(cursorPos)

  return (
    <div className="h-6 shrink-0 flex items-center gap-3 px-3 bg-[#1b1b1b] border-t border-neutral-800 text-[11px] text-neutral-400 select-none" data-testid="statusbar">
      {doc ? <ZoomInput docId={doc.id} /> : <span>—</span>}
      <span className="tabular-nums">{doc ? `文档：${doc.width} × ${doc.height} px` : '未打开文档'}</span>
      <span className="tabular-nums">{cursorPos ? `X ${Math.round(cursorPos.x)}  Y ${Math.round(cursorPos.y)}` : ''}</span>
      {cursorColor && (
        <span className="flex items-center gap-1 tabular-nums" data-testid="cursor-color">
          <span className="size-2.5 rounded-sm border border-neutral-600 inline-block" style={{ background: cursorColor }} />
          {cursorColor.toUpperCase()}
        </span>
      )}
      {doc && doc.selection && <span className="text-sky-400" data-testid="has-selection">已选区</span>}
      <span className="tabular-nums">共 {layerCount} 层{adjCount > 0 ? `（含 ${adjCount} 个调整层）` : ''}</span>
      {doc && (
        <span className={cn('tabular-nums', over80 && 'text-amber-400')} data-testid="history-memory" title={over80 ? '历史占用过高，建议撤销或清理' : undefined}>
          历史 {doc.historyIndex + 1}/{doc.history.length} · {formatBytes(bytes)} / {formatBytes(HISTORY_BUDGET_BYTES)}
        </span>
      )}
      <span className="ml-auto truncate">{statusHint ?? (meta ? `当前工具：${meta.label}` : '')}</span>
    </div>
  )
}
