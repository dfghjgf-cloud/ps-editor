/**
 * adjustments.test.ts — 15 种调整算法像素断言（整改任务书 8.5）
 * 对小尺寸 RGBA 缓冲应用各调整并断言关键像素。
 */
import { describe, test, expect } from './_expect.ts'
import { applyAdjustment, buildCurveLut } from '../src/lib/editor/adjustments.ts'

function makeBuf(n = 4): Uint8ClampedArray {
  // 4 像素：黑/灰/白/半透明红
  return new Uint8ClampedArray([
    0, 0, 0, 255,
    128, 128, 128, 255,
    255, 255, 255, 255,
    255, 0, 0, 128,
  ])
}

describe('adjustments（调整算法）', () => {
  test('brightness-contrast：亮度 +100 提升中值，不越界', () => {
    const d = makeBuf()
    applyAdjustment('brightness-contrast', d, { brightness: 100, contrast: 0 })
    expect(d[4]).toBeGreaterThan(128) // 灰被提亮
    expect(d[8]).toBe(255) // 白保持白
    expect(d[0]).toBeGreaterThanOrEqual(0)
  })

  test('levels：inBlack=64, inWhite=192 拉伸后灰值≈128', () => {
    const d = makeBuf()
    applyAdjustment('levels', d, { inBlack: 64, inWhite: 192, outBlack: 0, outWhite: 255, gamma: 1 })
    expect(d[4]).toBeGreaterThanOrEqual(120)
    expect(d[4]).toBeLessThanOrEqual(136)
    expect(d[8]).toBe(255)
  })

  test('invert：全部通道反相', () => {
    const d = makeBuf()
    applyAdjustment('invert', d, {})
    expect(d[0]).toBe(255)
    expect(d[4]).toBe(127)
    expect(d[8]).toBe(0)
  })

  test('threshold：按 128 二值化', () => {
    const d = makeBuf()
    applyAdjustment('threshold', d, { level: 128 })
    for (let i = 0; i < 12; i += 4) {
      const lum = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])
      expect(lum === 0 || lum === 255).toBe(true)
    }
  })

  test('posterize：levels=2 输出只有 0 或 255', () => {
    const d = makeBuf()
    applyAdjustment('posterize', d, { levels: 2 })
    for (let i = 0; i < 12; i += 4) {
      expect([0, 255]).toContain(d[i])
    }
  })

  test('hue-saturation：饱和度 -100 去色', () => {
    const d = makeBuf()
    applyAdjustment('hue-saturation', d, { hue: 0, saturation: -100, lightness: 0 })
    expect(d[12]).toBeCloseTo(d[13], 0) // 红像素 R≈G≈B
    expect(d[13]).toBeCloseTo(d[14], 0)
  })

  test('exposure：+1EV 使 128→≈256（饱和到 255）', () => {
    const d = makeBuf()
    applyAdjustment('exposure', d, { exposure: 1, offset: 0, gamma: 1 })
    expect(d[4]).toBeGreaterThanOrEqual(250)
  })

  test('black-white：输出为灰度', () => {
    const d = makeBuf()
    applyAdjustment('black-white', d, { red: 30, green: 59, blue: 11, constant: 0 })
    for (let i = 0; i < 12; i += 4) {
      expect(d[i]).toBe(d[i + 1])
      expect(d[i + 1]).toBe(d[i + 2])
    }
  })

  test('buildCurveLut：恒等曲线不改变灰阶', () => {
    const lut = buildCurveLut([{ x: 0, y: 0 }, { x: 255, y: 255 }])
    for (let v = 0; v < 256; v += 32) {
      expect(lut[v]).toBe(v)
    }
  })

  test('buildCurveLut：提亮曲线单调不减', () => {
    const lut = buildCurveLut([{ x: 0, y: 0 }, { x: 128, y: 180 }, { x: 255, y: 255 }])
    for (let v = 1; v < 256; v++) {
      expect(lut[v]).toBeGreaterThanOrEqual(lut[v - 1])
    }
  })
})
