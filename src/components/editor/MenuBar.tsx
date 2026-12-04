'use client'

/**
 * MenuBar.tsx — 11 个主菜单全量树（对照 spec/menus.md）
 */
import { useEffect, useState } from 'react'
import { useEditor } from '@/lib/editor/store'
import { getRecentFiles, type RecentFile } from '@/lib/editor/persistence'
import { getActiveLayer } from '@/lib/editor/layerTree'
import { ADJUSTMENTS } from '@/lib/editor/types'
import type { AdjustmentKind } from '@/lib/editor/types'
import {
  Menubar, MenubarContent, MenubarItem, MenubarMenu, MenubarSeparator, MenubarSub,
  MenubarSubContent, MenubarSubTrigger, MenubarTrigger,
} from '@/components/ui/menubar'
import { cn } from '@/lib/utils'
import { notify } from '@/lib/editor/notify'

function DocItem({ id, cmd, label, disabled, hint, onClick }: { id: string; cmd?: string; label: string; disabled?: boolean; hint?: string; onClick?: () => void }) {
  const runCommand = useEditor(s => s.runCommand)
  // “标签……    快捷键”自动拆分：快捷键右对齐（整改任务书 4.1，不再靠空格对齐）
  const split = label.split(/\s{3,}/)
  const text = split[0] ?? label
  const shortcut = split.length > 1 ? split[split.length - 1] : null
  return (
    <MenubarItem
      data-menu-id={id}
      disabled={disabled}
      title={hint ?? (disabled ? '当前环境暂不支持' : undefined)}
      onSelect={() => {
        if (onClick) onClick()
        else if (cmd) runCommand(cmd)
      }}
    >
      <span className="flex-1">{text}</span>
      {shortcut && <span className="ml-6 text-neutral-500 tabular-nums">{shortcut}</span>}
    </MenubarItem>
  )
}

function Sep() {
  return <MenubarSeparator className="bg-neutral-700" />
}

const EMPTY_SAVED: Array<{ name: string; mask: Uint8ClampedArray }> = []

/** 灰置项：给出具体原因而非笼统的“未实现”（整改任务书 4.1） */
function Grayed({ label, reason }: { label: string; reason?: string }) {
  return (
    <MenubarItem disabled title={reason ?? '将在后续版本提供'} className="text-neutral-600">
      {label}
    </MenubarItem>
  )
}

export function MenuBar() {
  const runCommand = useEditor(s => s.runCommand)
  // P2-34：最近文件曾是 useState(() => getRecentFiles()) —— 只在挂载时读一次，
  // 之后新保存/导出的文档不会出现。现在改为菜单打开时刷新（见 openMenu）。
  const [recentFiles, setRecentFiles] = useState<RecentFile[]>(() => getRecentFiles())
  const [openMenuId, setOpenMenuId] = useState<string | null>(null)

  /**
   * Radix Menubar 的 value 是「当前打开的菜单 id」（空串 = 全部关闭）。
   * 每次「文件」菜单打开都重读一次最近文件：刚保存/导出的文档立即可见。
   * 放在 effect 里而不是渲染期，既 SSR 安全，也不会每帧读 localStorage。
   */
  const onMenubarValueChange = (v: string): void => {
    setOpenMenuId(v === '' ? null : v)
  }
  useEffect(() => {
    if (openMenuId === 'file') setRecentFiles(getRecentFiles())
  }, [openMenuId])
  const openDialog = useEditor(s => s.openDialog)
  const togglePanel = useEditor(s => s.togglePanel)
  const resetWorkspace = useEditor(s => s.resetWorkspace)
  const panels = useEditor(s => s.panels)
  const savedSelectionsRaw = useEditor(s => s.docs.find(d => d.id === s.activeDocId)?.savedSelections)
  const savedSelections = savedSelectionsRaw ?? EMPTY_SAVED
  const hasSelection = useEditor(s => !!s.docs.find(d => d.id === s.activeDocId)?.selection)
  const hasDocs = useEditor(s => s.docs.length > 0)
  // 组内递归：曾用 doc.layers.find 只查顶层，图层组内的文字/调整层会让「文字」「图层样式」等
  // 菜单项误判为不可用（灰置）
  const activeKind = useEditor(s => {
    const d = s.docs.find(x => x.id === s.activeDocId)
    return d ? (getActiveLayer(d)?.kind ?? null) : null
  })
  const tool = useEditor(s => s.tool)
  const showGuides = useEditor(s => s.showGuides)
  const toggleGuides = useEditor(s => s.toggleGuides)
  const showGrid = useEditor(s => s.docs.find(d => d.id === s.activeDocId)?.showGrid ?? false)
  const snapEnabled = useEditor(s => s.docs.find(d => d.id === s.activeDocId)?.snapEnabled ?? true)

  return (
    <div className="flex items-center h-8 px-1 bg-[#1b1b1b] border-b border-neutral-800 text-[12px] text-neutral-300 select-none" data-testid="menubar">
      <span className="px-2 font-semibold text-neutral-400 tracking-wide">PS-Editor</span>
      {/* 非受控：只旁听 onValueChange 记录哪个菜单开着（Radix 自己管开合状态，
          受控 value 一旦与内部状态不同步会让菜单打不开）。 */}
      <Menubar className="border-none bg-transparent h-full min-h-0" onValueChange={onMenubarValueChange}>
        {/* 文件 */}
        <MenubarMenu value="file">
          {/* onPointerDown 里也刷新一次：Radix 的 composeEventHandlers 先执行本回调，
              保证即使 onValueChange 因 value 未变（菜单已开→再点）而不触发，列表也是新的。 */}
          <MenubarTrigger className="text-[12px] px-2" onPointerDown={() => setRecentFiles(getRecentFiles())}>文件(F)</MenubarTrigger>
          <MenubarContent align="start" className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
            <DocItem id="file-new" cmd="new-doc" label="新建…                    Ctrl+N" />
            <DocItem id="file-open" cmd="open" label="打开…                    Ctrl+O" />
            <Grayed label="在 Bridge 中浏览" reason="需要 Adobe Bridge，本版本不提供" />
            <MenubarSub>
              <MenubarSubTrigger>打开最近文件</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                {recentFiles.length === 0 ? (
                  <MenubarItem disabled>（暂无记录）</MenubarItem>
                ) : (
                  <>
                    {recentFiles.map(r => (
                      // P2-35：不留可点击的死 UI。
                      // 最近记录只存了 name/kind/at（见 persistence.addRecentFile 的三个
                      // 调用点），**既没有路径也没有文件内容**，Web 版无从据此重开，
                      // 因此禁用并在 title 里说明替代路径。
                      // 桌面版真正可用的「打开最近文件」由 Electron 主进程的原生菜单提供
                      // （带路径与字节，见 desktop/electron/main.ts 的 ps:open-recent-file）。
                      <MenubarItem
                        key={`${r.kind}-${r.name}-${r.at}`}
                        disabled
                        title="Web 版不保存文件路径，无法直接重开；请用下方「从磁盘选择…」重新打开"
                      >
                        {r.name}
                        <span className="ml-4 text-neutral-500 text-[10px]">{r.kind === 'project' ? '工程' : '图像'}</span>
                      </MenubarItem>
                    ))}
                    {/* 把「不能重开」这件事变成可操作的一步，而不是留一排灰项 */}
                    <MenubarItem onSelect={() => runCommand('open')}>
                      <span className="text-[11px] text-sky-400">从磁盘选择文件…</span>
                    </MenubarItem>
                  </>
                )}
              </MenubarSubContent>
            </MenubarSub>
            <Sep />
            <DocItem id="file-place" cmd="place" label="置入嵌入对象…" />
            <Grayed label="置入链接对象" />
            <Sep />
            <DocItem id="file-save" cmd="save" label="存储                      Ctrl+S" disabled={!hasDocs} />
            <DocItem id="file-save-as" cmd="save-as" label="存储为…                  Ctrl+Shift+S" disabled={!hasDocs} />
            <Grayed label="恢复" />
            <Sep />
            <DocItem id="file-export-png" cmd="export-png" label="快速导出为 PNG" disabled={!hasDocs} />
            <DocItem id="file-export" cmd="export" label="导出为…" disabled={!hasDocs} />
            <Sep />
            <DocItem id="file-close" cmd="close-doc" label="关闭" disabled={!hasDocs} />
            <DocItem id="file-close-all" cmd="close-all" label="全部关闭" disabled={!hasDocs} />
            <Sep />
            <Grayed label="退出" />
          </MenubarContent>
        </MenubarMenu>
        {/* 编辑 */}
        <MenubarMenu>
          <MenubarTrigger className="text-[12px] px-2">编辑(E)</MenubarTrigger>
          <MenubarContent align="start" className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
            <DocItem id="edit-undo" cmd="undo" label="还原                      Ctrl+Z" disabled={!hasDocs} />
            <DocItem id="edit-redo" cmd="redo" label="前进一步                  Ctrl+Shift+Z" disabled={!hasDocs} />
            <DocItem id="edit-step-back" cmd="step-backward" label="后退一步                  Alt+Ctrl+Z" disabled={!hasDocs} />
            
            <Sep />
            <DocItem id="edit-cut" cmd="cut" label="剪切                      Ctrl+X" disabled={!hasDocs} />
            <DocItem id="edit-copy" cmd="copy" label="拷贝                      Ctrl+C" disabled={!hasDocs} />
            <DocItem id="edit-paste" cmd="paste" label="粘贴                      Ctrl+V" disabled={!hasDocs} />
            <DocItem id="edit-clear" cmd="clear" label="清除" disabled={!hasDocs} />
            <Sep />
            <DocItem id="edit-fill" cmd="fill" label="填充…                     Shift+F5" disabled={!hasDocs} />
            <DocItem id="edit-stroke" cmd="stroke" label="描边…" disabled={!hasDocs || !hasSelection} />
            <Sep />
            <Grayed label="内容识别缩放" />
            <Grayed label="操控变形" />
            <DocItem id="edit-free-transform" cmd="free-transform" label="自由变换                  Ctrl+T" disabled={!hasDocs} />
            <MenubarSub>
              <MenubarSubTrigger>变换</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <Grayed label="再次" />
                <DocItem id="edit-skew" cmd="free-transform:skew" label="斜切" disabled={!hasDocs} />
                <DocItem id="edit-distort" cmd="free-transform:distort" label="扭曲" disabled={!hasDocs} />
                <DocItem id="edit-perspective" cmd="free-transform:perspective" label="透视" disabled={!hasDocs} />
                <Sep />
                <DocItem id="edit-rot-cw" cmd="rotate-cw" label="顺时针旋转90°" disabled={!hasDocs} />
                <DocItem id="edit-rot-ccw" cmd="rotate-ccw" label="逆时针旋转90°" disabled={!hasDocs} />
                <DocItem id="edit-rot-180" cmd="rotate-180" label="旋转180°" disabled={!hasDocs} />
                <DocItem id="edit-flip-h" cmd="flip-h" label="水平翻转" disabled={!hasDocs} />
                <DocItem id="edit-flip-v" cmd="flip-v" label="垂直翻转" disabled={!hasDocs} />
              </MenubarSubContent>
            </MenubarSub>
            <Sep />
            <DocItem id="edit-define-pattern" cmd="define-pattern" label="定义图案…" disabled={!hasDocs} />
            <DocItem id="edit-define-brush" cmd="define-brush" label="定义画笔预设…" disabled={!hasDocs} />
            <Grayed label="预设管理器" />
            <Grayed label="清理" />
            <Sep />
            <Grayed label="首选项" />
          </MenubarContent>
        </MenubarMenu>
        {/* 图像 */}
        <MenubarMenu>
          <MenubarTrigger className="text-[12px] px-2">图像(I)</MenubarTrigger>
          <MenubarContent align="start" className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
            <DocItem id="img-size" cmd="image-size" label="图像大小…" disabled={!hasDocs} />
            <DocItem id="canvas-size" cmd="canvas-size" label="画布大小…" disabled={!hasDocs} />
            <Sep />
            <Grayed label="分析" />
            <Sep />
            <MenubarSub>
              <MenubarSubTrigger>图像旋转</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <DocItem id="img-rot-180" cmd="rotate-180" label="180度" disabled={!hasDocs} />
                <DocItem id="img-rot-cw" cmd="rotate-cw" label="顺时针90度" disabled={!hasDocs} />
                <DocItem id="img-rot-ccw" cmd="rotate-ccw" label="逆时针90度" disabled={!hasDocs} />
                <Sep />
                <DocItem id="img-flip-h" cmd="flip-h" label="水平翻转画布" disabled={!hasDocs} />
                <DocItem id="img-flip-v" cmd="flip-v" label="垂直翻转画布" disabled={!hasDocs} />
              </MenubarSubContent>
            </MenubarSub>
            <DocItem id="img-crop-sel" cmd="crop-to-selection" label="裁剪（到选区）" disabled={!hasDocs || !hasSelection} />
            {/* 带省略号的菜单项应弹参数对话框；runCommand('trim') 会直接以默认容差执行 */}
            <DocItem id="img-trim" label="裁切…" disabled={!hasDocs} onClick={() => openDialog('trim')} />
            <Sep />
            <DocItem id="img-auto-tone" cmd="auto-tone" label="自动色调" disabled={!hasDocs} />
            <DocItem id="img-auto-contrast" cmd="auto-contrast" label="自动对比度" disabled={!hasDocs} />
            <DocItem id="img-auto-color" cmd="auto-color" label="自动颜色" disabled={!hasDocs} />
            <Sep />
            <MenubarSub>
              <MenubarSubTrigger>调整</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                {ADJUSTMENTS.map(a => (
                  <MenubarItem
                    key={a.kind}
                    // 渐变映射需要自定义双色，走专用对话框（否则该对话框永远不可达）
                    onSelect={() => a.kind === 'gradient-map' ? openDialog('gradient-map-cfg') : runCommand('adj-direct', { kind: a.kind })}
                    disabled={!hasDocs}
                  >
                    {a.label}
                  </MenubarItem>
                ))}
              </MenubarSubContent>
            </MenubarSub>
            <Sep />
            <Grayed label="转换为配置文件" />
            <Sep />
            <DocItem id="img-duplicate" cmd="duplicate-doc" label="复制" disabled={!hasDocs} />
            <DocItem id="img-desaturate" cmd="desaturate" label="去色                      Ctrl+Shift+U" disabled={!hasDocs} />
            <Grayed label="应用图像" />
            <Grayed label="计算" />
          </MenubarContent>
        </MenubarMenu>
        {/* 图层 */}
        <MenubarMenu>
          <MenubarTrigger className="text-[12px] px-2">图层(L)</MenubarTrigger>
          <MenubarContent align="start" className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
            <MenubarSub>
              <MenubarSubTrigger>新建</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <DocItem id="layer-new" cmd="add-layer" label="图层…                    Ctrl+Shift+N" disabled={!hasDocs} />
                <DocItem id="layer-new-copy" cmd="add-layer-copy" label="通过拷贝的图层            Ctrl+J" disabled={!hasDocs} />
                <DocItem id="layer-new-bg" cmd="add-background" label="背景图层" disabled={!hasDocs} />
              </MenubarSubContent>
            </MenubarSub>
            <DocItem id="layer-dup" cmd="duplicate-layer" label="复制图层…" disabled={!hasDocs} />
            <Sep />
            <MenubarSub>
              <MenubarSubTrigger>删除</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <DocItem id="layer-del" cmd="delete-layer" label="图层" disabled={!hasDocs} />
                <DocItem id="layer-del-hidden" cmd="delete-hidden-layers" label="隐藏图层" disabled={!hasDocs} />
              </MenubarSubContent>
            </MenubarSub>
            <Sep />
            <DocItem id="layer-group" cmd="group-layers" label="编组                    Ctrl+G" disabled={!hasDocs} />
            <DocItem id="layer-ungroup" cmd="ungroup" label="取消编组                Shift+Ctrl+G" disabled={!hasDocs} />
            <DocItem id="layer-clip" cmd="toggle-clip" label="创建/释放剪贴蒙版" disabled={!hasDocs} />
            <DocItem id="layer-lock" cmd="toggle-lock" label="锁定/解锁图层" disabled={!hasDocs} />
            <MenubarSub>
              <MenubarSubTrigger>排列</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <DocItem id="layer-top" cmd="order-top" label="置为顶层" disabled={!hasDocs} />
                <DocItem id="layer-up" cmd="order-up" label="上移一层" disabled={!hasDocs} />
                <DocItem id="layer-down" cmd="order-down" label="下移一层" disabled={!hasDocs} />
                <DocItem id="layer-bottom" cmd="order-bottom" label="置为底层" disabled={!hasDocs} />
              </MenubarSubContent>
            </MenubarSub>
            <Sep />
            <Grayed label="对齐" />
            <Grayed label="分布" />
            <Sep />
            <DocItem id="layer-merge-down" cmd="merge-down" label="向下合并                Ctrl+E" disabled={!hasDocs} />
            <DocItem id="layer-merge-visible" cmd="merge-visible" label="合并可见图层            Ctrl+Shift+E" disabled={!hasDocs} />
            <DocItem id="layer-flatten" cmd="flatten" label="拼合图像" disabled={!hasDocs} />
            <Sep />
            <MenubarSub>
              <MenubarSubTrigger>栅格化</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <DocItem id="layer-raster" cmd="rasterize" label="图层" disabled={!hasDocs} />
                <DocItem id="layer-raster-text" cmd="rasterize-text" label="文字" disabled={activeKind !== 'text'} />
                <Grayed label="形状" />
              </MenubarSubContent>
            </MenubarSub>
            <Sep />
            <MenubarSub>
              <MenubarSubTrigger>图层样式</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <DocItem id="layer-style" cmd="layer-style" label="投影 / 外发光 / 描边…" disabled={!hasDocs} />
              </MenubarSubContent>
            </MenubarSub>
            <Grayed label="智能对象" />
            <Sep />
            <MenubarSub>
              <MenubarSubTrigger>图层蒙版</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <DocItem id="layer-mask-reveal" cmd="mask-reveal" label="显示全部" disabled={!hasDocs} />
                <DocItem id="layer-mask-hide" cmd="mask-hide" label="隐藏全部" disabled={!hasDocs} />
                <DocItem id="layer-mask-del" cmd="mask-delete" label="删除蒙版" disabled={!hasDocs} />
                <DocItem id="layer-mask-apply" cmd="mask-apply" label="应用蒙版" disabled={!hasDocs} />
              </MenubarSubContent>
            </MenubarSub>
            <Sep />
            <MenubarSub>
              <MenubarSubTrigger>新建调整图层</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                {ADJUSTMENTS.map(a => (
                  <MenubarItem key={a.kind} onSelect={() => runCommand('adj-layer', { kind: a.kind })} disabled={!hasDocs}>
                    {a.label}
                  </MenubarItem>
                ))}
              </MenubarSubContent>
            </MenubarSub>
          </MenubarContent>
        </MenubarMenu>
        {/* 文字 */}
        <MenubarMenu>
          <MenubarTrigger className="text-[12px] px-2">文字(Y)</MenubarTrigger>
          <MenubarContent align="start" className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
            <DocItem id="type-char" label={`字符面板${panels.character ? ' ✓' : ''}`} onClick={() => togglePanel('character')} />
            <DocItem id="type-para" label={`段落面板${panels.paragraph ? ' ✓' : ''}`} onClick={() => togglePanel('paragraph')} />
            <Sep />
            <DocItem id="type-convert" cmd="point-paragraph" label="点文本 ↔ 段落文本" disabled={activeKind !== 'text'} />
            <DocItem id="type-raster" cmd="rasterize-text" label="栅格化文字图层" disabled={activeKind !== 'text'} />
            <Sep />
            <DocItem id="type-warp" cmd="warp-text" label="文字变形…" disabled={activeKind !== 'text'} />
          </MenubarContent>
        </MenubarMenu>
        {/* 选择 */}
        <MenubarMenu>
          <MenubarTrigger className="text-[12px] px-2">选择(S)</MenubarTrigger>
          <MenubarContent align="start" className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
            <DocItem id="sel-all" cmd="select-all" label="全部                    Ctrl+A" disabled={!hasDocs} />
            <DocItem id="sel-deselect" cmd="deselect" label="取消选择                Ctrl+D" disabled={!hasSelection} />
            <DocItem id="sel-reselect" cmd="reselect" label="重新选择" disabled={!hasDocs} />
            <DocItem id="sel-inverse" cmd="invert-selection" label="反选                    Ctrl+Shift+I" disabled={!hasDocs} />
            <Sep />
            <DocItem id="sel-color-range" cmd="color-range" label="色彩范围…" disabled={!hasDocs} />
            <Sep />
            <MenubarSub>
              <MenubarSubTrigger>修改</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <DocItem id="sel-border" cmd="border-selection" label="边界…" disabled={!hasSelection} />
                <DocItem id="sel-smooth" cmd="smooth-selection" label="平滑…" disabled={!hasSelection} />
                <DocItem id="sel-expand" cmd="expand-selection" label="扩展…" disabled={!hasSelection} />
                <DocItem id="sel-contract" cmd="contract-selection" label="收缩…" disabled={!hasSelection} />
                <DocItem id="sel-feather" cmd="feather" label="羽化…                  Ctrl+Alt+D" disabled={!hasSelection} />
              </MenubarSubContent>
            </MenubarSub>
            <Sep />
            <DocItem id="sel-grow" cmd="grow-selection" label="扩大选取" disabled={!hasSelection} />
            <DocItem id="sel-similar" cmd="similar-selection" label="选取相似" disabled={!hasSelection} />
            <DocItem id="sel-transform" cmd="transform-selection" label="变换选区" disabled={!hasSelection} />
            <Sep />
            <DocItem id="sel-save" cmd="save-selection" label="存储选区" disabled={!hasSelection} />
            <MenubarSub>
              <MenubarSubTrigger>载入选区</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                {savedSelections.length === 0 ? (
                  <MenubarItem disabled>（无已存选区）</MenubarItem>
                ) : savedSelections.map(s => (
                  <MenubarItem key={s.name} onSelect={() => runCommand('load-selection', s.name)}>
                    {s.name}
                  </MenubarItem>
                ))}
              </MenubarSubContent>
            </MenubarSub>
          </MenubarContent>
        </MenubarMenu>
        {/* 滤镜 */}
        <MenubarMenu>
          <MenubarTrigger className="text-[12px] px-2">滤镜(T)</MenubarTrigger>
          <MenubarContent align="start" className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
            <Grayed label="转换为智能滤镜" />
            <Sep />
            <Grayed label="滤镜库…" />
            <MenubarItem onSelect={() => openDialog('camera-raw')} disabled={!hasDocs}>Camera Raw 滤镜…</MenubarItem>
            <DocItem id="filter-liquify" cmd="liquify" label="液化…                    Shift+Ctrl+X" disabled={!hasDocs} />
            <Grayed label="消失点…" />
            <Sep />
            <MenubarSub>
              <MenubarSubTrigger>模糊</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <MenubarItem onSelect={() => openDialog('filter-gaussian')} disabled={!hasDocs}>高斯模糊…</MenubarItem>
                <MenubarItem onSelect={() => openDialog('filter-motion')} disabled={!hasDocs}>动感模糊…</MenubarItem>
                <MenubarItem onSelect={() => openDialog('filter-box-blur')} disabled={!hasDocs}>方框模糊…</MenubarItem>
              </MenubarSubContent>
            </MenubarSub>
            <MenubarSub>
              <MenubarSubTrigger>锐化</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <MenubarItem onSelect={() => openDialog('filter-usm')} disabled={!hasDocs}>USM 锐化…</MenubarItem>
                <MenubarItem onSelect={() => openDialog('filter-sharpen')} disabled={!hasDocs}>锐化</MenubarItem>
              </MenubarSubContent>
            </MenubarSub>
            <Sep />
            <MenubarSub>
              <MenubarSubTrigger>杂色</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <MenubarItem onSelect={() => openDialog('filter-noise')} disabled={!hasDocs}>添加杂色…</MenubarItem>
                <MenubarItem onSelect={() => openDialog('filter-median')} disabled={!hasDocs}>中间值…</MenubarItem>
                <MenubarItem onSelect={() => openDialog('filter-despeckle')} disabled={!hasDocs}>去斑</MenubarItem>
                <MenubarItem onSelect={() => openDialog('filter-reduce-noise')} disabled={!hasDocs}>减少杂色…</MenubarItem>
              </MenubarSubContent>
            </MenubarSub>
            <MenubarSub>
              <MenubarSubTrigger>像素化</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <MenubarItem onSelect={() => openDialog('filter-mosaic')} disabled={!hasDocs}>马赛克…</MenubarItem>
                <MenubarItem onSelect={() => openDialog('filter-pointillize')} disabled={!hasDocs}>点状化…</MenubarItem>
                <MenubarItem onSelect={() => openDialog('filter-mezzotint')} disabled={!hasDocs}>铜版画…</MenubarItem>
              </MenubarSubContent>
            </MenubarSub>
            <MenubarSub>
              <MenubarSubTrigger>风格化</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <MenubarItem onSelect={() => openDialog('filter-emboss')} disabled={!hasDocs}>浮雕效果…</MenubarItem>
                <MenubarItem onSelect={() => openDialog('filter-find-edges')} disabled={!hasDocs}>查找边缘</MenubarItem>
                <MenubarItem onSelect={() => openDialog('filter-wind')} disabled={!hasDocs}>风…</MenubarItem>
              </MenubarSubContent>
            </MenubarSub>
            <MenubarSub>
              <MenubarSubTrigger>扭曲</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <MenubarItem onSelect={() => openDialog('filter-ripple')} disabled={!hasDocs}>波纹…</MenubarItem>
                <MenubarItem onSelect={() => openDialog('filter-spherize')} disabled={!hasDocs}>球面化…</MenubarItem>
                <MenubarItem onSelect={() => openDialog('filter-pinch')} disabled={!hasDocs}>挤压…</MenubarItem>
              </MenubarSubContent>
            </MenubarSub>
            <MenubarSub>
              <MenubarSubTrigger>渲染</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <MenubarItem onSelect={() => openDialog('filter-clouds')} disabled={!hasDocs}>云彩</MenubarItem>
                <MenubarItem onSelect={() => openDialog('filter-difference-clouds')} disabled={!hasDocs}>分层云彩</MenubarItem>
                <MenubarItem onSelect={() => openDialog('filter-lens-flare')} disabled={!hasDocs}>镜头光晕…</MenubarItem>
              </MenubarSubContent>
            </MenubarSub>
            <Sep />
            <MenubarSub>
              <MenubarSubTrigger>其它</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <MenubarItem onSelect={() => openDialog('filter-highpass')} disabled={!hasDocs}>高反差保留…</MenubarItem>
                <MenubarItem onSelect={() => openDialog('filter-offset')} disabled={!hasDocs}>位移…</MenubarItem>
                <MenubarItem onSelect={() => openDialog('filter-maximum')} disabled={!hasDocs}>最大值…</MenubarItem>
                <MenubarItem onSelect={() => openDialog('filter-minimum')} disabled={!hasDocs}>最小值…</MenubarItem>
              </MenubarSubContent>
            </MenubarSub>
          </MenubarContent>
        </MenubarMenu>
        {/* 3D */}
        <MenubarMenu>
          <MenubarTrigger className={cn('text-[12px] px-2 text-neutral-600')} title="3D 功能需要 3D 引擎，本版本未支持">3D(D) ⃠</MenubarTrigger>
          <MenubarContent align="start" className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
            <Grayed label="从图层新建 3D 凸出" />
            <Grayed label="从文件新建 3D 图层" />
            <Grayed label="Web 版不支持 3D" />
          </MenubarContent>
        </MenubarMenu>
        {/* 视图 */}
        <MenubarMenu>
          <MenubarTrigger className="text-[12px] px-2">视图(V)</MenubarTrigger>
          <MenubarContent align="start" className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
            <DocItem id="view-in" cmd="zoom-in" label="放大                    Ctrl+=" disabled={!hasDocs} />
            <DocItem id="view-out" cmd="zoom-out" label="缩小                    Ctrl+-" disabled={!hasDocs} />
            <Sep />
            <DocItem id="view-fit" cmd="fit-screen" label="按屏幕大小缩放          Ctrl+0" disabled={!hasDocs} />
            <DocItem id="view-100" cmd="zoom-100" label="100%                    Ctrl+1" disabled={!hasDocs} />
            <Sep />
            <DocItem id="view-rulers" cmd="toggle-rulers" label="标尺                    Ctrl+R" disabled={!hasDocs} />
            <MenubarSub>
              <MenubarSubTrigger>显示</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <DocItem id="view-grid" label={`网格${showGrid ? ' ✓' : ''}`} onClick={() => runCommand('toggle-grid')} />
                <DocItem id="view-guides" label={`参考线${showGuides ? ' ✓' : ''}`} onClick={() => toggleGuides()} />
              </MenubarSubContent>
            </MenubarSub>
            <DocItem id="view-snap" label={`对齐${snapEnabled ? ' ✓' : ''}`} onClick={() => runCommand('toggle-snap')} />
            <Sep />
            <DocItem id="view-clear-guides" cmd="clear-guides" label="清除参考线" disabled={!hasDocs} />
            <Grayed label="对齐" />
          </MenubarContent>
        </MenubarMenu>
        {/* 窗口 */}
        <MenubarMenu>
          <MenubarTrigger className="text-[12px] px-2">窗口(W)</MenubarTrigger>
          <MenubarContent align="start" className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
            <MenubarSub>
              <MenubarSubTrigger>排列</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <Grayed label="全部合并" />
              </MenubarSubContent>
            </MenubarSub>
            <MenubarSub>
              <MenubarSubTrigger>工作区</MenubarSubTrigger>
              <MenubarSubContent className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
                <MenubarItem onSelect={() => resetWorkspace()}>复位</MenubarItem>
              </MenubarSubContent>
            </MenubarSub>
            <Sep />
            <DocItem id="win-layers" label={`图层${panels.layers ? ' ✓' : ''}`} onClick={() => togglePanel('layers')} />
            <DocItem id="win-history" label={`历史记录${panels.history ? ' ✓' : ''}`} onClick={() => togglePanel('history')} />
            <DocItem id="win-color" label={`颜色${panels.color ? ' ✓' : ''}`} onClick={() => togglePanel('color')} />
            <DocItem id="win-adjust" label={`调整${panels.adjustments ? ' ✓' : ''}`} onClick={() => togglePanel('adjustments')} />
            <DocItem id="win-props" label={`属性${panels.properties ? ' ✓' : ''}`} onClick={() => togglePanel('properties')} />
            <DocItem id="win-histogram" label={`直方图${panels.histogram ? ' ✓' : ''}`} onClick={() => togglePanel('histogram')} />
            <DocItem id="win-navigator" label={`导航器${panels.navigator ? ' ✓' : ''}`} onClick={() => togglePanel('navigator')} />
            <DocItem id="win-swatches" label={`色板${panels.swatches ? ' ✓' : ''}`} onClick={() => togglePanel('swatches')} />
            <DocItem id="win-channels" label={`通道${panels.channels ? ' ✓' : ''}`} onClick={() => togglePanel('channels')} />
            <DocItem id="win-character" label={`字符${panels.character ? ' ✓' : ''}`} onClick={() => togglePanel('character')} />
            <DocItem id="win-paragraph" label={`段落${panels.paragraph ? ' ✓' : ''}`} onClick={() => togglePanel('paragraph')} />
            <DocItem id="win-paths" label={`路径${panels.paths ? ' ✓' : ''}`} onClick={() => togglePanel('paths')} />
            <DocItem id="win-actions" label={`动作${panels.actions ? ' ✓' : ''}`} onClick={() => togglePanel('actions')} />
            <DocItem id="win-presets" label={`工具预设${panels.presets ? ' ✓' : ''}`} onClick={() => togglePanel('presets')} />
          </MenubarContent>
        </MenubarMenu>
        {/* 帮助 */}
        <MenubarMenu>
          <MenubarTrigger className="text-[12px] px-2">帮助(H)</MenubarTrigger>
          <MenubarContent align="start" className="bg-[#2b2b2b] border-neutral-700 text-neutral-200 text-[12px]">
            <DocItem id="help-shortcuts" cmd="shortcuts" label="键盘快捷键…" />
            <Sep />
            <MenubarItem
              data-menu-id="help-download"
              onSelect={() => {
                // 动态检查源码包是否存在（整改任务书 4.1：缺失时提示而非 404）
                void fetch('/ps-editor-source.zip', { method: 'HEAD' }).then(r => {
                  if (r.ok) {
                    const a = document.createElement('a')
                    a.href = '/ps-editor-source.zip'
                    a.download = 'ps-editor-source.zip'
                    a.click()
                  } else {
                    notify('info', '源码包未随本构建分发')
                  }
                }).catch(() => notify('info', '源码包未随本构建分发'))
              }}
            >
              下载源代码 (ZIP)
            </MenubarItem>
            <DocItem id="help-about" cmd="about" label="关于 PS-Editor" />
            <Grayed label="性能设置" />
          </MenubarContent>
        </MenubarMenu>
      </Menubar>
      <span className="ml-auto pr-2 text-[11px] text-neutral-500">{tool === 'text' ? '文字工具：单击画布创建文字' : ''}</span>
    </div>
  )
}
