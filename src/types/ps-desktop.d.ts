/**
 * window.psDesktop 全局类型（桌面壳 preload 窄接口）
 * Web 版运行时该字段为 undefined，所有调用点必须判空。
 *
 * 与 desktop/electron/preload.ts 的 PsDesktopApi 保持一致；
 * 订阅类接口一律返回取消订阅函数（StrictMode 双挂载不会泄漏监听器）。
 */
export {}

declare global {
  interface Window {
    psDesktop?: {
      /** 桌面壳标志位；Web 环境下该属性不存在 */
      readonly isDesktop: true
      /** 导出文件到用户选择的位置（原生保存框）；resolve {ok, error?}，error='cancel' 表示用户取消 */
      exportFile: (content: string, filename: string, mime: string) => Promise<{ ok: boolean; path?: string; error?: string }>
      /**
       * 通用「另存为」：把 base64 内容写到用户选择的路径（原生保存框）。
       * 与 exportFile 的区别：本接口不带 mime/扩展名推断，供 store 的 downloadBlob()
       * （导出工具预设/色板等 JSON 文件）在桌面壳下走原生保存框使用。
       * 曾因这里漏声明，store.ts 只能用内联 `as unknown as {...}` 强转绕过类型检查，
       * 且把返回类型写成了 `Promise<string | null>` —— 与 preload 实际的
       * `Promise<{ok, path?, error?}>` 不符，调用方无法判断成功/取消。
       */
      saveFile: (name: string, base64: string) => Promise<{ ok: boolean; path?: string; error?: string }>
      /** 渲染进程就绪通知（主进程开始转发菜单命令） */
      ready: () => void
      /** 桌面菜单命令回调；返回取消订阅函数 */
      onMenuCommand: (cb: (command: string) => void) => () => void
      /** 主进程 close 请求确认回调（未保存修改）；返回取消订阅函数 */
      onConfirmClose: (cb: () => void) => () => void
      /** 最近文件（主进程读取后推送）；返回取消订阅函数 */
      onOpenRecentFile: (cb: (file: { name: string; base64: string }) => void) => () => void
      /** 响应 close 确认：action = save | discard */
      respondConfirmClose: (action: 'save' | 'discard') => void
      /** 更新窗口标题（含未保存 *） */
      setTitle: (title: string) => void
      /** 当前版本 */
      version: string
    }
  }
}
