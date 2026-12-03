'use client'

/**
 * ErrorBoundary.tsx — 全局错误边界（整改任务书 8.4）
 * 画布/渲染进程异常不应整页白屏：显示可读错误 + 重新加载入口。
 */
import { Component, type ReactNode } from 'react'

interface Props { children: ReactNode }
interface State { error: Error | null }

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error): void {
    // 控制台留存栈（桌面版另有 crash.log）
    console.error('[PS-Editor ErrorBoundary]', error)
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="h-screen w-screen flex flex-col items-center justify-center gap-4 bg-[#1e1e1e] text-neutral-300 p-8">
          <div className="text-lg font-medium text-red-400">应用遇到错误</div>
          <pre className="max-w-[640px] text-[12px] text-neutral-500 whitespace-pre-wrap break-all">{this.state.error.message}</pre>
          <div className="flex gap-3">
            <button
              type="button"
              className="px-4 py-1.5 rounded bg-neutral-700 hover:bg-neutral-600 text-[13px]"
              onClick={() => this.setState({ error: null })}
            >重试</button>
            <button
              type="button"
              className="px-4 py-1.5 rounded bg-neutral-700 hover:bg-neutral-600 text-[13px]"
              onClick={() => window.location.reload()}
            >重新加载</button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
