/**
 * canvasRegistry.ts — 主画布注册表（P2-29）
 *
 * 背景：状态栏的「光标处颜色」曾用 `document.querySelector('canvas[data-canvas-main]')`
 * 直接抓 DOM 节点再 getImageData。两个问题：
 *  1. 隐式依赖 DOM 结构 —— CanvasStage 一旦改结构（包一层容器/换属性），取色静默失效；
 *  2. 采样逻辑散落在 UI 组件里，画布归属与坐标换算知识（dpr / view）分裂在两处。
 *
 * 现在由 CanvasStage（它持有 canvas 引用与 view 换算）在挂载时登记画布，
 * 其它模块通过 getMainCanvas() 取用，不再穿透 DOM 查询。
 *
 * 与 layerTree.ts 同样的思路：把「跨模块共享的隐式知识」收敛到一个明确的小模块。
 */

/** 当前登记的主画布（设备像素尺寸，含 dpr 缩放） */
let mainCanvas: HTMLCanvasElement | null = null

/**
 * 登记主画布。
 * 注销请用 unregisterMainCanvas(cv)（带身份校验），不要直接传 null ——
 * StrictMode 双挂载或新旧实例交替时，旧实例的 cleanup 会误抹掉新实例的登记。
 */
export function registerMainCanvas(cv: HTMLCanvasElement): void {
  mainCanvas = cv
}

/** 注销主画布：仅当当前登记的正是该画布时才置空 */
export function unregisterMainCanvas(cv: HTMLCanvasElement): void {
  if (mainCanvas === cv) mainCanvas = null
}

/** 取主画布；未挂载或已卸载时返回 null（调用方必须判空） */
export function getMainCanvas(): HTMLCanvasElement | null {
  return mainCanvas
}

/** 采样结果：sRGB 三通道（0..255） */
export interface SampledPixel {
  r: number
  g: number
  b: number
}

/**
 * 从主画布采样一个像素（入参为**设备像素**坐标，调用方负责乘 dpr）。
 *
 * 返回 null 表示「不可采样」，调用方应直接跳过而非报错：
 *  - 画布未登记 / 尺寸为 0（首帧前、隐藏、未适配）
 *  - 坐标非有限数或越界
 *  - getContext 拿不到 2D 上下文
 *  - getImageData 抛错（画布被跨域内容污染、上下文丢失等）
 */
export function sampleMainCanvasPixel(sx: number, sy: number): SampledPixel | null {
  const cv = mainCanvas
  if (!cv) return null
  // 尺寸为 0 时 getImageData 必抛 IndexSizeError，先挡掉
  if (cv.width <= 0 || cv.height <= 0) return null
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) return null
  const px = Math.round(sx)
  const py = Math.round(sy)
  if (px < 0 || py < 0 || px >= cv.width || py >= cv.height) return null
  try {
    // 注意：主画布的 2D 上下文已由 CanvasStage 的渲染循环以默认选项创建，
    // 这里再传 willReadFrequently 不会生效（上下文选项只在首次 getContext 决定）。
    // 刻意不把主画布改成 willReadFrequently —— 那会让渲染路径从 GPU 后备改为
    // CPU 后备，损害绘制性能；而本采样每次只读 1 像素，代价可忽略。
    const ctx = cv.getContext('2d')
    if (!ctx) return null
    const d = ctx.getImageData(px, py, 1, 1).data
    return { r: d[0], g: d[1], b: d[2] }
  } catch {
    // 采样失败静默：取色是纯展示功能，不能影响绘制主流程
    return null
  }
}
