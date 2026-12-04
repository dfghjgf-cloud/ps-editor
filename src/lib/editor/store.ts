/**
 * store.ts — 全局状态 + 快照式历史（Command 语义）+ 命令分发器
 * 对照 spec/interactions.md §5 与 spec/shortcuts.md
 */
import { create } from 'zustand'
import { subscribeWithSelector } from 'zustand/middleware'
import type {
  AdjustmentKind, BlendMode, BBox, BrushOptions, ClipboardBitmap, CropState, CurvePoint, DialogId, Doc, GroupLayer, HistoryEntry, Layer, LayerStyle, PixelLayer, Selection, TextLayer, TextWarp, ToolId, TransformFloat, TransformState, VectorPath, ViewState, XformMode
} from './types'
import { ADJUSTMENTS } from './types'
import { countGroups, findLayerNode, getLayer, getActiveLayer, isDescendant, mapLayersDeep } from './layerTree'
import { clamp, copyCanvas, createCanvas, ctx2d, hexToRgb } from './canvasUtil'
import { compositeDoc, compositeFlatten, meshWarpRect, textBitmap } from './render'
import {
  MASK_ON, applyMaskMix, combineMasks, emptyMask, extractSelection, borderMask, smoothMask, transformMaskAffine,
  growMask, invertMask, makeSelection, rasterizeContours, colorRangeMask, traceContours
} from './selection'
import { applyAdjustment } from './adjustments'
import { applyFilterOp } from './filterOps'
import { autoColorParams, autoContrastParams, autoDesaturate, autoLevelsParams } from './auto'
import { collectVersions, collectStructure, metaOf, applyMeta, formatBytes, needsFull } from './historyCore'
import { notify } from './notify'
import { emitViewCommand } from './viewBus'
import { addRecentFile } from './persistence'

let uidCounter = 0
function uid(): string {
  uidCounter++
  return `id-${Date.now().toString(36)}-${uidCounter}`
}

// ---------- 图层树查找（含图层组内递归） ----------
// 统一从 layerTree.ts 导入：tools.ts 等模块也需要同一套递归语义，
// 曾因各自实现 doc.layers.find 导致组内图层上的工具全部失效。
// findLayerNode / getLayer / mapLayersDeep / countGroups 在下方按需再导出。

// ============ 差分历史引擎（整改任务书 2.3） ============
const HISTORY_MAX = 30
/** 历史字节预算：超出后先丢重做尾，再物化最旧条目（512MB 默认） */
export const HISTORY_BUDGET_BYTES = 512 * 1024 * 1024

/** 单个图层克隆的字节数（画布 + 蒙版） */
function layerBytesOf(l: Layer): number {
  if (l.kind === 'pixel') {
    let n = l.canvas.width * l.canvas.height * 4
    if (l.mask) n += l.mask.width * l.mask.height * 4
    return n
  }
  if (l.kind === 'group') {
    let n = 0
    for (const c of l.children) n += layerBytesOf(c)
    return n
  }
  return 0 // 文字/调整层：只存参数（cache 为派生缓存，不计）
}

function docBytes(doc: Doc): number {
  let n = 0
  for (const l of doc.layers) n += layerBytesOf(l)
  n += doc.savedSelections.reduce((a, s) => a + s.mask.byteLength, 0)
  if (doc.selection) n += doc.selection.mask.byteLength
  if (doc.lastSelection) n += doc.lastSelection.mask.byteLength
  return n
}

/** 整份 full 快照（结构变化 / 初始 / 物化时） */
function makeFullEntry(doc: Doc, label: string, mergeKey?: string): HistoryEntry {
  const snap = cloneDoc(doc)
  return {
    label, mergeKey,
    bytes: docBytes(snap),
    versions: collectVersions(doc.layers),
    structure: collectStructure(doc.layers),
    metaWidth: doc.width,
    metaHeight: doc.height,
    selectionLiveRef: doc.selection,
    entry: { kind: 'full', doc: snap },
  }
}

/** 差分快照：只存内容变化图层的克隆（调用方保证非结构变化） */
function makeDeltaEntry(doc: Doc, prev: HistoryEntry, label: string, mergeKey?: string): HistoryEntry {
  const prevVersions = prev.versions
  const changed: Array<{ id: string; clone: Layer }> = []
  let bytes = 0
  const walk = (arr: Layer[]): void => {
    for (const l of arr) {
      if (prevVersions.get(l.id) !== l.version) {
        const clone = cloneLayer(l)
        changed.push({ id: l.id, clone })
        bytes += layerBytesOf(clone)
      }
      if (l.kind === 'group') walk(l.children)
    }
  }
  walk(doc.layers)
  if (doc.selection && doc.selection !== prev.selectionLiveRef) bytes += doc.selection.mask.byteLength
  if (doc.lastSelection && doc.lastSelection !== prev.selectionLiveRef) bytes += doc.lastSelection.mask.byteLength
  // 注意：不要累加 savedSelections 的字节。delta 条目只保存 meta 的**引用**（写时复制共享），
  // 并未复制 mask；把它计入每条 delta 会让 historyBytes 严重虚高，
  // 导致 enforceBudget 提前物化/丢弃历史，实际可用撤销步数远少于 HISTORY_MAX。
  return {
    label, mergeKey,
    bytes,
    versions: collectVersions(doc.layers),
    structure: collectStructure(doc.layers),
    metaWidth: doc.width,
    metaHeight: doc.height,
    selectionLiveRef: doc.selection,
    entry: { kind: 'delta', changed, meta: metaOf(doc) },
  }
}

/** 把 index 处的状态重建到 doc（从最近 full 重放 delta；存储副本永不原地修改） */
function restoreTo(doc: Doc, index: number): void {
  const entries = doc.history
  if (index < 0 || index >= entries.length) return
  let f = index
  while (f > 0 && entries[f].entry.kind !== 'full') f--
  const fullEntry = entries[f].entry
  if (fullEntry.kind !== 'full') return // 理论不可达：entry0 恒为 full
  const work = cloneDoc(fullEntry.doc)
  for (let i = f + 1; i <= index; i++) {
    const e = entries[i].entry
    if (e.kind !== 'delta') break
    applyMeta(work, e.meta)
    for (const { id, clone } of e.changed) {
      const node = findLayerNode(work, id)
      if (node) {
        const idx = node.parent.findIndex(l => l.id === id)
        if (idx >= 0) node.parent[idx] = cloneLayer(clone)
      }
    }
  }
  doc.layers = work.layers
  doc.selection = work.selection
  doc.lastSelection = work.lastSelection
  doc.savedSelections = work.savedSelections
  doc.guides = work.guides
  doc.paths = work.paths
  doc.activePathId = work.activePathId
  doc.showGrid = work.showGrid
  doc.snapEnabled = work.snapEnabled
  doc.activeLayerId = work.activeLayerId
  doc.width = work.width
  doc.height = work.height
  doc.version++
}

/** 把 entry i 物化为 full（用于预算裁剪后保持链条可重放） */
function materializeEntry(doc: Doc, i: number): void {
  const restoreProbe: Doc = { ...doc, history: doc.history, historyIndex: i }
  restoreTo(restoreProbe, i)
  const work = { ...restoreProbe }
  work.history = []
  work.historyIndex = 0
  const entry = makeFullEntry(work, doc.history[i].label, doc.history[i].mergeKey)
  doc.history[i] = entry
  recomputeHistoryBytes(doc)
}

function recomputeHistoryBytes(doc: Doc): void {
  doc.historyBytes = doc.history.reduce((a, e) => a + e.bytes, 0)
}

/**
 * 字节预算裁剪：先丢最新重做尾，再“物化 entry1 → 丢 entry0”。
 * 数量上限 HISTORY_MAX 同规则处理。
 */
function enforceBudget(doc: Doc): void {
  // 1) 字节超限 → 先丢重做尾
  while (doc.historyBytes > HISTORY_BUDGET_BYTES && doc.historyIndex < doc.history.length - 1) {
    const dropped = doc.history.pop()
    doc.historyBytes -= dropped?.bytes ?? 0
  }
  // 2) 数量超限 → 先丢重做尾
  while (doc.history.length > HISTORY_MAX && doc.historyIndex < doc.history.length - 1) {
    const dropped = doc.history.pop()
    doc.historyBytes -= dropped?.bytes ?? 0
  }
  // 3) 仍超限 → 物化最旧并丢弃（保证 entry0 恒为 full）
  //    保护：不能把「当前所处条目」丢掉，否则用户编辑会被静默回退到更早状态。
  while (doc.historyBytes > HISTORY_BUDGET_BYTES && doc.history.length > 1 && doc.historyIndex > 1) {
    materializeEntry(doc, 1)
    const dropped = doc.history.shift()
    doc.historyBytes -= dropped?.bytes ?? 0
    doc.historyIndex--
  }
  while (doc.history.length > HISTORY_MAX && doc.history.length > 1 && doc.historyIndex > 1) {
    materializeEntry(doc, 1)
    const dropped = doc.history.shift()
    doc.historyBytes -= dropped?.bytes ?? 0
    doc.historyIndex--
  }
  if (doc.historyIndex < 0) doc.historyIndex = 0
  if (doc.historyIndex >= doc.history.length) doc.historyIndex = doc.history.length - 1
  recomputeHistoryBytes(doc)
}

// ---------- 图层克隆 ----------
function cloneLayer(l: Layer): Layer {
  if (l.kind === 'pixel') {
    return {
      ...l,
      canvas: copyCanvas(l.canvas),
      mask: l.mask ? copyCanvas(l.mask) : null,
    }
  }
  if (l.kind === 'text') {
    return { ...l, cache: l.cache ? l.cache : null }
  }
  if (l.kind === 'group') {
    return { ...l, children: l.children.map(cloneLayer) }
  }
  return { ...l, params: { ...l.params } }
}

function restoreSnapshot(doc: Doc, snap: Doc): void {
  // 保留兼容入口：整份快照回放（现仅 historyCore.restoreTo 使用差分路径）
  doc.layers = snap.layers.map(cloneLayer)
  doc.selection = snap.selection
    ? { mask: snap.selection.mask.slice(), bounds: { ...snap.selection.bounds }, contours: snap.selection.contours.map(c => ({ pts: c.pts.map(p => ({ ...p })) })), feather: snap.selection.feather }
    : null
  doc.lastSelection = snap.lastSelection
    ? { mask: snap.lastSelection.mask.slice(), bounds: { ...snap.lastSelection.bounds }, contours: snap.lastSelection.contours.map(c => ({ pts: c.pts.map(p => ({ ...p })) })), feather: snap.lastSelection.feather }
    : null
  doc.savedSelections = snap.savedSelections.map(sv => ({ name: sv.name, mask: sv.mask.slice() }))
  doc.guides = snap.guides.map(g => ({ ...g }))
  doc.paths = snap.paths.map(p => ({ id: p.id, name: p.name, contours: p.contours.map(ct => ({ pts: ct.pts.map(pt => ({ ...pt })), closed: ct.closed })) }))
  doc.activePathId = snap.activePathId
  doc.showGrid = snap.showGrid
  doc.snapEnabled = snap.snapEnabled
  doc.activeLayerId = snap.activeLayerId
  doc.width = snap.width
  doc.height = snap.height
  doc.version++
}

/**
 * 自动保存调度。
 * 说明：实际生效的自动快照在 Editor.tsx 的 useEditor.subscribe（防抖 3s → saveSessionSnapshot）。
 * 这里曾有一套 registerAutosave/scheduleAutosave 平行实现，但全项目无人调用 registerAutosave，
 * 属于死代码且会与 Editor 的订阅互相 clearTimeout，故已移除。
 */

function cloneDoc(doc: Doc): Doc {
  return {
    ...doc,
    layers: doc.layers.map(cloneLayer),
    selection: doc.selection
      ? { mask: doc.selection.mask.slice(), bounds: { ...doc.selection.bounds }, contours: doc.selection.contours.map(c => ({ pts: c.pts.map(p => ({ ...p })) })), feather: doc.selection.feather }
      : null,
    lastSelection: doc.lastSelection
      ? { mask: doc.lastSelection.mask.slice(), bounds: { ...doc.lastSelection.bounds }, contours: doc.lastSelection.contours.map(c => ({ pts: c.pts.map(p => ({ ...p })) })), feather: doc.lastSelection.feather }
      : null,
    savedSelections: doc.savedSelections.map(s => ({ name: s.name, mask: s.mask.slice() })),
    guides: doc.guides.map(g => ({ ...g })),
    paths: doc.paths.map(p => ({ id: p.id, name: p.name, contours: p.contours.map(ct => ({ pts: ct.pts.map(pt => ({ ...pt })), closed: ct.closed })) })),
    history: [],
    historyIndex: 0,
  }
}

// ---------- 工厂 ----------
function makePixelLayer(name: string, w: number, h: number, fill?: string): PixelLayer {
  const canvas = createCanvas(w, h)
  if (fill) {
    const c = ctx2d(canvas)
    c.fillStyle = fill
    c.fillRect(0, 0, w, h)
  }
  return {
    id: uid(), name, kind: 'pixel', visible: true, opacity: 100, blendMode: 'normal',
    locked: false, clipped: false,
    canvas, x: 0, y: 0, mask: null, maskEnabled: true, editingMask: false, version: 0, style: null,
  }
}

function makeGroupLayer(name: string, children: Layer[]): GroupLayer {
  return {
    id: uid(), name, kind: 'group', visible: true, opacity: 100, blendMode: 'normal',
    locked: false, clipped: false, version: 0, children, expanded: true,
  }
}

export function makeDoc(name: string, w: number, h: number, bg: string | null, counter = 1): Doc {
  const layers: Layer[] = []
  if (bg) layers.push(makePixelLayer('背景', w, h, bg))
  const doc: Doc = {
    id: uid(), name, width: w, height: h,
    layers, activeLayerId: layers.length ? layers[0].id : null,
    selection: null, lastSelection: null, savedSelections: [], guides: [],
    showGrid: false, snapEnabled: true,
    paths: [], activePathId: null,
    version: 0, history: [], historyIndex: -1, historyBytes: 0, dirty: false,
    selectedLayerIds: layers.length ? [layers[0].id] : [],
    docCounter: counter,
  }
  const entry = makeFullEntry(doc, '新建')
  doc.history = [entry]
  doc.historyBytes = entry.bytes
  doc.historyIndex = 0
  return doc
}

function makeTextLayer(name: string, x: number, y: number, b: BrushOptions, color: string): TextLayer {
  return {
    id: uid(), name, kind: 'text', visible: true, opacity: 100,
    blendMode: 'normal', version: 0, locked: false, clipped: false,
    text: '', fontSize: b.textSize, fontFamily: b.textFont, bold: b.textStyleBold,
    italic: b.textStyleItalic, align: b.textAlign, color,
    x: Math.round(x), y: Math.round(y - b.textSize / 2),
    paragraph: false, boxW: 200, warp: null,
    letterSpacing: 0, lineHeight: 1.2, baselineShift: 0,
    cache: null,
  }
}

// ---------- 动作/预设/图案 ----------
export interface ActionRecord { id: string; label: string; command: string; arg?: unknown }
export interface ToolPreset { id: string; name: string; tool: ToolId; brush: BrushOptions }
export interface PatternItem { name: string; canvas: HTMLCanvasElement }

// ---------- Store ----------
export interface EditorStore {
  docs: Doc[]
  activeDocId: string | null
  views: Record<string, ViewState>
  tool: ToolId
  foreground: string
  background: string
  brush: BrushOptions
  panels: { layers: boolean; history: boolean; color: boolean; adjustments: boolean; properties: boolean; histogram: boolean; navigator: boolean; swatches: boolean; channels: boolean; character: boolean; paths: boolean; paragraph: boolean; actions: boolean; presets: boolean }
  dialog: { id: DialogId; payload?: Record<string, unknown> } | null
  transform: TransformState | null
  transformFloat: TransformFloat | null
  crop: CropState | null
  textEditing: { layerId: string } | null
  clipboard: ClipboardBitmap | null
  cloneSource: { x: number; y: number } | null
  cursorPos: { x: number; y: number } | null
  statusHint: string | null
  screenMode: 'standard' | 'full'
  showRulers: boolean
  showGuides: boolean
  spaceHeld: boolean
  filterPreview: { layerId: string; canvas: HTMLCanvasElement } | null
  docCounter: number
  swatches: string[]
  quickMask: { active: boolean; canvas: HTMLCanvasElement | null }
  historyBrush: Record<string, number> // docId → 历史画笔源快照索引
  actions: ActionRecord[]
  recording: boolean
  toolPresets: ToolPreset[]
  patterns: PatternItem[]
  rulerMeasure: { x0: number; y0: number; x1: number; y1: number } | null // 标尺工具最近一次测量
  selectedLayerIds: string[] // 图层多选（含 activeLayerId）
  panelOrder: string[] // 面板顺序（可拖拽重排，持久化）
  panelHeights: Record<string, number> // 面板内容高度（可拖拽，持久化）
  dockWidth: number // 面板 Dock 宽度 200–400（可拖拽，持久化）
  pendingSession: unknown | null // 启动时检测到的自动快照（恢复对话框用）
  collapsedPanels: string[] // 折叠（标题保留）的面板 id 列表

  // ---- 文档/视图 ----
  newDoc: (name: string, w: number, h: number, bg: string | null) => void
  addDocFromImage: (name: string, img: HTMLImageElement | ImageBitmap) => void
  placeImageIntoActive: (img: HTMLImageElement | ImageBitmap, name: string) => void
  closeDoc: (id: string) => void
  forceCloseDoc: (id: string) => void
  closeAllDocs: () => void
  forceCloseAllDocs: () => void
  setActiveDoc: (id: string) => void
  renameDoc: (id: string, name: string) => void
  duplicateActiveDoc: () => void
  setView: (docId: string, v: Partial<ViewState>) => void
  fitToViewport: (docId: string, vw: number, vh: number) => void
  toggleGrid: () => void
  toggleSnap: () => void

  // ---- 工具/颜色 ----
  setTool: (t: ToolId) => void
  cycleGroupTool: (groupIds: ToolId[]) => void
  setForeground: (hex: string) => void
  setBackground: (hex: string) => void
  swapColors: () => void
  resetColors: () => void
  setBrush: (patch: Partial<BrushOptions>) => void

  // ---- 面板/对话框/状态 ----
  togglePanel: (k: keyof EditorStore['panels']) => void
  setPanels: (panels: Record<keyof EditorStore['panels'], boolean>) => void
  setPanelOrder: (order: string[]) => void
  setPanelHeight: (id: string, h: number) => void
  setDockWidth: (w: number) => void
  resetWorkspace: () => void
  openDialog: (id: DialogId, payload?: Record<string, unknown>) => void
  closeDialog: () => void
  setCursorPos: (p: { x: number; y: number } | null) => void
  setStatusHint: (s: string | null) => void
  toggleScreenMode: () => void
  toggleRulers: () => void
  toggleGuides: () => void
  setSpaceHeld: (b: boolean) => void

  // ---- 历史 ----
  commit: (label: string, opts?: { mergeKey?: string }) => void
  undo: () => void
  redo: () => void
  jumpHistory: (index: number) => void

  // ---- 图层 ----
  setActiveLayer: (id: string) => void
  addLayer: (name?: string) => void
  addLayerFromCopy: () => void
  addBackgroundLayer: () => void
  deleteLayer: () => void
  deleteHiddenLayers: () => void
  duplicateLayer: () => void
  renameLayer: (id: string, name: string) => void
  reorderLayer: (id: string, toIndex: number) => void
  moveLayerOrder: (dir: 'top' | 'up' | 'down' | 'bottom') => void
  setLayerVisible: (id: string, v: boolean) => void
  setLayerOpacity: (id: string, v: number) => void
  commitLayerOpacity: (id: string) => void
  setLayerBlend: (id: string, m: BlendMode) => void
  setLayerOffset: (id: string, x: number, y: number) => void
  addLayerGroup: () => void
  ungroupActive: () => void
  toggleClip: () => void
  toggleLock: () => void
  toggleGroupExpanded: (id: string) => void
  setLayerLocked: (id: string, locked: boolean) => void
  toggleClipAt: (id: string) => void
  setLayerLabelColor: (id: string, color: import('./types').LayerLabelColor) => void
  exportLayerPng: (id: string) => void
  setSelectedLayers: (ids: string[]) => void
  toggleSelectedLayer: (id: string, additive: boolean) => void
  moveLayerGeneric: (dragId: string, targetId: string | null, position: 'before' | 'after' | 'into') => void
  deleteSelectedLayers: () => void
  groupSelectedLayers: () => void
  mergeDown: () => void
  mergeVisible: () => void
  flatten: () => void
  rasterizeLayer: () => void
  addMask: (hide: boolean) => void
  addMaskFor: (id: string, hide: boolean) => void
  deleteMask: () => void
  applyMask: () => void
  setEditingMask: (editing: boolean) => void
  setEditingMaskAt: (id: string, editing: boolean) => void

  // ---- 调整 ----
  addAdjustmentLayer: (kind: AdjustmentKind, params: Record<string, number>) => void
  setAdjustParams: (id: string, params: Record<string, number>) => void
  setCurvePoints: (id: string, points: CurvePoint[]) => void
  commitAdjustParams: (id: string) => void
  applyAdjustmentDirect: (kind: AdjustmentKind, params: Record<string, number>, curvePoints?: Array<{ x: number; y: number }>) => void

  // ---- 滤镜 ----
  previewFilter: (p: { layerId: string; canvas: HTMLCanvasElement } | null) => void
  applyFilter: (filterId: string, params: Record<string, number>) => void

  // ---- 选区 ----
  setSelection: (sel: Selection | null, remember?: boolean) => void
  selectAll: () => void
  deselect: () => void
  reselect: () => void
  invertSelection: () => void
  featherSelection: (px: number) => void
  expandContractSelection: (px: number, erode: boolean) => void
  borderSelection: (px: number) => void
  smoothSelection: (px: number) => void
  growOrSimilarSelection: (tolerance: number, similar: boolean) => void
  transformSelection: () => void
  colorRangeSelect: (color: [number, number, number, number], tol: number) => void
  saveSelection: (name?: string) => void
  loadSelection: (name: string, op?: 'replace' | 'add' | 'subtract' | 'intersect') => void
  moveSelectionBy: (dx: number, dy: number) => void
  addGuide: (orientation: 'h' | 'v', pos: number) => string
  moveGuide: (id: string, pos: number) => void
  removeGuide: (id: string) => void
  clearGuides: () => void
  setLayerStyle: (id: string, style: LayerStyle | null) => void
  addSmartFilter: (op: string, label: string, params: Record<string, number>) => void
  toggleSmartFilter: (filterId: string, enabled: boolean) => void
  removeSmartFilter: (filterId: string) => void
  replaceActiveLayerCanvas: (canvas: HTMLCanvasElement, label: string) => void
  toggleQuickMask: () => void
  addSwatch: (hex: string) => void
  removeSwatch: (hex: string) => void

  // ---- 路径 ----
  addPathContours: (contours: Array<{ pts: Array<{ x: number; y: number }>; closed: boolean }>, label: string) => void
  setActivePath: (id: string | null) => void
  deletePath: (id: string) => void
  strokePath: () => void
  fillPath: () => void
  pathToSelection: () => void

  // ---- 动作 / 工具预设 / 图案 ----
  moveAction: (id: string, dir: 'up' | 'down') => void
  exportToolPresets: () => void
  importToolPresets: (json: string) => void
  startRecording: () => void
  stopRecording: () => void
  deleteAction: (id: string) => void
  playAction: (id: string) => void
  saveToolPreset: (name: string) => void
  applyToolPreset: (id: string) => void
  definePattern: () => void
  defineBrush: () => void

  // ---- 历史画笔 / 标尺 ----
  setHistoryBrush: (docId: string, index: number) => void
  getHistorySnapshotDoc: (docId: string, index: number) => Doc | null
  setRulerMeasure: (m: { x0: number; y0: number; x1: number; y1: number } | null) => void

  // ---- 剪贴板 ----
  copySelection: (cut: boolean) => void
  pasteClipboard: () => void
  pasteFromSystem: () => Promise<void>
  clearSelectionPixels: () => void

  // ---- 变换 ----
  beginTransform: (mode?: XformMode, selectionMode?: boolean) => void
  setTransformFloat: (f: TransformFloat | null) => void
  updateTransform: (t: Partial<TransformState>) => void
  commitTransform: () => void
  cancelTransform: () => void

  // ---- 裁剪 ----
  setCrop: (c: CropState | null) => void
  applyCrop: () => void

  // ---- 文字 ----
  beginTextEdit: (x: number, y: number) => void
  updateTextEdit: (layerId: string, patch: Record<string, unknown>) => void
  commitTextEdit: () => void
  cancelTextEdit: () => void
  convertTextMode: () => void
  setWarpText: (warp: TextWarp | null) => void

  // ---- 图像 ----
  imageSize: (w: number, h: number) => void
  canvasSize: (w: number, h: number, anchor: 'nw' | 'n' | 'ne' | 'w' | 'center' | 'e' | 'sw' | 's' | 'se') => void
  rotateImage: (kind: 'cw90' | 'ccw90' | '180' | 'flipH' | 'flipV') => void
  cropToSelection: () => void
  trimImage: (tolerance: number) => void

  // ---- 杂项 ----
  markDirty: () => void
  /** 仅刷新渲染，不置 dirty（拖拽预览/临时轮廓用） */
  repaint: () => void
  bumpLayerVersion: (id: string) => void
  setCloneSource: (p: { x: number; y: number } | null) => void
  saveProject: () => void
  /** 保存并等待落盘（桌面「保存并关闭」必须先 await）；true=已保存 */
  saveProjectAsync: (opts?: { forceDialog?: boolean }) => Promise<boolean>
  loadProject: (json: string) => Promise<void>
  exportAs: (format: 'png' | 'jpeg' | 'webp', quality: number, opts?: { filename?: string; scalePct?: number; background?: string | null; selectionBounds?: import('./types').BBox | null; silent?: boolean; onBlob?: (blob: Blob) => void }) => void
  fill: (color: string) => void
  strokeSelection: (color: string, width: number) => void
  runCommand: (id: string, arg?: unknown) => void
}

function activeDoc(state: EditorStore): Doc | null {
  return state.docs.find(d => d.id === state.activeDocId) ?? null
}

/**
 * zustand 的 set 引用（在 create 初始化时捕获）。
 * mutateDoc 通过它统一通知订阅者，避免各 action 忘记补 set() 导致
 * 「状态改了但 UI 不更新」（参考线/网格/对齐曾因此静默失效）。
 */
let storeSet: ((partial: Partial<EditorStore> | ((s: EditorStore) => Partial<EditorStore>)) => void) | null = null

/**
 * 原地修改活动文档，然后统一发布新 docs 数组。
 * @param opts.keepDirty 仅刷新渲染时置 true，不把文档标记为「未保存」
 */
function mutateDoc(state: EditorStore, fn: (doc: Doc) => void, opts?: { keepDirty?: boolean }): void {
  const doc = activeDoc(state)
  if (!doc) return
  fn(doc)
  doc.version++
  if (!opts?.keepDirty) doc.dirty = true
  if (storeSet) {
    storeSet(s => ({ docs: s.docs.map(d => (d.id === doc.id ? { ...doc } : d)) }))
    return
  }
  const idx = state.docs.findIndex(d => d.id === doc.id)
  if (idx >= 0) state.docs[idx] = { ...doc }
}

// subscribeWithSelector：让 useEditor.subscribe(selector, listener) 只在该切片变化时回调，
// 避免「每帧绘制都触发标题同步/UI 持久化」的性能问题。
export const useEditor = create<EditorStore>()(subscribeWithSelector((set, get) => {
  storeSet = set
  return {
  docs: [],
  activeDocId: null,
  views: {},
  tool: 'move',
  foreground: '#000000',
  background: '#ffffff',
  brush: {
    size: 24, hardness: 60, opacity: 100, flow: 100, strength: 50, spongeMode: 'desaturate',
    tolerance: 32, contiguous: true, featherPx: 0, antialias: true,
    sampleAllLayers: false, aligned: true, protectTone: true,
    mixerWet: 50, mixerLoad: 50, mixerMix: 50,
    gradientType: 'linear', gradientMode: 'fg-bg',
    gradientOpacity: 100, shapeStrokeWidth: 2, shapeStrokeEnabled: false,
    textFont: 'Arial', textSize: 48, textStyleBold: false, textStyleItalic: false, textAlign: 'left', textColor: '#000000',
    penMode: 'path', eraserBgTolerance: 32,
  },
  panels: { layers: true, history: true, color: true, adjustments: true, properties: true, histogram: false, navigator: false, swatches: false, channels: false, character: false, paths: false, paragraph: false, actions: false, presets: false },
  dialog: null,
  transform: null,
  transformFloat: null,
  crop: null,
  textEditing: null,
  clipboard: null,
  cloneSource: null,
  cursorPos: null,
  statusHint: null,
  screenMode: 'standard',
  showRulers: true,
  showGuides: true,
  spaceHeld: false,
  filterPreview: null,
  docCounter: 1,
  swatches: ['#000000', '#ffffff', '#ff0000', '#ff8000', '#ffff00', '#00cc00', '#00b7c8', '#3366ff', '#9933ff', '#ff6699', '#996633', '#808080'],
  quickMask: { active: false, canvas: null },
  historyBrush: {},
  actions: [],
  recording: false,
  toolPresets: [],
  patterns: [],
  rulerMeasure: null,
  selectedLayerIds: [],
  panelOrder: ['layers', 'adjustments', 'properties', 'color', 'swatches', 'history', 'histogram', 'navigator', 'channels', 'character', 'paragraph', 'paths', 'actions', 'presets'],
  panelHeights: {},
  dockWidth: 260,
  pendingSession: null,
  collapsedPanels: [],

  // ============ 文档/视图 ============
  newDoc: (name, w, h, bg) => {
    const st = get()
    const doc = makeDoc(name || `未标题-${st.docCounter}`, w, h, bg, st.docCounter)
    set(s => ({
      docs: [...s.docs, doc],
      activeDocId: doc.id,
      views: { ...s.views, [doc.id]: { zoom: 1, panX: 0, panY: 0, needsFit: true } }, // needsFit = 待 CanvasStage 适配
      docCounter: st.docCounter + 1,
    }))
  },
  addDocFromImage: (name, img) => {
    const w = 'width' in img ? img.width : 0
    const h = 'height' in img ? img.height : 0
    const doc = makeDoc(name, w, h, null, get().docCounter)
    const layer = makePixelLayer(name, w, h)
    ctx2d(layer.canvas).drawImage(img as CanvasImageSource, 0, 0)
    doc.layers = [layer]
    doc.activeLayerId = layer.id
    doc.selectedLayerIds = [layer.id]
    const entry = makeFullEntry(doc, '打开')
    doc.history = [entry]
    doc.historyBytes = entry.bytes
    doc.historyIndex = 0
    set(s => ({
      docs: [...s.docs, doc],
      activeDocId: doc.id,
      views: { ...s.views, [doc.id]: { zoom: 1, panX: 0, panY: 0, needsFit: true } },
      docCounter: s.docCounter + 1,
    }))
  },
  placeImageIntoActive: (img, name) => {
    const doc = activeDoc(get())
    if (!doc) return
    const layer = makePixelLayer(name, doc.width, doc.height)
    const iw = 'width' in img ? img.width : 0
    const ih = 'height' in img ? img.height : 0
    const s = Math.min(1, doc.width / Math.max(1, iw), doc.height / Math.max(1, ih))
    const w = iw * s, h = ih * s
    ctx2d(layer.canvas).drawImage(img as CanvasImageSource, (doc.width - w) / 2, (doc.height - h) / 2, w, h)
    doc.layers.push(layer)
    doc.activeLayerId = layer.id
    doc.version++
    get().commit('置入')
  },
  closeDoc: (id) => {
    // 未保存确认（整改任务书 2.2.3）
    const target = get().docs.find(d => d.id === id)
    if (target?.dirty) {
      set({ dialog: { id: 'confirm-close', payload: { docId: id, all: false } } })
      return
    }
    get().forceCloseDoc(id)
  },
  forceCloseDoc: (id) => {
    set(s => {
      const docs = s.docs.filter(d => d.id !== id)
      const activeDocId = s.activeDocId === id ? (docs[0]?.id ?? null) : s.activeDocId
      return { docs, activeDocId, dialog: null }
    })
  },
  closeAllDocs: () => {
    if (get().docs.some(d => d.dirty)) {
      set({ dialog: { id: 'confirm-close', payload: { all: true } } })
      return
    }
    get().forceCloseAllDocs()
  },
  forceCloseAllDocs: () => set({ docs: [], activeDocId: null, dialog: null }),
  setActiveDoc: (id) => set({ activeDocId: id, crop: null, transform: null, transformFloat: null }),
  renameDoc: (id, name) => {
    set(s => {
      const docs = s.docs.map(d => (d.id === id ? { ...d, name } : d))
      return { docs }
    })
  },
  duplicateActiveDoc: () => {
    const doc = activeDoc(get())
    if (!doc) return
    const copy = cloneDoc(doc)
    copy.id = uid()
    copy.name = `${doc.name} 副本`
    copy.selectedLayerIds = copy.activeLayerId ? [copy.activeLayerId] : []
    const dupEntry = makeFullEntry(copy, '复制')
    copy.history = [dupEntry]
    copy.historyBytes = dupEntry.bytes
    copy.historyIndex = 0
    set(s => ({ docs: [...s.docs, copy], activeDocId: copy.id, views: { ...s.views, [copy.id]: { zoom: 1, panX: 0, panY: 0, needsFit: true } } }))
  },
  setView: (docId, v) => {
    set(s => {
      const cur = s.views[docId] ?? { zoom: 1, panX: 0, panY: 0 }
      return { views: { ...s.views, [docId]: { ...cur, ...v } } }
    })
  },
  fitToViewport: (docId, vw, vh) => {
    const doc = get().docs.find(d => d.id === docId)
    if (!doc) return
    const zoom = clamp(Math.min((vw - 64) / doc.width, (vh - 64) / doc.height), 1 / 32, 32)
    const panX = (vw - doc.width * zoom) / 2
    const panY = (vh - doc.height * zoom) / 2
    set(s => ({ views: { ...s.views, [docId]: { zoom, panX, panY } } }))
  },

  // ============ 工具/颜色 ============
  setTool: (t) => {
    set(s => ({ tool: t, transform: s.transform, crop: t === 'crop' ? s.crop : null }))
    get().setStatusHint(null)
  },
  cycleGroupTool: (groupIds) => {
    const cur = get().tool
    const i = groupIds.indexOf(cur)
    const next = groupIds[(i + 1) % groupIds.length]
    get().setTool(next)
  },
  setForeground: (hex) => set({ foreground: hex }),
  setBackground: (hex) => set({ background: hex }),
  swapColors: () => set(s => ({ foreground: s.background, background: s.foreground })),
  resetColors: () => set({ foreground: '#000000', background: '#ffffff' }),
  setBrush: (patch) => set(s => ({ brush: { ...s.brush, ...patch } })),

  // ============ 面板/对话框 ============
  togglePanel: (k) => set(s => {
    // 2.6 语义：可见面板 → 切换折叠（标题保留）；隐藏面板 → 重新显示
    const visible = s.panels[k]
    if (!visible) return { panels: { ...s.panels, [k]: true }, collapsedPanels: s.collapsedPanels.filter(id => id !== k) }
    return { collapsedPanels: s.collapsedPanels.includes(k as string) ? s.collapsedPanels.filter(id => id !== k) : [...s.collapsedPanels, k as string] }
  }),
  setPanels: (panels) => set({ panels }),
  setPanelOrder: (order) => set({ panelOrder: order }),
  setPanelHeight: (id, h) => set(s => ({ panelHeights: { ...s.panelHeights, [id]: Math.max(48, Math.min(640, h)) } })),
  setDockWidth: (w) => set({ dockWidth: Math.max(200, Math.min(400, Math.round(w))) }),
  resetWorkspace: () => set({
    panels: { layers: true, history: true, color: true, adjustments: true, properties: true, histogram: false, navigator: false, swatches: false, channels: false, character: false, paths: false, paragraph: false, actions: false, presets: false },
    collapsedPanels: [],
    panelOrder: ['layers', 'adjustments', 'properties', 'color', 'swatches', 'history', 'histogram', 'navigator', 'channels', 'character', 'paragraph', 'paths', 'actions', 'presets'],
    panelHeights: {},
    dockWidth: 260,
    screenMode: 'standard',
  }),
  openDialog: (id, payload) => set({ dialog: { id, payload } }),
  closeDialog: () => set({ dialog: null, filterPreview: null }),
  setCursorPos: (p) => set({ cursorPos: p }),
  setStatusHint: (hint) => set({ statusHint: hint }),
  toggleScreenMode: () => set(s => ({ screenMode: s.screenMode === 'standard' ? 'full' : 'standard' })),
  toggleRulers: () => set(s => ({ showRulers: !s.showRulers })),
  toggleGuides: () => set(s => ({ showGuides: !s.showGuides })),
  setSpaceHeld: (b) => set({ spaceHeld: b }),
  toggleGrid: () => {
    mutateDoc(get(), (doc) => { doc.showGrid = !doc.showGrid })
  },
  toggleSnap: () => {
    mutateDoc(get(), (doc) => { doc.snapEnabled = !doc.snapEnabled })
  },

  // ============ 历史 ============
  commit: (label, opts) => {
    const doc = activeDoc(get())
    if (!doc) return
    const mergeKey = opts?.mergeKey
    // 截断重做尾
    let entries = doc.history.slice(0, doc.historyIndex + 1)
    // 合并语义：与上一条同键 → 上一条被新状态覆盖（滑杆连续调整只记一条）
    if (mergeKey && entries.length >= 1 && entries[entries.length - 1].mergeKey === mergeKey) {
      const dropped = entries.pop()
      doc.historyBytes -= dropped?.bytes ?? 0
    }
    const prev = entries[entries.length - 1]
    let entry: HistoryEntry
    if (needsFull(doc, prev)) {
      entry = makeFullEntry(doc, label, mergeKey)
    } else {
      entry = makeDeltaEntry(doc, prev, label, mergeKey)
    }
    doc.history = [...entries, entry]
    doc.historyBytes += entry.bytes
    doc.historyIndex = doc.history.length - 1
    doc.dirty = true
    doc.version++
    enforceBudget(doc)
    set(s => ({ docs: s.docs.map(d => (d.id === doc.id ? { ...doc } : d)) }))
  },
  undo: () => {
    const doc = activeDoc(get())
    if (!doc || doc.historyIndex <= 0) return
    doc.historyIndex--
    restoreTo(doc, doc.historyIndex)
    doc.version++
    set(s => ({ docs: s.docs.map(d => (d.id === doc.id ? { ...doc } : d)) }))
  },
  redo: () => {
    const doc = activeDoc(get())
    if (!doc || doc.historyIndex >= doc.history.length - 1) return
    doc.historyIndex++
    restoreTo(doc, doc.historyIndex)
    doc.version++
    set(s => ({ docs: s.docs.map(d => (d.id === doc.id ? { ...doc } : d)) }))
  },
  jumpHistory: (index) => {
    const doc = activeDoc(get())
    if (!doc || index < 0 || index >= doc.history.length) return
    doc.historyIndex = index
    restoreTo(doc, index)
    doc.version++
    set(s => ({ docs: s.docs.map(d => (d.id === doc.id ? { ...doc } : d)) }))
  },

  // ============ 图层 ============
  setActiveLayer: (id) => set(s => ({
    docs: s.docs.map(d => (d.id === s.activeDocId ? { ...d, activeLayerId: id, selectedLayerIds: [id], version: d.version + 1 } : d)),
  })),
  setSelectedLayers: (ids) => set(s => ({
    docs: s.docs.map(d => (d.id === s.activeDocId ? { ...d, selectedLayerIds: ids, version: d.version + 1 } : d)),
  })),
  toggleSelectedLayer: (id, additive) => set(s => ({
    docs: s.docs.map(d => {
      if (d.id !== s.activeDocId) return d
      const cur = additive ? (d.selectedLayerIds.includes(id) ? d.selectedLayerIds.filter(x => x !== id) : [...d.selectedLayerIds, id]) : [id]
      return { ...d, selectedLayerIds: cur.length ? cur : [id], activeLayerId: cur.includes(d.activeLayerId ?? '') ? d.activeLayerId : (cur[cur.length - 1] ?? null), version: d.version + 1 }
    }),
  })),
  addLayer: (name) => {
    mutateDoc(get(), (doc) => {
      const layer = makePixelLayer(name || `图层 ${doc.layers.length + 1}`, doc.width, doc.height)
      const node = findLayerNode(doc, doc.activeLayerId)
      const insertAt = node ? node.parent.findIndex(l => l.id === doc.activeLayerId) + 1 : doc.layers.length
      node?.parent.splice(insertAt, 0, layer)
      if (!node) doc.layers.push(layer)
      doc.activeLayerId = layer.id
      doc.selectedLayerIds = [layer.id]
    })
    get().commit('新建图层')
  },
  addLayerFromCopy: () => {
    const doc = activeDoc(get())
    if (!doc) return
    const l = getLayer(doc, doc.activeLayerId)
    if (!l) return
    if (l.kind === 'adjustment' || l.kind === 'group') {
      notify('warn', '当前图层类型不支持通过拷贝复制', '仅像素/文字图层可复制')
      return
    }
    mutateDoc(get(), (d) => {
      const node = findLayerNode(d, doc.activeLayerId)
      if (!node) return
      const idx = node.parent.findIndex(x => x.id === doc.activeLayerId)
      const copy = cloneLayer(l)
      copy.id = uid()
      copy.name = `${l.name} 副本`
      node.parent.splice(idx + 1, 0, copy)
      d.activeLayerId = copy.id
      d.selectedLayerIds = [copy.id]
    })
    get().commit('通过拷贝的图层')
  },
  addBackgroundLayer: () => {
    mutateDoc(get(), (doc) => {
      const layer = makePixelLayer('背景', doc.width, doc.height, '#ffffff')
      doc.layers.unshift(layer)
      doc.activeLayerId = layer.id
      doc.selectedLayerIds = [layer.id]
    })
    get().commit('背景图层')
  },
  /** 删除后按“同层相邻”规则重算激活层：同父下一个 → 上一个 → 父组 */
  deleteLayer: () => {
    const st = get()
    const doc = activeDoc(st)
    if (!doc) return
    const ids = doc.selectedLayerIds.length > 1 ? doc.selectedLayerIds : (doc.activeLayerId ? [doc.activeLayerId] : [])
    if (ids.length === 0) {
      notify('warn', '没有可删除的图层')
      return
    }
    mutateDoc(st, (d) => {
      // 删除全部目标（按 id 查找节点，同父批量 splice）
      for (const id of ids) {
        const node = findLayerNode(d, id)
        if (!node) continue
        const idx = node.parent.findIndex(l => l.id === id)
        if (idx >= 0) node.parent.splice(idx, 1)
      }
      // 清理空组
      const prune = (arr: Layer[]): Layer[] => arr.filter(l => {
        if (l.kind === 'group') {
          l.children = prune(l.children)
          return l.children.length > 0
        }
        return true
      })
      d.layers = prune(d.layers)
      // 激活层重算：同父相邻
      const prevId = ids[ids.length - 1]
      const node = findLayerNode(d, prevId)
      if (node) {
        d.activeLayerId = node.layer.id
      } else {
        d.activeLayerId = d.layers[d.layers.length - 1]?.id ?? null
      }
      d.selectedLayerIds = d.activeLayerId ? [d.activeLayerId] : []
    })
    get().commit(ids.length > 1 ? `删除 ${ids.length} 个图层` : '删除图层')
  },
  deleteSelectedLayers: () => get().deleteLayer(),
  deleteHiddenLayers: () => {
    mutateDoc(get(), (doc) => {
      const visibleOnly = (arr: Layer[]): Layer[] => arr.filter(l => {
        if (l.kind === 'group') {
          l.children = visibleOnly(l.children)
          return l.visible && l.children.length > 0
        }
        return l.visible
      })
      doc.layers = visibleOnly(doc.layers)
      doc.activeLayerId = doc.layers[doc.layers.length - 1]?.id ?? null
      doc.selectedLayerIds = doc.activeLayerId ? [doc.activeLayerId] : []
    })
    get().commit('删除隐藏图层')
  },
  duplicateLayer: () => get().addLayerFromCopy(),
  addLayerGroup: () => {
    // 单选：把激活层原位包进新组；多选：groupSelectedLayers
    const doc = activeDoc(get())
    if (!doc?.activeLayerId) {
      notify('warn', '没有可编组的图层')
      return
    }
    if (doc.selectedLayerIds.length > 1) {
      get().groupSelectedLayers()
      return
    }
    const active = getLayer(doc, doc.activeLayerId)
    if (active?.kind === 'group') {
      notify('info', '当前已选中图层组，无法再次编组')
      return
    }
    mutateDoc(get(), (d) => {
      const node = findLayerNode(d, doc.activeLayerId)
      if (!node) return
      const idx = node.parent.findIndex(l => l.id === doc.activeLayerId)
      const [layer] = node.parent.splice(idx, 1)
      const group = makeGroupLayer(`组 ${countGroups(d.layers) + 1}`, [layer])
      node.parent.splice(idx, 0, group)
      d.activeLayerId = group.id
      d.selectedLayerIds = [group.id]
    })
    get().commit('图层编组')
  },
  groupSelectedLayers: () => {
    const doc = activeDoc(get())
    if (!doc || doc.selectedLayerIds.length < 2) {
      notify('info', '多选至少两个图层后才能编组')
      return
    }
    // 仅同父级图层可编组
    const parents = new Set<string>()
    for (const id of doc.selectedLayerIds) {
      const node = findLayerNode(doc, id)
      if (!node) return
      parents.add(node.parent === doc.layers ? 'root' : node.parent[0]?.id ?? 'root')
    }
    if (parents.size > 1) {
      notify('warn', '多选图层必须位于同一层级才能编组')
      return
    }
    mutateDoc(get(), (d) => {
      const firstNode = findLayerNode(d, doc.selectedLayerIds[0])
      if (!firstNode) return
      const parent = firstNode.parent
      const minIdx = Math.min(...doc.selectedLayerIds.map(id => parent.findIndex(l => l.id === id)).filter(i => i >= 0))
      const picked: Layer[] = []
      for (const id of doc.selectedLayerIds) {
        const idx = parent.findIndex(l => l.id === id)
        if (idx >= 0) picked.push(parent[idx])
      }
      for (const l of picked) {
        const idx = parent.findIndex(x => x.id === l.id)
        if (idx >= 0) parent.splice(idx, 1)
      }
      const group = makeGroupLayer(`组 ${countGroups(d.layers) + 1}`, picked)
      parent.splice(minIdx, 0, group)
      d.activeLayerId = group.id
      d.selectedLayerIds = [group.id]
    })
    get().commit('图层编组')
  },
  ungroupActive: () => {
    const doc = activeDoc(get())
    if (!doc?.activeLayerId) return
    const active = getLayer(doc, doc.activeLayerId)
    if (active?.kind !== 'group') {
      notify('info', '请先选中一个图层组再取消编组')
      return
    }
    mutateDoc(get(), (d) => {
      const node = findLayerNode(d, doc.activeLayerId)
      if (!node || node.layer.kind !== 'group') return
      const group = node.layer
      const idx = node.parent.findIndex(l => l.id === group.id)
      node.parent.splice(idx, 1, ...group.children.map(c => ({ ...c, clipped: false })))
      d.activeLayerId = group.children[0]?.id ?? null
      d.selectedLayerIds = d.activeLayerId ? [d.activeLayerId] : []
    })
    get().commit('取消编组')
  },
  toggleClip: () => {
    const doc = activeDoc(get())
    if (doc?.activeLayerId) get().toggleClipAt(doc.activeLayerId)
  },
  toggleClipAt: (id) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, id)
      if (l && (l.kind === 'pixel' || l.kind === 'text')) {
        l.clipped = !l.clipped
        l.version++
      } else {
        notify('info', '仅像素/文字图层可创建剪贴蒙版')
      }
    })
    get().commit('剪贴蒙版')
  },
  toggleLock: () => {
    const doc = activeDoc(get())
    if (doc?.activeLayerId) {
      const l = getLayer(doc, doc.activeLayerId)
      get().setLayerLocked(doc.activeLayerId, !(l?.locked ?? false))
    }
  },
  setLayerLocked: (id, locked) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, id)
      if (l) { l.locked = locked; l.version++ }
    })
  },
  setLayerLabelColor: (id, color) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, id)
      if (l) { l.labelColor = color; l.version++ }
    })
    get().commit('图层颜色标记')
  },
  exportLayerPng: (id) => {
    const doc = activeDoc(get())
    if (!doc) return
    const l = getLayer(doc, id)
    if (!l || l.kind !== 'pixel') {
      notify('warn', '仅像素图层可导出为 PNG')
      return
    }
    l.canvas.toBlob((blob) => {
      if (!blob) {
        notify('error', '导出失败')
        return
      }
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${l.name}.png`
      a.click()
      URL.revokeObjectURL(url)
      notify('success', `已导出 ${l.name}.png`)
    }, 'image/png')
  },
  toggleGroupExpanded: (id) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, id)
      if (l && l.kind === 'group') l.expanded = !l.expanded
    }, { keepDirty: true }) // 展开/折叠是纯 UI 状态，不应把文档标记为未保存
  },
  /** 通用图层移动（图层面板拖拽）：拖入组 / 组间移动 / 顶层重排 */
  moveLayerGeneric: (dragId, targetId, position) => {
    const doc = activeDoc(get())
    if (!doc) return
    if (dragId === targetId) return
    const dragLayer = getLayer(doc, dragId)
    if (!dragLayer) return
    // 防止把组拖进自己的后代（isDescendant 来自 layerTree.ts）
    if (targetId && isDescendant(dragLayer, targetId)) {
      notify('warn', '不能把图层移动到它自己的子级中')
      return
    }
    mutateDoc(get(), (d) => {
      const srcNode = findLayerNode(d, dragId)
      if (!srcNode) return
      const srcIdx = srcNode.parent.findIndex(l => l.id === dragId)
      const [moved] = srcNode.parent.splice(srcIdx, 1)
      if (position === 'into' && targetId) {
        const tNode = findLayerNode(d, targetId)
        if (tNode?.layer.kind === 'group') {
          tNode.layer.children.push(moved)
          tNode.layer.version++
        } else {
          srcNode.parent.splice(srcIdx, 0, moved)
        }
      } else if (targetId) {
        const tNode = findLayerNode(d, targetId)
        if (!tNode) {
          srcNode.parent.splice(srcIdx, 0, moved)
          return
        }
        const tIdx = tNode.parent.findIndex(l => l.id === targetId)
        const insertAt = position === 'before' ? tIdx : tIdx + 1
        tNode.parent.splice(insertAt, 0, moved)
      } else {
        d.layers.push(moved)
      }
    })
    get().commit('移动图层')
  },
  renameLayer: (id, name) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, id)
      if (l) { l.name = name; l.version++ }
    })
  },
  /** 重排图层：支持组内图层（在所属父数组内重排） */
  reorderLayer: (id, toIndex) => {
    mutateDoc(get(), (doc) => {
      const node = findLayerNode(doc, id)
      if (!node) return
      const arr = node.parent
      const idx = arr.findIndex(l => l.id === id)
      if (idx < 0) return
      const [layer] = arr.splice(idx, 1)
      const target = clamp(toIndex > idx ? toIndex - 1 : toIndex, 0, arr.length)
      arr.splice(target, 0, layer)
      doc.activeLayerId = id
    })
    get().commit('排列图层')
  },
  /** 上移/下移/置顶/置底：在所属父数组内移动 */
  moveLayerOrder: (dir) => {
    const doc = activeDoc(get())
    if (!doc || !doc.activeLayerId) return
    const node = findLayerNode(doc, doc.activeLayerId)
    if (!node) return
    const arr = node.parent
    const idx = arr.findIndex(l => l.id === doc.activeLayerId)
    if (idx < 0) return
    let target = idx
    if (dir === 'top') target = arr.length - 1
    else if (dir === 'bottom') target = 0
    else if (dir === 'up') target = Math.min(arr.length - 1, idx + 1)
    else target = Math.max(0, idx - 1)
    if (target !== idx) get().reorderLayer(doc.activeLayerId, target)
  },
  setLayerVisible: (id, v) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, id)
      if (l) { l.visible = v; l.version++ }
    })
  },
  setLayerOpacity: (id, v) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, id)
      if (l) { l.opacity = clamp(v, 0, 100); l.version++ }
    })
  },
  commitLayerOpacity: (id) => {
    const doc = activeDoc(get())
    const l = doc ? getLayer(doc, id) : null
    get().commit(`图层不透明度 ${l ? Math.round(l.opacity) : ''}%`)
  },
  setLayerBlend: (id, m) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, id)
      if (l) { l.blendMode = m; l.version++ }
    })
    get().commit('混合模式')
  },
  setLayerOffset: (id, x, y) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, id)
      if (l && (l.kind === 'pixel' || l.kind === 'text')) { l.x = x; l.y = y; l.version++ }
    })
  },
  mergeDown: () => {
    mutateDoc(get(), (d) => {
      const node = findLayerNode(d, d.activeLayerId)
      if (!node) return
      const idx = node.parent.findIndex(l => l.id === d.activeLayerId)
      if (idx <= 0) return
      const upper = node.parent[idx]
      const lower = node.parent[idx - 1]
      if (upper.kind === 'adjustment') return
      // 向下合并：下层（含图层组）先压平为像素再与上层合成
      const merged = makePixelLayer(lower.kind === 'group' ? upper.name : lower.name, d.width, d.height)
      const flatLower: Layer = lower.kind === 'pixel' || lower.kind === 'text' || lower.kind === 'adjustment'
        ? lower
        : { ...lower, kind: 'group', children: lower.children, clipped: false }
      compositeDoc({ ...d, layers: [flatLower, upper] } as Doc, merged.canvas)
      merged.opacity = 100
      merged.blendMode = 'normal'
      node.parent.splice(idx - 1, 2, merged)
      d.activeLayerId = merged.id
    })
    get().commit('向下合并')
  },
  mergeVisible: () => {
    mutateDoc(get(), (doc) => {
      // 递归剔除不可见图层与空组：只过滤顶层会让组内的隐藏子层仍被合成进来
      const pruneHidden = (arr: Layer[]): Layer[] => {
        const out: Layer[] = []
        for (const l of arr) {
          if (!l.visible) continue
          if (l.kind === 'group') {
            const children = pruneHidden(l.children)
            if (children.length > 0) out.push({ ...l, children })
          } else {
            out.push(l)
          }
        }
        return out
      }
      const merged = makePixelLayer('合并图层', doc.width, doc.height)
      compositeDoc({ ...doc, layers: pruneHidden(doc.layers) }, merged.canvas)
      // 隐藏层按 PS 语义保留（合并可见图层不应删除不可见图层）
      const hidden = doc.layers.filter(l => !l.visible)
      doc.layers = [merged, ...hidden]
      doc.activeLayerId = merged.id
      doc.selectedLayerIds = [merged.id]
    })
    get().commit('合并可见图层')
  },
  flatten: () => {
    mutateDoc(get(), (doc) => {
      const merged = makePixelLayer('背景', doc.width, doc.height)
      ctx2d(merged.canvas).drawImage(compositeFlatten(doc, '#ffffff'), 0, 0)
      doc.layers = [merged]
      doc.activeLayerId = merged.id
    })
    get().commit('拼合图像')
  },
  rasterizeLayer: () => {
    mutateDoc(get(), (doc) => {
      const node = findLayerNode(doc, doc.activeLayerId)
      if (!node) return
      const l = node.layer
      if (l.kind === 'pixel') return
      const px = makePixelLayer(l.name, doc.width, doc.height)
      // px.x/px.y 保持 makePixelLayer 的默认 0：compositeDoc 会把源层自身的 x/y 偏移
      // 烘进文档坐标的像素里，再叠一次偏移就会翻倍。
      const unclipped: Layer = { ...l, clipped: false }
      compositeDoc({ ...doc, layers: [unclipped] } as Doc, px.canvas)
      const idx = node.parent.findIndex(x => x.id === l.id)
      node.parent[idx] = px
      doc.activeLayerId = px.id
    })
    get().commit('栅格化图层')
  },
  addMask: (hide) => {
    const doc = activeDoc(get())
    if (doc?.activeLayerId) get().addMaskFor(doc.activeLayerId, hide)
  },
  addMaskFor: (id, hide) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, id)
      if (!l || l.kind !== 'pixel') return
      l.mask = createCanvas(doc.width, doc.height)
      const ctx = ctx2d(l.mask)
      if (hide) {
        ctx.fillStyle = '#000'
        ctx.fillRect(0, 0, doc.width, doc.height)
      } else {
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, doc.width, doc.height)
      }
      l.maskEnabled = true
      l.editingMask = true
      l.version++
    })
    get().commit(hide ? '隐藏全部蒙版' : '显示全部蒙版')
  },
  deleteMask: () => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, doc.activeLayerId)
      if (!l || l.kind !== 'pixel') return
      l.mask = null
      l.editingMask = false
      l.version++
    })
    get().commit('删除蒙版')
  },
  applyMask: () => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, doc.activeLayerId)
      if (!l || l.kind !== 'pixel' || !l.mask) return
      const ctx = ctx2d(l.canvas)
      ctx.globalCompositeOperation = 'destination-in'
      ctx.drawImage(l.mask, 0, 0)
      ctx.globalCompositeOperation = 'source-over'
      l.mask = null
      l.editingMask = false
      l.version++
    })
    get().commit('应用蒙版')
  },
  setEditingMask: (editing) => {
    const doc = activeDoc(get())
    if (doc?.activeLayerId) get().setEditingMaskAt(doc.activeLayerId, editing)
  },
  setEditingMaskAt: (id, editing) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, id)
      if (l && l.kind === 'pixel' && l.mask) l.editingMask = editing
    })
  },

  // ============ 调整 ============
  addAdjustmentLayer: (kind, params) => {
    const meta = ADJUSTMENTS.find(a => a.kind === kind)
    mutateDoc(get(), (doc) => {
      const layer: Layer = {
        id: uid(), name: meta?.label ?? kind, kind: 'adjustment', visible: true,
        opacity: 100, blendMode: 'normal', version: 0, locked: false, clipped: false,
        adjustment: kind, params: { ...meta?.defaults, ...params },
      }
      const activeIdx = doc.layers.findIndex(l => l.id === doc.activeLayerId)
      // PS：调整图层插在当前层“上方”
      const insertAt = activeIdx >= 0 ? activeIdx + 1 : doc.layers.length
      doc.layers.splice(insertAt, 0, layer)
      doc.activeLayerId = layer.id
    })
    get().commit(`调整图层 - ${meta?.label ?? kind}`)
  },
  setAdjustParams: (id, params) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, id)
      // version++ 必须加：差分历史按 version 判定变更，缺了会导致调整参数改动无法撤销
      if (l && l.kind === 'adjustment') { l.params = { ...l.params, ...params }; l.version++ }
    })
  },
  setCurvePoints: (id, points) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, id)
      if (l && l.kind === 'adjustment') {
        ;(l as unknown as { curvePoints?: CurvePoint[] }).curvePoints = points.map(p => ({ ...p }))
        l.version++
      }
    })
  },
  commitAdjustParams: (id) => {
    const doc = activeDoc(get())
    const l = doc ? getLayer(doc, id) : null
    // 调整层与文字层都应进历史：段落面板等调用本函数提交文字属性
    if (l) get().commit(`修改 ${l.name}`)
  },
  applyAdjustmentDirect: (kind, params, curvePoints) => {
    const doc = activeDoc(get())
    if (!doc) return
    const l = getLayer(doc, doc.activeLayerId)
    if (!l || l.kind !== 'pixel') {
      get().setStatusHint('调整需要选中像素图层')
      return
    }
    const sel = doc.selection
    const region = sel ? sel.bounds : { x0: 0, y0: 0, x1: doc.width, y1: doc.height }
    const x0 = Math.floor(region.x0), y0 = Math.floor(region.y0)
    const x1 = Math.min(doc.width, Math.ceil(region.x1)), y1 = Math.min(doc.height, Math.ceil(region.y1))
    const w = Math.max(0, x1 - x0), h = Math.max(0, y1 - y0)
    if (w <= 0 || h <= 0) return
    const ctx = ctx2d(l.canvas)
    const img = ctx.getImageData(x0, y0, w, h)
    // 选区外/羽化边缘必须用与滤镜、调整图层**完全相同**的线性混合语义。
    // 曾用 `mask <= 8` 硬阈值 + 逐像素 getImageData 回填原值：
    //   ① 羽化边缘被硬切成锯齿，与调整图层（applyMaskMix）结果不一致；
    //   ② 每个像素一次 getImageData，4000×3000 选区等于 1200 万次 GPU 回读。
    const orig = sel ? new Uint8ClampedArray(img.data) : null
    applyAdjustment(kind, img.data, params, curvePoints ? { curvePoints } : undefined)
    if (sel && orig) {
      const sub = new Uint8ClampedArray(w * h)
      for (let yy = 0; yy < h; yy++) {
        for (let xx = 0; xx < w; xx++) {
          sub[yy * w + xx] = sel.mask[(y0 + yy) * doc.width + (x0 + xx)]
        }
      }
      applyMaskMix(img.data, orig, sub, w, h)
    }
    ctx.putImageData(img, x0, y0)
    l.version++
    const meta = ADJUSTMENTS.find(a => a.kind === kind)
    get().commit(meta?.label ?? kind)
  },

  // ============ 滤镜 ============
  previewFilter: (p) => set({ filterPreview: p }),
  applyFilter: (filterId, params) => {
    const doc = activeDoc(get())
    if (!doc) return
    const l = getLayer(doc, doc.activeLayerId)
    if (!l || l.kind !== 'pixel') {
      get().setStatusHint('滤镜需要选中像素图层')
      return
    }
    const sel = doc.selection
    const region: BBox = sel ? sel.bounds : { x0: 0, y0: 0, x1: doc.width, y1: doc.height }
    const x0 = Math.max(0, Math.floor(region.x0)), y0 = Math.max(0, Math.floor(region.y0))
    const x1 = Math.min(doc.width, Math.ceil(region.x1)), y1 = Math.min(doc.height, Math.ceil(region.y1))
    const w = Math.max(0, x1 - x0), h = Math.max(0, y1 - y0)
    if (w <= 0 || h <= 0) return
    const ctx = ctx2d(l.canvas)
    const img = ctx.getImageData(x0, y0, w, h)
    const d = img.data
    const orig = new Uint8ClampedArray(d)
    if (!applyFilterOp(filterId, d, w, h, params)) return
    if (sel) {
      // 与 Worker 路径同一语义：按掩码 alpha 线性混合（羽化边缘平滑过渡）。
      // 曾用 `mask <= 8` 硬阈值整像素回填，导致 Worker 可用/不可用时结果不同。
      const sub = new Uint8ClampedArray(w * h)
      for (let yy = 0; yy < h; yy++) {
        for (let xx = 0; xx < w; xx++) {
          sub[yy * w + xx] = sel.mask[(y0 + yy) * doc.width + (x0 + xx)]
        }
      }
      applyMaskMix(d, orig, sub, w, h)
    }
    ctx.putImageData(img, x0, y0)
    l.version++
    const labelMap: Record<string, string> = {
      gaussian: '高斯模糊', motion: '动感模糊', usm: 'USM 锐化', sharpen: '锐化',
      noise: '添加杂色', mosaic: '马赛克', emboss: '浮雕效果', 'find-edges': '查找边缘', highpass: '高反差保留',
    }
    get().commit(labelMap[filterId] ?? filterId)
  },

  // ============ 参考线 / 图层样式 / 快速蒙版 / 色板 ============
  // （参考线遵循写时复制：mutator 以新数组替换，历史 meta 存引用安全）
  addGuide: (orientation, pos) => {
    const id = `guide-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    mutateDoc(get(), (doc) => {
      doc.guides = [...doc.guides, { id, orientation, pos }]
    })
    return id
  },
  moveGuide: (id, pos) => {
    mutateDoc(get(), (doc) => {
      doc.guides = doc.guides.map(g => (g.id === id ? { ...g, pos } : g))
    })
  },
  removeGuide: (id) => {
    mutateDoc(get(), (doc) => {
      doc.guides = doc.guides.filter(g => g.id !== id)
    })
  },
  clearGuides: () => {
    const doc = activeDoc(get())
    if (!doc || doc.guides.length === 0) return
    mutateDoc(get(), (d) => { d.guides = [] })
    get().commit('清除参考线')
  },
  setLayerStyle: (id, style) => {
    const doc = activeDoc(get())
    if (!doc) return
    mutateDoc(get(), (d) => {
      // 必须用递归查找：组内图层加样式曾因只查顶层而完全无反应
      const l = getLayer(d, id)
      if (l && l.kind === 'pixel') { l.style = style; l.version++ }
    })
    get().commit(style ? '图层样式' : '清除图层样式')
  },
  addSmartFilter: (op, label, params) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, doc.activeLayerId)
      if (l && l.kind === 'pixel') {
        l.smartFilters = [...(l.smartFilters ?? []), { id: uid(), op, label, params: { ...params }, enabled: true }]
        l.version++
      } else {
        notify('warn', '智能滤镜需要像素图层')
      }
    })
    get().commit(`智能滤镜 - ${label}`)
  },
  toggleSmartFilter: (filterId, enabled) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, doc.activeLayerId)
      if (l && l.kind === 'pixel' && l.smartFilters) {
        l.smartFilters = l.smartFilters.map(f => (f.id === filterId ? { ...f, enabled } : f))
        l.version++
      }
    })
    get().commit(enabled ? '启用智能滤镜' : '停用智能滤镜')
  },
  removeSmartFilter: (filterId) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, doc.activeLayerId)
      if (l && l.kind === 'pixel' && l.smartFilters) {
        l.smartFilters = l.smartFilters.filter(f => f.id !== filterId)
        l.version++
      }
    })
    get().commit('删除智能滤镜')
  },
  replaceActiveLayerCanvas: (canvas, label) => {
    const doc = activeDoc(get())
    if (!doc) return
    mutateDoc(get(), (d) => {
      // 组内递归：曾用 d.layers.find 只查顶层，图层组内的像素层应用滤镜后画布不被替换
      // （对话框提示「已应用」但图像毫无变化）。
      const l = getActiveLayer(d)
      if (l && l.kind === 'pixel') { l.canvas = canvas; l.version++ }
    })
    get().commit(label)
  },
  toggleQuickMask: () => {
    const st = get()
    const doc = activeDoc(st)
    // 无文档时必须拦截：createCanvas(0,0) 会被兜底成 1×1，
    // 退出时按文档尺寸 getImageData 会抛 IndexSizeError
    if (!doc) {
      notify('warn', '需要先打开文档才能使用快速蒙版')
      return
    }
    if (!st.quickMask.active) {
      // 进入快速蒙版：未被选中的区域涂上蒙版（无选区则全画布未蒙）
      const canvas = createCanvas(doc.width, doc.height)
      if (doc.selection) {
        const c = ctx2d(canvas)
        const img = c.createImageData(doc.width, doc.height)
        for (let i = 0; i < doc.width * doc.height; i++) {
          const a = 255 - doc.selection.mask[i]
          img.data[i * 4 + 3] = a // RGB 任意，仅用 alpha
        }
        c.putImageData(img, 0, 0)
      }
      set({ quickMask: { active: true, canvas } })
    } else {
      // 退出：蒙版 alpha 的反转 = 选区（涂过蒙版 → 不选中）
      const canvas = st.quickMask.canvas
      if (canvas) {
        const w = doc.width, h = doc.height
        // 画布尺寸可能与当前文档不符（进入快速蒙版后改了图像大小）→ 跳过，避免越界
        if (canvas.width === w && canvas.height === h) {
          const data = ctx2d(canvas).getImageData(0, 0, w, h).data
          const mask = new Uint8ClampedArray(w * h)
          for (let i = 0; i < w * h; i++) mask[i] = 255 - data[i * 4 + 3]
          const sel = makeSelection(mask, w, h, 0)
          st.setSelection(sel)
          get().commit('快速蒙版选区')
        }
      }
      set({ quickMask: { active: false, canvas: null } })
    }
  },
  addSwatch: (hex) => set(s => ({ swatches: s.swatches.includes(hex) ? s.swatches : [...s.swatches, hex].slice(-64) })),
  removeSwatch: (hex) => set(s => ({ swatches: s.swatches.filter(x => x !== hex) })),

  // ============ 路径 ============
  addPathContours: (contours, label) => {
    mutateDoc(get(), (doc) => {
      let path = doc.paths.find(p => p.id === doc.activePathId)
      if (!path) {
        path = { id: uid(), name: `路径 ${doc.paths.length + 1}`, contours: [] }
        doc.paths.push(path)
        doc.activePathId = path.id
      }
      path.contours.push(...contours.map(ct => ({ pts: ct.pts.map(p => ({ ...p })), closed: ct.closed })))
    })
    get().commit(label)
  },
  setActivePath: (id) => {
    mutateDoc(get(), (doc) => { doc.activePathId = id }, { keepDirty: true })
  },
  deletePath: (id) => {
    mutateDoc(get(), (doc) => {
      doc.paths = doc.paths.filter(p => p.id !== id)
      if (doc.activePathId === id) doc.activePathId = doc.paths[doc.paths.length - 1]?.id ?? null
    })
    get().commit('删除路径')
  },
  strokePath: () => {
    const st = get()
    const doc = activeDoc(st)
    if (!doc?.activePathId) return
    const path = doc.paths.find(p => p.id === doc.activePathId)
    const node = findLayerNode(doc, doc.activeLayerId)
    if (!path || !node || node.layer.kind !== 'pixel') {
      st.setStatusHint('描边路径需要像素图层')
      return
    }
    const ctx = ctx2d(node.layer.canvas)
    ctx.save()
    ctx.strokeStyle = st.foreground
    ctx.lineWidth = Math.max(1, st.brush.size / 4)
    for (const ct of path.contours) {
      if (ct.pts.length < 2) continue
      ctx.beginPath()
      ctx.moveTo(ct.pts[0].x, ct.pts[0].y)
      for (let i = 1; i < ct.pts.length; i++) ctx.lineTo(ct.pts[i].x, ct.pts[i].y)
      if (ct.closed) ctx.closePath()
      ctx.stroke()
    }
    ctx.restore()
    node.layer.version++
    st.commit('描边路径')
  },
  fillPath: () => {
    const st = get()
    const doc = activeDoc(st)
    if (!doc?.activePathId) return
    const path = doc.paths.find(p => p.id === doc.activePathId)
    const node = findLayerNode(doc, doc.activeLayerId)
    if (!path || !node || node.layer.kind !== 'pixel') {
      st.setStatusHint('填充路径需要像素图层')
      return
    }
    const contours = path.contours.map(ct => ({ pts: ct.pts }))
    const mask = rasterizeContours(contours, doc.width, doc.height)
    const [r, g, b] = hexToRgb(st.foreground)
    const ctx = ctx2d(node.layer.canvas)
    const img = ctx.createImageData(doc.width, doc.height)
    for (let i = 0; i < doc.width * doc.height; i++) {
      if (mask[i] > 8) {
        img.data[i * 4] = r
        img.data[i * 4 + 1] = g
        img.data[i * 4 + 2] = b
        img.data[i * 4 + 3] = 255
      }
    }
    // 以 source-over 叠加填充（putImageData 覆盖 alpha，改用临时画布叠加）
    const tmp = createCanvas(doc.width, doc.height)
    ctx2d(tmp).putImageData(img, 0, 0)
    ctx.drawImage(tmp, 0, 0)
    node.layer.version++
    st.commit('填充路径')
  },
  pathToSelection: () => {
    const st = get()
    const doc = activeDoc(st)
    if (!doc?.activePathId) return
    const path = doc.paths.find(p => p.id === doc.activePathId)
    if (!path || path.contours.length === 0) return
    const mask = rasterizeContours(path.contours.map(ct => ({ pts: ct.pts })), doc.width, doc.height)
    st.setSelection(makeSelection(mask, doc.width, doc.height))
    st.commit('建立选区')
  },

  // ============ 动作 / 工具预设 / 图案 ============
  moveAction: (id, dir) => {
    const actions = [...get().actions]
    const i = actions.findIndex(a => a.id === id)
    const j = dir === 'up' ? i - 1 : i + 1
    if (i < 0 || j < 0 || j >= actions.length) return
    ;[actions[i], actions[j]] = [actions[j], actions[i]]
    set({ actions })
  },
  exportToolPresets: () => {
    const presets = get().toolPresets
    if (presets.length === 0) {
      notify('info', '暂无工具预设可导出')
      return
    }
    const blob = new Blob([JSON.stringify({ app: 'PS-Editor', toolPresets: presets })], { type: 'application/json' })
    downloadBlob(blob, 'ps-editor-tool-presets.json')
    notify('success', '工具预设已导出')
  },
  importToolPresets: (json) => {
    try {
      const parsed = JSON.parse(json) as { app?: string; toolPresets?: ToolPreset[] }
      if (!parsed || parsed.app !== 'PS-Editor' || !Array.isArray(parsed.toolPresets)) {
        throw new Error('不是有效的工具预设文件')
      }
      set({ toolPresets: [...get().toolPresets, ...parsed.toolPresets].slice(-80) })
      notify('success', `已导入 ${parsed.toolPresets.length} 个工具预设`)
    } catch (err) {
      notify('error', '导入工具预设失败', err instanceof Error ? err.message : String(err))
    }
  },
  startRecording: () => set({ recording: true, actions: [...get().actions, { id: uid(), label: '开始记录', command: '__noop' }] }),
  stopRecording: () => set({ recording: false }),
  deleteAction: (id) => set(s => ({ actions: s.actions.filter(a => a.id !== id) })),
  playAction: (id) => {
    const st = get()
    const idx = st.actions.findIndex(a => a.id === id)
    if (idx < 0) return
    // 从该动作开始连续播放到下一个“开始记录”/结束
    for (let i = idx; i < st.actions.length; i++) {
      const a = st.actions[i]
      if (i > idx && a.command === '__noop') break
      if (a.command !== '__noop') st.runCommand(a.command, a.arg)
    }
  },
  saveToolPreset: (name) => {
    const st = get()
    set({ toolPresets: [...st.toolPresets, { id: uid(), name: name || `${st.tool} 预设`, tool: st.tool, brush: { ...st.brush } }].slice(-40) })
  },
  applyToolPreset: (id) => {
    const p = get().toolPresets.find(x => x.id === id)
    if (!p) return
    set({ tool: p.tool, brush: { ...p.brush } })
  },
  definePattern: () => {
    const st = get()
    const doc = activeDoc(st)
    if (!doc) return
    const node = findLayerNode(doc, doc.activeLayerId)
    if (!node || node.layer.kind !== 'pixel') {
      st.setStatusHint('定义图案需要像素图层')
      return
    }
    const l = node.layer
    const b = doc.selection?.bounds ?? { x0: 0, y0: 0, x1: Math.min(doc.width, 64), y1: Math.min(doc.height, 64) }
    const w = Math.max(1, Math.round(b.x1 - b.x0)), h = Math.max(1, Math.round(b.y1 - b.y0))
    const c = createCanvas(w, h)
    ctx2d(c).drawImage(l.canvas, -Math.round(b.x0), -Math.round(b.y0))
    set({ patterns: [...st.patterns, { name: `图案 ${st.patterns.length + 1}`, canvas: c }].slice(-12) })
    st.setStatusHint(`已定义图案 ${w}×${h}`)
  },
  defineBrush: () => {
    // 简化实现：把当前画笔参数存为工具预设（PS 语义为剪影定义画笔形状）
    const st = get()
    st.saveToolPreset(`画笔 ${st.brush.size}px`)
    st.setStatusHint('已定义画笔预设（当前画笔参数）')
  },

  // ============ 历史画笔 / 标尺 ============
  setHistoryBrush: (docId, index) => set(s => ({ historyBrush: { ...s.historyBrush, [docId]: index } })),
  /** 物化历史快照为独立 Doc（历史画笔取像素 / 恢复会话预览用；不改当前历史链） */
  getHistorySnapshotDoc: (docId, index) => {
    const doc = get().docs.find(d => d.id === docId)
    if (!doc || index < 0 || index >= doc.history.length) return null
    const probe: Doc = { ...doc, history: doc.history, historyIndex: index, version: doc.version }
    restoreTo(probe, index)
    return probe
  },
  setRulerMeasure: (m) => set({ rulerMeasure: m }),

  // ============ 选区 ============
  setSelection: (sel, remember = true) => {
    mutateDoc(get(), (doc) => {
      doc.selection = sel
      if (sel && remember) doc.lastSelection = { mask: sel.mask.slice(), bounds: { ...sel.bounds }, contours: sel.contours.map(c => ({ pts: c.pts.map(p => ({ ...p })) })), feather: sel.feather }
    })
  },
  selectAll: () => {
    const doc = activeDoc(get())
    if (!doc) return
    const mask = emptyMask(doc.width, doc.height)
    mask.fill(MASK_ON)
    const sel = makeSelection(mask, doc.width, doc.height)
    get().setSelection(sel)
  },
  deselect: () => get().setSelection(null, false),
  reselect: () => {
    const doc = activeDoc(get())
    if (!doc?.lastSelection) return
    get().setSelection({ mask: doc.lastSelection.mask.slice(), bounds: { ...doc.lastSelection.bounds }, contours: doc.lastSelection.contours.map(c => ({ pts: c.pts.map(p => ({ ...p })) })), feather: doc.lastSelection.feather })
  },
  invertSelection: () => {
    const doc = activeDoc(get())
    if (!doc) return
    const base = doc.selection ? doc.selection.mask : allMask(doc.width, doc.height)
    const inv = invertMask(base, doc.width, doc.height)
    const sel = makeSelection(inv, doc.width, doc.height)
    get().setSelection(sel)
    get().commit('反选')
  },
  featherSelection: (px) => {
    const doc = activeDoc(get())
    if (!doc?.selection) return
    const sel = makeSelection(doc.selection.mask.slice(), doc.width, doc.height, px)
    get().setSelection(sel)
    get().commit('羽化选区')
  },
  expandContractSelection: (px, erode) => {
    const doc = activeDoc(get())
    if (!doc?.selection) return
    const m = growMask(doc.selection.mask, doc.width, doc.height, px, erode)
    get().setSelection(makeSelection(m, doc.width, doc.height))
    get().commit(erode ? '收缩选区' : '扩展选区')
  },
  borderSelection: (px) => {
    const doc = activeDoc(get())
    if (!doc?.selection) return
    const m = borderMask(doc.selection.mask, doc.width, doc.height, px)
    get().setSelection(makeSelection(m, doc.width, doc.height))
    get().commit('边界选区')
  },
  smoothSelection: (px) => {
    const doc = activeDoc(get())
    if (!doc?.selection) return
    const m = smoothMask(doc.selection.mask, doc.width, doc.height, Math.max(1, Math.round(px / 2)))
    get().setSelection(makeSelection(m, doc.width, doc.height))
    get().commit('平滑选区')
  },
  growOrSimilarSelection: (tolerance, similar) => {
    const st = get()
    const doc = activeDoc(st)
    if (!doc?.selection) return
    const node = findLayerNode(doc, doc.activeLayerId)
    if (!node || node.layer.kind !== 'pixel') {
      st.setStatusHint('扩大选取需要像素图层')
      return
    }
    // 种子色 = 当前选区边缘首个像素颜色
    const sel = doc.selection
    const seed = sel.contours[0]?.pts[0]
    if (!seed) return
    const sx = clamp(Math.round(seed.x), 0, doc.width - 1)
    const sy = clamp(Math.round(seed.y), 0, doc.height - 1)
    const data = ctx2d(node.layer.canvas).getImageData(0, 0, doc.width, doc.height)
    const m = colorRangeMask(data.data, doc.width, doc.height, [data.data[(sy * doc.width + sx) * 4], data.data[(sy * doc.width + sx) * 4 + 1], data.data[(sy * doc.width + sx) * 4 + 2], 255], tolerance)
    const combined = combineMasks(doc.selection.mask, m, 'add', doc.width, doc.height)
    st.setSelection(makeSelection(combined, doc.width, doc.height))
    st.commit(similar ? '选取相似' : '扩大选取')
  },
  transformSelection: () => {
    const doc = activeDoc(get())
    if (!doc?.selection) return
    // 选区变换：以选区包围盒为变换区域
    const b = doc.selection.bounds
    set({
      transform: {
        active: true, mode: 'free', selectionMode: true,
        sx: 1, sy: 1, rot: 0, tx: 0, ty: 0, skewX: 0, skewY: 0, corners: null,
        pivotX: b.x0 + (b.x1 - b.x0) / 2, pivotY: b.y0 + (b.y1 - b.y0) / 2,
        layerId: doc.activeLayerId ?? '', hasSelection: true,
        rx: b.x0, ry: b.y0, rw: b.x1 - b.x0, rh: b.y1 - b.y0,
      },
    })
  },
  colorRangeSelect: (color, tol) => {
    const doc = activeDoc(get())
    if (!doc) return
    const active = getLayer(doc, doc.activeLayerId)
    const src = active && active.kind === 'pixel' ? active.canvas : null
    if (!src) return
    const data = ctx2d(src).getImageData(0, 0, doc.width, doc.height)
    const m = colorRangeMask(data.data, doc.width, doc.height, color, tol)
    get().setSelection(makeSelection(m, doc.width, doc.height))
    get().commit('色彩范围')
  },
  saveSelection: (name) => {
    const doc = activeDoc(get())
    if (!doc?.selection) {
      notify('warn', '没有可存储的选区')
      return
    }
    const n = name || `Alpha ${doc.savedSelections.length + 1}`
    // 写时复制：以新数组替换（历史 meta 引用安全）
    doc.savedSelections = [...doc.savedSelections, { name: n, mask: doc.selection.mask.slice() }]
    doc.version++
    get().commit('存储选区')
    notify('success', `选区已存储为 ${n}`)
  },
  loadSelection: (name, op = 'replace') => {
    const doc = activeDoc(get())
    if (!doc) return
    const saved = doc.savedSelections.find(s => s.name === name)
    if (!saved) return
    const combined = combineMasks(doc.selection ? doc.selection.mask : null, saved.mask.slice(), op, doc.width, doc.height)
    get().setSelection(makeSelection(combined, doc.width, doc.height))
    get().commit('载入选区')
  },
  moveSelectionBy: (dx, dy) => {
    const doc = activeDoc(get())
    if (!doc?.selection) return
    const sel = doc.selection
    const moved = sel.contours.map(c => ({ pts: c.pts.map(p => ({ x: p.x + dx, y: p.y + dy })) }))
    const mask = rasterizeContours(moved, doc.width, doc.height)
    const sel2 = makeSelection(mask, doc.width, doc.height)
    get().setSelection(sel2)
  },

  // ============ 剪贴板 ============
  copySelection: (cut) => {
    const doc = activeDoc(get())
    if (!doc) return
    const l = getLayer(doc, doc.activeLayerId)
    if (!l || l.kind !== 'pixel') return
    const region = doc.selection ?? { mask: allMask(doc.width, doc.height), bounds: { x0: 0, y0: 0, x1: doc.width, y1: doc.height } as BBox, contours: [], feather: 0 }
    const { canvas, x, y } = extractSelection(l.canvas, region)
    set({ clipboard: { canvas, x, y } })
    if (cut) {
      if (doc.selection) clearByMaskExport(l.canvas, doc.selection.mask)
      else {
        const ctx = ctx2d(l.canvas)
        ctx.clearRect(0, 0, l.canvas.width, l.canvas.height)
      }
      l.version++
      doc.version++
      get().commit('剪切')
    } else {
      get().commit('拷贝')
    }
  },
  pasteClipboard: () => {
    const clip = get().clipboard
    const doc = activeDoc(get())
    if (!doc) {
      notify('warn', '没有活动文档，无法粘贴')
      return
    }
    if (!clip) {
      notify('info', '内部剪贴板为空', '可使用 Shift+Ctrl+V 粘贴系统剪贴板图像')
      return
    }
    mutateDoc(get(), (d) => {
      const layer = makePixelLayer('粘贴图层', d.width, d.height)
      ctx2d(layer.canvas).drawImage(clip.canvas, clamp(clip.x, 0, d.width - clip.canvas.width), clamp(clip.y, 0, d.height - clip.canvas.height))
      d.layers.push(layer)
      d.activeLayerId = layer.id
    })
    get().commit('粘贴')
  },
  pasteFromSystem: async () => {
    // 系统剪贴板图片（整改任务书 2.8）；权限被拒/无图片时给出可见提示
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.read) {
        notify('info', '当前环境不支持读取系统剪贴板', '请直接在画布上按 Ctrl+V 粘贴')
        return
      }
      const items = await navigator.clipboard.read()
      for (const item of items) {
        const type = item.types.find(t => t.startsWith('image/'))
        if (!type) continue
        const blob = await item.getType(type)
        const bmp = await createImageBitmap(blob)
        const st = get()
        if (st.docs.length === 0) {
          st.addDocFromImage('剪贴板图像', bmp)
        } else {
          st.placeImageIntoActive(bmp, '剪贴板图像')
        }
        notify('success', '已粘贴系统剪贴板图像')
        return
      }
      notify('info', '系统剪贴板中没有图像')
    } catch (err) {
      notify('error', '读取系统剪贴板失败', String(err))
    }
  },
  clearSelectionPixels: () => {
    const doc = activeDoc(get())
    if (!doc) return
    const l = getLayer(doc, doc.activeLayerId)
    if (!l || l.kind !== 'pixel') return
    if (doc.selection) clearByMaskExport(l.canvas, doc.selection.mask)
    else {
      const ctx = ctx2d(l.canvas)
      ctx.clearRect(0, 0, l.canvas.width, l.canvas.height)
    }
    l.version++
    doc.version++
    get().commit('清除')
  },

  // ============ 变换 ============
  beginTransform: (mode: XformMode = 'free', selectionMode = false) => {
    const doc = activeDoc(get())
    if (!doc || !doc.activeLayerId) return
    const l = getLayer(doc, doc.activeLayerId)
    if (!l || l.kind === 'adjustment') return
    const hasSel = !!doc.selection
    // 变换浮动位图必须对**所有**像素层创建（不只是有选区的）：
    // commitTransform 依赖 f 抠掉原位并从 f 重绘；无 f 时会"从自己画自己"，
    // 导致原图与变换结果叠加污染。
    const wantsFloat = !selectionMode && l.kind === 'pixel'
    if (wantsFloat && l.kind === 'pixel') {
      if (doc.selection) {
        const { canvas, x, y } = extractSelection(l.canvas, doc.selection)
        set({ transformFloat: { canvas, x, y, ox: x, oy: y, layerId: l.id } })
      } else {
        // 无选区：整层浮动。
        // ox/oy 语义统一为「图层画布坐标」（与 extractSelection 分支一致）：
        // 整层时原点就是 (0,0)，commitTransform 的 destination-out 才能正确清空。
        // x/y 是文档坐标（预览用）= 图层偏移。
        set({ transformFloat: { canvas: copyCanvas(l.canvas), x: l.x, y: l.y, ox: 0, oy: 0, layerId: l.id } })
      }
    }
    // pivot 取变换区域中心
    let rx = 0, ry = 0, rw = doc.width, rh = doc.height
    if (doc.selection) {
      rx = doc.selection.bounds.x0
      ry = doc.selection.bounds.y0
      rw = doc.selection.bounds.x1 - doc.selection.bounds.x0
      rh = doc.selection.bounds.y1 - doc.selection.bounds.y0
    } else if (l.kind === 'pixel') {
      rx = l.x; ry = l.y
      rw = l.canvas.width; rh = l.canvas.height
    } else if (l.kind === 'text' && l.cache) {
      rx = l.x; ry = l.y
      rw = l.cache.width; rh = l.cache.height
    }
    const px = rx + rw / 2, py = ry + rh / 2
    set({
      transform: {
        active: true, mode, selectionMode,
        sx: 1, sy: 1, rot: 0, tx: 0, ty: 0, skewX: 0, skewY: 0,
        corners: mode === 'distort' || mode === 'perspective'
          ? { nw: { x: 0, y: 0 }, ne: { x: 0, y: 0 }, se: { x: 0, y: 0 }, sw: { x: 0, y: 0 } }
          : null,
        pivotX: px, pivotY: py, layerId: doc.activeLayerId, hasSelection: hasSel,
        rx, ry, rw, rh,
      },
    })
  },
  setTransformFloat: (f) => set({ transformFloat: f }),
  updateTransform: (t) => {
    set(s => (s.transform ? { transform: { ...s.transform, ...t } } : {}))
  },
  commitTransform: () => {
    const st = get()
    const doc = activeDoc(st)
    const t = st.transform
    if (!doc || !t) return
    // 变换选区：仅重映射选区掩码
    if (t.selectionMode) {
      const sel = doc.selection
      if (sel) {
        const mask = transformMaskAffine(sel.mask, doc.width, doc.height, {
          sx: t.sx, sy: t.sy, rot: t.rot, skewX: t.skewX, skewY: t.skewY,
          tx: t.tx, ty: t.ty, pivotX: t.pivotX, pivotY: t.pivotY,
        })
        st.setSelection(makeSelection(mask, doc.width, doc.height))
      }
      set({ transform: null, transformFloat: null })
      st.commit('变换选区')
      return
    }
    let node = findLayerNode(doc, t.layerId)
    if (!node) {
      set({ transform: null, transformFloat: null })
      return
    }
    // 文字层变换：先栅格化为像素层
    if (node.layer.kind === 'text') {
      const l = node.layer
      const px = makePixelLayer(l.name, doc.width, doc.height)
      px.x = 0; px.y = 0
      compositeDoc({ ...doc, layers: [{ ...l, clipped: false }] } as Doc, px.canvas)
      const idx = node.parent.findIndex(x => x.id === l.id)
      node.parent[idx] = px
      t.layerId = px.id
      node = findLayerNode(doc, px.id)
      if (!node) return
    }
    const target = node.layer
    if (target.kind !== 'pixel') {
      set({ transform: null, transformFloat: null })
      return
    }
    const f = st.transformFloat
    const ctx = ctx2d(target.canvas)
    // 兜底：文字层被栅格化后没有 float（beginTransform 只对原像素层建 float），
    // 此时必须先把内容备份再清空，否则 "drawImage(target.canvas)" 会与自身叠加。
    const fallbackSrc: HTMLCanvasElement | null = f ? null : copyCanvas(target.canvas)
    if (f) {
      // 1) 原空间：抠掉原始位置像素
      ctx.save()
      ctx.globalCompositeOperation = 'destination-out'
      ctx.drawImage(f.canvas, f.ox, f.oy)
      ctx.restore()
    } else {
      // 无 float：整层清空，稍后从备份绘制
      ctx.clearRect(0, 0, target.canvas.width, target.canvas.height)
    }
    const srcBitmap: HTMLCanvasElement = f ? f.canvas : (fallbackSrc as HTMLCanvasElement)
    const srcOx = f ? f.ox : 0
    const srcOy = f ? f.oy : 0
    if ((t.mode === 'distort' || t.mode === 'perspective') && t.corners) {
      const out = createCanvas(doc.width, doc.height)
      if (f) {
        meshWarpRect(f.canvas, 0, 0, f.canvas.width, f.canvas.height, {
          nw: { x: t.rx + t.corners.nw.x, y: t.ry + t.corners.nw.y },
          ne: { x: t.rx + t.rw + t.corners.ne.x, y: t.ry + t.corners.ne.y },
          se: { x: t.rx + t.rw + t.corners.se.x, y: t.ry + t.rh + t.corners.se.y },
          sw: { x: t.rx + t.corners.sw.x, y: t.ry + t.rh + t.corners.sw.y },
        }, out, 0, 0)
      } else {
        meshWarpRect(srcBitmap, 0, 0, srcBitmap.width, srcBitmap.height, {
          nw: { x: t.rx + t.corners.nw.x + t.tx, y: t.ry + t.corners.nw.y + t.ty },
          ne: { x: t.rx + t.rw + t.corners.ne.x + t.tx, y: t.ry + t.corners.ne.y + t.ty },
          se: { x: t.rx + t.rw + t.corners.se.x + t.tx, y: t.ry + t.rh + t.corners.se.y + t.ty },
          sw: { x: t.rx + t.corners.sw.x + t.tx, y: t.ry + t.rh + t.corners.sw.y + t.ty },
        }, out, 0, 0)
      }
      ctx.drawImage(out, 0, 0)
    } else {
      // 仿射（free / skew）
      ctx.save()
      ctx.translate(t.pivotX + t.tx, t.pivotY + t.ty)
      ctx.rotate(t.rot)
      if (t.mode === 'skew') ctx.transform(1, t.skewY, t.skewX, 1, 0, 0)
      ctx.scale(t.sx, t.sy)
      ctx.translate(-t.pivotX, -t.pivotY)
      ctx.drawImage(srcBitmap, srcOx, srcOy)
      ctx.restore()
    }
    target.version++
    set({ transform: null, transformFloat: null })
    st.commit(t.mode === 'free' ? '自由变换' : t.mode === 'skew' ? '斜切' : t.mode === 'distort' ? '扭曲' : '透视')
  },
  cancelTransform: () => set({ transform: null, transformFloat: null }),

  // ============ 裁剪 ============
  setCrop: (c) => set({ crop: c }),
  applyCrop: () => {
    const st = get()
    const doc = activeDoc(st)
    const crop = st.crop
    if (!doc || !crop) return
    const x0 = Math.max(0, Math.round(Math.min(crop.x0, crop.x1)))
    const y0 = Math.max(0, Math.round(Math.min(crop.y0, crop.y1)))
    const x1 = Math.min(doc.width, Math.round(Math.max(crop.x0, crop.x1)))
    const y1 = Math.min(doc.height, Math.round(Math.max(crop.y0, crop.y1)))
    const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0)
    mutateDoc(st, (d) => {
      mapLayersDeep(d.layers, layer => {
        if (layer.kind === 'pixel') {
          const c = createCanvas(w, h)
          ctx2d(c).drawImage(layer.canvas, -x0, -y0)
          layer.canvas = c
          layer.version++
          if (layer.mask) {
            const mc = createCanvas(w, h)
            ctx2d(mc).drawImage(layer.mask, -x0, -y0)
            layer.mask = mc
          }
        }
        if (layer.kind === 'text') {
          layer.x -= x0
          layer.y -= y0
        }
      })
      d.width = w
      d.height = h
      // 画幅变化后旧选区坐标失效：必须同时清 lastSelection，
      // 否则「重新选择」会恢复越界选区；savedSelections 也按新尺寸丢弃
      d.selection = null
      d.lastSelection = null
      d.savedSelections = []
    })
    set({ crop: null })
    get().commit('裁剪')
  },

  // 图像▸裁切：按四边颜色/透明度裁掉空白边缘（tolerance 容差）
  trimImage: (tolerance: number) => {
    const st = get()
    const doc = activeDoc(st)
    if (!doc) return
    const flat = compositeFlatten(doc, null)
    const img = ctx2d(flat).getImageData(0, 0, doc.width, doc.height)
    const w = doc.width, h = doc.height
    const bg = [img.data[0], img.data[1], img.data[2], img.data[3]]
    const near = (i: number): boolean => {
      const dr = img.data[i] - bg[0], dg = img.data[i + 1] - bg[1], db = img.data[i + 2] - bg[2], da = img.data[i + 3] - bg[3]
      return dr * dr + dg * dg + db * db + da * da <= tolerance * tolerance * 3
    }
    let top = 0, bottom = h - 1, left = 0, right = w - 1
    const rowAll = (y: number): boolean => { for (let x = 0; x < w; x++) if (!near((y * w + x) * 4)) return false; return true }
    const colAll = (x: number): boolean => { for (let y = 0; y < h; y++) if (!near((y * w + x) * 4)) return false; return true }
    while (top < bottom && rowAll(top)) top++
    while (bottom > top && rowAll(bottom)) bottom--
    while (left < right && colAll(left)) left++
    while (right > left && colAll(right)) right--
    // 整幅图像都是边缘色（无可保留内容）→ 不裁切，避免裁成 1×1
    if (top >= bottom || left >= right) {
      st.setStatusHint('裁切：无需裁切（图像为单一颜色）')
      return
    }
    if (top === 0 && left === 0 && right === w - 1 && bottom === h - 1) {
      st.setStatusHint('裁切：无需裁切（没有可裁掉的边缘）')
      return
    }
    st.setCrop({ x0: left, y0: top, x1: right + 1, y1: bottom + 1 })
    // applyCrop 内部已 commit('裁剪')，此处不可再 commit，否则历史面板出现两条重复条目
    st.applyCrop()
  },

  // ============ 文字 ============
  beginTextEdit: (x, y) => {
    const doc = activeDoc(get())
    if (!doc) return
    const b = get().brush
    const layer: Layer = makeTextLayer('文字图层', x, y, b, b.textColor || get().foreground)
    mutateDoc(get(), (d) => {
      d.layers.push(layer)
      d.activeLayerId = layer.id
    })
    set({ textEditing: { layerId: layer.id } })
    get().markDirty()
  },
  updateTextEdit: (layerId, patch) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, layerId)
      if (l && l.kind === 'text') {
        Object.assign(l, patch)
        l.version++
      }
    })
  },
  commitTextEdit: () => {
    const doc = activeDoc(get())
    const te = get().textEditing
    if (!doc || !te) return
    const l = getLayer(doc, te.layerId)
    if (l && l.kind === 'text') {
      if (!l.text.trim()) {
        mutateDoc(get(), (d) => {
          d.layers = d.layers.filter(x => x.id !== te.layerId)
          d.activeLayerId = d.layers[d.layers.length - 1]?.id ?? null
        })
      } else {
        l.name = l.text.split('\n')[0].slice(0, 20) || '文字图层'
        l.version++
      }
    }
    set({ textEditing: null })
    get().commit('文字')
  },
  cancelTextEdit: () => {
    const doc = activeDoc(get())
    const te = get().textEditing
    if (!doc || !te) return
    const l = getLayer(doc, te.layerId)
    if (l && l.kind === 'text' && !l.text.trim()) {
      mutateDoc(get(), (d) => {
        d.layers = d.layers.filter(x => x.id !== te.layerId)
        d.activeLayerId = d.layers[d.layers.length - 1]?.id ?? null
      })
    }
    set({ textEditing: null })
    get().markDirty()
  },
  convertTextMode: () => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, doc.activeLayerId)
      if (l && l.kind === 'text') {
        l.paragraph = !l.paragraph
        l.version++
      }
    })
    get().commit('点文本/段落文本转换')
  },
  setWarpText: (warp) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, doc.activeLayerId)
      if (l && l.kind === 'text') {
        l.warp = warp
        l.version++
      }
    })
    get().commit(warp ? '文字变形' : '取消文字变形')
  },

  // ============ 图像 ============
  imageSize: (w, h) => {
    mutateDoc(get(), (doc) => {
      const sx = w / doc.width, sy = h / doc.height
      mapLayersDeep(doc.layers, layer => {
        if (layer.kind === 'pixel') {
          const c = createCanvas(w, h)
          const ctx = ctx2d(c)
          ctx.imageSmoothingQuality = 'high'
          ctx.drawImage(layer.canvas, layer.x * sx, layer.y * sy, layer.canvas.width * sx, layer.canvas.height * sy)
          layer.canvas = c
          layer.version++
        }
        if (layer.kind === 'text') {
          layer.x = layer.x * sx
          layer.y = layer.y * sy
          layer.fontSize = Math.max(1, layer.fontSize * ((sx + sy) / 2))
          layer.version++
        }
      })
      if (doc.selection) {
        const m = emptyMask(w, h)
        const old = doc.selection
        const scaleCv = createCanvas(w, h)
        const sctx = ctx2d(scaleCv)
        const oldCv = createCanvas(doc.width, doc.height)
        const octx = ctx2d(oldCv)
        const oi = octx.createImageData(doc.width, doc.height)
        oi.data.set(old.mask)
        octx.putImageData(oi, 0, 0)
        sctx.drawImage(oldCv, 0, 0, w, h)
        const ni = sctx.getImageData(0, 0, w, h)
        for (let i = 0; i < w * h; i++) m[i] = ni.data[i * 4 + 3]
        doc.selection = makeSelection(m, w, h, old.feather)
      }
      doc.width = w
      doc.height = h
    })
    const st = get()
    if (st.activeDocId) emitViewCommand('fit') // 由 CanvasStage 用真实画布区域尺寸适配，避免硬编码侧栏宽度
    get().commit('图像大小')
  },
  canvasSize: (w, h, anchor) => {
    mutateDoc(get(), (doc) => {
      // 用查表代替 if 链：锚点决定内容在新画布中的位移比例（0=贴左/上，1=贴右/下，0.5=居中）
      const ANCHOR: Record<string, [number, number]> = {
        nw: [0, 0], n: [0.5, 0], ne: [1, 0],
        w: [0, 0.5], center: [0.5, 0.5], e: [1, 0.5],
        sw: [0, 1], s: [0.5, 1], se: [1, 1],
      }
      const [fx, fy] = ANCHOR[anchor] ?? [0.5, 0.5]
      const dx = Math.round((w - doc.width) * fx)
      const dy = Math.round((h - doc.height) * fy)
      mapLayersDeep(doc.layers, layer => {
        if (layer.kind === 'pixel') {
          const c = createCanvas(w, h)
          ctx2d(c).drawImage(layer.canvas, dx, dy)
          layer.canvas = c
          layer.version++
        }
        if (layer.kind === 'text') {
          layer.x += dx
          layer.y += dy
          layer.version++
        }
      })
      doc.width = w
      doc.height = h
      // 画幅变化：清 selection 与 lastSelection（旧坐标失效，否则重新选择越界）
      doc.selection = null
      doc.lastSelection = null
    })
    get().commit('画布大小')
  },
  rotateImage: (kind) => {
    mutateDoc(get(), (doc) => {
      const swap = kind === 'cw90' || kind === 'ccw90'
      const w = swap ? doc.height : doc.width
      const h = swap ? doc.width : doc.height
      mapLayersDeep(doc.layers, layer => {
        if (layer.kind === 'pixel') {
          const c = createCanvas(w, h)
          const ctx = ctx2d(c)
          ctx.save()
          ctx.translate(w / 2, h / 2)
          if (kind === 'cw90') ctx.rotate(Math.PI / 2)
          else if (kind === 'ccw90') ctx.rotate(-Math.PI / 2)
          else if (kind === '180') ctx.rotate(Math.PI)
          else if (kind === 'flipH') ctx.scale(-1, 1)
          else ctx.scale(1, -1)
          ctx.drawImage(layer.canvas, -doc.width / 2, -doc.height / 2)
          ctx.restore()
          layer.canvas = c
          layer.version++
        }
        if (layer.kind === 'text') {
          // 文字层坐标是「左上角」，翻转/旋转必须按内容宽高补偿，
          // 否则文字会偏移自身宽/高（此前只做了 x -> W-x 的镜像，漏掉尺寸项）。
          const bmp = textBitmap(layer)
          const tw = bmp.width, th = bmp.height
          let nx = layer.x, ny = layer.y
          if (kind === 'flipH') { nx = doc.width - layer.x - tw; ny = layer.y }
          else if (kind === 'flipV') { nx = layer.x; ny = doc.height - layer.y - th }
          else if (kind === 'cw90') { nx = doc.height - layer.y - th; ny = layer.x }
          else if (kind === 'ccw90') { nx = layer.y; ny = doc.width - layer.x - tw }
          else if (kind === '180') { nx = doc.width - layer.x - tw; ny = doc.height - layer.y - th }
          layer.x = nx
          layer.y = ny
          layer.version++
        }
      })
      // 旋转/翻转会改变坐标系：清 selection 与 lastSelection（旧轮廓已失效）
      doc.selection = null
      doc.lastSelection = null
      doc.width = w
      doc.height = h
    })
    const st = get()
    if (st.activeDocId) emitViewCommand('fit') // 由 CanvasStage 用真实画布区域尺寸适配，避免硬编码侧栏宽度
    get().commit('旋转图像')
  },
  cropToSelection: () => {
    const doc = activeDoc(get())
    if (!doc?.selection) return
    get().setCrop({ x0: doc.selection.bounds.x0, y0: doc.selection.bounds.y0, x1: doc.selection.bounds.x1, y1: doc.selection.bounds.y1 })
    get().applyCrop()
  },

  // ============ 杂项 ============
  /**
   * 仅刷新画布重绘，**不**把文档标记为「未保存」。
   * 用于纯视觉刷新：拖拽预览、临时轮廓、标尺测量等。
   * 曾用 markDirty 代替，导致拖动多边形套索顶点就弹出「未保存」确认。
   */
  repaint: () => {
    mutateDoc(get(), () => {}, { keepDirty: true })
  },
  /** 标记文档有未保存修改（真实内容变更用） */
  markDirty: () => {
    const doc = activeDoc(get())
    if (!doc) return
    doc.dirty = true
    set(s => ({ docs: s.docs.map(d => (d.id === doc.id ? { ...doc } : d)) }))
  },
  bumpLayerVersion: (id) => {
    mutateDoc(get(), (doc) => {
      const l = getLayer(doc, id)
      if (l) l.version++
    }, { keepDirty: true })
  },
  setCloneSource: (p) => set({ cloneSource: p }),
  saveProject: () => {
    // 兼容旧调用点（同步语义）；需要等待落盘的调用方用 saveProjectAsync
    void get().saveProjectAsync()
  },
  /**
   * 保存工程并等待真正落盘。
   * 桌面版「保存并关闭」必须先 await 本函数再回复主进程，否则窗口会在写盘完成前被销毁 → 丢文件。
   * @returns true 已保存；false 用户取消或保存失败
   */
  saveProjectAsync: async (opts?: { forceDialog?: boolean }) => {
    const doc = activeDoc(get())
    if (!doc) {
      notify('warn', '没有可保存的文档')
      return false
    }
    const serialized = serializeDoc(doc)
    const filename = `${doc.name}.psed.json`
    const markSaved = (): void => {
      doc.dirty = false
      set(s => ({ docs: s.docs.map(d => (d.id === doc.id ? { ...doc } : d)) }))
    }
    // 桌面版走原生保存框（整改任务书 7.1）
    const desktop = typeof window !== 'undefined' ? window.psDesktop : undefined
    if (desktop?.exportFile) {
      try {
        const r = await desktop.exportFile(JSON.stringify(serialized), filename, 'application/json')
        if (r.ok) {
          markSaved()
          addRecentFile({ name: doc.name, kind: 'project', at: Date.now() })
          notify('success', '工程已保存')
          return true
        }
        if (r.error !== 'cancel') notify('error', '保存失败', r.error)
        return false
      } catch (err) {
        notify('error', '保存失败', String(err))
        return false
      }
    }
    const blob = new Blob([JSON.stringify(serialized)], { type: 'application/json' })
    downloadBlob(blob, filename)
    markSaved()
    addRecentFile({ name: doc.name, kind: 'project', at: Date.now() })
    notify('success', '工程已保存', opts?.forceDialog ? filename : undefined)
    return true
  },
  loadProject: async (json) => {
    // 可读错误（整改任务书 2.1）：不静默吞错，由调用方 toast 呈现
    let parsed: SerializedDocLike
    try {
      parsed = JSON.parse(json) as SerializedDocLike
    } catch {
      throw new Error('无法解析文件：不是有效的 JSON')
    }
    if (!parsed || parsed.app !== 'PS-Editor') throw new Error('不是有效的 PS-Editor 工程文件')
    // 版本迁移：formatVersion 缺省视为 1；读取前可在此逐版本升级
    const formatVersion = parsed.formatVersion ?? 1
    if (formatVersion > 2) throw new Error(`工程文件版本过新（v${formatVersion}），请升级应用`)
    if (!Array.isArray(parsed.layers)) throw new Error('文件已损坏：缺少 layers 字段')
    if (typeof parsed.width !== 'number' || typeof parsed.height !== 'number') throw new Error('文件已损坏：缺少画布尺寸')
    const doc = makeDoc(parsed.name, parsed.width, parsed.height, null, get().docCounter)
    doc.docCounter = get().docCounter
    doc.layers = []
    for (const sl of parsed.layers) {
      const layer = await loadLayerLike(sl, parsed.width, parsed.height)
      if (layer) doc.layers.push(layer)
    }
    doc.activeLayerId = doc.layers[doc.layers.length - 1]?.id ?? null
    for (const s of parsed.savedSelections ?? []) {
      const img = await loadImage(s.maskDataUrl)
      if (img) {
        const c = createCanvas(parsed.width, parsed.height)
        ctx2d(c).drawImage(img, 0, 0)
        const data = ctx2d(c).getImageData(0, 0, parsed.width, parsed.height).data
        const mask = emptyMask(parsed.width, parsed.height)
        for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3]
        doc.savedSelections = [...doc.savedSelections, { name: s.name, mask }]
      }
    }
    for (const g of parsed.guides ?? []) {
      doc.guides = [...doc.guides, { id: uid(), orientation: g.orientation, pos: g.pos }]
    }
    for (const p of parsed.paths ?? []) {
      doc.paths = [...doc.paths, { id: uid(), name: p.name, contours: p.contours.map(ct => ({ pts: ct.pts.map(pt => ({ ...pt })), closed: ct.closed })) }]
    }
    doc.dirty = false
    const entry = makeFullEntry(doc, '打开工程')
    doc.history = [entry]
    doc.historyBytes = entry.bytes
    doc.historyIndex = 0
    set(s => ({
      docs: [...s.docs, doc],
      activeDocId: doc.id,
      views: { ...s.views, [doc.id]: { zoom: 1, panX: 0, panY: 0, needsFit: true } },
      docCounter: s.docCounter + 1,
    }))
  },
  exportAs: (format, quality, opts) => {
    const doc = activeDoc(get())
    if (!doc) {
      notify('warn', '没有可导出的文档')
      return
    }
    // 导出参数（P1.10）：缩放 / 垫底色 / 选区导出 / 文件名；silent+onBlob 用于体积预估
    const scalePct = opts?.scalePct ?? 100
    let canvas = compositeFlatten(doc, format === 'png' ? null : (opts?.background ?? '#ffffff'))
    const bounds = opts?.selectionBounds
    if (bounds) {
      const b = bounds
      const w = Math.max(1, Math.min(doc.width, Math.round(b.x1)) - Math.max(0, Math.round(b.x0)))
      const h = Math.max(1, Math.min(doc.height, Math.round(b.y1)) - Math.max(0, Math.round(b.y0)))
      const cut = createCanvas(w, h)
      ctx2d(cut).drawImage(canvas, -Math.max(0, Math.round(b.x0)), -Math.max(0, Math.round(b.y0)))
      canvas = cut
    }
    if (scalePct !== 100) {
      const scaled = createCanvas(Math.max(1, Math.round(canvas.width * scalePct / 100)), Math.max(1, Math.round(canvas.height * scalePct / 100)))
      const sctx = ctx2d(scaled)
      sctx.imageSmoothingQuality = 'high'
      sctx.drawImage(canvas, 0, 0, scaled.width, scaled.height)
      canvas = scaled
    }
    canvas.toBlob((blob) => {
      if (!blob) {
        notify('error', '导出失败：编码器返回空')
        return
      }
      if (opts?.onBlob) {
        opts.onBlob(blob)
        return
      }
      // 桌面版走原生保存框（整改任务书 7.1）
      const desktop = typeof window !== 'undefined' ? window.psDesktop : undefined
      const ext = format === 'jpeg' ? 'jpg' : format
      const filename = `${opts?.filename || doc.name}.${ext}`
      if (desktop?.exportFile) {
        void blob.arrayBuffer().then(buf => {
          let binary = ''
          const bytes = new Uint8Array(buf)
          for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
          const b64 = btoa(binary)
          void desktop.exportFile!(b64, filename, `image/${format}`).then((r) => {
            if (r.ok) {
              // 导出图片不改变工程脏状态，无需修改 doc.dirty
              notify('success', '导出完成', filename)
            } else if (r.error !== 'cancel') {
              notify('error', '导出失败', r.error)
            }
          })
        })
        return
      }
      downloadBlob(blob, filename)
      addRecentFile({ name: filename, kind: 'image', at: Date.now() })
      if (!opts?.silent) notify('success', '导出完成', filename)
    }, `image/${format}`, quality / 100)
  },
  fill: (color) => {
    const doc = activeDoc(get())
    if (!doc) return
    const l = getLayer(doc, doc.activeLayerId)
    if (!l || l.kind !== 'pixel') return
    const ctx = ctx2d(l.canvas)
    if (doc.selection) {
      const img = ctx.getImageData(0, 0, doc.width, doc.height)
      const [r, g, b] = parseHex(color)
      for (let i = 0; i < doc.width * doc.height; i++) {
        if (doc.selection.mask[i] > 8) {
          img.data[i * 4] = r
          img.data[i * 4 + 1] = g
          img.data[i * 4 + 2] = b
          img.data[i * 4 + 3] = 255
        }
      }
      ctx.putImageData(img, 0, 0)
    } else {
      ctx.clearRect(0, 0, doc.width, doc.height)
      ctx.fillStyle = color
      ctx.fillRect(0, 0, doc.width, doc.height)
    }
    l.version++
    get().commit('填充')
  },
  strokeSelection: (color, width) => {
    const doc = activeDoc(get())
    if (!doc?.selection) return
    const l = getLayer(doc, doc.activeLayerId)
    if (!l || l.kind !== 'pixel') return
    const ctx = ctx2d(l.canvas)
    ctx.save()
    ctx.strokeStyle = color
    ctx.lineWidth = width
    for (const ct of doc.selection.contours) {
      if (ct.pts.length < 2) continue
      ctx.beginPath()
      ctx.moveTo(ct.pts[0].x, ct.pts[0].y)
      for (let i = 1; i < ct.pts.length; i++) ctx.lineTo(ct.pts[i].x, ct.pts[i].y)
      ctx.closePath()
      ctx.stroke()
    }
    ctx.restore()
    l.version++
    get().commit('描边')
  },
  runCommand: (id, arg) => {
    const st = get()
    // 带内联参数的命令 id（桌面菜单转发 'free-transform:skew' / 'toggle-panel:layers' 形式）
    if (!arg && id.includes(':')) {
      const sep = id.indexOf(':')
      const base = id.slice(0, sep)
      const inline = id.slice(sep + 1)
      if (base === 'free-transform') {
        st.runCommand('free-transform', inline)
        return
      }
      if (base === 'toggle-panel') {
        st.togglePanel(inline as keyof EditorStore['panels'])
        return
      }
      if (base === 'adj-direct' || base === 'adj-layer') {
        st.runCommand(base, { kind: inline })
        return
      }
    }
    const doc = activeDoc(st)
    switch (id) {
      case 'new-doc': st.openDialog('new-doc'); break
      case 'open': st.openDialog('open-file'); break
      case 'place': st.openDialog('place-file'); break
      case 'save': st.saveProject(); break
      // 「存储为」必须强制走保存对话框，否则与「存储」行为完全相同（无另存为语义）
      case 'save-as': void st.saveProjectAsync({ forceDialog: true }); break
      case 'export-png': st.exportAs('png', 100); break
      case 'export': st.openDialog('export'); break
      case 'close-doc': if (doc) st.closeDoc(doc.id); break
      case 'close-all': st.closeAllDocs(); break
      case 'undo': st.undo(); break
      case 'redo': st.redo(); break
      case 'cut': st.copySelection(true); break
      case 'copy': st.copySelection(false); break
      case 'paste': st.pasteClipboard(); break
      case 'paste-system': void st.pasteFromSystem(); break
      case 'clear': st.clearSelectionPixels(); break
      case 'fill': st.openDialog('fill'); break
      case 'stroke': st.openDialog('stroke'); break
      case 'free-transform': st.beginTransform(typeof arg === 'string' ? arg as XformMode : undefined); break
      case 'transform-selection': st.transformSelection(); break
      case 'trim': st.trimImage(typeof arg === 'number' ? arg : 8); break
      case 'border-selection': st.openDialog('border-sel'); break
      case 'smooth-selection': st.openDialog('smooth-sel'); break
      case 'grow-selection': st.growOrSimilarSelection(48, false); break
      case 'similar-selection': st.growOrSimilarSelection(48, true); break
      case 'group-layers': st.addLayerGroup(); break
      case 'ungroup': st.ungroupActive(); break
      case 'toggle-clip': st.toggleClip(); break
      case 'toggle-lock': st.toggleLock(); break
      case 'toggle-grid': st.toggleGrid(); break
      case 'toggle-snap': st.toggleSnap(); break
      // ---- 视图命令 ----
      // 这些 id 出现在 Web 菜单与桌面原生菜单里，此前在 runCommand 中没有任何 case，
      // 导致菜单点击静默无反应（只有键盘快捷键因 Editor.tsx 特判才生效）。
      case 'zoom-in': emitViewCommand('in'); break
      case 'zoom-out': emitViewCommand('out'); break
      case 'fit-screen': emitViewCommand('fit'); break
      case 'zoom-100': emitViewCommand('100'); break
      case 'toggle-rulers': st.toggleRulers(); break
      case 'toggle-guides': st.toggleGuides(); break
      case 'reset-workspace': st.resetWorkspace(); break
      case 'toggle-panel': {
        // 桌面菜单用 'toggle-panel:<id>' 内联参数形式
        const panelId = typeof arg === 'string' ? arg : null
        if (panelId) st.togglePanel(panelId as keyof EditorStore['panels'])
        break
      }
      case 'warp-text': st.openDialog('warp-text'); break
      case 'camera-raw': st.openDialog('camera-raw'); break
      case 'gradient-map-cfg': st.openDialog('gradient-map-cfg'); break
      case 'define-pattern': st.definePattern(); break
      case 'define-brush': st.defineBrush(); break
      case 'point-paragraph': st.convertTextMode(); break
      case 'stroke-path': st.strokePath(); break
      case 'fill-path': st.fillPath(); break
      case 'path-to-selection': st.pathToSelection(); break
      case 'filter-none': break
      case 'rotate-cw': st.rotateImage('cw90'); break
      case 'rotate-ccw': st.rotateImage('ccw90'); break
      case 'rotate-180': st.rotateImage('180'); break
      case 'flip-h': st.rotateImage('flipH'); break
      case 'flip-v': st.rotateImage('flipV'); break
      case 'image-size': st.openDialog('image-size'); break
      case 'canvas-size': st.openDialog('canvas-size'); break
      case 'duplicate-doc': st.duplicateActiveDoc(); break
      case 'crop-to-selection': st.cropToSelection(); break
      case 'add-layer': st.addLayer(); break
      case 'add-layer-copy': st.addLayerFromCopy(); break
      case 'add-background': st.addBackgroundLayer(); break
      case 'duplicate-layer': st.duplicateLayer(); break
      case 'delete-layer': st.deleteLayer(); break
      case 'delete-hidden-layers': st.deleteHiddenLayers(); break
      case 'order-top': st.moveLayerOrder('top'); break
      case 'order-up': st.moveLayerOrder('up'); break
      case 'order-down': st.moveLayerOrder('down'); break
      case 'order-bottom': st.moveLayerOrder('bottom'); break
      case 'merge-down': st.mergeDown(); break
      case 'merge-visible': st.mergeVisible(); break
      case 'flatten': st.flatten(); break
      case 'rasterize': st.rasterizeLayer(); break
      case 'rasterize-text': st.rasterizeLayer(); break
      case 'mask-reveal': st.addMask(false); break
      case 'mask-hide': st.addMask(true); break
      case 'mask-delete': st.deleteMask(); break
      case 'mask-apply': st.applyMask(); break
      case 'adj-layer': {
        const kind = (arg as { kind: AdjustmentKind }).kind
        st.openDialog(`adj-${kind}` as DialogId, { mode: 'layer' })
        break
      }
      case 'adj-direct': {
        const kind = (arg as { kind: AdjustmentKind }).kind
        st.openDialog(`adj-${kind}` as DialogId, { mode: 'direct' })
        break
      }
      case 'select-all': st.selectAll(); break
      case 'deselect': st.deselect(); break
      case 'reselect': st.reselect(); break
      case 'invert-selection': st.invertSelection(); break
      case 'feather': st.openDialog('feather'); break
      case 'color-range': st.openDialog('color-range'); break
      case 'expand-selection': st.openDialog('expand-sel'); break
      case 'contract-selection': st.openDialog('contract-sel'); break
      case 'save-selection': st.saveSelection(); break
      case 'load-selection': {
        const name = arg as string
        st.loadSelection(name)
        break
      }
      case 'about': st.openDialog('about'); break
      case 'shortcuts': st.openDialog('shortcuts'); break
      case 'layer-style': st.openDialog('layer-style'); break
      case 'liquify': st.openDialog('liquify'); break
      case 'step-backward': st.jumpHistory((st.docs.find(d => d.id === st.activeDocId)?.historyIndex ?? 0) - 1); break
      case 'step-forward': st.jumpHistory((st.docs.find(d => d.id === st.activeDocId)?.historyIndex ?? 0) + 1); break
      case 'clear-guides': st.clearGuides(); break
      case 'quick-mask': st.toggleQuickMask(); break
      case 'auto-tone':
      case 'auto-contrast':
      case 'auto-color': {
        const doc = st.docs.find(d => d.id === st.activeDocId)
        // 组内递归：曾用 doc.layers.find 只查顶层，图层组内的像素层无法自动校正
        const l = doc ? getActiveLayer(doc) : null
        if (!doc || !l || l.kind !== 'pixel') { st.setStatusHint('自动校正需要选中像素图层'); break }
        const region = doc.selection?.bounds ?? { x0: 0, y0: 0, x1: doc.width, y1: doc.height }
        const x0 = Math.max(0, Math.floor(region.x0)), y0 = Math.max(0, Math.floor(region.y0))
        const x1 = Math.min(doc.width, Math.ceil(region.x1)), y1 = Math.min(doc.height, Math.ceil(region.y1))
        const w = x1 - x0, h = y1 - y0
        if (w <= 0 || h <= 0) break
        const ctx = l.canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) break
        const img = ctx.getImageData(x0, y0, w, h)
        if (id === 'auto-tone') {
          const p = autoLevelsParams(img.data)
          applyAdjustment('levels', img.data, { inBlack: p.inBlack, gamma: 1, inWhite: p.inWhite, outBlack: 0, outWhite: 255 })
        } else if (id === 'auto-contrast') {
          const p = autoContrastParams(img.data)
          applyAdjustment('levels', img.data, { inBlack: p.inBlack, gamma: 1, inWhite: p.inWhite, outBlack: 0, outWhite: 255 })
        } else {
          const p = autoColorParams(img.data)
          applyAdjustment('color-balance', img.data, p)
        }
        ctx.putImageData(img, x0, y0)
        l.version++
        st.commit(id === 'auto-tone' ? '自动色调' : id === 'auto-contrast' ? '自动对比度' : '自动颜色')
        break
      }
      case 'desaturate': {
        const doc = st.docs.find(d => d.id === st.activeDocId)
        // 组内递归：曾用 doc.layers.find 只查顶层，图层组内的像素层无法去色
        const l = doc ? getActiveLayer(doc) : null
        if (!doc || !l || l.kind !== 'pixel') { st.setStatusHint('需要选中像素图层'); break }
        const ctx = l.canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) break
        const img = ctx.getImageData(0, 0, doc.width, doc.height)
        autoDesaturate(img.data)
        ctx.putImageData(img, 0, 0)
        l.version++
        st.commit('去色')
        break
      }
      default: {
        if (id.startsWith('filter-')) st.openDialog(id as DialogId)
        break
      }
    }
    // 动作记录：记录模式下登记已执行的命令（内部命令 __noop 除外）
    if (id !== '__noop' && get().recording) {
      set(s => ({ actions: [...s.actions, { id: uid(), label: id, command: id, arg }] }))
    }
  },
  }
}))

// ---------- 序列化辅助 ----------
interface SerializedDocLike {
  app: string
  formatVersion?: number
  name: string
  width: number
  height: number
  layers: Array<{
    kind: 'pixel' | 'text' | 'adjustment' | 'group'
    name: string
    visible: boolean
    opacity: number
    blendMode: import('./types').BlendMode
    locked?: boolean
    clipped?: boolean
    labelColor?: import('./types').LayerLabelColor
    x?: number
    y?: number
    dataUrl?: string
    maskDataUrl?: string | null
    maskEnabled?: boolean
    smartFilters?: Array<{ id: string; op: string; label: string; params: Record<string, number>; enabled: boolean }>
    text?: string
    fontSize?: number
    fontFamily?: string
    bold?: boolean
    italic?: boolean
    align?: 'left' | 'center' | 'right'
    color?: string
    paragraph?: boolean
    boxW?: number
    warp?: import('./types').TextWarp | null
    letterSpacing?: number
    lineHeight?: number
    baselineShift?: number
    adjustment?: import('./types').AdjustmentKind
    params?: Record<string, number>
    children?: Array<unknown> // group 子层（递归 loadLayerLike 解析）
    expanded?: boolean
  }>
  activeLayerId?: string | null
  savedSelections?: Array<{ name: string; maskDataUrl: string }>
  guides?: Array<{ orientation: 'h' | 'v'; pos: number }>
  paths?: Array<{ name: string; contours: Array<{ pts: Array<{ x: number; y: number }>; closed: boolean }> }>
}

function serializeLayer(l: Layer): SerializedDocLike['layers'][number] {
  const base = { name: l.name, visible: l.visible, opacity: l.opacity, blendMode: l.blendMode, locked: l.locked, clipped: l.clipped, labelColor: l.labelColor ?? null }
  if (l.kind === 'pixel') {
    return { ...base, kind: 'pixel' as const, x: l.x, y: l.y, dataUrl: l.canvas.toDataURL('image/png'), maskDataUrl: l.mask ? l.mask.toDataURL('image/png') : null, maskEnabled: l.maskEnabled, smartFilters: l.smartFilters }
  }
  if (l.kind === 'text') {
    return { ...base, kind: 'text' as const, x: l.x, y: l.y, text: l.text, fontSize: l.fontSize, fontFamily: l.fontFamily, bold: l.bold, italic: l.italic, align: l.align, color: l.color, paragraph: l.paragraph, boxW: l.boxW, warp: l.warp, letterSpacing: l.letterSpacing, lineHeight: l.lineHeight, baselineShift: l.baselineShift }
  }
  if (l.kind === 'group') {
    return { ...base, kind: 'group' as const, children: l.children.map(serializeLayer), expanded: l.expanded }
  }
  return { ...base, kind: 'adjustment' as const, adjustment: l.adjustment, params: l.params }
}

/** 导出 serializeDoc 供持久化模块（IndexedDB 自动快照）使用 */
export function serializeDoc(doc: Doc): SerializedDocLike {
  return {
    app: 'PS-Editor',
    formatVersion: 2,
    name: doc.name,
    width: doc.width,
    height: doc.height,
    activeLayerId: doc.activeLayerId,
    layers: doc.layers.map(serializeLayer),
    savedSelections: doc.savedSelections.map(s => ({
      name: s.name,
      maskDataUrl: maskToDataUrl(s.mask, doc.width, doc.height),
    })),
    guides: doc.guides.map(g => ({ orientation: g.orientation, pos: g.pos })),
    paths: doc.paths.map(p => ({ name: p.name, contours: p.contours.map(ct => ({ pts: ct.pts.map(pt => ({ ...pt })), closed: ct.closed })) })),
  }
}

/** 递归重建图层（工程文件 → 图层树） */
async function loadLayerLike(sl: SerializedDocLike['layers'][number], w: number, h: number): Promise<Layer | null> {
  const baseMeta = { name: sl.name, visible: sl.visible, opacity: sl.opacity, blendMode: sl.blendMode, locked: sl.locked ?? false, clipped: sl.clipped ?? false }
  if (sl.kind === 'pixel' && sl.dataUrl) {
    const layer = makePixelLayer(sl.name, w, h)
    layer.opacity = sl.opacity
    layer.blendMode = sl.blendMode
    layer.visible = sl.visible
    layer.locked = baseMeta.locked
    layer.clipped = baseMeta.clipped
    layer.x = sl.x ?? 0
    layer.y = sl.y ?? 0
    const img = await loadImage(sl.dataUrl)
    if (img) ctx2d(layer.canvas).drawImage(img, 0, 0)
    if (sl.maskDataUrl) {
      const mask = createCanvas(w, h)
      const mimg = await loadImage(sl.maskDataUrl)
      if (mimg) ctx2d(mask).drawImage(mimg, 0, 0)
      layer.mask = mask
      layer.maskEnabled = sl.maskEnabled ?? true
    }
    if (sl.smartFilters && sl.smartFilters.length > 0) layer.smartFilters = sl.smartFilters
    return layer
  }
  if (sl.kind === 'text') {
    const l = makeTextLayer(sl.name, sl.x ?? 0, (sl.y ?? 0) + 0, {
      size: 0, hardness: 0, opacity: 100, flow: 100, strength: 50, spongeMode: 'desaturate',
      tolerance: 32, contiguous: true, featherPx: 0, antialias: true, sampleAllLayers: false, aligned: true, protectTone: true,
      mixerWet: 50, mixerLoad: 50, mixerMix: 50,
      gradientType: 'linear', gradientMode: 'fg-bg', gradientOpacity: 100,
      shapeStrokeWidth: 2, shapeStrokeEnabled: false,
      textFont: sl.fontFamily ?? 'Arial', textSize: sl.fontSize ?? 48,
      textStyleBold: sl.bold ?? false, textStyleItalic: sl.italic ?? false,
      textAlign: sl.align ?? 'left', textColor: sl.color ?? '#000000', penMode: 'path', eraserBgTolerance: 32,
    }, sl.color ?? '#000000')
    l.text = sl.text ?? ''
    l.x = sl.x ?? 0
    l.y = sl.y ?? 0
    l.paragraph = sl.paragraph ?? false
    l.boxW = sl.boxW ?? 200
    l.warp = sl.warp ?? null
    l.letterSpacing = sl.letterSpacing ?? 0
    l.lineHeight = sl.lineHeight ?? 1.2
    l.baselineShift = sl.baselineShift ?? 0
    return l
  }
  if (sl.kind === 'group') {
    const children: Layer[] = []
    for (const child of (sl.children ?? []) as Array<SerializedDocLike['layers'][number]>) {
      const cl = await loadLayerLike(child, w, h)
      if (cl) children.push(cl)
    }
    const g = makeGroupLayer(sl.name, children)
    g.opacity = sl.opacity
    g.blendMode = sl.blendMode
    g.visible = sl.visible
    g.expanded = sl.expanded ?? true
    return g
  }
  if (sl.kind === 'adjustment') {
    return {
      id: uid(), name: sl.name, kind: 'adjustment', visible: sl.visible, opacity: sl.opacity,
      blendMode: sl.blendMode, version: 0, locked: false, clipped: false,
      adjustment: sl.adjustment ?? 'brightness-contrast', params: sl.params ?? {},
    }
  }
  return null
}

function maskToDataUrl(mask: Uint8ClampedArray, w: number, h: number): string {
  const c = createCanvas(w, h)
  const ctx = ctx2d(c)
  const img = ctx.createImageData(w, h)
  for (let i = 0; i < w * h; i++) img.data[i * 4 + 3] = mask[i]
  ctx.putImageData(img, 0, 0)
  return c.toDataURL('image/png')
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

function downloadBlob(blob: Blob, filename: string): void {
  // Electron 桌面壳（window.psDesktop 存在时走原生保存对话框）
  // 类型来自 src/types/ps-desktop.d.ts 的全局 Window 声明，不要在这里内联强转 ——
  // 曾用 `as unknown as { saveFile: (...) => Promise<string | null> }` 绕过检查，
  // 把返回类型写错（preload 实际返回 { ok, path?, error? }），且与 preload 契约脱钩。
  const desktop = typeof window !== 'undefined' ? window.psDesktop : undefined
  if (desktop) {
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = reader.result as string
      const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
      void desktop.saveFile(filename, base64).then(res => {
        if (!res.ok && res.error !== 'cancel') notify('error', `保存失败：${res.error ?? '未知错误'}`)
      })
    }
    reader.readAsDataURL(blob)
    return
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

function parseHex(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return [0, 0, 0]
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function allMask(w: number, h: number): Uint8ClampedArray {
  const m = emptyMask(w, h)
  m.fill(MASK_ON)
  return m
}

function clearByMaskExport(target: HTMLCanvasElement, mask: Uint8ClampedArray): void {
  const ctx = ctx2d(target)
  const img = ctx.getImageData(0, 0, target.width, target.height)
  const d = img.data
  for (let i = 0; i < target.width * target.height; i++) {
    if (mask[i] > 8) {
      d[i * 4] = 0; d[i * 4 + 1] = 0; d[i * 4 + 2] = 0; d[i * 4 + 3] = 0
    }
  }
  ctx.putImageData(img, 0, 0)
}
