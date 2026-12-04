'use client'

/**
 * FileDialogs.tsx — 文件打开（图像 + 工程文件）/ 会话恢复 / 关闭确认（整改任务书 2.1/2.2）
 * 打开失败不再静默：对话框内显示红色错误行 + toast，对话框保持打开。
 */
import { useEffect, useRef, useState } from 'react'
import { useEditor } from '@/lib/editor/store'
import { notify } from '@/lib/editor/notify'
import { clearAutosave, type SnapshotRecord } from '@/lib/editor/persistence'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

const MAX_EDGE = 8192
const MAX_PIXELS = 64 * 1024 * 1024

function isProjectFile(file: File): boolean {
  return /\.(json|pse|psed\.json)$/i.test(file.name) || file.type === 'application/json'
}

/** 打开对话框：图像 → 新文档/置入；.psed.json/.pse/.json → loadProject */
export function FileOpenDialog({ mode }: { mode: 'open' | 'place' }) {
  const closeDialog = useEditor(s => s.closeDialog)
  const addDocFromImage = useEditor(s => s.addDocFromImage)
  const placeImageIntoActive = useEditor(s => s.placeImageIntoActive)
  const loadProject = useEditor(s => s.loadProject)
  const inputRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // StrictMode 下 effect 会执行两次（mount→unmount→mount），
  // 直接 click() 会弹两次系统文件框；用 ref 保证只触发一次。
  const autoOpenedRef = useRef(false)
  useEffect(() => {
    if (autoOpenedRef.current) return
    autoOpenedRef.current = true
    inputRef.current?.click()
  }, [])

  const handleImage = (file: File): void => {
    setBusy(true)
    setError(null)
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      setBusy(false)
      // 尺寸守卫（整改任务书 8.4）
      if (img.naturalWidth > MAX_EDGE || img.naturalHeight > MAX_EDGE || img.naturalWidth * img.naturalHeight > MAX_PIXELS) {
        setError(`图像过大（${img.naturalWidth}×${img.naturalHeight}）：单边 ≤ ${MAX_EDGE}px 且总像素 ≤ 64MP`)
        notify('error', '图像超出支持的尺寸上限')
        return
      }
      if (mode === 'open') addDocFromImage(file.name.replace(/\.[^.]+$/, ''), img)
      else placeImageIntoActive(img, file.name.replace(/\.[^.]+$/, ''))
      closeDialog()
      notify('success', mode === 'open' ? `已打开 ${file.name}` : `已置入 ${file.name}`)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      setBusy(false)
      setError(`无法解码图像文件 ${file.name}（格式不支持或文件损坏）`)
      notify('error', '图像解码失败', file.name)
    }
    img.src = url
  }

  const handleProject = async (file: File): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const text = await file.text()
      await loadProject(text)
      closeDialog()
      notify('success', '工程已打开', file.name)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      notify('error', '打开工程失败', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleFile = (file: File): void => {
    if (isProjectFile(file)) void handleProject(file)
    else handleImage(file)
  }

  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[320px]" data-testid="dialog-open-file">
        <DialogHeader><DialogTitle className="text-[14px]">{mode === 'open' ? '打开' : '置入嵌入对象'}</DialogTitle></DialogHeader>
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,.json,.pse,.psed.json,application/json"
          className="hidden"
          onChange={e => { const f = e.target.files?.[0]; if (f) handleFile(f) }}
        />
        <div className="text-[12px] text-neutral-400 py-1">图像（PNG/JPEG/WebP/GIF/BMP）或工程文件（.psed.json / .pse）</div>
        {busy && <div className="text-[12px] text-sky-400 animate-pulse">解码中…</div>}
        {error && <div className="text-[12px] text-red-400 leading-relaxed" data-testid="open-error" role="alert">{error}</div>}
        <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={() => inputRef.current?.click()} data-dialog-primary>选择文件…</Button>
        <DialogFooter>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={closeDialog}>取消</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** 启动时检测到未正常关闭的会话 → 恢复最近快照 */
export function RestoreSessionDialog() {
  const closeDialog = useEditor(s => s.closeDialog)
  const loadProject = useEditor(s => s.loadProject)
  const pending = useEditor(s => s.pendingSession) as SnapshotRecord | null
  const [busy, setBusy] = useState(false)
  if (!pending) return null
  const savedAt = new Date(pending.savedAt).toLocaleString('zh-CN')

  const restore = async (): Promise<void> => {
    setBusy(true)
    try {
      for (const docJson of pending.docs) {
        await loadProject(JSON.stringify(docJson))
      }
      await clearAutosave()
      closeDialog()
      notify('success', '已恢复上次会话', savedAt)
    } catch (err) {
      notify('error', '恢复失败', err instanceof Error ? err.message : String(err))
      closeDialog()
    } finally {
      setBusy(false)
    }
  }

  const discard = async (): Promise<void> => {
    await clearAutosave()
    closeDialog()
    const st = useEditor.getState()
    if (st.docs.length === 0) st.newDoc('未标题-1', 1280, 800, '#ffffff')
  }

  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[340px]" data-testid="dialog-restore-session">
        <DialogHeader><DialogTitle className="text-[14px]">检测到未保存的工作</DialogTitle></DialogHeader>
        <div className="text-[12px] text-neutral-300 leading-relaxed">
          上次会话异常关闭，自动快照时间：<span className="text-sky-400">{savedAt}</span>
          ，共 {pending.docs.length} 个文档。是否恢复？
        </div>
        <DialogFooter>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={() => void discard()} disabled={busy}>不恢复</Button>
          <Button className="h-7 text-[12px]" data-dialog-primary data-testid="restore-confirm" onClick={() => void restore()} disabled={busy}>恢复</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** 关闭文档/全部关闭的未保存确认（桌面版转发主进程响应） */
export function ConfirmCloseDialog() {
  const closeDialog = useEditor(s => s.closeDialog)
  const payload = useEditor(s => s.dialog?.payload) as { docId?: string; all?: boolean; desktopClose?: boolean } | undefined
  const dirtyCount = useEditor(s => s.docs.filter(d => d.dirty).length)
  if (!payload) return null

  const discard = (): void => {
    const st = useEditor.getState()
    if (payload.desktopClose) {
      st.docs.forEach(d => { d.dirty = false })
      window.psDesktop?.respondConfirmClose('discard')
      return
    }
    if (payload.all) st.forceCloseAllDocs()
    else if (payload.docId) st.forceCloseDoc(payload.docId)
    else st.forceCloseAllDocs()
  }

  /**
   * 桌面版必须**等写盘完成**再回复主进程，否则主进程立即 destroy 窗口 → 保存丢失。
   * 保存失败或用户取消时保持窗口打开，让用户决定下一步。
   */
  const saveThenClose = async (): Promise<void> => {
    const st = useEditor.getState()
    if (payload.desktopClose) {
      const ok = await st.saveProjectAsync()
      if (!ok) return // 取消/失败：不关闭，用户仍可重试或选择「不保存」
      window.psDesktop?.respondConfirmClose('save')
      return
    }
    const ok = await st.saveProjectAsync()
    if (!ok) return
    if (payload.all) st.forceCloseAllDocs()
    else if (payload.docId) st.forceCloseDoc(payload.docId)
    else st.forceCloseAllDocs()
  }

  return (
    <Dialog open onOpenChange={o => !o && closeDialog()}>
      <DialogContent aria-describedby={undefined} className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 max-w-[340px]" data-testid="dialog-confirm-close">
        <DialogHeader><DialogTitle className="text-[14px]">未保存的修改</DialogTitle></DialogHeader>
        <div className="text-[12px] text-neutral-300">{dirtyCount} 个文档有未保存的修改，关闭前是否保存？</div>
        <DialogFooter>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={closeDialog}>取消</Button>
          <Button variant="outline" className="h-7 text-[12px] border-neutral-600" onClick={discard} data-testid="confirm-close-discard">不保存</Button>
          <Button className="h-7 text-[12px]" data-dialog-primary data-testid="confirm-close-save" onClick={() => void saveThenClose()}>保存并关闭</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
