# PS-Editor 桌面壳（Electron）

Windows 桌面版外壳：主进程 `electron/main.ts`、预加载 `electron/preload.ts`、
原生菜单模型 `menu-model.json`（由根目录 `scripts/sync-menu.ts` 生成，勿手改）。

## 构建与运行

```bash
# 1. 先产出渲染层静态文件（根目录执行，BUILD_TARGET=desktop → next output: 'export' → out/）
npm run build:desktop

# 2. 安装桌面壳依赖（desktop/ 有独立的 package.json）
cd desktop && npm install

# 3a. 开发模式：连接根目录的 next dev server（需先在根目录 npm run dev）
npm run dev            # 等价于 cross-env PS_DEV_URL=http://localhost:3000 electron dist/main.js

# 3b. 打包安装包（NSIS + portable，产物在 desktop/release/）
npm run dist
```

`electron-builder.yml` 的 `extraResources` 会把根目录 `out/` 拷贝为
`resources/renderer/`，把 `menu-model.json` 拷贝到 `resources/`。
主进程生产模式加载 `resources/renderer/index.html`（`file://`）。

## 图标（已知限制 / 如何自定义）

本仓库**不提交二进制资源**，因此 `electron-builder.yml` 里的 `win.icon` 默认是
注释状态：

```yaml
# icon: build/icon.png
```

未配置图标时 electron-builder 会回退到 Electron 默认图标，构建正常完成。
（旧配置硬指向 `build/icon.png`，但仓库里没有 `desktop/build/` 目录，会持续刷
warning，严格模式下可能直接失败 —— 故改为注释。）

**自定义图标**：放置 `desktop/build/icon.png`（PNG，建议 256×256），
然后取消 `electron-builder.yml` 中 `icon: build/icon.png` 那一行的注释。

## 安全模型（P2-16）

`webPreferences` 固定为 `contextIsolation: true`、`nodeIntegration: false`、
`sandbox: true`；preload 只经 `contextBridge` 暴露任务级窄接口，不透出 `ipcRenderer`。

主进程另有两道导航护栏：

- **`setWindowOpenHandler`** —— `window.open()` / `target="_blank"` 一律 `deny`；
  若目标是 `http(s)`，改用 `shell.openExternal` 交给系统浏览器（仅放行 http/https，
  `file:` / `javascript:` / 自定义 scheme 一律不外抛）。
- **`will-navigate`** —— 主框架只允许两类导航：dev 模式下 `PS_DEV_URL` 的 origin
  （Next dev server + HMR 整页刷新），以及生产模式下 `renderer/` 目录内的 `file://`。
  其余全部 `preventDefault()` 并记入 `crash.log`。

`will-navigate` 不会为 `loadURL` / `loadFile` 等**程序化**导航触发，因此拦截它
不会影响首屏加载。

### CSP 与其已知限制

CSP 由主进程 `session.defaultSession.webRequest.onHeadersReceived` 注入，策略见
`main.ts` 的 `buildContentSecurityPolicy()`。

> **已知限制**：生产模式用 `win.loadFile()` 以 `file://` 加载页面，而
> `onHeadersReceived` **不会**为 `file://` 请求触发（本地文件没有 HTTP 响应头），
> 所以该 CSP 只在 http(s) 部署（含 dev server）下生效。生产模式的防护实际依赖
> 本地打包资源、上述导航护栏、以及 contextIsolation + sandbox。
> 若将来要在 `file://` 下强制 CSP，正确做法是构建期向 `out/index.html` 注入
> `<meta http-equiv="Content-Security-Policy">`（本仓库未做，属已知缺口）。

CSP 中几项**不能收紧**，否则编辑器功能会坏：

| 指令 | 为何必须保留 |
| --- | --- |
| `worker-src 'self' blob:` | 滤镜走 Web Worker（`filterWorkerClient` 用 `new Worker(new URL('./filter.worker.ts', import.meta.url))`），打包后可能落在 `blob:` URL 上 |
| `img-src 'self' data: blob:` | 图层位图经 `URL.createObjectURL(blob:)` 与 `canvas.toDataURL(data:)` 承载；禁掉会让「打开图像 / 置入 / 图层缩略图」直接白屏 |
| `style-src 'self' 'unsafe-inline'` | Tailwind 运行时与 Radix 组件写内联 `style` |
| `connect-src ws: wss:` | next dev 的 HMR WebSocket |
| dev 下 `script-src 'unsafe-eval'` | Next 的 React Refresh / source map 需要 `eval`；生产模式不含该项 |

## 已知限制汇总

- 自动更新未接入：`electron-updater` 未加入依赖以精简安装体积，
  `electron-builder.yml` 的 `publish` 为占位地址，`main.ts` 的 `checkForUpdates()` 为 no-op。
- 托盘图标依赖 `build/icon.png`；缺失时用 `nativeImage.createEmpty()` 占位，托盘功能可选。
- 原生模块（Rust `.node`）需按 Electron ABI 重编：`npx electron-rebuild -f -w <module>`。
