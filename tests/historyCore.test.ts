/**
 * historyCore.test.ts — 差分历史纯逻辑（版本表/结构签名/差分）+ selection 纯函数（整改任务书 8.5）
 */
import { describe, test, expect } from './_expect.ts'
import { collectVersions, collectStructure, diffChanged, formatBytes, needsFull } from '../src/lib/editor/historyCore.ts'
import { computeBounds } from '../src/lib/editor/selection.ts'
import { pointInPoly, simplifyContour } from '../src/lib/editor/canvasUtil.ts'
import type { Layer } from '../src/lib/editor/types.ts'

// 构造纯数据图层桩（不含 DOM canvas；仅用 version/kind/id/children）
function fakeLayer(id: string, version: number, kind: Layer['kind'], children?: Layer[]): Layer {
  if (kind === 'group') {
    return { id, name: id, kind: 'group', visible: true, opacity: 100, blendMode: 'normal', version, locked: false, clipped: false, children: children ?? [], expanded: true } as Layer
  }
  if (kind === 'pixel') {
    return { id, name: id, kind: 'pixel', visible: true, opacity: 100, blendMode: 'normal', version, locked: false, clipped: false, canvas: null as unknown as HTMLCanvasElement, x: 0, y: 0, mask: null, maskEnabled: true, editingMask: false, style: null } as Layer
  }
  if (kind === 'text') {
    return { id, name: id, kind: 'text', visible: true, opacity: 100, blendMode: 'normal', version, locked: false, clipped: false, text: '', fontSize: 12, fontFamily: 'Arial', bold: false, italic: false, align: 'left', color: '#000', x: 0, y: 0, paragraph: false, boxW: 100, warp: null, letterSpacing: 0, lineHeight: 1.2, baselineShift: 0, cache: null } as Layer
  }
  return { id, name: id, kind: 'adjustment', visible: true, opacity: 100, blendMode: 'normal', version, locked: false, clipped: false, adjustment: 'invert', params: {} } as Layer
}

describe('historyCore（差分历史）', () => {
  test('collectVersions 收集组内图层版本', () => {
    const layers = [fakeLayer('a', 1, 'pixel'), fakeLayer('g', 0, 'group', [fakeLayer('b', 2, 'pixel')])]
    const v = collectVersions(layers)
    expect(v.get('a')).toBe(1)
    expect(v.get('b')).toBe(2)
  })

  test('diffChanged：版本变化与新增都被报告', () => {
    const prev = new Map([['a', 1]])
    const layers = [fakeLayer('a', 2, 'pixel'), fakeLayer('b', 0, 'pixel')]
    const changed = diffChanged(prev, layers)
    expect(changed).toContain('a')
    expect(changed).toContain('b')
  })

  test('collectStructure 对增删/重排敏感', () => {
    const s1 = collectStructure([fakeLayer('a', 1, 'pixel'), fakeLayer('b', 1, 'pixel')])
    const s2 = collectStructure([fakeLayer('b', 1, 'pixel'), fakeLayer('a', 1, 'pixel')])
    const s3 = collectStructure([fakeLayer('a', 1, 'pixel')])
    expect(s1).not.toBe(s2)
    expect(s1).not.toBe(s3)
    // 内容版本变化不影响结构签名
    const s4 = collectStructure([fakeLayer('a', 99, 'pixel'), fakeLayer('b', 1, 'pixel')])
    expect(s1).toBe(s4)
  })

  test('needsFull：结构或画幅变化 → full', () => {
    const entry = {
      label: 'x', bytes: 0, versions: collectVersions([fakeLayer('a', 1, 'pixel')]),
      structure: collectStructure([fakeLayer('a', 1, 'pixel')]),
      metaWidth: 100, metaHeight: 100, selectionLiveRef: null,
      entry: { kind: 'full' as const, doc: null as never },
    }
    const doc = { width: 100, height: 100, layers: [fakeLayer('a', 2, 'pixel')] } as never
    expect(needsFull(doc, entry)).toBe(false) // 仅版本变化
    const doc2 = { width: 200, height: 100, layers: [fakeLayer('a', 1, 'pixel')] } as never
    expect(needsFull(doc2, entry)).toBe(true) // 画幅变化
    const doc3 = { width: 100, height: 100, layers: [] } as never
    expect(needsFull(doc3, entry)).toBe(true) // 结构变化
  })

  test('formatBytes 可读输出', () => {
    expect(formatBytes(0)).toContain('B')
    expect(formatBytes(2048)).toContain('KB')
    expect(formatBytes(3 * 1024 * 1024)).toContain('MB')
  })
})

describe('selection 纯函数', () => {
  test('computeBounds：有效掩码边界', () => {
    const w = 4, h = 4
    const mask = new Uint8ClampedArray(w * h)
    mask[1 * w + 1] = 255
    mask[2 * w + 2] = 255
    const b = computeBounds(mask, w, h)
    expect(b).toEqual({ x0: 1, y0: 1, x1: 3, y1: 3 })
  })

  test('computeBounds：空掩码返回 null', () => {
    expect(computeBounds(new Uint8ClampedArray(16), 4, 4)).toBeNull()
  })

  test('pointInPoly：矩形内外判定', () => {
    const quad = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]
    expect(pointInPoly(5, 5, quad)).toBe(true)
    expect(pointInPoly(15, 5, quad)).toBe(false)
  })

  test('simplifyContour 合并共线点', () => {
    const pts = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }]
    const out = simplifyContour(pts)
    expect(out).toEqual([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }])
  })
})
