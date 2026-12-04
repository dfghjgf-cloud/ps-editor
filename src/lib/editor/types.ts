/**
 * PS-Editor 核心域模型（对应 spec/tools/*.md 与 spec/interactions.md）
 * 全部 interface 显式建模，禁止 any。
 */

// ---------- 混合模式（27 种，PS 完整表） ----------
export const BLEND_MODES = [
  { id: 'normal', label: '正常' },
  { id: 'dissolve', label: '溶解' },
  { id: 'darken', label: '变暗' },
  { id: 'multiply', label: '正片叠底' },
  { id: 'color-burn', label: '颜色加深' },
  { id: 'linear-burn', label: '线性加深' },
  { id: 'darker-color', label: '深色' },
  { id: 'lighten', label: '变亮' },
  { id: 'screen', label: '滤色' },
  { id: 'color-dodge', label: '颜色减淡' },
  { id: 'linear-dodge', label: '线性减淡(添加)' },
  { id: 'lighter-color', label: '浅色' },
  { id: 'overlay', label: '叠加' },
  { id: 'soft-light', label: '柔光' },
  { id: 'hard-light', label: '强光' },
  { id: 'vivid-light', label: '亮光' },
  { id: 'linear-light', label: '线性光' },
  { id: 'pin-light', label: '点光' },
  { id: 'hard-mix', label: '实色混合' },
  { id: 'difference', label: '差值' },
  { id: 'exclusion', label: '排除' },
  { id: 'subtract', label: '减去' },
  { id: 'divide', label: '划分' },
  { id: 'hue', label: '色相' },
  { id: 'saturation', label: '饱和度' },
  { id: 'color', label: '颜色' },
  { id: 'luminosity', label: '明度' },
] as const

export type BlendMode = (typeof BLEND_MODES)[number]['id']

/** canvas 原生支持的混合模式（其余走自定义像素合成） */
export const NATIVE_BLEND: Partial<Record<BlendMode, GlobalCompositeOperation>> = {
  normal: 'source-over',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  darken: 'darken',
  lighten: 'lighten',
  'color-dodge': 'color-dodge',
  'color-burn': 'color-burn',
  'hard-light': 'hard-light',
  'soft-light': 'soft-light',
  difference: 'difference',
  exclusion: 'exclusion',
  hue: 'hue',
  saturation: 'saturation',
  color: 'color',
  luminosity: 'luminosity',
}

// ---------- 调整类型 ----------
export type AdjustmentKind =
  | 'brightness-contrast'
  | 'levels'
  | 'curves'
  | 'exposure'
  | 'vibrance'
  | 'hue-saturation'
  | 'color-balance'
  | 'black-white'
  | 'photo-filter'
  | 'invert'
  | 'threshold'
  | 'posterize'
  | 'gradient-map'
  | 'channel-mixer'
  | 'selective-color'

/** 通用滑杆控件描述（属性面板与对话框复用） */
export interface AdjustmentControl {
  key: string
  label: string
  min: number
  max: number
  step?: number
}

export interface AdjustmentMeta {
  kind: AdjustmentKind
  label: string
  defaults: Record<string, number>
  controls?: AdjustmentControl[]
}

export const ADJUSTMENTS: AdjustmentMeta[] = [
  { kind: 'brightness-contrast', label: '亮度/对比度', defaults: { brightness: 0, contrast: 0 } },
  { kind: 'levels', label: '色阶', defaults: { inBlack: 0, gamma: 1, inWhite: 255, outBlack: 0, outWhite: 255 } },
  { kind: 'curves', label: '曲线', defaults: { points: 0 } },
  { kind: 'exposure', label: '曝光度', defaults: { exposure: 0, offset: 0, gamma: 1 } },
  { kind: 'vibrance', label: '自然饱和度', defaults: { vibrance: 0 } },
  { kind: 'hue-saturation', label: '色相/饱和度', defaults: { hue: 0, saturation: 0, lightness: 0 } },
  { kind: 'color-balance', label: '色彩平衡', defaults: { red: 0, green: 0, blue: 0 } },
  { kind: 'black-white', label: '黑白', defaults: { red: 30, green: 59, blue: 11, constant: 0 } },
  { kind: 'photo-filter', label: '照片滤镜', defaults: { hue: 30, density: 25 } },
  { kind: 'invert', label: '反相', defaults: {} },
  { kind: 'threshold', label: '阈值', defaults: { level: 128 }, controls: [{ key: 'level', label: '阈值色阶', min: 1, max: 255 }] },
  { kind: 'posterize', label: '色调分离', defaults: { levels: 4 }, controls: [{ key: 'levels', label: '色阶数', min: 2, max: 32 }] },
  { kind: 'gradient-map', label: '渐变映射', defaults: {} },
  { kind: 'channel-mixer', label: '通道混合器', defaults: { red: 100, green: 0, blue: 0, constant: 0 }, controls: [
    { key: 'red', label: '红色', min: -200, max: 200 },
    { key: 'green', label: '绿色', min: -200, max: 200 },
    { key: 'blue', label: '蓝色', min: -200, max: 200 },
    { key: 'constant', label: '常数', min: -200, max: 200 },
  ] },
  { kind: 'selective-color', label: '可选颜色', defaults: { cyan: 0, magenta: 0, yellow: 0, black: 0 }, controls: [
    { key: 'cyan', label: '青色', min: -100, max: 100 },
    { key: 'magenta', label: '洋红', min: -100, max: 100 },
    { key: 'yellow', label: '黄色', min: -100, max: 100 },
    { key: 'black', label: '黑色', min: -100, max: 100 },
  ] },
]

/** 曲线点（x,y ∈ 0..255） */
export interface CurvePoint { x: number; y: number }

// ---------- 图层 ----------
export type LayerLabelColor = 'red' | 'yellow' | 'green' | 'blue' | 'purple' | null

export interface LayerBase {
  id: string
  name: string
  visible: boolean
  opacity: number // 0..100
  blendMode: BlendMode
  version: number // 编辑计数，缩略图失效用
  locked: boolean // 锁定（防止绘画/移动/删除）
  clipped: boolean // 剪贴蒙版：内容被下方图层的不透明区域裁剪
  labelColor?: LayerLabelColor // 颜色标记（图层面板）
}

/** 图层样式（对照 spec/dialogs.md §图层样式；P1.7 扩展至七类） */
export interface LayerStyle {
  dropShadow?: { color: string; blur: number; offsetX: number; offsetY: number; opacity: number }
  outerGlow?: { color: string; blur: number; opacity: number }
  stroke?: { color: string; width: number }
  innerShadow?: { color: string; blur: number; offsetX: number; offsetY: number; opacity: number }
  innerGlow?: { color: string; blur: number; opacity: number }
  bevel?: { depth: number; opacity: number } // 简化：左上高光/右下阴影
  colorOverlay?: { color: string; opacity: number }
  gradientOverlay?: { colorA: string; colorB: string; opacity: number; angle: number }
  satin?: { color: string; opacity: number; offsetX: number; offsetY: number }
}

export interface SmartFilter {
  id: string
  op: string // filterOps 注册名
  label: string
  params: Record<string, number>
  enabled: boolean
}

export interface PixelLayer extends LayerBase {
  kind: 'pixel'
  canvas: HTMLCanvasElement // 文档尺寸位图
  x: number
  y: number
  mask: HTMLCanvasElement | null // 图层蒙版（文档尺寸）
  maskEnabled: boolean
  editingMask: boolean // 当前是否在编辑蒙版
  style: LayerStyle | null
  smartFilters?: SmartFilter[] // 智能滤镜链（非破坏，自上而下依次应用）
}

/** 文字变形（对照 PS 文字▸文字变形，简化 6 种样式 + 弯曲度） */
export type WarpStyle = 'arc' | 'arch' | 'bulge' | 'flag' | 'wave' | 'fish'

export interface TextWarp {
  style: WarpStyle
  bend: number // -100..100
}

export interface TextLayer extends LayerBase {
  kind: 'text'
  text: string
  fontSize: number
  fontFamily: string
  bold: boolean
  italic: boolean
  align: 'left' | 'center' | 'right'
  color: string
  x: number
  y: number
  paragraph: boolean // false=点文本 true=段落文本（按 boxW 换行）
  boxW: number // 段落文本宽度
  warp: TextWarp | null
  letterSpacing: number // 字符间距（px，可负）
  lineHeight: number // 行距倍数（1.2 默认）
  baselineShift: number // 基线偏移（px，正=上移）
  cache: HTMLCanvasElement | null // 渲染缓存
}

export interface AdjustmentLayer extends LayerBase {
  kind: 'adjustment'
  adjustment: AdjustmentKind
  params: Record<string, number>
}

/** 图层组：children 为组内图层（底 → 顶），组内独立合成后按组的混合/不透明度叠加 */
export interface GroupLayer extends LayerBase {
  kind: 'group'
  children: Layer[]
  expanded: boolean // 面板展开/折叠
}

export type Layer = PixelLayer | TextLayer | AdjustmentLayer | GroupLayer

// ---------- 路径（钢笔工具产物，角点折线，供描边/填充/转选区） ----------
export interface PathContour { pts: Array<{ x: number; y: number }>; closed: boolean }

export interface VectorPath {
  id: string
  name: string
  contours: PathContour[]
}

// ---------- 选区 ----------
export interface BBox { x0: number; y0: number; x1: number; y1: number }
export interface Contour { pts: Array<{ x: number; y: number }> } // 闭合轮廓

export interface Selection {
  mask: Uint8ClampedArray // 文档尺寸，0/255
  bounds: BBox
  contours: Contour[]
  feather: number
}

// ---------- 文档 ----------
export interface SavedSelection { name: string; mask: Uint8ClampedArray }

export interface Guide { id: string; orientation: 'h' | 'v'; pos: number }

export interface Doc {
  id: string
  name: string
  width: number
  height: number
  layers: Layer[] // 底 → 顶
  activeLayerId: string | null
  selection: Selection | null
  lastSelection: Selection | null // 重新选择
  savedSelections: SavedSelection[]
  guides: Guide[] // 参考线（文档像素坐标）
  showGrid: boolean // 网格显示
  snapEnabled: boolean // 对齐（参考线/网格吸附）
  paths: VectorPath[] // 路径面板
  activePathId: string | null
  version: number // 渲染脏标记
  history: HistoryEntry[] // 差分历史（见 historyCore.ts）
  historyIndex: number
  historyBytes: number // 历史条目字节合计（预算裁剪用）
  dirty: boolean // 未保存修改（标签圆点 / 关闭确认 / 自动保存）
  selectedLayerIds: string[] // 图层多选（含 activeLayerId）
  docCounter: number // “未标题-N”命名用
}

export interface HistoryEntry {
  label: string
  mergeKey?: string // 合并语义键：同键连续提交只保留一条（滑杆连续调整）
  bytes: number
  versions: Map<string, number>
  structure: string
  metaWidth: number
  metaHeight: number
  selectionLiveRef: Selection | null
  entry:
    | { kind: 'full'; doc: Doc }
    | { kind: 'delta'; changed: Array<{ id: string; clone: Layer }>; meta: import('./historyCore').HistMeta }
}

// ---------- 工具 ----------
export type ToolId =
  | 'move' | 'marquee-rect' | 'marquee-ellipse' | 'marquee-row' | 'marquee-col'
  | 'lasso' | 'lasso-poly' | 'magic-wand'
  | 'crop' | 'eyedropper' | 'clone-stamp' | 'pattern-stamp' | 'heal-spot' | 'heal-brush'
  | 'history-brush'
  | 'brush' | 'pencil' | 'color-replace' | 'mixer'
  | 'eraser' | 'eraser-bg' | 'eraser-magic'
  | 'gradient' | 'bucket' | 'blur' | 'sharpen' | 'smudge' | 'dodge' | 'burn' | 'sponge'
  | 'pen' | 'text' | 'shape-rect' | 'shape-ellipse' | 'shape-line'
  | 'ruler' | 'hand' | 'zoom'

export interface ToolMeta {
  id: ToolId
  label: string
  shortcut?: string
  group: string // 工具箱分组（flyout）
}

export const TOOLS: ToolMeta[] = [
  { id: 'move', label: '移动工具', shortcut: 'V', group: 'g-move' },
  { id: 'marquee-rect', label: '矩形选框工具', shortcut: 'M', group: 'g-marquee' },
  { id: 'marquee-ellipse', label: '椭圆选框工具', shortcut: 'M', group: 'g-marquee' },
  { id: 'marquee-row', label: '单行选框工具', shortcut: '无', group: 'g-marquee' },
  { id: 'marquee-col', label: '单列选框工具', shortcut: '无', group: 'g-marquee' },
  { id: 'lasso', label: '套索工具', shortcut: 'L', group: 'g-lasso' },
  { id: 'lasso-poly', label: '多边形套索工具', shortcut: 'L', group: 'g-lasso' },
  { id: 'magic-wand', label: '魔棒工具', shortcut: 'W', group: 'g-wand' },
  { id: 'crop', label: '裁剪工具', shortcut: 'C', group: 'g-crop' },
  { id: 'eyedropper', label: '吸管工具', shortcut: 'I', group: 'g-crop' },
  { id: 'clone-stamp', label: '仿制图章工具', shortcut: 'S', group: 'g-stamp' },
  { id: 'pattern-stamp', label: '图案图章工具', shortcut: 'S', group: 'g-stamp' },
  { id: 'heal-spot', label: '污点修复画笔工具', shortcut: 'J', group: 'g-heal' },
  { id: 'heal-brush', label: '修复画笔工具', shortcut: 'J', group: 'g-heal' },
  { id: 'history-brush', label: '历史记录画笔工具', shortcut: 'Y', group: 'g-hist' },
  { id: 'brush', label: '画笔工具', shortcut: 'B', group: 'g-brush' },
  { id: 'pencil', label: '铅笔工具', shortcut: 'N', group: 'g-brush' },
  { id: 'color-replace', label: '颜色替换工具', shortcut: 'B', group: 'g-brush' },
  { id: 'mixer', label: '混合器画笔工具', shortcut: 'B', group: 'g-brush' },
  { id: 'eraser', label: '橡皮擦工具', shortcut: 'E', group: 'g-eraser' },
  { id: 'eraser-bg', label: '背景橡皮擦工具', shortcut: 'E', group: 'g-eraser' },
  { id: 'eraser-magic', label: '魔术橡皮擦工具', shortcut: 'E', group: 'g-eraser' },
  { id: 'gradient', label: '渐变工具', shortcut: 'G', group: 'g-fill' },
  { id: 'bucket', label: '油漆桶工具', shortcut: 'G', group: 'g-fill' },
  { id: 'blur', label: '模糊工具', shortcut: '无', group: 'g-retouch' },
  { id: 'sharpen', label: '锐化工具', shortcut: '无', group: 'g-retouch' },
  { id: 'smudge', label: '涂抹工具', shortcut: '无', group: 'g-retouch' },
  { id: 'dodge', label: '减淡工具', shortcut: 'O', group: 'g-exposure' },
  { id: 'burn', label: '加深工具', shortcut: 'O', group: 'g-exposure' },
  { id: 'sponge', label: '海绵工具', shortcut: 'O', group: 'g-exposure' },
  { id: 'pen', label: '钢笔工具', shortcut: 'P', group: 'g-pen' },
  { id: 'text', label: '横排文字工具', shortcut: 'T', group: 'g-text' },
  { id: 'shape-rect', label: '矩形工具', shortcut: 'U', group: 'g-shape' },
  { id: 'shape-ellipse', label: '椭圆工具', shortcut: 'U', group: 'g-shape' },
  { id: 'shape-line', label: '直线工具', shortcut: 'U', group: 'g-shape' },
  { id: 'ruler', label: '标尺工具', shortcut: '无', group: 'g-view' },
  { id: 'hand', label: '抓手工具', shortcut: 'H', group: 'g-view' },
  { id: 'zoom', label: '缩放工具', shortcut: 'Z', group: 'g-view' },
]

// ---------- 画笔类工具集合（P2-32） ----------
/**
 * 走「绘制管线」的工具：CanvasStage 的 drawBrushCursor 据此决定是否画笔刷圆环。
 *
 * 历史问题：CanvasStage 里有两份手抄的同类数组（一份 17 项、一份 19 项），
 * 新增工具时极易只改一处 —— 改错 571 行那份只会让光标样式不对（不易察觉），
 * 改错 1375 行那份则直接让新工具失去笔刷圆环预览。
 *
 * 注意 PAINT_TOOLS 与 PAINT_OR_SHAPE_TOOLS **语义不同、不可互相替换**：
 *  - PAINT_TOOLS        = 有笔刷半径概念的工具 → 画圆环预览
 *  - PAINT_OR_SHAPE_TOOLS = 光标应隐藏（cursor:none）的工具，是上面的超集
 *    （渐变/油漆桶没有笔刷圆环，但同样不应显示系统十字光标）
 * 合并成一份会引入行为变化：渐变/油漆桶会多出笔刷圆环，或画笔失去圆环。
 */
export const PAINT_TOOLS: readonly ToolId[] = [
  'brush', 'pencil', 'eraser', 'eraser-bg', 'clone-stamp', 'pattern-stamp',
  'heal-spot', 'heal-brush', 'history-brush', 'color-replace', 'mixer',
  'blur', 'sharpen', 'smudge', 'dodge', 'burn', 'sponge',
]

/** 光标应隐藏（cursor:none）的工具：PAINT_TOOLS + 渐变/油漆桶 */
export const PAINT_OR_SHAPE_TOOLS: readonly ToolId[] = [...PAINT_TOOLS, 'gradient', 'bucket']

// ---------- 视图 ----------
export const ZOOM_MIN = 1 / 32
export const ZOOM_MAX = 32
export const ZOOM_STEPS = [0.03125, 0.0625, 0.125, 0.25, 0.5, 1, 2, 4, 8, 16, 32]

export interface ViewState {
  zoom: number
  panX: number
  panY: number
  /**
   * 待适配标记：新文档创建后为 true，由 CanvasStage 执行 fit 后清除。
   * 不要再用 zoom === 0 当哨兵——滚轮缩放会把 0 钳到 1/32，导致永不 fit。
   */
  needsFit?: boolean
}

// ---------- 变换状态 ----------
export type XformMode = 'free' | 'skew' | 'distort' | 'perspective'

export interface TransformState {
  active: boolean
  mode: XformMode
  selectionMode: boolean // 变换选区（仅移动/缩放选区轮廓，不动像素）
  // 相对原图层的仿射：scale(sx,sy) 绕 pivot 旋转 rot 后平移 (tx,ty)
  sx: number; sy: number; rot: number; tx: number; ty: number
  // 斜切（skew 模式）：绕 pivotX/pivotY 的水平/垂直剪切系数
  skewX: number; skewY: number
  // distort/perspective 模式：四个角点在“未变换区域”内的位移量（文档坐标）
  corners: { nw: { x: number; y: number }; ne: { x: number; y: number }; se: { x: number; y: number }; sw: { x: number; y: number } } | null
  pivotX: number; pivotY: number
  layerId: string
  hasSelection: boolean // 变换选区浮动内容
  rx: number; ry: number; rw: number; rh: number // 变换区域（选区/图层内容框）
}

/** 选区浮动内容（移动/变换预览） */
export interface TransformFloat {
  canvas: HTMLCanvasElement
  x: number; y: number // 当前位置
  ox: number; oy: number // 原始位置（抠图处）
  layerId: string
}

// ---------- 裁剪状态 ----------
export interface CropState { x0: number; y0: number; x1: number; y1: number }

// ---------- 笔刷选项 ----------
export interface BrushOptions {
  size: number
  hardness: number // 0..100
  opacity: number // 0..100
  flow: number // 0..100
  strength: number // 模糊/锐化/涂抹/减淡/加深/海绵 强度 0..100
  spongeMode: 'desaturate' | 'saturate'
  tolerance: number // 魔棒/油漆桶/魔术橡皮擦 0..255
  contiguous: boolean
  featherPx: number // 选框羽化
  antialias: boolean // 选区抗锯齿（单行/单列除外）
  sampleAllLayers: boolean // 仿制图章/修复画笔：对所有图层取样
  aligned: boolean // 仿制图章对齐
  protectTone: boolean // 颜色替换：保护前景色明暗
  mixerWet: number // 混合器画笔 湿度 0..100
  mixerLoad: number // 混合器画笔 载入 0..100
  mixerMix: number // 混合器画笔 混合 0..100
  gradientType: 'linear' | 'radial'
  gradientMode: 'fg-bg' | 'fg-transparent'
  gradientOpacity: number
  shapeStrokeWidth: number
  shapeStrokeEnabled: boolean
  textFont: string
  textSize: number
  textStyleBold: boolean
  textStyleItalic: boolean
  textAlign: 'left' | 'center' | 'right'
  textColor: string // 文字颜色独立字段（不再副作用改前景色，整改任务书 4.4）
  penMode: 'shape' | 'path' // 钢笔绘制产物
  eraserBgTolerance: number // 背景橡皮擦容差
}

// ---------- 对话框 ----------
export type DialogId =
  | 'new-doc' | 'open-file' | 'place-file' | 'image-size' | 'canvas-size' | 'export' | 'fill' | 'stroke'
  | 'feather' | 'color-range' | 'about' | 'shortcuts' | 'layer-style' | 'liquify'
  | 'warp-text' | 'camera-raw' | 'gradient-map-cfg' | 'trim' | 'border-sel' | 'smooth-sel'
  | 'expand-sel' | 'contract-sel'
  | 'define-pattern' | 'define-brush' | 'canvas-grid'
  | 'restore-session' | 'confirm-close'
  | 'adj-brightness-contrast' | 'adj-levels' | 'adj-curves' | 'adj-exposure'
  | 'adj-vibrance' | 'adj-hue-saturation' | 'adj-color-balance' | 'adj-black-white'
  | 'adj-photo-filter' | 'adj-threshold' | 'adj-posterize' | 'adj-gradient-map'
  | 'filter-gaussian' | 'filter-motion' | 'filter-usm' | 'filter-sharpen'
  | 'filter-noise' | 'filter-mosaic' | 'filter-emboss' | 'filter-find-edges'
  | 'filter-highpass' | 'filter-box-blur' | 'filter-median' | 'filter-despeckle'
  | 'filter-reduce-noise' | 'filter-pointillize' | 'filter-wind' | 'filter-ripple'
  | 'filter-spherize' | 'filter-pinch' | 'filter-clouds' | 'filter-difference-clouds'
  | 'filter-lens-flare' | 'filter-offset' | 'filter-maximum' | 'filter-minimum' | 'filter-mezzotint'

// ---------- 剪贴板位图 ----------
export interface ClipboardBitmap { canvas: HTMLCanvasElement; x: number; y: number }

// ---------- 序列化（工程格式 .psed） ----------
export interface SerializedLayer {
  kind: 'pixel' | 'text' | 'adjustment' | 'group'
  name: string
  visible: boolean
  opacity: number
  blendMode: BlendMode
  locked?: boolean
  clipped?: boolean
  x?: number
  y?: number
  dataUrl?: string // pixel
  maskDataUrl?: string | null
  maskEnabled?: boolean
  text?: string
  fontSize?: number
  fontFamily?: string
  bold?: boolean
  italic?: boolean
  align?: 'left' | 'center' | 'right'
  color?: string
  paragraph?: boolean
  boxW?: number
  warp?: TextWarp | null
  adjustment?: AdjustmentKind
  params?: Record<string, number>
  children?: SerializedLayer[] // group
  expanded?: boolean
}

export interface SerializedPath {
  name: string
  contours: PathContour[]
}

export interface SerializedDoc {
  app: 'PS-Editor'
  version: 2
  name: string
  width: number
  height: number
  layers: SerializedLayer[] // 底 → 顶
  activeLayerId: string | null
  savedSelections: Array<{ name: string; maskDataUrl: string }>
  paths?: SerializedPath[]
}
