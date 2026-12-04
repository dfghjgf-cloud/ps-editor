'use client'

/**
 * LayerRow.tsx — 图层面板单行（整改任务书 2.7）
 * 拖拽落点三态（before/after/into）+ 插入指示线；行内锁定；多选；右键菜单；颜色标记。
 */
import { useEffect, useRef, useState } from 'react'
import { Eye, EyeOff, ChevronRight, ChevronDown, Lock, Unlock, Link2 } from 'lucide-react'
import { useEditor } from '@/lib/editor/store'
import type { Layer } from '@/lib/editor/types'
import { compositeLayerThumb } from '@/lib/editor/render'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger } from '@/components/ui/context-menu'
import { cn } from '@/lib/utils'

export interface FlatRow { layer: Layer; depth: number }

export type DropPos = 'before' | 'after' | 'into'

const LABEL_CSS: Record<string, string> = {
  red: 'bg-red-500',
  yellow: 'bg-yellow-500',
  green: 'bg-green-500',
  blue: 'bg-blue-500',
  purple: 'bg-purple-500',
}

const LABEL_COLORS: Array<{ key: 'red' | 'yellow' | 'green' | 'blue' | 'purple' | null; css: string; label: string }> = [
  { key: null, css: 'bg-neutral-500', label: '无颜色' },
  { key: 'red', css: 'bg-red-500', label: '红' },
  { key: 'yellow', css: 'bg-yellow-500', label: '黄' },
  { key: 'green', css: 'bg-green-500', label: '绿' },
  { key: 'blue', css: 'bg-blue-500', label: '蓝' },
  { key: 'purple', css: 'bg-purple-500', label: '紫' },
]

function Thumb({ layer, size = 30, mask }: { layer: Layer; size?: number; mask?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const ctx = c.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, c.width, c.height)
    if (mask) {
      if (layer.kind === 'pixel' && layer.mask) {
        const m = layer.mask
        const s = Math.min(size / m.width, size / m.height)
        ctx.drawImage(m, (size - m.width * s) / 2, (size - m.height * s) / 2, m.width * s, m.height * s)
      }
      return
    }
    const thumb = compositeLayerThumb(layer, size, size)
    ctx.drawImage(thumb, 0, 0)
    // 依赖只放「会影响缩略图内容」的标量：layer 对象引用变化（如未来改为深拷贝）
    // 不应触发全量重算；kind 不会变，也无需列入。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer.id, layer.version, mask, size])
  return (
    <canvas
      ref={ref}
      width={size}
      height={size}
      className="rounded-[2px] border border-neutral-700"
      style={{ background: 'repeating-conic-gradient(#555 0% 25%, #777 0% 50%) 50% / 8px 8px' }}
    />
  )
}

export interface LayerRowProps {
  row: FlatRow
  selected: boolean
  isActive: boolean
  dropPos: DropPos | null
  editingName: boolean
  onActivate: (e: React.MouseEvent) => void
  onRowMouseDown: (id: string, e: React.MouseEvent) => void
  onDragStart: () => void
  onDragOverRow: (id: string, pos: DropPos) => void
  onDropRow: () => void
  onStartRename: (id: string) => void
  onEndRename: (id: string, name: string) => void
}

export function LayerRow({ row, selected, isActive, dropPos, editingName, onActivate, onRowMouseDown, onDragStart, onDragOverRow, onDropRow, onStartRename, onEndRename }: LayerRowProps) {
  const layer = row.layer
  const setLayerVisible = useEditor(s => s.setLayerVisible)
  const setEditingMask = useEditor(s => s.setEditingMaskAt)
  const setActiveLayer = useEditor(s => s.setActiveLayer)
  const toggleGroupExpanded = useEditor(s => s.toggleGroupExpanded)
  const setLayerLocked = useEditor(s => s.setLayerLocked)
  const toggleClipAt = useEditor(s => s.toggleClipAt)
  const deleteLayer = useEditor(s => s.deleteLayer)
  const addLayerFromCopy = useEditor(s => s.addLayerFromCopy)
  const addMask = useEditor(s => s.addMaskFor)
  const mergeDown = useEditor(s => s.mergeDown)
  const addLayerGroup = useEditor(s => s.addLayerGroup)
  const rasterizeLayer = useEditor(s => s.rasterizeLayer)
  const exportLayerPng = useEditor(s => s.exportLayerPng)
  const setLayerLabelColor = useEditor(s => s.setLayerLabelColor)
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState(layer.name)

  const handleDragOver = (e: React.DragEvent): void => {
    e.preventDefault()
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const t = (e.clientY - rect.top) / rect.height
    const isGroup = layer.kind === 'group'
    let pos: DropPos
    if (isGroup && t > 0.25 && t < 0.75) pos = 'into'
    else pos = t < 0.5 ? 'before' : 'after'
    onDragOverRow(layer.id, pos)
  }

  const startRename = (): void => {
    setRenameValue(layer.name)
    setRenaming(true)
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          tabIndex={0}
          className={cn(
            'relative flex items-center gap-1 px-2 py-1 border-b border-neutral-800/60 cursor-pointer outline-none',
            isActive ? 'bg-neutral-600/40' : 'hover:bg-neutral-700/30',
            selected && !isActive && 'bg-neutral-600/20',
            !layer.visible && 'opacity-60',
            dropPos === 'into' && 'ring-1 ring-sky-400',
          )}
          style={{ paddingLeft: 8 + row.depth * 14 }}
          onClick={onActivate}
          onMouseDown={e => onRowMouseDown(layer.id, e)}
          draggable
          onDragStart={onDragStart}
          onDragOver={handleDragOver}
          onDragLeave={() => onDragOverRow(layer.id, 'none' as unknown as DropPos)}
          onDrop={e => { e.preventDefault(); onDropRow() }}
          onKeyDown={e => {
            if (e.key === 'F2') { e.preventDefault(); startRename() }
            if (e.key === ' ') { e.preventDefault(); setLayerVisible(layer.id, !layer.visible) }
          }}
          data-testid={`layer-row-${layer.name}`}
        >
          {/* 插入指示线 */}
          {dropPos === 'before' && <span className="absolute left-0 right-0 top-0 h-0.5 bg-sky-400 z-10" />}
          {dropPos === 'after' && <span className="absolute left-0 right-0 bottom-0 h-0.5 bg-sky-400 z-10" />}
          {layer.kind === 'group' ? (
            <button
              type="button"
              className="text-neutral-400 hover:text-neutral-100 w-4 shrink-0"
              onClick={e => { e.stopPropagation(); toggleGroupExpanded(layer.id) }}
              aria-label={layer.expanded ? '折叠组' : '展开组'}
              aria-expanded={layer.expanded}
            >
              {layer.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}
          {/* 颜色标记 */}
          {layer.labelColor && <span className={cn('size-1.5 rounded-full shrink-0', LABEL_CSS[layer.labelColor])} aria-label={`颜色标记 ${layer.labelColor}`} />}
          <button
            type="button"
            className="text-neutral-400 hover:text-neutral-100 w-5 shrink-0"
            onClick={e => { e.stopPropagation(); setLayerVisible(layer.id, !layer.visible) }}
            aria-label={layer.visible ? '隐藏图层' : '显示图层'}
            aria-pressed={layer.visible}
            data-testid={`layer-eye-${layer.name}`}
          >
            {layer.visible ? <Eye size={13} /> : <EyeOff size={13} className="text-neutral-600" />}
          </button>
          {layer.kind !== 'group' && (
            <button
              type="button"
              className="shrink-0"
              onClick={e => {
                e.stopPropagation()
                setActiveLayer(layer.id)
                if (layer.kind === 'pixel') setEditingMask(layer.id, !layer.editingMask)
              }}
              title={layer.kind === 'pixel' && layer.editingMask ? '正在编辑蒙版（点击返回像素）' : undefined}
            >
              <Thumb layer={layer} size={30} />
            </button>
          )}
          {layer.kind === 'pixel' && layer.mask && (
            <button
              type="button"
              className={cn('shrink-0 rounded-[2px]', layer.editingMask && 'ring-1 ring-amber-400')}
              onClick={e => {
                e.stopPropagation()
                setActiveLayer(layer.id)
                setEditingMask(layer.id, !layer.editingMask)
              }}
              title={layer.editingMask ? '停用蒙版编辑' : '编辑蒙版'}
            >
              <Thumb layer={layer} size={30} mask />
            </button>
          )}
          <div className="flex-1 min-w-0">
            {editingName || renaming ? (
              <input
                autoFocus
                className="w-full bg-neutral-800 text-[12px] text-neutral-100 px-1 rounded outline-none border border-neutral-600"
                value={renameValue}
                onChange={e => setRenameValue(e.target.value)}
                onBlur={() => { onEndRename(layer.id, renameValue || layer.name); setRenaming(false) }}
                onKeyDown={e => {
                  if (e.key === 'Enter') { (e.target as HTMLInputElement).blur() }
                  e.stopPropagation()
                }}
                onClick={e => e.stopPropagation()}
              />
            ) : (
              <div
                className="text-[12px] text-neutral-200 truncate"
                onDoubleClick={e => { e.stopPropagation(); startRename(); onStartRename(layer.id) }}
                data-testid={`layer-name-${layer.name}`}
              >
                {layer.kind === 'text' && <span className="text-[10px] text-neutral-400 mr-1">T</span>}
                {layer.kind === 'adjustment' && <span className="text-[10px] text-amber-400/80 mr-1">◈</span>}
                {layer.kind === 'group' && <span className="text-[10px] text-sky-400/80 mr-1">▣</span>}
                {layer.clipped && <Link2 size={10} className="inline text-emerald-400/80 mr-1" />}
                {layer.name}
                {layer.kind === 'group' && <span className="text-[10px] text-neutral-500 ml-1">({layer.children.length})</span>}
              </div>
            )}
          </div>
          {layer.kind !== 'group' && layer.kind !== 'adjustment' && (
            <button
              type="button"
              className={cn('w-5 shrink-0 text-neutral-400 hover:text-neutral-100', layer.locked && 'text-amber-400')}
              onClick={e => { e.stopPropagation(); setLayerLocked(layer.id, !layer.locked) }}
              title={layer.locked ? '解锁图层' : '锁定图层'}
              aria-label={layer.locked ? '解锁图层' : '锁定图层'}
              aria-pressed={layer.locked}
              data-testid={`layer-lock-${layer.name}`}
            >
              {layer.locked ? <Lock size={11} /> : <Unlock size={11} />}
            </button>
          )}
          {isActive && layer.kind !== 'adjustment' && layer.kind !== 'group' && (
            <span className="text-[10px] text-neutral-400 tabular-nums">{Math.round(layer.opacity)}%</span>
          )}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
        <ContextMenuItem onClick={() => { setActiveLayer(layer.id); addLayerFromCopy() }}>复制图层</ContextMenuItem>
        <ContextMenuItem onClick={() => { setActiveLayer(layer.id); deleteLayer() }}>删除图层</ContextMenuItem>
        <ContextMenuItem onClick={() => { setActiveLayer(layer.id); mergeDown() }}>向下合并</ContextMenuItem>
        <ContextMenuItem onClick={() => { setActiveLayer(layer.id); addLayerGroup() }}>编组</ContextMenuItem>
        <ContextMenuItem onClick={() => { setActiveLayer(layer.id); toggleClipAt(layer.id) }}>创建/释放剪贴蒙版</ContextMenuItem>
        <ContextMenuItem onClick={() => { setActiveLayer(layer.id); addMask(layer.id, false) }}>添加图层蒙版</ContextMenuItem>
        <ContextMenuItem onClick={() => { setActiveLayer(layer.id); rasterizeLayer() }}>栅格化图层</ContextMenuItem>
        <ContextMenuItem onClick={() => exportLayerPng(layer.id)}>导出为 PNG</ContextMenuItem>
        <ContextMenuSeparator className="bg-neutral-700" />
        <ContextMenuSub>
          <ContextMenuSubTrigger>颜色标记</ContextMenuSubTrigger>
          <ContextMenuSubContent className="bg-[#2b2b2b] border-neutral-700 text-[12px]">
            {LABEL_COLORS.map(c => (
              <ContextMenuItem key={c.key ?? 'none'} onClick={() => setLayerLabelColor(layer.id, c.key)}>
                <span className={cn('size-2 rounded-full inline-block mr-2', c.css)} />
                {c.label}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
      </ContextMenuContent>
    </ContextMenu>
  )
}
