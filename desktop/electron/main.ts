/**
 * desktop/electron/main.ts — PS-Editor 桌面壳主进程
 *
 * 对照 upload/PSEditor.txt 第三阶段.1：
 *   主进程负责原生 Menu 菜单树、文件系统、窗口与托盘、单例锁、自动更新、崩溃日志。
 * 对照 第三阶段.6 安全硬约束：
 *   contextIsolation:true、sandbox:true、nodeIntegration:false，IPC 只用 invoke/handle，
 *   渲染进程不直接 require 任何 Node 内置模块（preload 窄接口见 electron/preload.ts）。
 *
 * 命令执行约定：主进程只转发命令 id（ps:menu-command），命令的真正执行在渲染进程
 * （window.psDesktop.onMenuCommand 回调 → 编辑器 store.runCommand / 视图命令），见 docs/ELECTRON.md。
 */
import { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, session, shell } from 'electron'
import type { IpcMainEvent, IpcMainInvokeEvent, MenuItemConstructorOptions, NativeImage } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import { pathToFileURL } from 'url'

// ---------- 菜单模型类型（desktop/menu-model.json，由 scripts/sync-menu.ts 生成） ----------

/** 单个菜单条目：普通项 / 分隔线 / 子菜单 */
interface MenuEntryModel {
  label?: string
  command?: string
  accelerator?: string
  type?: string
  disabled?: boolean
  items?: MenuEntryModel[]
}

/** 一个主菜单（如 文件 / 编辑 / 图像 …） */
interface MenuModel {
  label: string
  items: MenuEntryModel[]
}

// ---------- 崩溃日志（spec 第三阶段.1） ----------

/** 追加一行到 userData/crash.log；日志本身绝不能让应用崩溃，故整体 try/catch 吞错 */
function appendCrashLog(kind: string, detail: string): void {
  try {
    const line = `[${new Date().toISOString()}] [${kind}] ${detail}${detail.endsWith('\n') ? '' : '\n'}`
    fs.appendFileSync(path.join(app.getPath('userData'), 'crash.log'), line, 'utf-8')
  } catch {
    // 日志写入失败时静默（例如 userData 目录尚未就绪）
  }
}

/** 读取 process.resourcesPath（打包后为 resources 目录）；未打包或类型环境差异时返回 null */
function resourcesDir(): string | null {
  const proc = process as unknown as { resourcesPath?: string }
  const dir = proc.resourcesPath
  return typeof dir === 'string' && dir !== '' ? dir : null
}

// ---------- 菜单模型加载与校验 ----------

function parseEntries(raw: unknown[]): MenuEntryModel[] {
  const out: MenuEntryModel[] = []
  for (const entry of raw) {
    const item = entry as {
      label?: unknown
      command?: unknown
      accelerator?: unknown
      type?: unknown
      disabled?: unknown
      items?: unknown
    }
    if (item.type === 'separator') {
      out.push({ type: 'separator' })
      continue
    }
    if (typeof item.label !== 'string') continue
    const parsed: MenuEntryModel = { label: item.label }
    if (typeof item.command === 'string') parsed.command = item.command
    if (typeof item.accelerator === 'string') parsed.accelerator = item.accelerator
    if (item.disabled === true) parsed.disabled = true
    if (Array.isArray(item.items)) parsed.items = parseEntries(item.items)
    out.push(parsed)
  }
  return out
}

function parseMenuModel(raw: unknown): MenuModel[] {
  if (!Array.isArray(raw)) return []
  const menus: MenuModel[] = []
  for (const menu of raw) {
    const candidate = menu as { label?: unknown; items?: unknown }
    if (typeof candidate.label !== 'string' || !Array.isArray(candidate.items)) continue
    menus.push({ label: candidate.label, items: parseEntries(candidate.items) })
  }
  return menus
}

/** 依次尝试候选路径读取 menu-model.json；全部失败返回空数组（主菜单退化为最小 File/Edit） */
function loadMenuModel(): MenuModel[] {
  const candidates: string[] = [
    path.join(app.getAppPath(), 'menu-model.json'),
    path.join(__dirname, '..', 'menu-model.json'),
  ]
  const resources = resourcesDir()
  if (resources !== null) candidates.push(path.join(resources, 'menu-model.json'))
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(candidate, 'utf-8'))
      const model = parseMenuModel(parsed)
      if (model.length > 0) return model
    } catch {
      // 尝试下一个候选路径
    }
  }
  return []
}

// ---------- 命令转发（主进程只转发 id，不执行业务命令） ----------

function dispatchCommand(command: string, win: BrowserWindow): void {
  if (command === '') return
  if (command === 'app-quit') {
    // 主进程本地命令：退出应用（桌面增强项，Web 版菜单中该项灰置）
    app.quit()
    return
  }
  win.webContents.send('ps:menu-command', command)
}

// ---------- 原生菜单（spec 第三阶段.1：原生 Menu 菜单树） ----------

function toMenuItems(entries: MenuEntryModel[], win: BrowserWindow): MenuItemConstructorOptions[] {
  const out: MenuItemConstructorOptions[] = []
  for (const entry of entries) {
    if (entry.type === 'separator') {
      out.push({ type: 'separator' })
      continue
    }
    const label = entry.label
    if (label === undefined) continue
    if (entry.items !== undefined && entry.items.length > 0) {
      out.push({ label, submenu: toMenuItems(entry.items, win) })
      continue
    }
    const command = entry.command ?? ''
    out.push({
      label,
      accelerator: entry.accelerator,
      enabled: entry.disabled !== true,
      click: (): void => dispatchCommand(command, win),
    })
  }
  return out
}

/** menu-model.json 缺失/为空时的最小兜底菜单 */
function fallbackMenuTemplate(win: BrowserWindow): MenuItemConstructorOptions[] {
  return [
    {
      label: '文件',
      submenu: [
        { label: '新建…', accelerator: 'CmdOrCtrl+N', click: (): void => dispatchCommand('new-doc', win) },
        { label: '打开…', accelerator: 'CmdOrCtrl+O', click: (): void => dispatchCommand('open', win) },
        { type: 'separator' },
        { label: '存储', accelerator: 'CmdOrCtrl+S', click: (): void => dispatchCommand('save', win) },
        { type: 'separator' },
        { label: '退出', click: (): void => app.quit() },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { label: '还原', accelerator: 'CmdOrCtrl+Z', click: (): void => dispatchCommand('undo', win) },
        { label: '重做', accelerator: 'CmdOrCtrl+Shift+Z', click: (): void => dispatchCommand('redo', win) },
        { type: 'separator' },
        { label: '剪切', accelerator: 'CmdOrCtrl+X', click: (): void => dispatchCommand('cut', win) },
        { label: '拷贝', accelerator: 'CmdOrCtrl+C', click: (): void => dispatchCommand('copy', win) },
        { label: '粘贴', accelerator: 'CmdOrCtrl+V', click: (): void => dispatchCommand('paste', win) },
      ],
    },
  ]
}

function buildNativeMenu(model: MenuModel[], win: BrowserWindow): void {
  if (model.length === 0) {
    Menu.setApplicationMenu(Menu.buildFromTemplate(fallbackMenuTemplate(win)))
    return
  }
  const template: MenuItemConstructorOptions[] = model.map(menu => {
    // 文件菜单注入“打开最近文件”（整改任务书 7.2）
    if (menu.label === '文件' && recentPaths.length > 0) {
      const items = [...toMenuItems(menu.items, win)]
      const sepIdx = items.findIndex(i => i.type === 'separator' || i.label === '存储为…')
      const recent: MenuItemConstructorOptions = {
        label: '打开最近文件',
        submenu: recentPaths.map(p => ({
          label: path.basename(p),
          click: (): void => {
            // 主进程读文件 → 渲染进程 loadProject / 解码图像
            void fs.promises.readFile(p).then((data) => {
              win.webContents.send('ps:open-recent-file', { name: path.basename(p), base64: data.toString('base64') })
            }).catch((err) => appendCrashLog('open-recent', String(err)))
          },
        })),
      }
      if (sepIdx >= 0) items.splice(sepIdx, 0, recent, { type: 'separator' })
      return { label: menu.label, submenu: items }
    }
    return { label: menu.label, submenu: toMenuItems(menu.items, win) }
  })
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// ---------- 文件对话框 IPC（spec 第三阶段.6：IPC 只用 invoke/handle） ----------

const PROJECT_FILTERS: Array<{ name: string; extensions: string[] }> = [
  { name: 'PS-Editor 工程', extensions: ['psed.json', 'pse'] },
  { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] },
]

/** 兼容渲染进程传来的纯 base64 与 data URL（data:...;base64,xxxx）两种形态 */
function decodeBase64Payload(input: string): Buffer {
  const match = /^data:[^;,]+;base64,([\s\S]*)$/.exec(input)
  const pure = match ? match[1] ?? input : input
  return Buffer.from(pure, 'base64')
}

/** 优先从事件来源定位窗口（整改任务书 7.4：多窗口不再错位） */
function currentWindow(event?: Electron.IpcMainInvokeEvent): BrowserWindow | null {
  if (event) {
    const fromSender = BrowserWindow.fromWebContents(event.sender)
    if (fromSender) return fromSender
  }
  const first = BrowserWindow.getAllWindows()[0]
  return first ?? null
}

/** IPC 统一返回结构（整改任务书 7.3：错误必须让渲染进程可感知） */
type IpcResult = { ok: true; path?: string } | { ok: false; error: string }

function registerIpcHandlers(): void {
  ipcMain.handle(
    'ps:save-file',
    async (event: IpcMainInvokeEvent, rawName: unknown, rawBase64: unknown): Promise<IpcResult> => {
      try {
        if (typeof rawName !== 'string' || typeof rawBase64 !== 'string') return { ok: false, error: '参数类型错误' }
        const win = currentWindow(event)
        if (!win) return { ok: false, error: '无活动窗口' }
        const result = await dialog.showSaveDialog(win, {
          title: '存储工程文件',
          defaultPath: rawName,
          filters: PROJECT_FILTERS,
        })
        if (result.canceled || result.filePath === undefined) return { ok: false, error: 'cancel' }
        await fs.promises.writeFile(result.filePath, decodeBase64Payload(rawBase64))
        appendRecentPath(rawName)
        return { ok: true, path: result.filePath }
      } catch (err) {
        appendCrashLog('ps:save-file', String(err))
        return { ok: false, error: String(err) }
      }
    },
  )

  // 注意（P2-18）：`ps:open-file` 处理器已删除 —— 渲染进程从未调用过它。
  // 「打开」实际走渲染进程内的 FileOpenDialog（<input type="file">），
  // 「最近文件」走下方 buildNativeMenu 里的 ps:open-recent-file 推送，均不依赖该频道。
  // `ps:save-file` 保留：store.ts 的 downloadBlob() 在桌面版仍会调用（导出全部工具预设）。

  ipcMain.handle(
    'ps:export-file',
    async (event: IpcMainInvokeEvent, rawContent: unknown, rawName: unknown, mime: unknown): Promise<IpcResult> => {
      try {
        if (typeof rawName !== 'string' || typeof rawContent !== 'string') return { ok: false, error: '参数类型错误' }
        void mime
        const win = currentWindow(event)
        if (!win) return { ok: false, error: '无活动窗口' }
        const ext = path.extname(rawName).replace('.', '') || 'png'
        const result = await dialog.showSaveDialog(win, {
          title: '导出文件',
          defaultPath: rawName,
          filters: [{ name: '文件', extensions: [ext] }],
        })
        if (result.canceled || result.filePath === undefined) return { ok: false, error: 'cancel' }
        await fs.promises.writeFile(result.filePath, decodeBase64Payload(rawContent))
        return { ok: true, path: result.filePath }
      } catch (err) {
        appendCrashLog('ps:export-file', String(err))
        return { ok: false, error: String(err) }
      }
    },
  )

  // 未保存确认闭环：主进程拦截 close → 询问渲染进程 → 按响应决定关闭。
  // 注意：该频道的唯一监听器在 requestCloseConfirm 里通过 ipcMain.once 注册，
  // 此处不再重复注册（曾因 on + once 双处理器竞争导致关闭时机不可控）。
  ipcMain.on('ps:set-title', (event: IpcMainEvent, title: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win && typeof title === 'string') win.setTitle(title)
  })

  // 渲染进程就绪
  ipcMain.on('ps:renderer-ready', (event: IpcMainEvent) => {
    void event
  })
}

// ---------- 最近文件（整改任务书 7.2） ----------
const recentPaths: string[] = []
function appendRecentPath(p: string): void {
  const i = recentPaths.indexOf(p)
  if (i >= 0) recentPaths.splice(i, 1)
  recentPaths.unshift(p)
  if (recentPaths.length > 10) recentPaths.pop()
}

/** 未保存确认：拦截 close，向渲染进程请求确认 */
/**
 * 未保存确认：拦截 close → 向渲染进程询问 → 按响应决定是否关闭。
 *
 * 语义约定（渲染进程侧对应 FileDialogs.tsx 的 ConfirmCloseDialog）：
 *   - 'save'    渲染进程**已完成写盘**后才发送，主进程收到即可安全 destroy
 *   - 'discard' 用户选择不保存，直接 destroy
 *   - 3s 内无响应（渲染进程崩溃/挂起）→ 放行关闭，避免窗口关不掉
 */
function requestCloseConfirm(win: BrowserWindow): void {
  let settled = false
  let timer: NodeJS.Timeout | null = null
  const finish = (): void => {
    if (settled) return
    settled = true
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    if (!win.isDestroyed()) win.destroy()
  }
  // 只监听一次；save/discard 语义不同但关闭动作相同，区别在于渲染进程是否已落盘
  ipcMain.once('ps:confirm-close-response', (_e: unknown, action: unknown) => {
    if (action === 'save' || action === 'discard') finish()
  })
  win.webContents.send('ps:confirm-close')
  // 渲染进程无响应 → 放行关闭（崩溃/挂起时不能让窗口关不掉）
  timer = setTimeout(finish, 3000)
}

// ---------- 自动更新接入位（spec 第三阶段.1 / 第三阶段.7） ----------

/**
 * 自动更新：electron-builder.yml 已含 publish: { provider: generic, url: 占位 } 配置；
 * electron-updater 未加入 devDependencies 以精简安装体积。
 * 接入步骤：cd desktop && npm i electron-updater，然后在下方取消注释并替换真实更新服务器地址：
 *   import { autoUpdater } from 'electron-updater'
 *   void autoUpdater.checkForUpdatesAndNotify()
 */
function checkForUpdates(): void {
  // 接入位：暂为 no-op，见上方注释
}

// ---------- 托盘（spec 第三阶段.1：窗口与托盘） ----------

let tray: Tray | null = null

function showWindow(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function createTray(win: BrowserWindow): void {
  try {
    const iconPath = path.join(app.getAppPath(), 'build', 'icon.png')
    let icon: NativeImage
    if (fs.existsSync(iconPath)) {
      icon = nativeImage.createFromPath(iconPath)
    } else {
      // 未提供 build/icon.png 时使用空位图占位（托盘为可选项，失败不影响主流程）
      icon = nativeImage.createEmpty()
    }
    const trayMenu = Menu.buildFromTemplate([
      { label: '显示窗口', click: (): void => showWindow(win) },
      { type: 'separator' },
      { label: '退出', click: (): void => app.quit() },
    ])
    tray = new Tray(icon)
    tray.setContextMenu(trayMenu)
    tray.setToolTip('PS-Editor')
    tray.on('click', () => showWindow(win))
  } catch (err) {
    appendCrashLog('tray-init', String(err))
    tray = null
  }
}

// ---------- Web 安全护栏（P2-16） ----------

/** 解析 URL；非法输入返回 null（渲染进程可能传入任意字符串，不能让它抛异常） */
function parseUrl(target: string): URL | null {
  try {
    return new URL(target)
  } catch {
    return null
  }
}

/** dev server 的 origin（PS_DEV_URL）；未设置或非法时返回 null，表示当前不是 dev 模式 */
function devOrigin(): string | null {
  const devUrl = process.env.PS_DEV_URL
  if (typeof devUrl !== 'string' || devUrl === '') return null
  const parsed = parseUrl(devUrl)
  return parsed === null ? null : parsed.origin
}

/**
 * 生产模式 renderer 目录的 file:// 前缀（带结尾斜杠，保证前缀匹配不会跨目录）。
 * 打包后为 resources/renderer/；未打包直接跑 dist/main.js 时回退到仓库根 out/。
 */
function rendererFileRoots(): string[] {
  const dirs: string[] = []
  const resources = resourcesDir()
  if (resources !== null) dirs.push(path.join(resources, 'renderer'))
  dirs.push(path.join(__dirname, '..', '..', 'out'))
  // pathToFileURL 会做百分号转义，与 new URL(...).href 的编码一致（路径含空格/中文时也能正确比对）
  return dirs.map(dir => pathToFileURL(dir + path.sep).href)
}

/**
 * 是否允许主框架导航到该 URL。
 * 只放行两类：
 *   - dev：PS_DEV_URL 指向的 origin（Next dev server，含 HMR 整页刷新）
 *   - prod：renderer 目录内的 file:// 文档（index.html 自身及其重载）
 * 其余（外部 http(s)、其它协议、目录外的 file://）一律拦截。
 */
function isAllowedNavigationUrl(target: string): boolean {
  const parsed = parseUrl(target)
  if (parsed === null) return false
  const dev = devOrigin()
  if (dev !== null && parsed.origin === dev) return true
  if (parsed.protocol === 'file:') {
    const href = parsed.href
    return rendererFileRoots().some(root => href.startsWith(root))
  }
  return false
}

/** 仅 http(s) 才允许交给系统浏览器；其它协议（file:/javascript:/自定义 scheme）一律不外抛 */
function isExternalHttpUrl(target: string): boolean {
  const parsed = parseUrl(target)
  return parsed !== null && (parsed.protocol === 'http:' || parsed.protocol === 'https:')
}

/**
 * CSP 注入（P2-16）。
 *
 * 已知限制（务必知晓）：生产模式窗口用 `win.loadFile()` 以 `file://` 加载
 * `resources/renderer/index.html`，而 `webRequest.onHeadersReceived` **不会**为
 * `file://` 请求触发（本地文件读取没有 HTTP 响应头），所以本 CSP 在生产模式下不生效。
 * 生产模式的防护实际依赖：渲染进程只加载打包内的本地文件（无远程脚本入口）、
 * will-navigate / setWindowOpenHandler 已阻断外部导航、以及 contextIsolation + sandbox。
 * 若将来要在 file:// 下强制 CSP，正确做法是构建期向 out/index.html 注入
 * `<meta http-equiv="Content-Security-Policy">`（本仓库未做，属于已知缺口）。
 *
 * 必须保留的放行项（收紧会直接弄坏编辑器功能）：
 *   - worker-src 'self' blob:  —— 滤镜走 Web Worker（filterWorkerClient 用
 *     `new Worker(new URL('./filter.worker.ts', import.meta.url))`），打包后可能落在 blob: URL 上
 *   - img-src 'self' data: blob: —— 图层位图经 URL.createObjectURL(blob:) 与
 *     canvas.toDataURL(data:) 承载，禁掉会让「打开图像/置入/图层缩略图」直接白屏
 *   - style-src 'unsafe-inline' —— Tailwind 运行时与 Radix 组件写内联 style
 *   - connect-src ws: wss: —— next dev 的 HMR WebSocket
 */
function buildContentSecurityPolicy(): string {
  // dev 模式（PS_DEV_URL 存在）必须放宽 script-src：
  //   - Next App Router 的 HTML 里带内联 `<script>self.__next_f.push(...)</script>`
  //     （RSC flight 数据流），没有 'unsafe-inline' 会被直接拦掉 → 白屏；
  //   - React Refresh / source map 需要 'unsafe-eval'，否则热更新失效。
  // 生产（http 部署）保持严格，不含这两项。
  const isDev = devOrigin() !== null
  const scriptSrc = isDev
    ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
    : "script-src 'self'"
  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' ws: wss:",
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; ')
}

/** 为 http(s) 响应注入 CSP 头（file:// 场景的限制见 buildContentSecurityPolicy 注释） */
function installCsp(): void {
  try {
    session.defaultSession.webRequest.onHeadersReceived(
      (details: Electron.OnHeadersReceivedListenerDetails, callback: (response: Electron.HeadersReceivedResponse) => void): void => {
        const parsed = parseUrl(details.url)
        // 只处理 http(s)：file:// 不经过 webRequest 的响应头回调，这里显式跳过避免误判
        if (parsed === null || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
          callback({})
          return
        }
        const headers: Record<string, string[]> = { ...(details.responseHeaders ?? {}) }
        // 大小写不敏感地覆盖已有 CSP（保留服务端已下发的其它响应头）
        for (const key of Object.keys(headers)) {
          if (key.toLowerCase() === 'content-security-policy') delete headers[key]
        }
        headers['Content-Security-Policy'] = [buildContentSecurityPolicy()]
        callback({ responseHeaders: headers })
      },
    )
  } catch (err) {
    appendCrashLog('csp-install', String(err))
  }
}

/**
 * 给单个窗口挂上导航/新窗口护栏（P2-16）：
 *   - setWindowOpenHandler：window.open / target=_blank 一律 deny，外部 http(s) 交给系统浏览器
 *   - will-navigate：主框架被导航到非白名单 URL 时 preventDefault
 * 注意：will-navigate 不会为 loadURL / loadFile 等**程序化**导航触发，所以拦它不会影响首屏加载。
 */
function installWebSecurityGuards(win: BrowserWindow): void {
  const wc = win.webContents
  wc.setWindowOpenHandler((details: Electron.HandlerDetails): Electron.WindowOpenHandlerResponse => {
    if (isExternalHttpUrl(details.url)) {
      void shell.openExternal(details.url).catch((err: unknown) => appendCrashLog('open-external', String(err)))
    }
    return { action: 'deny' }
  })
  wc.on('will-navigate', (details: Electron.Event<Electron.WebContentsWillNavigateEventParams>) => {
    if (isAllowedNavigationUrl(details.url)) return
    details.preventDefault()
    appendCrashLog('will-navigate-blocked', details.url)
  })
  // 新窗口即使被 allow 也要继承同样的安全偏好（当前恒 deny，此处作为兜底防线）
  wc.on('did-create-window', (child: BrowserWindow) => {
    installWebSecurityGuards(child)
  })
}

// ---------- 窗口（spec 第三阶段.1） ----------

let mainWindow: BrowserWindow | null = null

function loadRenderer(win: BrowserWindow): void {
  const devUrl = process.env.PS_DEV_URL
  if (typeof devUrl === 'string' && devUrl !== '') {
    // 开发模式：加载根目录 next dev server
    void win.loadURL(devUrl)
    return
  }
  const resources = resourcesDir()
  if (resources !== null && fs.existsSync(path.join(resources, 'renderer', 'index.html'))) {
    // 生产模式：electron-builder extraResources 将根目录 out/ 拷贝为 resources/renderer/
    void win.loadFile(path.join(resources, 'renderer', 'index.html'))
    return
  }
  // 兜底：未打包（直接 electron dist/main.js）时查找仓库根目录 out/index.html
  try {
    void win.loadFile(path.join(__dirname, '..', '..', 'out', 'index.html'))
  } catch (err) {
    appendCrashLog('renderer-load', String(err))
  }
  win.webContents.on(
    'did-fail-load',
    (_event: unknown, errorCode: number, errorDescription: string, validatedURL: string) => {
      appendCrashLog('renderer-load', `code=${errorCode} desc=${errorDescription} url=${validatedURL}`)
    },
  )
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    backgroundColor: '#1e1e1e',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })
  win.once('ready-to-show', () => win.show())
  // P2-16：安全护栏必须在加载任何内容之前挂好（loadRenderer 在其后调用）
  installWebSecurityGuards(win)
  win.on('close', (e: Electron.Event) => {
    // 渲染进程判定有未保存修改时弹确认（Editor 通过 ps:confirm-close 响应）
    e.preventDefault()
    requestCloseConfirm(win)
  })
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })
  loadRenderer(win)
  return win
}

// ---------- 应用生命周期：单例锁（spec 第三阶段.1） ----------

const gotSingleInstanceLock = app.requestSingleInstanceLock()

if (!gotSingleInstanceLock) {
  // 已有实例在运行：直接退出，由既有实例接收 second-instance 事件并聚焦窗口
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = mainWindow
    if (win) showWindow(win)
  })

  app.whenReady().then(() => {
    // P2-16：CSP 必须在窗口创建前装到 defaultSession 上，否则首个响应拿不到头
    installCsp()
    const win = createWindow()
    mainWindow = win
    buildNativeMenu(loadMenuModel(), win)
    registerIpcHandlers()
    createTray(win)
    checkForUpdates()
  })

  // Windows 语义：关闭全部窗口即退出应用
  app.on('window-all-closed', () => {
    app.quit()
  })

  app.on('before-quit', () => {
    if (tray) {
      tray.destroy()
      tray = null
    }
  })

  // 崩溃日志（spec 第三阶段.1）；参数用结构化最小类型标注（与 Electron 官方事件签名兼容）
  // App 的 render-process-gone 监听签名为 (event, webContents, details)，故保留第二个占位参数
  app.on(
    'render-process-gone',
    (_event: unknown, _webContents: unknown, details: { reason: string; exitCode: number }) => {
      appendCrashLog('render-process-gone', `${details.reason} exitCode=${details.exitCode}`)
    },
  )
  app.on(
    'child-process-gone',
    (_event: unknown, details: { type: string; reason: string; exitCode: number }) => {
      appendCrashLog('child-process-gone', `${details.type} ${details.reason} exitCode=${details.exitCode}`)
    },
  )
  process.on('uncaughtException', (err: Error) => {
    appendCrashLog('uncaughtException', err.stack ?? err.message)
  })
}
