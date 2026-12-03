/**
 * historyCore.ts — 差分历史快照的纯逻辑（无 DOM 依赖，可单测）
 *
 * 设计（对照整改任务书 2.3）：
 * - 内容型操作（笔触/滤镜/调整）只保存“变更图层的克隆”（差分 delta），
 *   未变更图层不再整份深拷贝 → 内存与变更量成正比。
 * - 结构型操作（增删/重排/编组/图像尺寸变化）退化为整份 full 快照（低频）。
 * - 每条 entry 记录图层树签名与 version 表；恢复时从最近 full 快照重放 delta。
 * - 字节预算：超出后先丢重做尾，再“物化 entry1 → 丢 entry0”。
 * - meta（选区/参考线/路径等）遵循写时复制：mutator 必须以新数组/新对象替换，
 *   entry 只保存引用（引用不变 = 内容未变）。
 */
import type { Doc, Guide, Layer, Selection, SavedSelection, VectorPath } from './types'

// ---------- 条目类型 ----------
export interface HistMeta {
  width: number
  height: number
  activeLayerId: string | null
  selection: Selection | null
  lastSelection: Selection | null
  savedSelections: SavedSelection[]
  guides: Guide[]
  paths: VectorPath[]
  activePathId: string | null
  showGrid: boolean
  snapEnabled: boolean
}

export interface HistFull { kind: 'full'; doc: Doc }

export interface HistDelta {
  kind: 'delta'
  changed: Array<{ id: string; clone: Layer }>
  meta: HistMeta
}

export interface HistEntry {
  label: string
  mergeKey?: string
  bytes: number
  /** 图层 id → version（递归，含组内） */
  versions: Map<string, number>
  /** 图层树结构签名（路径敏感），结构变化 → full */
  structure: string
  metaWidth: number
  metaHeight: number
  /** 仅用于与下一次 commit 的引用比较，不参与恢复 */
  selectionLiveRef: Selection | null
  entry: HistFull | HistDelta
}

// ---------- 纯函数：签名 / 版本表 ----------
/** 递归收集 id → version */
export function collectVersions(layers: Layer[], out: Map<string, number> = new Map()): Map<string, number> {
  for (const l of layers) {
    out.set(l.id, l.version)
    if (l.kind === 'group') collectVersions(l.children, out)
  }
  return out
}

/** 结构签名：顺序敏感的 "path|id|kind" 串（content version 不参与） */
export function collectStructure(layers: Layer[], prefix = ''): string {
  const parts: string[] = []
  layers.forEach((l, i) => {
    parts.push(`${prefix}${i}|${l.id}|${l.kind}`)
    if (l.kind === 'group') parts.push(collectStructure(l.children, `${prefix}${i}/`))
  })
  return parts.join(';')
}

/** 对比版本表，返回内容发生变化的图层 id 列表 */
export function diffChanged(prev: Map<string, number>, layers: Layer[]): string[] {
  const cur = collectVersions(layers)
  const changed: string[] = []
  for (const [id, v] of cur) {
    if (prev.get(id) !== v) changed.push(id)
  }
  // prev 中存在而 cur 缺失 → 结构变化，由 structure 字段兜底
  return changed
}

/** meta 提取（引用语义，mutator 必须写时复制） */
export function metaOf(doc: Doc): HistMeta {
  return {
    width: doc.width,
    height: doc.height,
    activeLayerId: doc.activeLayerId,
    selection: doc.selection,
    lastSelection: doc.lastSelection,
    savedSelections: doc.savedSelections,
    guides: doc.guides,
    paths: doc.paths,
    activePathId: doc.activePathId,
    showGrid: doc.showGrid,
    snapEnabled: doc.snapEnabled,
  }
}

/** 把 meta 应用到工作副本 */
export function applyMeta(doc: Doc, meta: HistMeta): void {
  doc.width = meta.width
  doc.height = meta.height
  doc.activeLayerId = meta.activeLayerId
  doc.selection = meta.selection
  doc.lastSelection = meta.lastSelection
  doc.savedSelections = meta.savedSelections
  doc.guides = meta.guides
  doc.paths = meta.paths
  doc.activePathId = meta.activePathId
  doc.showGrid = meta.showGrid
  doc.snapEnabled = meta.snapEnabled
}

// ---------- 字节统计 ----------
/** 单个位图字节数（RGBA） */
export function bitmapBytes(w: number, h: number): number {
  return Math.max(1, Math.floor(w)) * Math.max(1, Math.floor(h)) * 4
}

export interface ByteSource {
  pixelWidth: number
  pixelHeight: number
  maskWidth: number
  maskHeight: number
}

/** 单图层的克隆字节（画布 + 蒙版） */
export function layerCloneBytes(src: ByteSource | null): number {
  if (!src) return 0
  return bitmapBytes(src.pixelWidth, src.pixelHeight) + bitmapBytes(src.maskWidth, src.maskHeight)
}

/** 选区掩码字节 */
export function selectionBytes(sel: Selection | null): number {
  if (!sel) return 0
  return sel.mask.byteLength
}

/** 判断是否需要 full 快照（结构或画幅变化） */
export function needsFull(doc: Doc, prev: HistEntry | undefined): boolean {
  if (!prev) return true
  if (collectStructure(doc.layers) !== prev.structure) return true
  if (doc.width !== prev.metaWidth || doc.height !== prev.metaHeight) return true
  return false
}

/** 格式化字节（面板显示用） */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}
