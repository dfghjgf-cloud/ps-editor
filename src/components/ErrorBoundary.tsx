'use client'

/**
 * ErrorBoundary.tsx — 全局错误边界（整改任务书 8.4）
 * 画布/渲染进程异常不应整页白屏：显示可读错误 + 重新加载入口。
 *
 * P2-53：区分「动态 chunk 加载失败」与普通运行时错误。
 * 部署更新后旧 HTML 引用新 hash 的 chunk 会 404，`next/dynamic` 抛出
 * ChunkLoadError；此时点「重试」（重置 error state 重新渲染）毫无意义 ——
 * 组件树重建仍会再次 import 同一个已不存在的 chunk。唯一有效的恢复手段是
 * 整页 reload（拿到新 HTML → 新 hash 的 chunk 清单）。故该分支只提供
 * 「重新加载」，且不消耗 retryCount。
 */
import { Component, type ReactNode } from 'react'

interface Props { children: ReactNode }
interface State { error: Error | null; retryCount: number }

/** 允许的重试次数：确定性错误重试无效，超过后只保留「重新加载」避免无限崩溃循环 */
const MAX_RETRY = 2

/**
 * 识别 chunk / 动态导入加载失败。
 * 覆盖三种来源：
 *   - webpack：`error.name === 'ChunkLoadError'`，消息形如 `Loading chunk 123 failed.`
 *   - Next.js / Turbopack：消息含 `Loading chunk ... failed`
 *   - 浏览器原生 ESM：`Failed to fetch dynamically imported module`
 * 传入值可能是任意 throw 出来的东西（不一定是 Error），故按 unknown 处理。
 */
function isChunkLoadError(error: unknown): boolean {
  if (error === null || error === undefined) return false
  const name = typeof (error as { name?: unknown }).name === 'string' ? (error as { name: string }).name : ''
  if (name === 'ChunkLoadError') return true
  const message = typeof (error as { message?: unknown }).message === 'string' ? (error as { message: string }).message : ''
  return /Loading chunk .* failed|Failed to fetch dynamically imported module|ChunkLoadError/i.test(message)
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, retryCount: 0 }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error): void {
    // 控制台留存栈（桌面版另有 crash.log）
    console.error('[PS-Editor ErrorBoundary]', error)
  }

  private handleRetry = (): void => {
    this.setState(s => ({ error: null, retryCount: s.retryCount + 1 }))
  }

  private handleReload = (): void => {
    window.location.reload()
  }

  render(): ReactNode {
    if (this.state.error) {
      const message = this.state.error.message

      // P2-53：chunk 加载失败 → 重试无效，只给整页重新加载
      if (isChunkLoadError(this.state.error)) {
        return (
          <div className="h-screen w-screen flex flex-col items-center justify-center gap-4 bg-[#1e1e1e] text-neutral-300 p-8">
            <div className="text-lg font-medium text-amber-400">资源加载失败</div>
            <div className="max-w-[640px] text-[13px] text-neutral-400 text-center leading-relaxed">
              页面资源可能已随版本更新而变化（浏览器缓存了旧版本入口）。请重新加载以获取最新版本。
            </div>
            <pre className="max-w-[640px] text-[12px] text-neutral-500 whitespace-pre-wrap break-all">{message}</pre>
            <button
              type="button"
              className="px-4 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-[13px] text-white focus-visible:ring-2 focus-visible:ring-sky-400"
              onClick={this.handleReload}
              data-testid="chunk-error-reload"
            >重新加载</button>
          </div>
        )
      }

      const exhausted = this.state.retryCount >= MAX_RETRY
      return (
        <div className="h-screen w-screen flex flex-col items-center justify-center gap-4 bg-[#1e1e1e] text-neutral-300 p-8">
          <div className="text-lg font-medium text-red-400">应用遇到错误</div>
          <pre className="max-w-[640px] text-[12px] text-neutral-500 whitespace-pre-wrap break-all">{message}</pre>
          <div className="flex gap-3 items-center">
            {exhausted ? (
              <span className="text-[12px] text-neutral-500">已重试 {MAX_RETRY} 次仍失败，请重新加载</span>
            ) : (
              <button
                type="button"
                className="px-4 py-1.5 rounded bg-neutral-700 hover:bg-neutral-600 text-[13px] focus-visible:ring-2 focus-visible:ring-sky-500"
                onClick={this.handleRetry}
              >重试{this.state.retryCount > 0 ? `（${this.state.retryCount}/${MAX_RETRY}）` : ''}</button>
            )}
            <button
              type="button"
              className="px-4 py-1.5 rounded bg-neutral-700 hover:bg-neutral-600 text-[13px] focus-visible:ring-2 focus-visible:ring-sky-500"
              onClick={this.handleReload}
            >重新加载</button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
