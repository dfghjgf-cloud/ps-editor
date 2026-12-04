import Link from 'next/link'

/** 404 页（整改任务书 8.4） */
export default function NotFound() {
  return (
    <div className="h-screen w-screen flex flex-col items-center justify-center gap-4 bg-[#1e1e1e] text-neutral-300">
      <div className="text-lg font-medium">404 — 页面不存在</div>
      <Link href="/" className="px-4 py-1.5 rounded bg-neutral-700 hover:bg-neutral-600 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500">返回编辑器</Link>
    </div>
  )
}
