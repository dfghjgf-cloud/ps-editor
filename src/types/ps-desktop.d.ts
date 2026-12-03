/**
 * window.psDesktop 全局类型（桌面壳 preload 窄接口）
 * Web 版运行时该字段为 undefined，所有调用点必须判空。
 */
export {}

declare global {
  interface Window {
    psDesktop?: {
      /** 导出文件到用户选择的位置（原生保存框）；resolve {ok, error?}，error='cancel' 表示用户取消 */
      exportFile: (content: string, filename: string, mime: string) => Promise<{ ok: boolean; error?: string }>
      /** 渲染进程就绪通知（主进程开始转发菜单命令） */
      ready: () => void
      /** 桌面菜单命令回调；返回取消订阅函数 */
      onMenuCommand: (cb: (command: string) => void) => () => void
      /** 主进程 close 请求确认回调（未保存修改） */
      onConfirmClose: (cb: () => void) => void
      /** 最近文件（主进程读取后推送） */
      onOpenRecentFile: (cb: (file: { name: string; base64: string }) => void) => void
      /** 响应 close 确认：action = save | discard */
      respondConfirmClose: (action: 'save' | 'discard') => void
      /** 更新窗口标题（含未保存 *） */
      setTitle: (title: string) => void
      /** 当前版本 */
      version: string
    }
  }
}
