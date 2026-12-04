/**
 * regressions.test.ts — 已修复缺陷的回归测试
 *
 * 目的：把「功能写了但静默失效」的几类问题钉死，避免再次回归。
 * 每一条对应报告中一个具体缺陷编号。
 */
import { describe, test, expect } from './_expect.ts'
import { blendColor, blendPixelsCustom } from '../src/lib/editor/blend.ts'
import { applyMaskMix, growMask } from '../src/lib/editor/selection.ts'
import { findLayerNode, getLayer, getActivePixelLayer, countGroups, isDescendant, mapLayersDeep } from '../src/lib/editor/layerTree.ts'
import type { Doc, Layer, PixelLayer, GroupLayer } from '../src/lib/editor/types.ts'

// ---------- 测试替身（Node 环境无 DOM canvas） ----------
function fakeCanvas(w: number, h: number): HTMLCanvasElement {
  return { width: w, height: h } as unknown as HTMLCanvasElement
}
function pixelLayer(id: string, w = 10, h = 10): PixelLayer {
  return {
    id, name: id, kind: 'pixel', visible: true, opacity: 100, blendMode: 'normal',
    locked: false, clipped: false, version: 0,
    canvas: fakeCanvas(w, h), x: 0, y: 0, mask: null, maskEnabled: true, editingMask: false, style: null,
  }
}
function groupLayer(id: string, children: Layer[]): GroupLayer {
  return {
    id, name: id, kind: 'group', visible: true, opacity: 100, blendMode: 'normal',
    locked: false, clipped: false, version: 0, children, expanded: true,
  }
}
function makeDoc(layers: Layer[], activeLayerId: string | null): Doc {
  return {
    id: 'doc', name: 'test', width: 10, height: 10, layers, activeLayerId,
    selection: null, lastSelection: null, savedSelections: [], guides: [],
    showGrid: false, snapEnabled: true, paths: [], activePathId: null,
    version: 0, history: [], historyIndex: -1, historyBytes: 0, dirty: false,
    selectedLayerIds: activeLayerId ? [activeLayerId] : [], docCounter: 1,
  }
}

// ============ P1-20：深色/浅色混合模式数值溢出 ============
describe('P1-20 darker-color / lighter-color 归一化', () => {
  test('输出必须落在 0..255（曾因使用未归一化的 cb/cs 溢出到 0..65025）', () => {
    for (const base of [0, 1, 64, 128, 200, 255]) {
      for (const src of [0, 1, 64, 128, 200, 255]) {
        const dark = blendColor('darker-color', base, src)
        const light = blendColor('lighter-color', base, src)
        expect(dark).toBeGreaterThanOrEqual(0)
        expect(dark).toBeLessThanOrEqual(255)
        expect(light).toBeGreaterThanOrEqual(0)
        expect(light).toBeLessThanOrEqual(255)
      }
    }
  })

  test('darker-color 取逐通道较小值', () => {
    expect(blendColor('darker-color', 100, 200)).toBeCloseTo(100, 0)
    expect(blendColor('darker-color', 200, 100)).toBeCloseTo(100, 0)
  })

  test('lighter-color 取逐通道较大值', () => {
    expect(blendColor('lighter-color', 100, 200)).toBeCloseTo(200, 0)
    expect(blendColor('lighter-color', 200, 100)).toBeCloseTo(200, 0)
  })
})

// ============ P1-21：溶解模式确定性与 alpha 保留 ============
describe('P1-21 dissolve 混合模式', () => {
  test('同一输入两次调用结果完全一致（确定性，不再用 Math.random）', () => {
    const mk = (): { dst: Uint8ClampedArray; src: Uint8ClampedArray } => {
      const dst = new Uint8ClampedArray(16 * 4)
      const src = new Uint8ClampedArray(16 * 4)
      for (let i = 0; i < 16; i++) {
        src[i * 4] = 200; src[i * 4 + 1] = 100; src[i * 4 + 2] = 50; src[i * 4 + 3] = 128
      }
      return { dst, src }
    }
    const a = mk(); blendPixelsCustom('dissolve', a.dst, a.src)
    const b = mk(); blendPixelsCustom('dissolve', b.dst, b.src)
    expect(Array.from(a.dst)).toEqual(Array.from(b.dst))
  })

  test('未命中的像素保持 dst 原值，命中的不会把 alpha 强制拉满', () => {
    const dst = new Uint8ClampedArray(4 * 4)
    const src = new Uint8ClampedArray(4 * 4)
    // dst 全部为半透明蓝
    for (let i = 0; i < 4; i++) {
      dst[i * 4] = 0; dst[i * 4 + 1] = 0; dst[i * 4 + 2] = 255; dst[i * 4 + 3] = 64
    }
    // src 全部为不透明红
    for (let i = 0; i < 4; i++) {
      src[i * 4] = 255; src[i * 4 + 1] = 0; src[i * 4 + 2] = 0; src[i * 4 + 3] = 255
    }
    blendPixelsCustom('dissolve', dst, src)
    // 每个像素要么完全没变（保留 64 的半透明），要么按 source-over 合成
    for (let i = 0; i < 4; i++) {
      const a = dst[i * 4 + 3]
      // sa=1 时 source-over 结果为 255；未命中则为 64。绝不应出现其它值
      expect([64, 255]).toContain(a)
    }
  })
})

// ============ P1-22/P1-27：mask 线性混合统一 ============
describe('applyMaskMix（选区混合唯一语义）', () => {
  test('mask=255 完全保留滤镜结果', () => {
    const filtered = new Uint8ClampedArray([100, 100, 100, 255])
    const orig = new Uint8ClampedArray([0, 0, 0, 255])
    const mask = new Uint8ClampedArray([255])
    applyMaskMix(filtered, orig, mask, 1, 1)
    expect(Array.from(filtered)).toEqual([100, 100, 100, 255])
  })

  test('mask=0 完全还原原值', () => {
    const filtered = new Uint8ClampedArray([100, 100, 100, 255])
    const orig = new Uint8ClampedArray([10, 20, 30, 40])
    const mask = new Uint8ClampedArray([0])
    applyMaskMix(filtered, orig, mask, 1, 1)
    expect(Array.from(filtered)).toEqual([10, 20, 30, 40])
  })

  test('mask=128 线性混合（羽化边缘平滑，不是硬阈值）', () => {
    const filtered = new Uint8ClampedArray([200, 200, 200, 255])
    const orig = new Uint8ClampedArray([0, 0, 0, 255])
    const mask = new Uint8ClampedArray([128])
    applyMaskMix(filtered, orig, mask, 1, 1)
    const a = 128 / 255
    expect(filtered[0]).toBeCloseTo(200 * a, 0)
  })
})

// ============ P1-3：图层树递归查找（组内图层工具失效的根因） ============
describe('layerTree 递归查找', () => {
  test('findLayerNode 能找到组内嵌套图层并返回正确父数组', () => {
    const inner = pixelLayer('inner')
    const grp = groupLayer('grp', [inner])
    const doc = makeDoc([grp], 'inner')
    const node = findLayerNode(doc, 'inner')
    expect(node).not.toBeNull()
    expect(node!.layer.id).toBe('inner')
    expect(node!.parent).toBe(grp.children)
  })

  test('getActivePixelLayer 对组内激活层有效（曾用 doc.layers.find 只查顶层）', () => {
    const inner = pixelLayer('inner')
    const grp = groupLayer('grp', [inner])
    const doc = makeDoc([grp], 'inner')
    const l = getActivePixelLayer(doc)
    expect(l).not.toBeNull()
    expect(l!.id).toBe('inner')
  })

  test('getLayer 对不存在的 id 返回 null', () => {
    const doc = makeDoc([pixelLayer('a')], 'a')
    expect(getLayer(doc, 'nope')).toBeNull()
    expect(getLayer(doc, null)).toBeNull()
  })

  test('countGroups 递归统计', () => {
    const doc = makeDoc([
      groupLayer('g1', [groupLayer('g2', [pixelLayer('p')])]),
      groupLayer('g3', []),
    ], null)
    expect(countGroups(doc.layers)).toBe(3)
  })

  test('isDescendant 正确识别自包含与后代', () => {
    const inner = pixelLayer('inner')
    const grp = groupLayer('grp', [inner])
    expect(isDescendant(grp, 'grp')).toBe(true)
    expect(isDescendant(grp, 'inner')).toBe(true)
    expect(isDescendant(inner, 'grp')).toBe(false)
  })

  test('mapLayersDeep 遍历所有层级', () => {
    const ids: string[] = []
    const doc = makeDoc([groupLayer('g', [pixelLayer('p1'), groupLayer('g2', [pixelLayer('p2')])])], null)
    mapLayersDeep(doc.layers, l => ids.push(l.id))
    expect(ids.sort()).toEqual(['g', 'g2', 'p1', 'p2'])
  })
})

// ============ 扩展/收缩选区（曾用 blur+固定阈值近似，实测完全失效） ============
describe('growMask 形态学膨胀/腐蚀', () => {
  const W = 64, H = 64

  /** 造一个中心方形块（边长为 size）的掩码 */
  function squareMask(size: number): Uint8ClampedArray {
    const m = new Uint8ClampedArray(W * H)
    const half = Math.floor(size / 2)
    const c = Math.floor(W / 2)
    for (let y = c - half; y < c - half + size; y++) {
      for (let x = c - half; x < c - half + size; x++) m[y * W + x] = 255
    }
    return m
  }
  /** 统计某行从左数第一个选中像素的 x */
  function firstOn(mask: Uint8ClampedArray, row: number): number {
    for (let x = 0; x < W; x++) if (mask[row * W + x] > 8) return x
    return -1
  }

  test('膨胀 1px：边缘恰好外扩 1 像素', () => {
    const m = squareMask(10)
    const g = growMask(m, W, H, 1, false)
    const row = Math.floor(H / 2)
    expect(firstOn(m, row) - firstOn(g, row)).toBe(1)
  })

  test('膨胀 5px：边缘外扩 5 像素（blur 近似在 ≥8px 时扩不出去）', () => {
    const m = squareMask(10)
    const g = growMask(m, W, H, 5, false)
    const row = Math.floor(H / 2)
    expect(firstOn(m, row) - firstOn(g, row)).toBe(5)
  })

  test('膨胀 12px：仍然精确外扩（旧实现在此半径下扩张 0 像素）', () => {
    const m = squareMask(10)
    const g = growMask(m, W, H, 12, false)
    const row = Math.floor(H / 2)
    expect(firstOn(m, row) - firstOn(g, row)).toBe(12)
  })

  test('腐蚀 3px：边缘内缩 3 像素（旧实现恒定返回空掩码）', () => {
    const m = squareMask(20)
    const e = growMask(m, W, H, 3, true)
    const row = Math.floor(H / 2)
    expect(firstOn(e, row) - firstOn(m, row)).toBe(3)
  })

  test('腐蚀 8px：仍然精确内缩', () => {
    const m = squareMask(30)
    const e = growMask(m, W, H, 8, true)
    const row = Math.floor(H / 2)
    expect(firstOn(e, row) - firstOn(m, row)).toBe(8)
  })

  test('腐蚀超过选区尺寸时整块消失（语义正确，不是异常）', () => {
    const m = squareMask(10)
    const e = growMask(m, W, H, 20, true)
    const row = Math.floor(H / 2)
    expect(firstOn(e, row)).toBe(-1)
  })

  test('px < 1 时原样返回（不产生意外腐蚀）', () => {
    const m = squareMask(10)
    const g = growMask(m, W, H, 0, false)
    expect(Array.from(g)).toEqual(Array.from(m))
  })
})
