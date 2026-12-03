/**
 * shortcuts.ts — 快捷键注册表（与 spec/shortcuts.md 同源，条目数一致）
 */
export interface ShortcutDef {
  keys: string // 展示用
  ctrl?: boolean
  shift?: boolean
  alt?: boolean
  key?: string // 主键（小写）或 'delete' | '[' | ']' 等
  label: string
  command?: string // runCommand id
  tool?: string
}

export const SHORTCUTS: ShortcutDef[] = [
  { keys: 'Shift+Ctrl+X', ctrl: true, shift: true, key: 'x', command: 'liquify', label: '液化滤镜' },
  { keys: 'Alt+Ctrl+Z', alt: true, ctrl: true, key: 'z', command: 'step-backward', label: '后退一步' },
  { keys: 'Shift+Ctrl+U', shift: true, ctrl: true, key: 'u', command: 'desaturate', label: '去色' },
  // 工具切换
  { keys: 'V', key: 'v', tool: 'move', label: '移动工具' },
  { keys: 'M', key: 'm', tool: 'marquee-rect', label: '矩形选框工具（循环椭圆/单行/单列）' },
  { keys: 'L', key: 'l', tool: 'lasso', label: '套索工具（循环多边形套索/魔棒）' },
  { keys: 'W', key: 'w', tool: 'magic-wand', label: '魔棒工具' },
  { keys: 'C', key: 'c', tool: 'crop', label: '裁剪工具' },
  { keys: 'I', key: 'i', tool: 'eyedropper', label: '吸管工具' },
  { keys: 'S', key: 's', tool: 'clone-stamp', label: '仿制图章工具（循环图案图章）' },
  { keys: 'J', key: 'j', tool: 'heal-spot', label: '污点修复/修复画笔工具（循环）' },
  { keys: 'Y', key: 'y', tool: 'history-brush', label: '历史记录画笔工具' },
  { keys: 'B', key: 'b', tool: 'brush', label: '画笔工具（循环铅笔/颜色替换/混合器画笔）' },
  { keys: 'N', key: 'n', tool: 'pencil', label: '铅笔工具' },
  { keys: 'E', key: 'e', tool: 'eraser', label: '橡皮擦工具（循环背景/魔术橡皮擦）' },
  { keys: 'G', key: 'g', tool: 'gradient', label: '渐变/油漆桶工具（循环）' },
  { keys: 'O', key: 'o', tool: 'dodge', label: '减淡→加深→海绵（循环）' },
  { keys: 'P', key: 'p', tool: 'pen', label: '钢笔工具' },
  { keys: 'U', key: 'u', tool: 'shape-rect', label: '矩形/椭圆/直线形状（循环）' },
  { keys: 'T', key: 't', tool: 'text', label: '横排文字工具' },
  { keys: 'Q', key: 'q', command: 'quick-mask', label: '快速蒙版模式切换' },
  { keys: 'H', key: 'h', tool: 'hand', label: '抓手工具' },
  { keys: 'Z', key: 'z', tool: 'zoom', label: '缩放工具' },
  // 文件
  { keys: 'Ctrl+N', ctrl: true, key: 'n', command: 'new-doc', label: '新建文档' },
  { keys: 'Ctrl+O', ctrl: true, key: 'o', command: 'open', label: '打开图像' },
  { keys: 'Ctrl+S', ctrl: true, key: 's', command: 'save', label: '存储工程' },
  { keys: 'Ctrl+Shift+S', ctrl: true, shift: true, key: 's', command: 'save-as', label: '存储为（工程文件另存）' },
  { keys: 'Ctrl+Shift+W', ctrl: true, shift: true, key: 'w', command: 'close-doc', label: '关闭文档' },
  // 编辑
  { keys: 'Ctrl+Z', ctrl: true, key: 'z', command: 'undo', label: '还原（后退一步）' },
  { keys: 'Ctrl+Shift+Z', ctrl: true, shift: true, key: 'z', command: 'redo', label: '前进一步' },
  { keys: 'Ctrl+X', ctrl: true, key: 'x', command: 'cut', label: '剪切' },
  { keys: 'Ctrl+C', ctrl: true, key: 'c', command: 'copy', label: '拷贝' },
  { keys: 'Ctrl+V', ctrl: true, key: 'v', command: 'paste', label: '粘贴（内部剪贴板优先）' },
  { keys: 'Shift+Ctrl+V', ctrl: true, shift: true, key: 'v', command: 'paste-system', label: '粘贴系统剪贴板图像' },
  { keys: 'Delete', key: 'delete', command: 'clear', label: '清除选区像素' },
  { keys: 'Shift+F5', shift: true, key: 'F5', command: 'fill', label: '填充' },
  { keys: 'Ctrl+T', ctrl: true, key: 't', command: 'free-transform', label: '自由变换' },
  // 选择
  { keys: 'Ctrl+A', ctrl: true, key: 'a', command: 'select-all', label: '全部选择' },
  { keys: 'Ctrl+D', ctrl: true, key: 'd', command: 'deselect', label: '取消选择' },
  { keys: 'Ctrl+Shift+I', ctrl: true, shift: true, key: 'i', command: 'invert-selection', label: '反选' },
  { keys: 'Ctrl+Alt+D', ctrl: true, alt: true, key: 'd', command: 'feather', label: '羽化选区' },
  // 图像/图层
  { keys: 'Ctrl+J', ctrl: true, key: 'j', command: 'add-layer-copy', label: '通过拷贝的图层' },
  { keys: 'Ctrl+E', ctrl: true, key: 'e', command: 'merge-down', label: '向下合并' },
  { keys: 'Ctrl+Shift+E', ctrl: true, shift: true, key: 'e', command: 'merge-visible', label: '合并可见图层' },
  { keys: 'Ctrl+Shift+N', ctrl: true, shift: true, key: 'n', command: 'add-layer', label: '新建图层' },
  { keys: 'Ctrl+G', ctrl: true, key: 'g', command: 'group-layers', label: '图层编组' },
  { keys: 'Shift+Ctrl+G', ctrl: true, shift: true, key: 'g', command: 'ungroup', label: '取消编组' },
  { keys: 'Ctrl+I', ctrl: true, key: 'i', command: 'invert-image', label: '反相（当前像素层）' },
  // 视图
  { keys: 'Ctrl+0', ctrl: true, key: '0', command: 'fit-screen', label: '按屏幕大小缩放' },
  { keys: 'Ctrl+1', ctrl: true, key: '1', command: 'zoom-100', label: '100% 缩放' },
  { keys: 'Ctrl+-', ctrl: true, key: '-', command: 'zoom-out', label: '缩小' },
  { keys: 'Ctrl+=', ctrl: true, key: '=', command: 'zoom-in', label: '放大' },
  { keys: 'Ctrl+R', ctrl: true, key: 'r', command: 'toggle-rulers', label: '显示/隐藏标尺' },
  // 颜色/画笔
  { keys: 'X', key: 'x', command: 'swap-colors', label: '前景/背景色互换' },
  { keys: 'D', key: 'd', command: 'reset-colors', label: '前景/背景色复位' },
  { keys: '[', key: '[', command: 'brush-smaller', label: '画笔变小' },
  { keys: ']', key: ']', command: 'brush-larger', label: '画笔变大' },
  // 全局
  { keys: 'Space 按住', command: '__space', label: '临时抓手（平移）' },
  { keys: 'Esc', command: '__esc', label: '取消裁剪/变换/文字编辑' },
  { keys: 'F', key: 'f', command: 'screen-mode', label: '切换屏幕模式' },
]

export const SHORTCUT_GROUPS: Array<{ title: string; items: ShortcutDef[] }> = [
  { title: '工具', items: SHORTCUTS.filter(s => s.tool) },
  { title: '文件', items: SHORTCUTS.filter(s => s.command && ['new-doc', 'open', 'save', 'close-doc'].includes(s.command)) },
  { title: '编辑', items: SHORTCUTS.filter(s => s.command && ['undo', 'redo', 'cut', 'copy', 'paste', 'clear', 'fill', 'free-transform'].includes(s.command)) },
  { title: '选择', items: SHORTCUTS.filter(s => s.command && ['select-all', 'deselect', 'invert-selection', 'feather'].includes(s.command)) },
  { title: '图层/图像', items: SHORTCUTS.filter(s => s.command && ['add-layer-copy', 'merge-down', 'merge-visible', 'add-layer', 'invert-image'].includes(s.command)) },
  { title: '视图', items: SHORTCUTS.filter(s => s.command && ['fit-screen', 'zoom-100', 'zoom-in', 'zoom-out', 'toggle-rulers', 'screen-mode'].includes(s.command)) },
  { title: '颜色/画笔/全局', items: SHORTCUTS.filter(s => s.command && ['swap-colors', 'reset-colors', 'brush-smaller', 'brush-larger', '__space', '__esc'].includes(s.command)) },
]
