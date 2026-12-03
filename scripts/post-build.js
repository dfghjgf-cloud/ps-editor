#!/usr/bin/env node
/** 复制静态资源到 standalone（替代 shell cp，Windows 兼容；整改任务书 8.2） */
const fs = require('fs')
const path = require('path')
const root = path.resolve(__dirname, '..')
const src = path.join(root, '.next', 'static')
const dst = path.join(root, '.next', 'standalone', '.next', 'static')
const pub = path.join(root, 'public')
const pubDst = path.join(root, '.next', 'standalone', 'public')
function copyRecursive(from, to) {
  if (!fs.existsSync(from)) return
  fs.mkdirSync(to, { recursive: true })
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const f = path.join(from, entry.name)
    const t = path.join(to, entry.name)
    if (entry.isDirectory()) copyRecursive(f, t)
    else fs.copyFileSync(f, t)
  }
}
copyRecursive(src, dst)
copyRecursive(pub, pubDst)
console.log('[post-build] static + public copied to standalone')
