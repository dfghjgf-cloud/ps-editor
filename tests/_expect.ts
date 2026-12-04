/**
 * tests/_expect.ts — node:test 之上的轻量 expect 兼容层
 *
 * 项目原先用 `bun:test`。迁移到 npm 后不再有 bun，测试跑在 `node --test` 上；
 * 这里把 bun 风格的 `expect(...).toBe/toEqual/toBeCloseTo/...` 映射到 `node:assert`，
 * 使测试文件只需改 import 一行，断言体保持不变。
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

export { describe, test }

interface Expectation {
  toBe(expected: unknown): void
  toEqual(expected: unknown): void
  toBeCloseTo(expected: number, digits?: number): void
  toBeGreaterThan(expected: number): void
  toBeGreaterThanOrEqual(expected: number): void
  toBeLessThan(expected: number): void
  toBeLessThanOrEqual(expected: number): void
  toBeNull(): void
  toContain(expected: unknown): void
  toHaveLength(expected: number): void
  toBeTruthy(): void
  toBeUndefined(): void
  not: {
    toBe(expected: unknown): void
    toEqual(expected: unknown): void
    toBeNull(): void
    toContain(expected: unknown): void
  }
}

function makeExpectation(actual: unknown, negate: boolean): Expectation {
  const check = (fn: () => void): void => {
    if (!negate) {
      fn()
      return
    }
    // 否定式：把断言反转
    try {
      fn()
    } catch {
      return // 原断言失败 = 否定成立
    }
    assert.fail(`expected value NOT to satisfy the assertion, got: ${format(actual)}`)
  }

  return {
    toBe: (expected) => check(() => assert.strictEqual(actual, expected)),
    toEqual: (expected) => check(() => assert.deepStrictEqual(actual, expected)),
    toBeCloseTo: (expected, digits = 2) =>
      check(() => {
        const a = actual as number
        assert.strictEqual(typeof a, 'number', `toBeCloseTo 需要数字，实际是 ${typeof a}`)
        const tol = Math.pow(10, -digits) / 2
        assert.ok(Math.abs(a - expected) <= tol, `expected ${a} to be close to ${expected} (±${tol})`)
      }),
    toBeGreaterThan: (expected) => check(() => assert.ok((actual as number) > expected, `expected ${format(actual)} > ${expected}`)),
    toBeGreaterThanOrEqual: (expected) => check(() => assert.ok((actual as number) >= expected, `expected ${format(actual)} >= ${expected}`)),
    toBeLessThan: (expected) => check(() => assert.ok((actual as number) < expected, `expected ${format(actual)} < ${expected}`)),
    toBeLessThanOrEqual: (expected) => check(() => assert.ok((actual as number) <= expected, `expected ${format(actual)} <= ${expected}`)),
    toBeNull: () => check(() => assert.strictEqual(actual, null)),
    toContain: (expected) =>
      check(() => {
        if (typeof actual === 'string') {
          assert.ok(actual.includes(String(expected)), `expected string to contain ${format(expected)}`)
          return
        }
        assert.ok(Array.isArray(actual), `toContain 需要 string 或 array，实际是 ${typeof actual}`)
        assert.ok(
          (actual as unknown[]).some(x => x === expected),
          `expected ${format(actual)} to contain ${format(expected)}`,
        )
      }),
    toHaveLength: (expected) => check(() => assert.strictEqual((actual as { length: number }).length, expected)),
    toBeTruthy: () => check(() => assert.ok(actual)),
    toBeUndefined: () => check(() => assert.strictEqual(actual, undefined)),
    not: {
      toBe: (expected) => makeExpectation(actual, true).toBe(expected),
      toEqual: (expected) => makeExpectation(actual, true).toEqual(expected),
      toBeNull: () => makeExpectation(actual, true).toBeNull(),
      toContain: (expected) => makeExpectation(actual, true).toContain(expected),
    },
  }
}

function format(v: unknown): string {
  try {
    if (typeof v === 'string') return v.length > 120 ? `"${v.slice(0, 120)}…"` : `"${v}"`
    return JSON.stringify(v)?.slice(0, 200) ?? String(v)
  } catch {
    return String(v)
  }
}

export function expect(actual: unknown): Expectation {
  return makeExpectation(actual, false)
}
