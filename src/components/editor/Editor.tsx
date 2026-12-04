'use client'

/**
 * Editor.tsx — 主布局 + 全局键盘 + 持久化接线（整改任务书 2.2/2.5/2.8/7）
 * - 对话框/文字编辑打开时屏蔽画布快捷键（只放行 Esc / Enter 主按钮）
 * - beforeunload 未保存提示；IndexedDB 自动快照恢复；localStorage UI 状态持久化
 * - 系统剪贴板粘贴图片（内部剪贴板优先，Shift+Ctrl+V 强制系统）
 */
import { useEffect } from 'react'
import { useEditor } from '@/lib/editor/store'
import { SHORTCUTS } from '@/lib/editor/shortcuts'
import { emitViewCommand } from '@/lib/editor/viewBus'
import { penState, polyLassoState, commitPen, commitPolyLasso, cancelPen, cancelPolyLasso } from '@/lib/editor/tools'
import { notify } from '@/lib/editor/notify'
import {
  saveSessionSnapshot, saveUiState, loadUiState, loadSessionSnapshots,
  markCleanExit, clearCleanExit, wasCleanExit, shouldOfferRestore, type UiState,
} from '@/lib/editor/persistence'
import { MenuBar } from './MenuBar'
import { OptionsBar } from './OptionsBar'
import { ToolBox } from './ToolBox'
import { CanvasStage } from './CanvasStage'
import { StatusBar } from './StatusBar'
import { PanelDock } from './panels/PanelDock'
import { DialogHost } from './dialogs/DialogHost'
import type { BrushOptions, ToolId } from '@/lib/editor/types'

const CYCLE_GROUPS: Record<string, ToolId[]> = {
  marquee: ['marquee-rect', 'marquee-ellipse', 'marquee-row', 'marquee-col'],
  lasso: ['lasso', 'lasso-poly', 'magic-wand'],
  stamp: ['clone-stamp', 'pattern-stamp'],
  heal: ['heal-spot', 'heal-brush'],
  brush: ['brush', 'pencil', 'color-replace', 'mixer'],
  eraser: ['eraser', 'eraser-bg', 'eraser-magic'],
  gradient: ['gradient', 'bucket'],
  dodge: ['dodge', 'burn', 'sponge'],
  shape: ['shape-rect', 'shape-ellipse', 'shape-line'],
}

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable
}

/** 应用持久化的 UI 状态（面板布局/工具参数/色板/预设/动作） */
function applyUiState(ui: UiState): void {
  const st = useEditor.getState()
  if (ui.panels) st.setPanels(ui.panels as Record<keyof typeof st.panels, boolean>)
  if (ui.panelOrder) st.setPanelOrder(ui.panelOrder)
  if (ui.panelHeights) for (const [k, v] of Object.entries(ui.panelHeights)) st.setPanelHeight(k, v)
  if (ui.dockWidth) st.setDockWidth(ui.dockWidth)
  if (ui.tool) st.setTool(ui.tool as ToolId)
  if (ui.brush) st.setBrush(ui.brush as Partial<BrushOptions>)
  if (ui.foreground) st.setForeground(ui.foreground)
  if (ui.background) st.setBackground(ui.background)
  if (ui.swatches) useEditor.setState({ swatches: ui.swatches })
  if (ui.toolPresets) useEditor.setState({ toolPresets: ui.toolPresets as never })
  if (ui.actions) useEditor.setState({ actions: ui.actions as never })
  if (ui.recording !== undefined) useEditor.setState({ recording: ui.recording })
  if (ui.showRulers !== undefined) useEditor.setState({ showRulers: ui.showRulers })
  if (ui.showGuides !== undefined) useEditor.setState({ showGuides: ui.showGuides })
}

function useKeyboard() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const st = useEditor.getState()

      // 2.5：对话框打开时只放行 Esc / Enter（主按钮），画布快捷键全部失效
      if (st.dialog) {
        if (e.key === 'Escape') {
          st.closeDialog()
          e.preventDefault()
          return
        }
        if (e.key === 'Enter') {
          // 输入框内/外 Enter 一律触发主按钮（表单回车语义）。
          // 注意：不要拆成「非输入框」+「输入框」两个分支——两者代码完全相同，
          // 后者会覆盖前者的语义，前者成为死代码。
          const btn = document.querySelector('[data-dialog-primary]') as HTMLButtonElement | null
          if (btn) btn.click()
          e.preventDefault()
          return
        }
        return // 其余按键一律不作用于画布
      }

      // 文字编辑中（焦点不在输入框时）禁止画布快捷键（Delete/方向键等）
      if (st.textEditing && !isTypingTarget(e.target)) {
        if (e.key === 'Escape' || e.key === 'Enter') {
          if (e.key === 'Escape') st.cancelTextEdit()
          else st.commitTextEdit()
          e.preventDefault()
        }
        return
      }

      if (e.code === 'Space' && !isTypingTarget(e.target)) {
        st.setSpaceHeld(true)
        e.preventDefault()
        return
      }

      if (isTypingTarget(e.target)) {
        if (e.key === 'Escape') (e.target as HTMLElement).blur()
        return
      }

      // 变换/裁剪的 Enter / Esc + 点击式工具（多边形套索/钢笔）提交
      if (e.key === 'Enter') {
        if (penState.active) {
          const doc = st.docs.find(d => d.id === st.activeDocId)
          if (doc) commitPen(st, doc)
          e.preventDefault()
          return
        }
        if (polyLassoState.active) {
          const doc = st.docs.find(d => d.id === st.activeDocId)
          if (doc) commitPolyLasso(st, doc)
          e.preventDefault()
          return
        }
        if (st.transform?.active) {
          st.commitTransform()
          e.preventDefault()
          return
        }
        if (st.crop && st.tool === 'crop') {
          st.applyCrop()
          e.preventDefault()
          return
        }
      }
      if (e.key === 'Escape') {
        if (penState.active) cancelPen()
        else if (polyLassoState.active) cancelPolyLasso()
        else if (st.transform?.active) st.cancelTransform()
        else if (st.crop) st.setCrop(null)
        else if (st.textEditing) st.commitTextEdit()
        else return
        e.preventDefault()
        return
      }

      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
      const ctrl = e.ctrlKey || e.metaKey

      // 匹配注册表
      const def = SHORTCUTS.find(s => {
        if (s.key?.toLowerCase() !== key.toLowerCase()) return false
        if (!!s.ctrl !== ctrl) return false
        if (!!s.shift !== e.shiftKey) return false
        if (!!s.alt !== e.altKey) return false
        return true
      })

      if (!def) return
      if (def.tool && !ctrl && !e.shiftKey && !e.altKey) {
        if (def.tool === 'marquee-rect') st.cycleGroupTool(CYCLE_GROUPS.marquee)
        else if (def.tool === 'lasso') st.cycleGroupTool(CYCLE_GROUPS.lasso)
        else if (def.tool === 'clone-stamp') st.cycleGroupTool(CYCLE_GROUPS.stamp)
        else if (def.tool === 'heal-spot') st.cycleGroupTool(CYCLE_GROUPS.heal)
        else if (def.tool === 'brush') st.cycleGroupTool(CYCLE_GROUPS.brush)
        else if (def.tool === 'eraser') st.cycleGroupTool(CYCLE_GROUPS.eraser)
        else if (def.tool === 'gradient') st.cycleGroupTool(CYCLE_GROUPS.gradient)
        else if (def.tool === 'dodge') st.cycleGroupTool(CYCLE_GROUPS.dodge)
        else if (def.tool === 'shape-rect') st.cycleGroupTool(CYCLE_GROUPS.shape)
        else st.setTool(def.tool as ToolId)
        e.preventDefault()
        return
      }
      if (!def.command) return
      const cmd = def.command
      e.preventDefault()
      switch (cmd) {
        case 'undo': st.undo(); break
        case 'redo': st.redo(); break
        case 'cut': st.copySelection(true); break
        case 'copy': st.copySelection(false); break
        case 'paste': st.pasteClipboard(); break
        case 'paste-system': st.pasteFromSystem(); break
        case 'clear': st.clearSelectionPixels(); break
        case 'fill': st.openDialog('fill'); break
        case 'free-transform': st.beginTransform(); break
        case 'select-all': st.selectAll(); break
        case 'deselect': st.deselect(); break
        case 'invert-selection': st.invertSelection(); break
        case 'feather': st.openDialog('feather'); break
        case 'add-layer-copy': st.addLayerFromCopy(); break
        case 'merge-down': st.mergeDown(); break
        case 'merge-visible': st.mergeVisible(); break
        case 'add-layer': st.addLayer(); break
        case 'invert-image': st.applyAdjustmentDirect('invert', {}); break
        case 'fit-screen': emitViewCommand('fit'); break
        case 'zoom-100': emitViewCommand('100'); break
        case 'zoom-in': emitViewCommand('in'); break
        case 'zoom-out': emitViewCommand('out'); break
        case 'toggle-rulers': st.toggleRulers(); break
        case 'swap-colors': st.swapColors(); break
        case 'reset-colors': st.resetColors(); break
        case 'brush-smaller': st.setBrush({ size: Math.max(1, st.brush.size - Math.max(1, Math.round(st.brush.size * 0.15))) }); break
        case 'brush-larger': st.setBrush({ size: Math.min(500, st.brush.size + Math.max(1, Math.round(st.brush.size * 0.15))) }); break
        case 'screen-mode': st.toggleScreenMode(); break
        case 'save': st.saveProject(); break
        case 'close-doc': {
          if (st.activeDocId) st.closeDoc(st.activeDocId)
          break
        }
        case 'new-doc': st.openDialog('new-doc'); break
        case 'open': st.openDialog('open-file'); break
        default:
          st.runCommand(cmd)
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') useEditor.getState().setSpaceHeld(false)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [])
}

/** 系统剪贴板粘贴（2.8）：内部剪贴板优先；Shift+Ctrl+V 由快捷键路径强制走系统剪贴板 */
function useSystemPaste() {
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const st = useEditor.getState()
      if (st.clipboard || st.dialog) return // 内部剪贴板优先（快捷键路径处理）
      const items = e.clipboardData?.items
      if (!items) return
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile()
          if (!file) continue
          e.preventDefault()
          createImageBitmap(file)
            .then((bmp) => {
              const s2 = useEditor.getState()
              if (s2.docs.length === 0) {
                s2.addDocFromImage(file.name.replace(/\.[^.]+$/, '') || '剪贴板图像', bmp)
              } else {
                s2.placeImageIntoActive(bmp, '剪贴板图像')
                notify('success', '已置入剪贴板图像')
              }
            })
            .catch((err: unknown) => notify('error', '剪贴板图像解码失败', String(err)))
          return
        }
      }
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [])
}

export function Editor() {
  useKeyboard()
  useSystemPaste()
  const screenMode = useEditor(s => s.screenMode)

  // Electron 桌面壳：原生菜单命令转发 + 未保存 close 确认 + 标题同步
  useEffect(() => {
    const desktop = window.psDesktop
    if (!desktop) return
    desktop.ready()
    const off = desktop.onMenuCommand(command => {
      const st = useEditor.getState()
      if (command.startsWith('adj-direct:')) {
        st.runCommand('adj-direct', { kind: command.slice('adj-direct:'.length) })
      } else if (command.startsWith('adj-layer:')) {
        st.runCommand('adj-layer', { kind: command.slice('adj-layer:'.length) })
      } else if (command.startsWith('toggle-panel:')) {
        st.togglePanel(command.slice('toggle-panel:'.length) as 'layers')
      } else {
        st.runCommand(command)
      }
    })
    desktop.onConfirmClose(() => {
      const st = useEditor.getState()
      if (st.docs.some(d => d.dirty)) {
        st.openDialog('confirm-close', { all: true, desktopClose: true })
      } else {
        desktop.respondConfirmClose('discard')
      }
    })
    // 最近文件（主进程读文件后推送）：工程文件 → loadProject；图像 → 新文档
    const offRecent = desktop.onOpenRecentFile((file) => {
      const st = useEditor.getState()
      if (/\.pse$|\.json$/i.test(file.name)) {
        const json = atob(file.base64)
        void st.loadProject(json).then(() => notify('success', '工程已打开', file.name))
          .catch((err: unknown) => notify('error', '打开工程失败', String(err)))
      } else {
        const img = new Image()
        img.onload = () => st.addDocFromImage(file.name.replace(/\.[^.]+$/, ''), img)
        img.onerror = () => notify('error', '图像解码失败', file.name)
        img.src = `data:;base64,${file.base64}`
      }
    })
    // 标题同步（未保存 *）——只订阅影响标题的标量，避免每帧绘制都重设标题
    const unsubTitle = useEditor.subscribe(
      s => {
        const doc = s.docs.find(d => d.id === s.activeDocId)
        return doc ? `${doc.dirty ? '*' : ''}${doc.name}` : ''
      },
      (title) => {
        const full = title ? `${title} — PS-Editor` : 'PS-Editor'
        desktop.setTitle(full)
        if (typeof document !== 'undefined') document.title = full
      },
    )
    return () => {
      off()
      offRecent()
      unsubTitle()
    }
  }, [])

  // 持久化：UI 状态读写 + 自动快照注册 + 恢复提示 + beforeunload
  useEffect(() => {
    const st = useEditor.getState()
    // 仅开发环境暴露调试全局（整改任务书 8.4）
    if (process.env.NODE_ENV === 'development') {
      ;(window as unknown as Record<string, unknown>).__PS = useEditor
    }
    // 1) 恢复 UI 状态
    const ui = loadUiState()
    if (ui) applyUiState(ui)
    // 2) 未正常关闭 + 有自动快照 → 提示恢复（先不创建默认文档）
    //    关键顺序：先读 cleanExit 标记再清除，否则 shouldOfferRestore 恒为 false（曾因此恢复功能完全失效）
    const wasClean = wasCleanExit()
    clearCleanExit()
    let cancelled = false
    const boot = async (): Promise<void> => {
      const s0 = useEditor.getState()
      if (s0.docs.length > 0) return
      if (shouldOfferRestore(s0.docs.length > 0, wasClean)) {
        const snaps = await loadSessionSnapshots()
        if (cancelled) return
        if (snaps.length > 0) {
          useEditor.setState({ pendingSession: snaps[0] })
          useEditor.getState().openDialog('restore-session')
          return
        }
      }
      if (!cancelled && useEditor.getState().docs.length === 0) {
        useEditor.getState().newDoc('未标题-1', 1280, 800, '#ffffff')
      }
    }
    void boot()
    // 3) commit → 防抖 3s 自动快照
    let snapTimer: ReturnType<typeof setTimeout> | null = null
    const unsubSave = useEditor.subscribe((s) => {
      const doc = s.docs.find(d => d.id === s.activeDocId)
      if (doc?.dirty) {
        if (snapTimer) clearTimeout(snapTimer)
        snapTimer = setTimeout(() => {
          snapTimer = null
          void saveSessionSnapshot(() => useEditor.getState(), doc.id)
        }, 3000)
      }
    })
    // 4) UI 状态防抖持久化
    let uiTimer: ReturnType<typeof setTimeout> | null = null
    const unsubUi = useEditor.subscribe(() => {
      if (uiTimer) clearTimeout(uiTimer)
      uiTimer = setTimeout(() => saveUiState(useEditor.getState()), 800)
    })
    // 5) beforeunload：未保存提示 + 标记正常退出
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      markCleanExit()
      const s = useEditor.getState()
      if (s.docs.some(d => d.dirty)) {
        e.preventDefault()
        e.returnValue = '有未保存的修改'
        return e.returnValue
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      cancelled = true
      unsubSave()
      unsubUi()
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [])

  return (
    <div className="h-screen w-screen flex flex-col bg-[#1e1e1e] text-neutral-200 overflow-hidden select-none" data-testid="ps-editor">
      {screenMode === 'standard' && <MenuBar />}
      <OptionsBar />
      <div className="flex-1 flex min-h-0">
        {screenMode === 'standard' && <ToolBox />}
        <CanvasStage />
        {screenMode === 'standard' && <PanelDock />}
      </div>
      <StatusBar />
      <DialogHost />
    </div>
  )
}
