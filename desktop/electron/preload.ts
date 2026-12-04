/**
 * desktop/electron/preload.ts — PS-Editor 预加载脚本（任务级窄接口）
 *
 * 对照整改任务书 7：
 *   - 只用 contextBridge 暴露任务级窄接口，禁止整体暴露 ipcRenderer；
 *   - 不暴露任何 Node 内置模块（fs / path / process 一律不进渲染进程）；
 *   - 所有跨进程数据走 ipcRenderer.invoke（主进程 ipcMain.handle），返回 { ok, error } 结构；
 *   - 新增：ready / setTitle / onConfirmClose / respondConfirmClose（未保存确认闭环）。
 */
import { contextBridge, ipcRenderer } from 'electron'

/** 暴露给渲染进程 window.psDesktop 的窄接口契约（两端类型对齐） */
export interface PsDesktopApi {
  /** 桌面壳标志位；Web 环境下该属性不存在 */
  readonly isDesktop: true
  /** 当前版本号 */
  readonly version: string
  /**
   * 订阅原生菜单命令（主进程只转发命令 id，如 'new-doc' / 'adj-direct:brightness-contrast'）。
   * 返回取消订阅函数（渲染进程卸载/重挂载时调用，避免重复订阅）。
   */
  onMenuCommand: (callback: (command: string) => void) => () => void
  /** 渲染进程就绪通知（主进程开始转发菜单命令） */
  ready: () => void
  /**
   * 原生“存储”对话框：写入工程文件。
   * 返回 { ok: true, path } / { ok: false, error }（error='cancel' 表示用户取消）。
   *
   * 注意（P2-18）：该接口**不是**死 API —— src/lib/editor/store.ts 的 downloadBlob()
   * 在检测到 window.psDesktop 时会调用 saveFile（「导出全部工具预设」按钮的桌面分支）。
   * 由于调用方位于 src/ 且不在本次改动范围内，这里保留；删除会让该按钮在桌面版抛
   * TypeError（desktop.saveFile is not a function）。真正的死 API 是 openFile，已删除。
   */
  saveFile: (name: string, base64: string) => Promise<{ ok: boolean; path?: string; error?: string }>
  /**
   * 原生“导出”对话框：写入图像/工程文件（base64 内容）。
   * 返回 { ok: true, path } / { ok: false, error }。
   */
  exportFile: (content: string, filename: string, mime: string) => Promise<{ ok: boolean; path?: string; error?: string }>
  /** 更新窗口标题（含未保存 *，主进程同步 Dock/任务栏） */
  setTitle: (title: string) => void
  /** 主进程 close 请求确认回调；返回取消订阅函数 */
  onConfirmClose: (cb: () => void) => () => void
  /** 最近文件（主进程读取后推送 { name, base64 }）；返回取消订阅函数 */
  onOpenRecentFile: (cb: (file: { name: string; base64: string }) => void) => () => void
  /** 响应 close 确认：action = save | discard */
  respondConfirmClose: (action: 'save' | 'discard') => void
}

const psDesktopApi: PsDesktopApi = {
  isDesktop: true,
  version: '1.0.0',
  onMenuCommand: (callback: (command: string) => void): (() => void) => {
    const handler = (_event: unknown, command: string): void => {
      callback(command)
    }
    ipcRenderer.on('ps:menu-command', handler)
    return (): void => {
      ipcRenderer.removeListener('ps:menu-command', handler)
    }
  },
  ready: (): void => {
    ipcRenderer.send('ps:renderer-ready')
  },
  saveFile: (name: string, base64: string): Promise<{ ok: boolean; path?: string; error?: string }> =>
    ipcRenderer.invoke('ps:save-file', name, base64),
  exportFile: (content: string, filename: string, mime: string): Promise<{ ok: boolean; path?: string; error?: string }> =>
    ipcRenderer.invoke('ps:export-file', content, filename, mime),
  setTitle: (title: string): void => {
    ipcRenderer.send('ps:set-title', title)
  },
  // 返回取消订阅函数：StrictMode 下 effect 双执行会重复注册监听器
  onConfirmClose: (cb: () => void): (() => void) => {
    const handler = (): void => cb()
    ipcRenderer.on('ps:confirm-close', handler)
    return (): void => {
      ipcRenderer.removeListener('ps:confirm-close', handler)
    }
  },
  onOpenRecentFile: (cb: (file: { name: string; base64: string }) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, file: { name: string; base64: string }): void => cb(file)
    ipcRenderer.on('ps:open-recent-file', handler)
    return (): void => {
      ipcRenderer.removeListener('ps:open-recent-file', handler)
    }
  },
  respondConfirmClose: (action: 'save' | 'discard'): void => {
    ipcRenderer.send('ps:confirm-close-response', action)
  },
}

contextBridge.exposeInMainWorld('psDesktop', psDesktopApi)

declare global {
  interface Window {
    psDesktop?: PsDesktopApi
  }
}
