'use client'

/** 路由级错误页（整改任务书 8.4）：Next App Router 约定文件 */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="h-screen w-screen flex flex-col items-center justify-center gap-4 bg-[#1e1e1e] text-neutral-300 p-8">
      <div className="text-lg font-medium text-red-400">页面发生错误</div>
      <pre className="max-w-[640px] text-[12px] text-neutral-500 whitespace-pre-wrap break-all">{error.message}</pre>
      <button type="button" className="px-4 py-1.5 rounded bg-neutral-700 hover:bg-neutral-600 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500" onClick={reset}>重试</button>
    </div>
  )
}
