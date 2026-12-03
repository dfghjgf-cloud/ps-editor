/**
 * notify.ts — 统一状态反馈（整改任务书 4.6）
 * 全项目所有失败路径/成功操作通过 notify() 给出可见提示，禁止静默返回。
 * 底层复用 shadcn toast（Toaster 已挂载），4s 自动消失。
 */
import { toast } from '@/hooks/use-toast'

export type NotifyLevel = 'success' | 'error' | 'info' | 'warn'

const LEVEL_META: Record<NotifyLevel, { prefix: string }> = {
  success: { prefix: '✓' },
  error: { prefix: '✕' },
  info: { prefix: '' },
  warn: { prefix: '⚠' },
}

export function notify(level: NotifyLevel, message: string, description?: string): void {
  const { prefix } = LEVEL_META[level]
  const { id, dismiss } = toast({
    title: `${prefix} ${message}`.trim(),
    description,
    variant: level === 'error' ? 'destructive' : 'default',
  })
  window.setTimeout(() => dismiss(), level === 'error' ? 6000 : 3500)
  void id
}

/** 状态栏提示（轻量、不打断） */
export function hint(message: string): void {
  // statusHint 由各处 store.setStatusHint 设置；此处仅为语义别名导出
  void message
}
