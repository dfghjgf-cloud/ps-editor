'use client'

import dynamic from 'next/dynamic'
import { ErrorBoundary } from '@/components/ErrorBoundary'

// 编辑器为纯客户端渲染（Canvas / 指针 / 键盘）
const Editor = dynamic(() => import('@/components/editor/Editor').then(m => m.Editor), {
  ssr: false,
  loading: () => (
    <div className="h-screen w-screen flex items-center justify-center bg-[#1e1e1e] text-neutral-400 text-sm">
      正在启动 PS-Editor…
    </div>
  ),
})

export default function Home() {
  return (
    <ErrorBoundary>
      <Editor />
    </ErrorBoundary>
  )
}
