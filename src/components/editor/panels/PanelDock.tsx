'use client'

/**
 * PanelDock.tsx — 右侧面板停靠栏（整改任务书 2.6）
 * - 折叠只隐藏内容区，标题栏常驻（aria-expanded / 箭头旋转）
 * - 单击/双击标题折叠；右键：关闭面板 / 仅显示此面板 / 复位面板位置
 * - 面板内容高度可拖拽（持久化）；Dock 宽度可拖拽 200–400（持久化）
 * - 面板顺序拖拽重排（持久化）
 */
import { useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useEditor } from '@/lib/editor/store'
import { LayersPanel } from './LayersPanel'
import { HistoryPanel } from './HistoryPanel'
import { ColorPanel } from './ColorPanel'
import { AdjustmentsPanel } from './AdjustmentsPanel'
import { PropertiesPanel } from './PropertiesPanel'
import { HistogramPanel } from './HistogramPanel'
import { NavigatorPanel } from './NavigatorPanel'
import { SwatchesPanel } from './SwatchesPanel'
import { ChannelsPanel } from './ChannelsPanel'
import { CharacterPanel } from './CharacterPanel'
import { ParagraphPanel } from './ParagraphPanel'
import { PathsPanel } from './PathsPanel'
import { ActionsPanel } from './ActionsPanel'
import { ToolPresetsPanel } from './ToolPresetsPanel'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu'
import { cn } from '@/lib/utils'

export const PANEL_TITLES: Record<string, string> = {
  layers: '图层',
  history: '历史记录',
  color: '颜色',
  adjustments: '调整',
  properties: '属性',
  histogram: '直方图',
  navigator: '导航器',
  swatches: '色板',
  channels: '通道',
  character: '字符',
  paragraph: '段落',
  paths: '路径',
  actions: '动作',
  presets: '工具预设',
}

function PanelBody({ id }: { id: string }) {
  switch (id) {
    case 'layers': return <LayersPanel />
    case 'history': return <HistoryPanel />
    case 'color': return <ColorPanel />
    case 'adjustments': return <AdjustmentsPanel />
    case 'properties': return <PropertiesPanel />
    case 'swatches': return <SwatchesPanel />
    case 'histogram': return <HistogramPanel />
    case 'navigator': return <NavigatorPanel />
    case 'channels': return <ChannelsPanel />
    case 'character': return <CharacterPanel />
    case 'paragraph': return <ParagraphPanel />
    case 'paths': return <PathsPanel />
    case 'actions': return <ActionsPanel />
    case 'presets': return <ToolPresetsPanel />
    default: return null
  }
}

interface ShellProps {
  id: string
  collapsed: boolean
  height: number
  dragOver: boolean
  onToggle: () => void
  onHeight: (h: number) => void
  onDragStart: (id: string) => void
  onDragOverId: (id: string | null) => void
  onDrop: (id: string) => void
}

function PanelShell({ id, collapsed, height, dragOver, onToggle, onHeight, onDragStart, onDragOverId, onDrop }: ShellProps) {
  const panels = useEditor(s => s.panels)
  const togglePanel = useEditor(s => s.togglePanel)
  const setPanels = useEditor(s => s.setPanels)
  const resetWorkspace = useEditor(s => s.resetWorkspace)
  const dragHandleRef = useRef<{ startY: number; startH: number } | null>(null)
  const visible = panels[id as keyof typeof panels]
  if (!visible) return null

  const startResize = (e: React.PointerEvent): void => {
    e.preventDefault()
    dragHandleRef.current = { startY: e.clientY, startH: height }
    const move = (ev: PointerEvent): void => {
      const h0 = dragHandleRef.current
      if (h0) onHeight(h0.startH + (ev.clientY - h0.startY))
    }
    const up = (): void => {
      dragHandleRef.current = null
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      // pointercancel/blur 兜底：拖拽中组件被卸载或指针被系统取消时，
      // 只靠 pointerup 会让监听器永久留在 window 上。
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('blur', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('blur', up)
  }

  return (
    <div
      className={cn('bg-[#252525] border-b border-neutral-800', dragOver && 'ring-1 ring-sky-500')}
      data-testid={`panel-${id}`}
      onDragOver={e => { e.preventDefault(); onDragOverId(id) }}
      onDrop={e => { e.preventDefault(); onDrop(id) }}
      role="region"
      aria-label={PANEL_TITLES[id] ?? id}
    >
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button
            type="button"
            className="w-full h-7 px-2.5 flex items-center justify-between text-[11px] text-neutral-300 hover:bg-neutral-800/60"
            onClick={onToggle}
            aria-expanded={!collapsed}
            draggable
            onDragStart={() => onDragStart(id)}
            data-testid={`panel-header-${id}`}
          >
            <span className="font-medium">{PANEL_TITLES[id] ?? id}</span>
            <ChevronDown size={12} className={cn('text-neutral-500 transition-transform', collapsed && '-rotate-90')} />
          </button>
        </ContextMenuTrigger>
        <ContextMenuContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
          <ContextMenuItem onClick={() => togglePanel(id as 'layers')}>关闭面板</ContextMenuItem>
          <ContextMenuItem onClick={() => {
            const only: Record<string, boolean> = {}
            Object.keys(panels).forEach(k => { only[k] = k === id })
            setPanels(only as typeof panels)
          }}>仅显示此面板</ContextMenuItem>
          <ContextMenuSeparator className="bg-neutral-700" />
          <ContextMenuItem onClick={() => resetWorkspace()}>复位面板位置</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {!collapsed && (
        <div className="border-t border-neutral-800/80" style={{ height }}>
          <div className="h-[calc(100%-6px)] overflow-y-auto ps-scrollbar">
            <PanelBody id={id} />
          </div>
          {/* 高度拖拽柄 */}
          <div
            className="h-1.5 cursor-ns-resize bg-transparent hover:bg-sky-600/40"
            onPointerDown={startResize}
            aria-hidden
          />
        </div>
      )}
    </div>
  )
}

export function PanelDock() {
  const panels = useEditor(s => s.panels)
  const panelOrder = useEditor(s => s.panelOrder)
  const panelHeights = useEditor(s => s.panelHeights)
  const dockWidth = useEditor(s => s.dockWidth)
  const collapsedPanels = useEditor(s => s.collapsedPanels)
  const setPanelOrder = useEditor(s => s.setPanelOrder)
  const setPanelHeight = useEditor(s => s.setPanelHeight)
  const setDockWidth = useEditor(s => s.setDockWidth)
  const togglePanel = useEditor(s => s.togglePanel)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dragOverId, setDragOverId] = useState<string | null>(null)
  const widthRef = useRef<{ startX: number; startW: number } | null>(null)

  const anyVisible = Object.values(panels).some(Boolean)

  const startWidthResize = (e: React.PointerEvent): void => {
    e.preventDefault()
    widthRef.current = { startX: e.clientX, startW: dockWidth }
    const move = (ev: PointerEvent): void => {
      const w0 = widthRef.current
      if (w0) setDockWidth(w0.startW - (ev.clientX - w0.startX))
    }
    const up = (): void => {
      widthRef.current = null
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('blur', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('blur', up)
  }

  const handleDrop = (targetId: string): void => {
    if (!dragId || dragId === targetId) {
      setDragId(null)
      setDragOverId(null)
      return
    }
    const order = [...panelOrder]
    const from = order.indexOf(dragId)
    if (from >= 0) order.splice(from, 1)
    const to = order.indexOf(targetId)
    if (to >= 0) order.splice(to, 0, dragId)
    else order.push(dragId)
    setPanelOrder(order)
    setDragId(null)
    setDragOverId(null)
  }

  return (
    <div
      className="relative shrink-0 bg-[#1e1e1e] border-l border-neutral-800 flex flex-col overflow-y-auto ps-scrollbar"
      style={{ width: dockWidth }}
      data-testid="panel-dock"
    >
      {/* Dock 宽度拖拽柄（左缘） */}
      <div
        className="absolute left-0 top-0 h-full w-1 cursor-ew-resize hover:bg-sky-600/40 z-10"
        onPointerDown={startWidthResize}
        aria-hidden
      />
      {!anyVisible && <div className="p-3 text-[11px] text-neutral-400">所有面板已关闭 — 窗口菜单可重新打开</div>}
      {panelOrder.map(id => (
        <PanelShell
          key={id}
          id={id}
          collapsed={collapsedPanels.includes(id)}
          height={panelHeights[id] ?? 220}
          dragOver={dragOverId === id && dragId !== null && dragId !== id}
          onToggle={() => togglePanel(id as 'layers')}
          onHeight={h => setPanelHeight(id, h)}
          onDragStart={setDragId}
          onDragOverId={setDragOverId}
          onDrop={handleDrop}
        />
      ))}
    </div>
  )
}
