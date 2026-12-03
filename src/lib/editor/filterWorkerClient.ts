/**
 * filterWorkerClient.ts — 滤镜 Worker 客户端（主线程侧）
 * - 单例 Worker；请求按 reqId 关联
 * - cancel(): terminate + 重建（用于全分辨率应用的可取消）
 * - 降采样辅助：预览最长边 ≤ 1024，与最终结果同一算子 + 同一 mask 语义
 * Worker 构建失败（如极旧浏览器）时返回 null，调用方回退主线程同步计算。
 */
import type { FilterWorkerRequest, FilterWorkerResponse } from './filter.worker'

let worker: Worker | null = null
let workerFailed = false
let reqCounter = 0
const pending = new Map<number, (r: FilterWorkerResponse) => void>()

function ensureWorker(): Worker | null {
  if (workerFailed) return null
  if (worker) return worker
  try {
    worker = new Worker(new URL('./filter.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<FilterWorkerResponse>) => {
      const resolve = pending.get(e.data.reqId)
      if (resolve) {
        pending.delete(e.data.reqId)
        resolve(e.data)
      }
    }
    worker.onerror = () => {
      // 构建失败/脚本错误：清空挂起请求（调用方走回退路径）
      for (const resolve of pending.values()) resolve({ reqId: -1, ok: false, error: 'worker-error' })
      pending.clear()
      workerFailed = true
      worker?.terminate()
      worker = null
    }
    return worker
  } catch {
    workerFailed = true
    return null
  }
}

export function runFilterInWorker(
  op: string, width: number, height: number,
  data: Uint8ClampedArray, mask: Uint8ClampedArray | null,
  params: Record<string, number>,
): Promise<Uint8ClampedArray | null> {
  const w = ensureWorker()
  if (!w) return Promise.resolve(null) // 回退信号
  const reqId = ++reqCounter
  const buffer = new Uint8ClampedArray(data).buffer as ArrayBuffer
  const maskCopy = mask ? new Uint8ClampedArray(mask) : null
  const maskBuffer = maskCopy ? (maskCopy.buffer as ArrayBuffer) : undefined
  const req: FilterWorkerRequest = { reqId, op, width, height, buffer, maskBuffer, params }
  const transfer: ArrayBuffer[] = maskBuffer ? [buffer, maskBuffer] : [buffer]
  return new Promise((resolve) => {
    pending.set(reqId, (resp) => {
      if (!resp.ok || !resp.buffer) {
        resolve(null)
        return
      }
      resolve(new Uint8ClampedArray(resp.buffer))
    })
    w.postMessage(req, transfer)
  })
}

/** 取消全部挂起计算（终止并重建 Worker） */
export function cancelFilterWorker(): void {
  if (worker) {
    for (const resolve of pending.values()) resolve({ reqId: -1, ok: false, error: 'cancelled' })
    pending.clear()
    worker.terminate()
    worker = null
  }
}

/** 降采样：返回 (canvas, scale)，最长边 ≤ maxEdge */
export function downsampleCanvas(src: HTMLCanvasElement, maxEdge = 1024): { canvas: HTMLCanvasElement; scale: number } {
  const longest = Math.max(src.width, src.height)
  if (longest <= maxEdge) return { canvas: src, scale: 1 }
  const scale = maxEdge / longest
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(src.width * scale))
  c.height = Math.max(1, Math.round(src.height * scale))
  const ctx = c.getContext('2d')
  if (ctx) {
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(src, 0, 0, c.width, c.height)
  }
  return { canvas: c, scale }
}
