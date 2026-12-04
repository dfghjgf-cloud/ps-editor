/**
 * tests/_resolve.mjs — Node ESM 的「无扩展名导入」解析钩子 + TS 类型剥离
 *
 * 两个问题一起解决：
 * 1. 源码用 `import { clamp } from './canvasUtil'`（webpack 支持省略扩展名），
 *    Node 原生 ESM 严格解析会报 ERR_MODULE_NOT_FOUND → resolve 时补 .ts / index.ts。
 * 2. 一旦自定义了 resolve，Node 内置的 --experimental-strip-types 就不再对该 URL 生效，
 *    所以 load 钩子里必须自己调 stripTypeScriptTypes 做类型剥离。
 */
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { stripTypeScriptTypes } from 'node:module'

export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context)
  } catch (err) {
    if (err?.code !== 'ERR_MODULE_NOT_FOUND' && err?.code !== 'ERR_UNSUPPORTED_DIR_IMPORT') throw err
    if (!specifier.startsWith('.') && !specifier.startsWith('/')) throw err
    const base = new URL(specifier, context.parentURL ?? `file://${process.cwd()}/`)
    for (const suffix of ['.ts', '.tsx', '/index.ts']) {
      const href = `${base.href}${suffix}`
      try {
        if (existsSync(fileURLToPath(href))) {
          return { url: href, shortCircuit: true, format: 'module' }
        }
      } catch {
        // 继续尝试下一个候选
      }
    }
    throw err
  }
}

export async function load(url, context, nextLoad) {
  if (url.endsWith('.ts') || url.endsWith('.tsx')) {
    const source = readFileSync(fileURLToPath(url), 'utf8')
    const js = stripTypeScriptTypes(source, { mode: 'strip' })
    return { format: 'module', source: js, shortCircuit: true }
  }
  return nextLoad(url, context)
}
