/**
 * scripts/sync-menu.ts — 生成桌面壳原生菜单模型 desktop/menu-model.json
 *
 * 本模型镜像 src/components/editor/MenuBar.tsx 菜单树；MenuBar 变更后运行
 * `node --experimental-strip-types scripts/sync-menu.ts` 同步。不 import src/（避免打包/别名问题），菜单树为静态镜像。
 *
 * 生成规则：
 *   1. 忠实镜像 MenuBar.tsx 的 11 个主菜单（文件/编辑/图像/图层/文字/选择/滤镜/3D/视图/窗口/帮助）；
 *   2. 灰置项（Web 版未实现，MenuBar 中 <Grayed>）一律省略；
 *      唯一例外：3D 菜单整体未实现，为保持 11 菜单结构，保留条目并以 disabled:true 占位；
 *   3. label 去除 Web 版标签内的快捷键占位空格；accelerator 采用 Electron 语法（CmdOrCtrl=Ctrl）；
 *   4. 主进程只转发 command id，渲染进程经 window.psDesktop.onMenuCommand 分发执行。
 *
 * 命令 id 约定：
 *   - 'new-doc' / 'save' / 'filter-gaussian' … 与编辑器 store runCommand 命令 id 一致；
 *   - 'adj-direct:<kind>' / 'adj-layer:<kind>' —— 带参数命令（调整/新建调整图层），
 *     渲染进程按首个冒号拆分为命令与参数（见 docs/ELECTRON.md 接线指南）；
 *   - 'toggle-panel:<name>' / 'toggle-guides' / 'reset-workspace' / 'download-source' ——
 *     Web 版由 onClick 直调 store 的条目，桌面版统一以命令 id 转发；
 *   - 'app-quit' —— 主进程本地命令（直接 app.quit()），不进入渲染进程；
 *   - 'load-selection' —— Web 版为动态子菜单（已存选区列表），桌面版退化为通用命令，
 *     动态列表由渲染进程面板/对话框承接（已知限制，见 docs/ELECTRON.md）。
 */
import { writeFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

// 本脚本以 ESM 执行（node --experimental-strip-types / "type":"module" 环境），
// `__dirname` 在 ESM 作用域中不存在 —— 曾因此在本项目从 bun 迁移到 npm 后直接
// 抛 `ReferenceError: __dirname is not defined in ES module scope`，菜单模型无法再生成。
const __dirname = dirname(fileURLToPath(import.meta.url))

/** 单个菜单条目 */
interface MenuItemModel {
  label?: string
  /** 渲染进程命令 id（主进程本地命令 app-quit 除外） */
  command?: string
  /** Electron 加速键语法 */
  accelerator?: string
  /** 'separator' 表示分隔线 */
  type?: 'separator'
  /** 置灰禁用（仅 3D 占位项使用） */
  disabled?: boolean
  /** 子菜单 */
  items?: MenuItemModel[]
}

/** 一个主菜单 */
interface MenuModel {
  label: string
  items: MenuItemModel[]
}

/**
 * 调整命令镜像 src/lib/editor/types.ts 的 ADJUSTMENTS（15 项，字段 kind/label）。
 * types.ts 变更后此处需同步。
 */
const ADJUSTMENTS: Array<{ kind: string; label: string }> = [
  { kind: 'brightness-contrast', label: '亮度/对比度' },
  { kind: 'levels', label: '色阶' },
  { kind: 'curves', label: '曲线' },
  { kind: 'exposure', label: '曝光度' },
  { kind: 'vibrance', label: '自然饱和度' },
  { kind: 'hue-saturation', label: '色相/饱和度' },
  { kind: 'color-balance', label: '色彩平衡' },
  { kind: 'black-white', label: '黑白' },
  { kind: 'photo-filter', label: '照片滤镜' },
  { kind: 'invert', label: '反相' },
  { kind: 'threshold', label: '阈值' },
  { kind: 'posterize', label: '色调分离' },
  { kind: 'gradient-map', label: '渐变映射' },
  { kind: 'channel-mixer', label: '通道混合器' },
  { kind: 'selective-color', label: '可选颜色' },
]

function sep(): MenuItemModel {
  return { type: 'separator' }
}

function item(label: string, command: string, accelerator?: string): MenuItemModel {
  if (accelerator === undefined) return { label, command }
  return { label, command, accelerator }
}

const MENU_MODEL: MenuModel[] = [
  // ---------- 文件 ----------
  {
    label: '文件',
    items: [
      item('新建…', 'new-doc', 'CmdOrCtrl+N'),
      item('打开…', 'open', 'CmdOrCtrl+O'),
      sep(), // 灰置省略：在 Bridge 中浏览 / 打开最近文件
      item('置入嵌入对象…', 'place'),
      sep(), // 灰置省略：置入链接对象
      item('存储', 'save', 'CmdOrCtrl+S'),
      // 「存储为」必须用 save-as：此前误写成 'save'，导致菜单里出现两个同 command 的项，
      // 桌面壳转发时无法区分，用户点「存储为」实际执行的是「存储」（无对话框）。
      item('存储为…', 'save-as', 'CmdOrCtrl+Shift+S'),
      sep(), // 灰置省略：恢复
      // 「快速导出为 PNG」必须用 export-png：此前误写成 'export'，两个菜单项命令相同，
      // 点「快速导出」实际弹的是「导出为」对话框（多一步选择）。
      item('快速导出为 PNG', 'export-png'),
      item('导出为…', 'export'),
      sep(),
      item('关闭', 'close-doc'),
      item('全部关闭', 'close-all'),
      sep(),
      // 桌面增强：Web 版灰置（浏览器无法退出），桌面原生菜单需要退出入口，由主进程本地处理
      item('退出', 'app-quit'),
    ],
  },
  // ---------- 编辑 ----------
  {
    label: '编辑',
    items: [
      item('还原', 'undo', 'CmdOrCtrl+Z'),
      item('前进一步', 'redo', 'CmdOrCtrl+Shift+Z'),
      item('后退一步', 'step-backward', 'Alt+CmdOrCtrl+Z'),
      item('前进一步 (重复)', 'step-forward', 'Shift+CmdOrCtrl+Z'),
      sep(),
      item('剪切', 'cut', 'CmdOrCtrl+X'),
      item('拷贝', 'copy', 'CmdOrCtrl+C'),
      item('粘贴', 'paste', 'CmdOrCtrl+V'),
      item('清除', 'clear'),
      sep(),
      item('填充…', 'fill', 'Shift+F5'),
      item('描边…', 'stroke'),
      sep(), // 灰置省略：内容识别缩放 / 操控变形
      item('自由变换', 'free-transform', 'CmdOrCtrl+T'),
      {
        label: '变换',
        items: [
          // 灰置省略：再次
          item('斜切', 'free-transform:skew'),
          item('扭曲', 'free-transform:distort'),
          item('透视', 'free-transform:perspective'),
          sep(),
          item('顺时针旋转90°', 'rotate-cw'),
          item('逆时针旋转90°', 'rotate-ccw'),
          item('旋转180°', 'rotate-180'),
          item('水平翻转', 'flip-h'),
          item('垂直翻转', 'flip-v'),
        ],
      },
      sep(),
      item('定义图案', 'define-pattern'),
      item('定义画笔预设…', 'define-brush'),
      // 灰置省略：预设管理器 / 清理 / 首选项
    ],
  },
  // ---------- 图像 ----------
  {
    label: '图像',
    items: [
      item('图像大小…', 'image-size'),
      item('画布大小…', 'canvas-size'),
      sep(), // 灰置省略：分析
      {
        label: '图像旋转',
        items: [
          item('180度', 'rotate-180'),
          item('顺时针90度', 'rotate-cw'),
          item('逆时针90度', 'rotate-ccw'),
          sep(),
          item('水平翻转画布', 'flip-h'),
          item('垂直翻转画布', 'flip-v'),
        ],
      },
      item('裁剪（到选区）', 'crop-to-selection'),
      item('裁切…', 'trim'),
      sep(), // 灰置省略：裁切
      item('自动色调', 'auto-tone'),
      item('自动对比度', 'auto-contrast'),
      item('自动颜色', 'auto-color'),
      sep(),
      {
        label: '调整',
        items: ADJUSTMENTS.map(a => item(a.label, `adj-direct:${a.kind}`)),
      },
      sep(), // 灰置省略：转换为配置文件
      item('复制', 'duplicate-doc'),
      item('去色', 'desaturate', 'CmdOrCtrl+Shift+U'),
      // 灰置省略：应用图像 / 计算
    ],
  },
  // ---------- 图层 ----------
  {
    label: '图层',
    items: [
      {
        label: '新建',
        items: [
          item('图层…', 'add-layer', 'CmdOrCtrl+Shift+N'),
          item('通过拷贝的图层', 'add-layer-copy', 'CmdOrCtrl+J'),
          item('背景图层', 'add-background'),
        ],
      },
      item('复制图层…', 'duplicate-layer'),
      sep(),
      {
        label: '删除',
        items: [item('图层', 'delete-layer'), item('隐藏图层', 'delete-hidden-layers')],
      },
      sep(),
      item('编组', 'group-layers', 'CmdOrCtrl+G'),
      item('取消编组', 'ungroup', 'Shift+CmdOrCtrl+G'),
      item('创建/释放剪贴蒙版', 'toggle-clip'),
      item('锁定/解锁图层', 'toggle-lock'),
      {
        label: '排列',
        items: [
          item('置为顶层', 'order-top'),
          item('上移一层', 'order-up'),
          item('下移一层', 'order-down'),
          item('置为底层', 'order-bottom'),
        ],
      },
      sep(), // 灰置省略：对齐 / 分布
      item('向下合并', 'merge-down', 'CmdOrCtrl+E'),
      item('合并可见图层', 'merge-visible', 'CmdOrCtrl+Shift+E'),
      item('拼合图像', 'flatten'),
      sep(),
      {
        label: '栅格化',
        items: [item('图层', 'rasterize'), item('文字', 'rasterize-text')],
      },
      sep(),
      {
        label: '图层样式',
        items: [item('投影 / 外发光 / 描边…', 'layer-style')],
      },
      sep(), // 灰置省略：智能对象
      {
        label: '图层蒙版',
        items: [
          item('显示全部', 'mask-reveal'),
          item('隐藏全部', 'mask-hide'),
          item('删除蒙版', 'mask-delete'),
          item('应用蒙版', 'mask-apply'),
        ],
      },
      sep(),
      {
        label: '新建调整图层',
        items: ADJUSTMENTS.map(a => item(a.label, `adj-layer:${a.kind}`)),
      },
    ],
  },
  // ---------- 文字 ----------
  {
    label: '文字',
    items: [
      item('字符面板', 'toggle-panel:character'),
      item('段落面板', 'toggle-panel:paragraph'),
      sep(),
      item('点文本 ↔ 段落文本', 'point-paragraph'),
      item('栅格化文字图层', 'rasterize-text'),
      sep(),
      item('文字变形…', 'warp-text'),
    ],
  },
  // ---------- 选择 ----------
  {
    label: '选择',
    items: [
      item('全部', 'select-all', 'CmdOrCtrl+A'),
      item('取消选择', 'deselect', 'CmdOrCtrl+D'),
      item('重新选择', 'reselect'),
      item('反选', 'invert-selection', 'CmdOrCtrl+Shift+I'),
      sep(),
      item('色彩范围…', 'color-range'),
      sep(),
      {
        label: '修改',
        items: [
          item('边界…', 'border-selection'),
          item('平滑…', 'smooth-selection'),
          item('扩展…', 'expand-selection'),
          item('收缩…', 'contract-selection'),
          item('羽化…', 'feather', 'CmdOrCtrl+Alt+D'),
        ],
      },
      sep(),
      item('扩大选取', 'grow-selection'),
      item('选取相似', 'similar-selection'),
      item('变换选区', 'transform-selection'),
      sep(),
      item('存储选区', 'save-selection'),
      // Web 版为“已存选区”动态子菜单；桌面版退化为通用命令，动态列表由渲染进程承接
      item('载入选区', 'load-selection'),
    ],
  },
  // ---------- 滤镜 ----------
  {
    label: '滤镜',
    items: [
      item('液化…', 'liquify', 'Shift+CmdOrCtrl+X'),
      sep(), // 灰置省略：转换为智能滤镜 / 滤镜库 / 消失点
      item('Camera Raw 滤镜…', 'camera-raw'),
      {
        label: '模糊',
        items: [
          item('高斯模糊…', 'filter-gaussian'),
          item('动感模糊…', 'filter-motion'),
          item('方框模糊…', 'filter-box-blur'),
        ],
      },
      {
        label: '锐化',
        items: [item('USM 锐化…', 'filter-usm'), item('锐化', 'filter-sharpen')],
      },
      sep(),
      {
        label: '杂色',
        items: [
          item('添加杂色…', 'filter-noise'),
          item('中间值…', 'filter-median'),
          item('去斑', 'filter-despeckle'),
          item('减少杂色…', 'filter-reduce-noise'),
        ],
      },
      {
        label: '像素化',
        items: [
          item('马赛克…', 'filter-mosaic'),
          item('点状化…', 'filter-pointillize'),
          item('铜版画…', 'filter-mezzotint'),
        ],
      },
      {
        label: '风格化',
        items: [
          item('浮雕效果…', 'filter-emboss'),
          item('查找边缘', 'filter-find-edges'),
          item('风…', 'filter-wind'),
        ],
      },
      {
        label: '扭曲',
        items: [
          item('波纹…', 'filter-ripple'),
          item('球面化…', 'filter-spherize'),
          item('挤压…', 'filter-pinch'),
        ],
      },
      {
        label: '渲染',
        items: [
          item('云彩', 'filter-clouds'),
          item('分层云彩', 'filter-difference-clouds'),
          item('镜头光晕…', 'filter-lens-flare'),
        ],
      },
      sep(),
      {
        label: '其它',
        items: [
          item('高反差保留…', 'filter-highpass'),
          item('位移…', 'filter-offset'),
          item('最大值…', 'filter-maximum'),
          item('最小值…', 'filter-minimum'),
        ],
      },
    ],
  },
  // ---------- 3D（整体未实现：保留菜单结构，条目全部禁用占位） ----------
  {
    label: '3D',
    items: [
      { label: '从图层新建 3D 凸出', disabled: true },
      { label: '从文件新建 3D 图层', disabled: true },
    ],
  },
  // ---------- 视图 ----------
  {
    label: '视图',
    items: [
      item('放大', 'zoom-in', 'CmdOrCtrl+='),
      item('缩小', 'zoom-out', 'CmdOrCtrl+-'),
      sep(),
      item('按屏幕大小缩放', 'fit-screen', 'CmdOrCtrl+0'),
      item('100%', 'zoom-100', 'CmdOrCtrl+1'),
      sep(),
      item('标尺', 'toggle-rulers', 'CmdOrCtrl+R'),
      {
        label: '显示',
        items: [
          item('网格', 'toggle-grid'),
          item('参考线', 'toggle-guides'),
        ],
      },
      sep(),
      item('清除参考线', 'clear-guides'),
      item('对齐', 'toggle-snap'),
    ],
  },
  // ---------- 窗口 ----------
  {
    label: '窗口',
    items: [
      {
        label: '工作区',
        items: [item('复位', 'reset-workspace')],
      },
      sep(),
      item('图层', 'toggle-panel:layers'),
      item('历史记录', 'toggle-panel:history'),
      item('颜色', 'toggle-panel:color'),
      item('调整', 'toggle-panel:adjustments'),
      item('属性', 'toggle-panel:properties'),
      item('直方图', 'toggle-panel:histogram'),
      item('导航器', 'toggle-panel:navigator'),
      item('色板', 'toggle-panel:swatches'),
      item('通道', 'toggle-panel:channels'),
      item('字符', 'toggle-panel:character'),
      item('段落', 'toggle-panel:paragraph'),
      item('路径', 'toggle-panel:paths'),
      item('动作', 'toggle-panel:actions'),
      item('工具预设', 'toggle-panel:presets'),
    ],
  },
  // ---------- 帮助 ----------
  {
    label: '帮助',
    items: [
      item('键盘快捷键…', 'shortcuts'),
      sep(),
      item('下载源代码 (ZIP)', 'download-source'),
      item('关于 PS-Editor', 'about'),
    ],
  },
]

// ---------- 统计与写盘 ----------

function countItems(items: MenuItemModel[]): { commands: number; separators: number } {
  let commands = 0
  let separators = 0
  for (const entry of items) {
    if (entry.type === 'separator') {
      separators++
      continue
    }
    if (entry.items !== undefined && entry.items.length > 0) {
      const sub = countItems(entry.items)
      commands += sub.commands
      separators += sub.separators
      continue
    }
    commands++
  }
  return { commands, separators }
}

const outputPath = join(__dirname, '..', 'desktop', 'menu-model.json')
writeFileSync(outputPath, `${JSON.stringify(MENU_MODEL, null, 2)}\n`, 'utf-8')

let commands = 0
let separators = 0
for (const menu of MENU_MODEL) {
  const counted = countItems(menu.items)
  commands += counted.commands
  separators += counted.separators
}

console.log(
  `已写入 ${outputPath}：${MENU_MODEL.length} 个主菜单 / ${commands} 个命令条目 / ${separators} 条分隔线`,
)
