'use client'

/**
 * LayersPanel.tsx — 图层面板容器（整改任务书 2.7）
 * 扁平行模型 + 拖拽插入指示线（before/after/into 组）+ 多选（Ctrl/Shift）+
 * 搜索过滤 + 混合模式/不透明度（多选时批量应用不透明度）
 * 行组件见 LayerRow.tsx（组件 ≤400 行约束拆分）。
 */
import { useState } from 'react'
import { PlusCircle, Trash2, Layers2, SlidersHorizontal, Search, Link2, Box } from 'lucide-react'
import { useEditor } from '@/lib/editor/store'
import { BLEND_MODES, type Layer } from '@/lib/editor/types'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { LayerRow, type DropPos, type FlatRow } from './LayerRow'
import { cn } from '@/lib/utils'
import { getActiveLayer } from '@/lib/editor/layerTree'

export function LayersPanel() {
  const doc = useEditor(s => s.docs.find(d => d.id === s.activeDocId) ?? null)
  const setActiveLayer = useEditor(s => s.setActiveLayer)
  const toggleSelectedLayer = useEditor(s => s.toggleSelectedLayer)
  const setLayerBlend = useEditor(s => s.setLayerBlend)
  const setLayerOpacity = useEditor(s => s.setLayerOpacity)
  const commitLayerOpacity = useEditor(s => s.commitLayerOpacity)
  const renameLayer = useEditor(s => s.renameLayer)
  const addLayer = useEditor(s => s.addLayer)
  const deleteLayer = useEditor(s => s.deleteLayer)
  const addMask = useEditor(s => s.addMask)
  const openDialog = useEditor(s => s.openDialog)
  const addLayerGroup = useEditor(s => s.addLayerGroup)
  const toggleClip = useEditor(s => s.toggleClip)
  const moveLayerGeneric = useEditor(s => s.moveLayerGeneric)

  const [search, setSearch] = useState('')
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: string; pos: DropPos } | null>(null)
  const [lastClickedId, setLastClickedId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState<string | null>(null)

  if (!doc) {
    return <div className="p-3 text-[11px] text-neutral-400">未打开文档</div>
  }
  // 组内递归：曾用 doc.layers.find 只查顶层，选中组内图层时图层面板顶部属性栏显示空值
  const active = getActiveLayer(doc)
  const activePixel = active && active.kind === 'pixel' ? active : null

  // 扁平行模型（自上而下 = 顶部在前）；搜索时保留命中行 + 其祖先组
  const rows: FlatRow[] = []
  const searchLower = search.trim().toLowerCase()
  const walk = (arr: Layer[], depth: number, ancestorMatch: boolean): boolean => {
    let anyMatch = false
    for (let i = arr.length - 1; i >= 0; i--) {
      const l = arr[i]
      // 搜索模式下强制展开组：否则折叠组内的命中项永远搜不到
      if (l.kind === 'group' && (l.expanded || searchLower !== '')) {
        const childMatch = walk(l.children, depth + 1, ancestorMatch || matchName(l))
        if (childMatch || matchName(l) || ancestorMatch) {
          rows.push({ layer: l, depth })
          anyMatch = true
        }
      } else if (matchName(l) || ancestorMatch) {
        rows.push({ layer: l, depth })
        anyMatch = true
      }
    }
    return anyMatch
  }
  const matchName = (l: Layer): boolean => searchLower === '' || l.name.toLowerCase().includes(searchLower)
  if (searchLower === '') {
    const walkAll = (arr: Layer[], depth: number): void => {
      for (let i = arr.length - 1; i >= 0; i--) {
        const l = arr[i]
        rows.push({ layer: l, depth })
        if (l.kind === 'group' && l.expanded) walkAll(l.children, depth + 1)
      }
    }
    walkAll(doc.layers, 0)
  } else {
    walk(doc.layers, 0, false)
  }

  const selectedIds = doc.selectedLayerIds.length ? doc.selectedLayerIds : (doc.activeLayerId ? [doc.activeLayerId] : [])

  const onRowActivate = (row: FlatRow, e: React.MouseEvent): void => {
    if (e.ctrlKey || e.metaKey) {
      toggleSelectedLayer(row.layer.id, true)
    } else if (e.shiftKey && lastClickedId) {
      // Shift 连选：扁平序号区间
      const ids = rows.map(r => r.layer.id)
      const a = ids.indexOf(lastClickedId)
      const b = ids.indexOf(row.layer.id)
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a]
        useEditor.getState().setSelectedLayers(ids.slice(lo, hi + 1))
      } else {
        setActiveLayer(row.layer.id)
      }
    } else {
      setActiveLayer(row.layer.id)
    }
    setLastClickedId(row.layer.id)
  }

  const onDropRow = (): void => {
    if (dragId && dropTarget && dropTarget.id !== dragId) {
      moveLayerGeneric(dragId, dropTarget.id, dropTarget.pos)
    }
    setDragId(null)
    setDropTarget(null)
  }

  return (
    <div className="flex flex-col" data-testid="layers-panel">
      {/* 混合模式 + 不透明度（多选时批量应用不透明度） */}
      <div className="p-2 flex flex-col gap-1.5 border-b border-neutral-800">
        <div className="flex gap-1.5">
          <Select
            value={active?.blendMode ?? 'normal'}
            onValueChange={v => active && setLayerBlend(active.id, v as never)}
            disabled={!active || active.kind === 'adjustment'}
          >
            <SelectTrigger className="h-6 flex-1 text-[11px] bg-neutral-800 border-neutral-700 px-1.5" data-testid="blend-select">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="bg-[#2b2b2b] border-neutral-700 text-[12px] max-h-72">
              {BLEND_MODES.map(m => (
                <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-neutral-400 w-10">不透明度</span>
          <Slider
            value={[active?.opacity ?? 100]}
            min={0}
            max={100}
            onValueChange={v => {
              for (const id of selectedIds) setLayerOpacity(id, v[0])
            }}
            onValueCommit={() => {
              for (const id of selectedIds) commitLayerOpacity(id)
            }}
            className="flex-1"
            disabled={!active || active.kind === 'adjustment'}
          />
          <span className="text-[10px] text-neutral-300 w-7 text-right tabular-nums">{Math.round(active?.opacity ?? 100)}</span>
        </div>
        {/* 搜索框 */}
        <div className="flex items-center gap-1.5">
          <Search size={12} className="text-neutral-500 shrink-0" />
          <Input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="搜索图层…"
            className="h-5 flex-1 text-[11px] bg-neutral-800 border-neutral-700 px-1.5"
            aria-label="搜索图层"
          />
        </div>
      </div>

      {/* 图层列表（自上而下 = 顶部在前，组可展开折叠） */}
      <div
        className="flex-1 overflow-y-auto max-h-[320px]"
        data-testid="layer-list"
        onDragOver={e => e.preventDefault()}
        onDrop={e => { e.preventDefault(); if (dragId) moveLayerGeneric(dragId, null, 'after') }}
      >
        {rows.map(row => {
          const id = row.layer.id
          const drop = dropTarget && dropTarget.id === id && dragId !== id ? dropTarget.pos : null
          return (
            <div
              key={id}
              className={cn(dragId === id && 'opacity-40')}
            >
              <LayerRow
                row={row}
                selected={selectedIds.includes(id)}
                isActive={id === doc.activeLayerId}
                dropPos={drop}
                editingName={editingName === id}
                onActivate={e => onRowActivate(row, e)}
                onRowMouseDown={() => { /* click 事件统一在 onActivate */ }}
                onDragStart={() => setDragId(id)}
                onDragOverRow={(rid, pos) => {
                  if (pos === ('none' as unknown as DropPos)) {
                    setDropTarget(null)
                    return
                  }
                  setDropTarget({ id: rid, pos })
                }}
                onDropRow={onDropRow}
                onStartRename={setEditingName}
                onEndRename={(rid, name) => { renameLayer(rid, name); setEditingName(null) }}
              />
            </div>
          )
        })}
        {rows.length === 0 && <div className="p-3 text-[11px] text-neutral-400">无匹配图层</div>}
      </div>

      {/* 底部按钮 */}
      <div className="h-8 shrink-0 flex items-center gap-1 px-2 border-t border-neutral-800">
        <Button variant="ghost" size="sm" className="h-6 w-6 p-0" title="新建图层" onClick={() => addLayer()} data-testid="add-layer-btn" aria-label="新建图层">
          <PlusCircle size={15} />
        </Button>
        <Button variant="ghost" size="sm" className="h-6 w-6 p-0" title="新建调整图层" onClick={() => openDialog('adj-brightness-contrast', { mode: 'layer' })} aria-label="新建调整图层">
          <SlidersHorizontal size={15} />
        </Button>
        <Button variant="ghost" size="sm" className="h-6 w-6 p-0" title="添加图层蒙版（显示全部）" disabled={!activePixel || !!activePixel.mask} onClick={() => addMask(false)} aria-label="添加图层蒙版">
          <Layers2 size={15} />
        </Button>
        <Button variant="ghost" size="sm" className="h-6 w-6 p-0" title="图层编组（Ctrl+G）" onClick={() => addLayerGroup()} aria-label="图层编组">
          <Box size={15} />
        </Button>
        <Button variant="ghost" size="sm" className="h-6 w-6 p-0" title="创建/释放剪贴蒙版" onClick={() => toggleClip()} aria-label="剪贴蒙版">
          <Link2 size={14} />
        </Button>
        <Button variant="ghost" size="sm" className="h-6 w-6 p-0" title="删除图层" onClick={() => deleteLayer()} data-testid="delete-layer-btn" aria-label="删除图层">
          <Trash2 size={15} />
        </Button>
        <span className="ml-auto text-[10px] text-neutral-400 tabular-nums" data-testid="layer-count">
          {doc.layers.length} 层{selectedIds.length > 1 ? ` · 已选 ${selectedIds.length}` : ''}
        </span>
      </div>
    </div>
  )
}
