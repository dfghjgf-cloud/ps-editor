/**
 * storeContract.test.ts — store action 契约测试
 *
 * 背景：mutateDoc 曾经只做 `state.docs[idx] = {...doc}` 而不调用 set()，
 * 导致 toggleGrid / toggleSnap / addGuide / moveGuide / removeGuide 改完状态
 * 订阅者收不到通知（菜单点了没反应）。这类问题靠人工审查很难穷尽。
 *
 * 做法：静态分析 store.ts —— 凡调用 mutateDoc 的 action，必须要么自身 set()，
 * 要么 mutateDoc 内部统一通知（当前实现），且不能出现「mutateDoc 后无任何通知」的孤立 action。
 */
import { describe, test, expect } from './_expect.ts'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '..')
const STORE = readFileSync(join(ROOT, 'src', 'lib', 'editor', 'store.ts'), 'utf8')

describe('mutateDoc 通知契约', () => {
  test('mutateDoc 内部必须调用 storeSet 通知订阅者', () => {
    const start = STORE.indexOf('function mutateDoc(')
    expect(start).toBeGreaterThan(-1)
    // 取函数体（到下一个顶层 function 或 export 为止的合理窗口）
    const body = STORE.slice(start, start + 900)
    expect(body).toContain('storeSet')
    expect(body).toContain('storeSet(s =>')
  })

  test('storeSet 必须在 create 初始化时被赋值', () => {
    expect(STORE).toContain('storeSet = set')
  })

  test('mutateDoc 支持 keepDirty（纯渲染刷新不应污染脏标记）', () => {
    const start = STORE.indexOf('function mutateDoc(')
    const body = STORE.slice(start, start + 900)
    expect(body).toContain('keepDirty')
    expect(body).toContain('doc.dirty = true')
  })

  test('repaint 使用 keepDirty，markDirty 不使用', () => {
    // repaint: 仅刷新，不置 dirty
    const repaintIdx = STORE.indexOf('repaint: () => {')
    expect(repaintIdx).toBeGreaterThan(-1)
    expect(STORE.slice(repaintIdx, repaintIdx + 160)).toContain('keepDirty: true')
    // markDirty: 真实置脏，直接 set，不经过 mutateDoc
    const markIdx = STORE.indexOf('markDirty: () => {')
    expect(markIdx).toBeGreaterThan(-1)
    expect(STORE.slice(markIdx, markIdx + 240)).toContain('doc.dirty = true')
  })

  test('tools.ts 不使用 markDirty（拖拽预览不得置脏）', () => {
    const tools = readFileSync(join(ROOT, 'src', 'lib', 'editor', 'tools.ts'), 'utf8')
    // 允许出现在注释中，但不得有 .markDirty() 调用
    expect(tools).not.toContain('.markDirty()')
    expect(tools).toContain('.repaint()')
  })
})

describe('历史版本契约', () => {
  test('改变图层内容的 action 必须 bump version（差分历史按 version 判定）', () => {
    // 这些 action 曾漏掉 version++，导致 undo 无法回滚对应属性
    const mustBump = [
      'setLayerOpacity', 'setLayerVisible', 'setLayerBlend', 'setLayerOffset',
      'toggleClipAt', 'setLayerLocked', 'setAdjustParams', 'setCurvePoints',
    ]
    // 接口声明区在实现之前，必须从实现起点开始找，否则会匹配到 `x: (id) => void` 声明
    const implStart = STORE.indexOf('export const useEditor = create<EditorStore>(')
    expect(implStart).toBeGreaterThan(-1)
    const impl = STORE.slice(implStart)
    for (const name of mustBump) {
      const idx = impl.indexOf(`${name}: (`)
      expect(idx).toBeGreaterThan(-1)
      // action 体：从定义到下一个 action 定义之间
      const body = impl.slice(idx, idx + 420)
      expect(body).toContain('.version++')
    }
  })

  test('makeDeltaEntry 不把 savedSelections 字节计入（会虚高预算）', () => {
    const start = STORE.indexOf('function makeDeltaEntry(')
    expect(start).toBeGreaterThan(-1)
    const body = STORE.slice(start, start + 1400)
    // 该行若存在说明又把共享引用计进了每条 delta
    expect(body).not.toContain('bytes += doc.savedSelections.reduce')
  })

  test('enforceBudget 不会丢弃当前所处条目', () => {
    const start = STORE.indexOf('function enforceBudget(')
    expect(start).toBeGreaterThan(-1)
    const body = STORE.slice(start, start + 1200)
    expect(body).toContain('doc.historyIndex > 1')
  })
})

/**
 * 图层树递归契约。
 *
 * 这是本项目**最主要**的缺陷类别：`doc.layers.find(l => l.id === activeLayerId)`
 * 只查顶层，凡是「激活层在图层组内」的场景全部静默失效 ——
 * 绘画工具、滤镜、液化、文字变形、图层样式、字符/段落/属性面板、自动校正、去色…
 * 曾一次性在 17 处 UI/核心代码里存在。此测试锁死它不再回来。
 */
describe('图层树递归契约', () => {
  /** 去掉注释，避免文档里的反面示例被误判 */
  function stripComments(src: string): string {
    return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
  }
  function walkFiles(dir: string, acc: string[] = []): string[] {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      if (e.isDirectory()) walkFiles(p, acc)
      else if (/\.(ts|tsx)$/.test(e.name)) acc.push(p)
    }
    return acc
  }

  test('src 下不得再用 doc.layers.find 查找活动图层（必须走 layerTree 递归）', () => {
    const offenders: string[] = []
    for (const f of walkFiles(join(ROOT, 'src'))) {
      // layerTree.ts 自身是实现，允许出现（且它用的是自定义 search 而非 .layers.find）
      if (f.includes('layerTree')) continue
      const code = stripComments(readFileSync(f, 'utf8'))
      if (/\.layers\.find\(/.test(code)) offenders.push(f.replace(ROOT, ''))
    }
    expect(offenders).toEqual([])
  })

  test('layerTree 导出递归查找 API 且不反向依赖 store（无循环）', () => {
    const src = readFileSync(join(ROOT, 'src', 'lib', 'editor', 'layerTree.ts'), 'utf8')
    for (const fn of ['findLayerNode', 'getLayer', 'getActiveLayer', 'getActivePixelLayer', 'getActiveTextLayer']) {
      expect(src).toContain(`export function ${fn}`)
    }
    // 只允许 import types，不得 import store（否则与 store → layerTree 形成循环）
    expect(src).not.toContain("from './store'")
  })
})

/**
 * 桌面静态导出契约。
 *
 * 生产环境主进程用 `win.loadFile()` 以 file:// 加载 out/index.html。
 * Next 默认生成绝对资源路径 `/_next/...`，在 file:// 下会被解析成
 * `file:///_next/...`（磁盘根）→ 全部 404 → 整窗白屏。
 * 因此 desktop 构建必须设置 `assetPrefix: "."` 生成相对路径。
 */
describe('桌面静态导出契约', () => {
  test('desktop 构建必须设置 assetPrefix 为相对路径', () => {
    const cfg = readFileSync(join(ROOT, 'next.config.ts'), 'utf8')
    // 必须有 desktop 条件分支，且其中包含 assetPrefix: "."
    expect(/BUILD_TARGET\s*===\s*["']desktop["']/.test(cfg)).toBe(true)
    expect(/assetPrefix:\s*["']\.["']/.test(cfg)).toBe(true)
  })

  test('web 构建（standalone）不得使用相对 assetPrefix', () => {
    const cfg = readFileSync(join(ROOT, 'next.config.ts'), 'utf8')
    // assetPrefix 必须只在 isDesktop 分支里出现（形如 ...(isDesktop ? { assetPrefix: "." } : {})）
    const uses = cfg.match(/assetPrefix/g) || []
    // 允许 1 处实际赋值 + 注释中的提及
    const assign = cfg.match(/assetPrefix:\s*["']/g) || []
    expect(assign.length).toBe(1)
    expect(uses.length).toBeGreaterThan(0)
  })
})
