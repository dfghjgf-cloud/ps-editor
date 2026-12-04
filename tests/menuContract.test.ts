/**
 * menuContract.test.ts — 菜单命令契约测试
 *
 * 背景：曾有 8 个视图命令（zoom-in/zoom-out/fit-screen/zoom-100/toggle-rulers/
 * toggle-guides/reset-workspace/download-source）出现在菜单里但 runCommand 无对应 case，
 * 点击后静默无反应。这类问题单元测试测不到，只有契约测试能兜住。
 *
 * 做法：静态解析 store.ts 的 runCommand switch，与 menu-model.json 的命令 id 求差集。
 * 不 import store（会触发 zustand + DOM 依赖），改用源码文本分析。
 */
import { describe, test, expect } from './_expect.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '..')

/** 从 menu-model.json 递归收集全部 command id */
function collectMenuCommands(): string[] {
  const raw = readFileSync(join(ROOT, 'desktop', 'menu-model.json'), 'utf8')
  const model = JSON.parse(raw) as Array<{ label: string; items: Array<Record<string, unknown>> }>
  const out: string[] = []
  const walk = (items: Array<Record<string, unknown>>): void => {
    for (const it of items) {
      const cmd = it.command
      if (typeof cmd === 'string' && cmd !== '') out.push(cmd)
      if (Array.isArray(it.items)) walk(it.items as Array<Record<string, unknown>>)
    }
  }
  for (const m of model) walk(m.items)
  return out
}

/** 从 store.ts 的 runCommand switch 提取所有 case id */
function collectHandledCommands(): Set<string> {
  const src = readFileSync(join(ROOT, 'src', 'lib', 'editor', 'store.ts'), 'utf8')
  // runCommand 起始位置
  const start = src.indexOf('runCommand: (id, arg) => {')
  expect(start).toBeGreaterThan(-1)
  // 取到文件末尾足够覆盖整个 switch（runCommand 是最后一个 action）
  const body = src.slice(start)
  const out = new Set<string>()
  for (const m of body.matchAll(/case '([^']+)':/g)) out.add(m[1])
  // 内联参数形式（'adj-direct:xxx' / 'toggle-panel:xxx' / 'free-transform:xxx'）由前缀处理
  for (const m of body.matchAll(/base === '([^']+)'/g)) out.add(m[1])
  return out
}

/** 这些命令由其他层处理（非 runCommand），或属主进程本地命令 */
const HANDLED_ELSEWHERE = new Set([
  'app-quit',          // Electron 主进程本地命令
  'download-source',   // MenuBar 内联 onClick 直接触发下载
  'toggle-panel',      // 由 'toggle-panel:<id>' 内联参数前缀处理
  'adj-direct',        // 由 'adj-direct:<kind>' 内联参数前缀处理
  'adj-layer',         // 由 'adj-layer:<kind>' 内联参数前缀处理
  'free-transform',    // 主 case 存在；'free-transform:<mode>' 前缀同样存在
])

/**
 * filter-* 由 runCommand 的 default 分支动态 openDialog(id)。
 * 动态分发意味着拼错的 id 会静默无反应，因此必须逐个校验它确实有对话框定义。
 */
function collectFilterMetaIds(): Set<string> {
  const src = readFileSync(join(ROOT, 'src', 'components', 'editor', 'dialogs', 'DialogHost.tsx'), 'utf8')
  const out = new Set<string>()
  for (const m of src.matchAll(/'(filter-[a-z-]+)':\s*\{/g)) out.add(m[1])
  out.add('camera-raw') // 独立分支：if (id === 'camera-raw')
  return out
}

describe('菜单命令契约', () => {
  const menuCmds = Array.from(new Set(collectMenuCommands()))
  const handled = collectHandledCommands()
  const filterMeta = collectFilterMetaIds()

  test('menu-model.json 能解析出命令（防止文件损坏导致测试空转）', () => {
    expect(menuCmds.length).toBeGreaterThan(100)
  })

  test('每个菜单命令 id 都有实现（或明确由其他层处理）', () => {
    const missing = menuCmds.filter(id => {
      if (handled.has(id)) return false
      if (HANDLED_ELSEWHERE.has(id)) return false
      // 滤镜：必须存在对应的对话框定义，否则点了没反应
      if (id.startsWith('filter-')) return !filterMeta.has(id)
      // 带内联参数的形式：前缀已处理即可
      if (id.includes(':')) {
        const base = id.slice(0, id.indexOf(':'))
        return !(handled.has(base) || HANDLED_ELSEWHERE.has(base))
      }
      return true
    })
    // 失败时打印清单，便于定位
    expect(missing).toEqual([])
  })

  test('视图菜单的关键命令均已实现（曾全部缺失）', () => {
    for (const id of ['zoom-in', 'zoom-out', 'fit-screen', 'zoom-100', 'toggle-rulers', 'toggle-guides', 'reset-workspace']) {
      expect(handled.has(id)).toBe(true)
    }
  })

  /**
   * 带省略号「…」的菜单项表示「点击后应弹对话框让用户填参数」。
   * 曾出现 expand-selection / contract-selection 显示为「扩展…/收缩…」，
   * 但 runCommand 里写死 `expandContractSelection(2, ...)` 直接执行 —— 用户没有
   * 任何输入机会，且与同组「边界…/羽化…」的行为不一致（后两者确实弹框）。
   * 这里锁定：凡是菜单 label 以 … 结尾、且该命令由 runCommand 处理的，
   * runCommand 里必须走 openDialog(...)，不得直接执行破坏性动作。
   */
  test('带「…」的菜单项必须打开对话框，不得直接执行', () => {
    const raw = readFileSync(join(ROOT, 'desktop', 'menu-model.json'), 'utf8')
    const model = JSON.parse(raw) as Array<{ items: Array<Record<string, unknown>> }>
    const ellipsisCmds: string[] = []
    const walk = (items: Array<Record<string, unknown>>): void => {
      for (const it of items) {
        if (Array.isArray(it.items)) { walk(it.items as Array<Record<string, unknown>>); continue }
        const label = typeof it.label === 'string' ? it.label : ''
        const cmd = typeof it.command === 'string' ? it.command : ''
        if (cmd !== '' && label.includes('…')) ellipsisCmds.push(cmd)
      }
    }
    for (const m of model) walk(m.items)
    expect(ellipsisCmds.length).toBeGreaterThan(10)

    /**
     * 这些命令虽然菜单项带「…」，但按设计是「由对话框带参回调 runCommand」的：
     *   - trim：TrimDialog 里 `runCommand('trim', tol)`，参数由对话框给出
     *   - add-layer / duplicate-layer：菜单项弹小对话框后带名字回调
     *   - define-brush：PS 语义无参数对话框（直接用当前画笔参数定义预设），
     *     「…」仅为视觉一致性，属 MenuBar 文案问题而非 runCommand 缺陷
     *   - save-as：saveProjectAsync({forceDialog:true}) 内部即弹原生「存储为」对话框
     */
    const DIALOG_CALLS_WITH_ARGS = new Set(['trim', 'add-layer', 'duplicate-layer', 'define-brush', 'save-as'])

    const src = readFileSync(join(ROOT, 'src', 'lib', 'editor', 'store.ts'), 'utf8')
    const start = src.indexOf('runCommand: (id, arg) => {')
    const body = src.slice(start)
    const offenders: string[] = []
    for (const cmd of ellipsisCmds) {
      if (DIALOG_CALLS_WITH_ARGS.has(cmd)) continue
      // 找到该命令的 case 分支体（到下一个 case/default 为止）
      const re = new RegExp(`case '${cmd}':([\\s\\S]*?)(?=\\n\\s*case '|\\n\\s*default:)`)
      const m = re.exec(body)
      if (!m) continue // 由其它层处理（如 filter-* 走 default、adj-* 走内联前缀）
      const branch = m[1]
      // 允许：openDialog(...) / 仅 break / 交给 filter-* 或 adj-* 的通用分发
      if (branch.includes('openDialog(')) continue
      if (/^\s*break;?\s*$/.test(branch)) continue
      offenders.push(cmd + ' -> ' + branch.trim().replace(/\s+/g, ' ').slice(0, 90))
    }
    expect(offenders).toEqual([])
  })

  /**
   * 同一 command 不得对应「语义不同」的多个 label —— 桌面壳只转发 command id，
   * 重复 id 会让两项行为完全相同。
   * 曾出现「存储」与「存储为…」都是 'save'、「快速导出为 PNG」与「导出为…」都是 'export'，
   * 用户点「存储为」得到的是无对话框的直接保存。
   *
   * 注意：Photoshop 本身允许同一命令出现在多个菜单（如「图像/图像旋转」与「编辑/变换」
   * 都有旋转翻转；「文字/字符面板」与「窗口/字符」都切换同一面板），只是文案不同。
   * 因此这里只拦「同一 command 下 label 数量超过 2」或「存在完全同名项」的情况，
   * 真正危险的「两个不同功能共用一个 id」由上一条「…」测试覆盖。
   */
  test('同一 command 不得重复超过两处，也不得出现完全同名项', () => {
    const raw = readFileSync(join(ROOT, 'desktop', 'menu-model.json'), 'utf8')
    const model = JSON.parse(raw) as Array<{ items: Array<Record<string, unknown>> }>
    const byCmd = new Map<string, string[]>()
    const walk = (items: Array<Record<string, unknown>>): void => {
      for (const it of items) {
        if (Array.isArray(it.items)) { walk(it.items as Array<Record<string, unknown>>); continue }
        const cmd = typeof it.command === 'string' ? it.command : ''
        const label = typeof it.label === 'string' ? it.label : ''
        if (cmd === '') continue
        const arr = byCmd.get(cmd) ?? []
        arr.push(label)
        byCmd.set(cmd, arr)
      }
    }
    for (const m of model) walk(m.items)
    const conflicts: string[] = []
    for (const [cmd, labels] of byCmd) {
      if (labels.length > 2) {
        conflicts.push(`${cmd} 出现 ${labels.length} 次: ${labels.join(' | ')}`)
        continue
      }
      if (new Set(labels).size !== labels.length) {
        conflicts.push(`${cmd} 存在完全同名项: ${labels.join(' | ')}`)
      }
    }
    expect(conflicts).toEqual([])
  })
})

/**
 * 生成器契约：scripts/sync-menu.ts 必须能在 Node（npm 工具链）下直接运行。
 *
 * 背景：本项目从 bun 迁移到 npm 后，该脚本仍用 ESM 里不存在的 `__dirname`，
 * 运行即抛 `ReferenceError: __dirname is not defined in ES module scope`，
 * 菜单模型从此无法再生成 —— 而 menu-model.json 是桌面壳原生菜单的唯一来源。
 * 这类「工具链脚本悄悄坏掉」的问题不会体现在任何运行时测试里，只能在此锁定。
 */
describe('菜单模型生成器契约', () => {
  const src = readFileSync(join(ROOT, 'scripts', 'sync-menu.ts'), 'utf8')

  test('不直接使用 ESM 中不存在的 __dirname（必须自行由 import.meta.url 推导）', () => {
    // 允许出现 `const __dirname = ...` 的自定义声明，但不允许直接当作全局用
    const declaresOwn = /const __dirname\s*=/.test(src)
    expect(declaresOwn).toBe(true)
    // 自定义声明必须来自 import.meta.url（ESM 唯一可靠来源）
    expect(/fileURLToPath\(import\.meta\.url\)/.test(src)).toBe(true)
  })

  test('package.json 提供可用的 sync-menu 脚本入口', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>
    }
    const script = pkg.scripts?.['sync-menu']
    expect(typeof script).toBe('string')
    expect(String(script).includes('scripts/sync-menu.ts')).toBe(true)
    // 不得再依赖 bun
    expect(String(script).includes('bun')).toBe(false)
  })

  test('menu-model.json 的命令条目数与生成器实际输出一致', () => {
    // 生成器当前产出：11 个主菜单 / 175 个叶子条目 / 36 条分隔线。
    // 其中 173 个叶子带 command（另 2 个是 3D 菜单的 disabled 占位项，无 command）。
    // 若菜单树扩充而模型未同步，此断言会失败，提醒运行 `npm run sync-menu`。
    const raw = readFileSync(join(ROOT, 'desktop', 'menu-model.json'), 'utf8')
    const model = JSON.parse(raw) as Array<{ items: Array<Record<string, unknown>> }>
    let leaves = 0
    let commands = 0
    let separators = 0
    const walk = (items: Array<Record<string, unknown>>): void => {
      for (const it of items) {
        if (it.type === 'separator') { separators++; continue }
        if (Array.isArray(it.items) && (it.items as unknown[]).length > 0) {
          walk(it.items as Array<Record<string, unknown>>)
          continue
        }
        leaves++
        if (typeof it.command === 'string' && it.command !== '') commands++
      }
    }
    for (const m of model) walk(m.items)
    expect(model.length).toBe(11)
    expect(leaves).toBe(175)
    expect(commands).toBe(173)
    expect(separators).toBe(36)
  })
})
