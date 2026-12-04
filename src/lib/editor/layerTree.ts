/**
 * layerTree.ts — 图层树遍历工具（无 store 依赖，store 与 tools 共用）
 *
 * 抽出的原因：store.ts 的 findLayerNode 未导出，tools.ts 于是各自用
 * `doc.layers.find(...)` 只查顶层，导致图层组内的激活层上所有绘画工具全部失效
 * （报「需要选中像素图层」或无反应）。
 */
import type { Doc, Layer, PixelLayer, TextLayer } from './types'

/** 在图层树中查找节点，返回图层与其所在的父数组（用于 splice/reorder） */
export function findLayerNode(
  doc: Doc,
  id: string | null,
): { layer: Layer; parent: Layer[] } | null {
  if (!id) return null
  const search = (arr: Layer[]): { layer: Layer; parent: Layer[] } | null => {
    for (const l of arr) {
      if (l.id === id) return { layer: l, parent: arr }
      if (l.kind === 'group') {
        const hit = search(l.children)
        if (hit) return hit
      }
    }
    return null
  }
  return search(doc.layers)
}

/** 在图层树中查找图层（含组内递归） */
export function getLayer(doc: Doc, id: string | null): Layer | null {
  return findLayerNode(doc, id)?.layer ?? null
}

/** 取活动图层（含组内递归） */
export function getActiveLayer(doc: Doc): Layer | null {
  return getLayer(doc, doc.activeLayerId)
}

/** 取活动像素图层（组内递归）；非像素层返回 null */
export function getActivePixelLayer(doc: Doc): PixelLayer | null {
  const l = getActiveLayer(doc)
  return l && l.kind === 'pixel' ? l : null
}

/** 取活动文字图层（组内递归） */
export function getActiveTextLayer(doc: Doc): TextLayer | null {
  const l = getActiveLayer(doc)
  return l && l.kind === 'text' ? l : null
}

/** 深度遍历图层树（含组内 children），原地对每个图层应用 fn */
export function mapLayersDeep(arr: Layer[], fn: (l: Layer) => void): void {
  for (const l of arr) {
    fn(l)
    if (l.kind === 'group') mapLayersDeep(l.children, fn)
  }
}

/** 递归统计图层组数量（编组命名用） */
export function countGroups(arr: Layer[]): number {
  let n = 0
  for (const l of arr) {
    if (l.kind === 'group') {
      n++
      n += countGroups(l.children)
    }
  }
  return n
}

/** 判断 id 是否为 root 的后代（含自身） */
export function isDescendant(root: Layer, id: string): boolean {
  if (root.id === id) return true
  if (root.kind === 'group') return root.children.some(c => isDescendant(c, id))
  return false
}
