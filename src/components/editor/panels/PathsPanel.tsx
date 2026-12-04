'use client'

/**
 * PathsPanel.tsx — 路径面板（对照 spec/panels.md：路径列表 + 描边/填充/建立选区/删除）
 */
import { useEditor } from '@/lib/editor/store'
import { Button } from '@/components/ui/button'
import { PenTool, Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'

export function PathsPanel() {
  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId) ?? null)
  const setActivePath = useEditor(s => s.setActivePath)
  const deletePath = useEditor(s => s.deletePath)
  const strokePath = useEditor(s => s.strokePath)
  const fillPath = useEditor(s => s.fillPath)
  const pathToSelection = useEditor(s => s.pathToSelection)
  const addPathContours = useEditor(s => s.addPathContours)

  if (!doc) return <div className="p-3 text-[11px] text-neutral-500">无文档</div>

  return (
    <div className="flex flex-col" data-testid="paths-panel">
      <div className="max-h-[140px] overflow-y-auto">
        {doc.paths.length === 0 && (
          <div className="px-3 py-2 text-[11px] text-neutral-600">暂无路径 — 使用钢笔工具（P）绘制</div>
        )}
        {doc.paths.map(p => (
          <button
            key={p.id}
            type="button"
            className={cn(
              'w-full flex items-center gap-2 px-3 py-1 text-[12px] text-left',
              p.id === doc.activePathId ? 'bg-neutral-600/50 text-neutral-100' : 'text-neutral-400 hover:bg-neutral-700/40',
            )}
            onClick={() => setActivePath(p.id)}
            data-testid={`path-row-${p.name}`}
          >
            <PenTool size={12} />
            <span className="truncate flex-1">{p.name}</span>
            <span className="text-[10px] text-neutral-500">{p.contours.length} 段</span>
          </button>
        ))}
      </div>
      <div className="h-7 shrink-0 flex items-center gap-1 px-2 border-t border-neutral-800">
        <Button variant="ghost" size="sm" className="h-6 px-1.5 text-[10px]" disabled={!doc.activePathId} onClick={() => strokePath()} title="用前景色描边路径">描边</Button>
        <Button variant="ghost" size="sm" className="h-6 px-1.5 text-[10px]" disabled={!doc.activePathId} onClick={() => fillPath()} title="用前景色填充路径">填充</Button>
        <Button variant="ghost" size="sm" className="h-6 px-1.5 text-[10px]" disabled={!doc.activePathId} onClick={() => pathToSelection()} title="路径转为选区">建立选区</Button>
        <Button
          variant="ghost" size="sm" className="h-6 px-1.5 text-[10px]"
          onClick={() => addPathContours([], '工作路径')}
          title="新建空工作路径（PS 语义）"
        >新建</Button>
        <Button
          variant="ghost" size="sm" className="h-6 px-1.5 text-[10px]"
          onClick={() => addPathContours([{ pts: [{ x: doc.width * 0.25, y: doc.height * 0.25 }, { x: doc.width * 0.75, y: doc.height * 0.25 }, { x: doc.width * 0.75, y: doc.height * 0.75 }, { x: doc.width * 0.25, y: doc.height * 0.75 }], closed: true }], '矩形路径')}
          title="新建矩形工作路径"
        >矩形</Button>
        <Button variant="ghost" size="sm" className="h-6 w-6 p-0 ml-auto" disabled={!doc.activePathId} onClick={() => doc.activePathId && deletePath(doc.activePathId)} title="删除路径">
          <Trash2 size={13} />
        </Button>
      </div>
    </div>
  )
}
