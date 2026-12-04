/**
 * filter.worker.ts — 滤镜计算 Worker（整改任务书 2.4）
 * 主线程只负责取/贴图；像素运算在此执行，避免阻塞 UI。
 * 协议：
 *   入站 { reqId, op, width, height, buffer(ArrayBuffer RGBA), maskBuffer?(ArrayBuffer 8bit), params }
 *   出站 { reqId, ok: true, buffer } / { reqId, ok: false, error }
 * maskBuffer 存在时按 alpha 混合：out = orig*(1-m/255) + filtered*(m/255)，
 * 保证预览与最终应用逐像素一致（同一算子 + 同一 mask 语义）。
 */
import { applyFilterOp } from './filterOps'

export interface FilterWorkerRequest {
  reqId: number
  op: string
  width: number
  height: number
  buffer: ArrayBuffer
  maskBuffer?: ArrayBuffer
  params: Record<string, number>
}

export interface FilterWorkerResponse {
  reqId: number
  ok: boolean
  buffer?: ArrayBuffer
  error?: string
}

self.onmessage = (e: MessageEvent<FilterWorkerRequest>) => {
  const { reqId, op, width, height, buffer, maskBuffer, params } = e.data
  try {
    const data = new Uint8ClampedArray(buffer)
    // 带选区时先留存原值。必须**深拷贝**：new Uint8ClampedArray(buffer) 是视图，
    // 与 data 共享同一 ArrayBuffer，滤镜原地改写会让 orig 同步被改，遮罩混合失效。
    const orig = maskBuffer ? new Uint8ClampedArray(buffer.slice(0)) : null
    const okOp = applyFilterOp(op, data, width, height, params)
    if (!okOp) {
      ;(self as unknown as Worker).postMessage({ reqId, ok: false, error: `未知滤镜 ${op}` } satisfies FilterWorkerResponse)
      return
    }
    if (orig && maskBuffer) {
      const mask = new Uint8ClampedArray(maskBuffer)
      for (let i = 0; i < width * height; i++) {
        const m = mask[i] / 255
        if (m >= 1) continue
        const o = i * 4
        for (let k = 0; k < 4; k++) {
          data[o + k] = orig[o + k] * (1 - m) + data[o + k] * m
        }
      }
    }
    ;(self as unknown as Worker).postMessage({ reqId, ok: true, buffer: data.buffer } satisfies FilterWorkerResponse, [data.buffer])
  } catch (err) {
    ;(self as unknown as Worker).postMessage({ reqId, ok: false, error: String(err) } satisfies FilterWorkerResponse)
  }
}
