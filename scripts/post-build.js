#!/usr/bin/env node
/**
 * 复制静态资源到 standalone（替代 shell cp，Windows 兼容；整改任务书 8.2）
 *
 * 失败必须 fail-fast：此前源目录不存在时静默 return 并打印成功，
 * 导致 `npm start` 依赖的 .next/standalone/server.js 缺失却毫无提示。
 */
const fs = require('fs')
const path = require('path')
const root = path.resolve(__dirname, '..')

// desktop 导出模式（output: 'export'）产出 out/，不存在 standalone，直接跳过
if (process.env.BUILD_TARGET === 'desktop') {
  console.log('[post-build] BUILD_TARGET=desktop（静态导出），跳过 standalone 复制')
  process.exit(0)
}

const src = path.join(root, '.next', 'static')
const dst = path.join(root, '.next', 'standalone', '.next', 'static')
const pub = path.join(root, 'public')
const pubDst = path.join(root, '.next', 'standalone', 'public')

function copyRecursive(from, to) {
  if (!fs.existsSync(from)) {
    throw new Error(`[post-build] 源目录不存在：${from}（next build 是否成功？）`)
  }
  fs.mkdirSync(to, { recursive: true })
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const f = path.join(from, entry.name)
    const t = path.join(to, entry.name)
    if (entry.isDirectory()) copyRecursive(f, t)
    else fs.copyFileSync(f, t)
  }
}

try {
  copyRecursive(src, dst)
  // public/ 可能不存在（可选目录），存在才复制
  if (fs.existsSync(pub)) copyRecursive(pub, pubDst)
  else console.log('[post-build] 未找到 public/，跳过')

  // 产物完整性校验：package.json 的 start 脚本依赖该文件
  const serverEntry = path.join(root, '.next', 'standalone', 'server.js')
  if (!fs.existsSync(serverEntry)) {
    console.error(`[post-build] 缺少 ${serverEntry}，构建产物不完整`)
    process.exit(1)
  }
  console.log('[post-build] static + public copied to standalone')
} catch (err) {
  console.error(String(err && err.message ? err.message : err))
  process.exit(1)
}
