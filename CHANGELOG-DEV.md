# PS-Editor 开发更新说明（本轮增量开发）

本轮按《PSEditor.txt》任务书继续开发，在原有基础上补齐了大量未完善模块。

> **关于「已验证」的更正（2026-12）**
> 此前本节声称「`npx tsc --noEmit` 0 错误 + Next.js 生产构建验证 + 无头浏览器实测」，
> 实测结论为：该声明**不成立**。当时 `node_modules` 为残缺安装（`.bin` 为空、`next` 缺失），
> `tsc` 报 8 个错误、`npm run build` 直接失败。已按下方「二、缺陷修复」逐项修复并补充回归测试。
>
> **当前实测状态（可复现）**：
> - `node node_modules/typescript/bin/tsc --noEmit` → **0 错误**
> - `npm test` → **69 pass / 0 fail**（6 个测试文件，含 5 套契约测试）
> - `npm run build`（Web standalone）→ 编译 4.7s，3/3 静态页，`post-build` 校验通过
> - `BUILD_TARGET=desktop npm run build`（Electron 静态导出）→ `out/index.html` 生成，
>   13 处资源引用全为相对路径（`./_next/...`），file:// 下无 404
> - 生产服务器 + 无头 Edge 实测：编辑器挂载、5 个 canvas、默认文档创建、
>   绘制/撤销/重做/图层/混合模式/调整/滤镜/选区/缩放/面板/文字全部可用，**0 控制台错误 0 异常**
> - `file://` 加载桌面导出产物实测：编辑器正常挂载、CSS 生效、**0 失败请求 0 异常**
>
> 工具链已从 bun 全量迁移到 npm（`bun.lock` 已删，改用 `package-lock.json`；
> `bun:test` → `node --test`；`bun-types` → `@types/node`）。

## 一、本轮新增功能

### 1. 新增 14 个工具（工具箱从 23 → 38 个，全部带选项栏与快捷键分组循环）
| 工具 | 说明 |
| --- | --- |
| 单行 / 单列选框 | 单击生成 1px 选区（M 循环组） |
| 多边形套索 | 单击加顶点，双击/Enter 闭合，Esc 取消（L 循环组） |
| 图案图章 | 配合 编辑▸定义图案 平铺（S 循环组） |
| 污点修复画笔 | 邻域模糊修复（J 循环组） |
| 修复画笔 | Alt 定义源点 + 亮度守恒混合（J 循环组） |
| 历史记录画笔 | 从历史面板选定的快照取像素回画（Y） |
| 颜色替换 | 背景色取样、前景色替换、保护明暗（B 循环组） |
| 混合器画笔 | 湿度/混合参数，采样混色（B 循环组） |
| 背景橡皮擦 | 中心取样容差擦除（E 循环组） |
| 魔术橡皮擦 | 容差洪泛清除（E 循环组） |
| 涂抹 | 沿拖拽方向推挤像素 |
| 钢笔 | 单击加锚点；路径模式存入路径面板，形状模式填充前景色（P） |
| 直线工具 | 45° 吸附（U 循环组） |
| 标尺 | 拖拽测量 W/H/长度/角度 |
| 缩放工具 | 现已可用：单击放大、Alt+单击缩小 |

### 2. 图层系统
- **图层组**：编组（Ctrl+G）/取消编组（Shift+Ctrl+G），组内独立合成后按组的混合模式/不透明度叠加；面板可展开折叠、子层缩进显示。
- **剪贴蒙版**：创建/释放剪贴蒙版；渲染按 PS 语义裁剪到下方基底图层的不透明区域。
- **图层锁定**：锁定后禁止绘画/擦除/移动，面板显示锁图标。
- 图层树操作（删除/删除隐藏图层）支持组内递归；裁剪/图像大小/画布大小/旋转递归作用于组内图层。

### 3. 选区引擎
- 边界、平滑对话框；扩大选取 / 选取相似（色差容差）；**变换选区**（选区轮廓的移动/缩放/旋转/斜切，掩码重采样）。

### 4. 变换
- 自由变换之外新增 **斜切 / 扭曲 / 透视**（编辑▸变换 子菜单）：
  - 斜切：角点拖拽 → skewX/skewY（Shift 吸附 5% 步进）；
  - 扭曲 / 透视：四角独立拖拽，网格重映射（14×14 mesh，双三角形仿射片元）；
  - 文字图层变换提交时自动栅格化。

### 5. 文字
- **文字变形**对话框：扇形/拱形/凸出/旗帜/波浪/鱼形 6 样式 + 弯曲度，逐字符沿路径排布实时预览。
- **段落文本**：按段落宽度换行（空格断词优先），字符/段落面板支持对齐、宽度、点文本↔段落文本互转。

### 6. 路径系统（新面板）
- 路径面板：路径列表、描边路径（前景色）、填充路径、路径转选区、删除。
- 钢笔绘制的路径进入路径面板，画布叠加显示锚点。

### 7. 面板（4 个新增，共 14 个）
- 路径、段落、**动作**（录制菜单/命令序列 → 顺序播放）、**工具预设**（保存/应用工具+选项栏参数）。
- 历史面板支持设置**历史画笔源**快照。

### 8. 滤镜 / 图像
- **Camera Raw 滤镜**（色温/色调/曝光/对比度/高光/阴影/自然饱和度/清晰度，带实时预览）。
- **裁切**（图像▸裁切，容差参数，边界保护：整幅单色图像不裁切）。
- 渐变映射现支持自定义阴影/高光颜色（调整图层或直接应用）。

### 9. 菜单 / 桌面壳
- 菜单中大量灰置项改为可用：定义图案、定义画笔预设、裁切、编组/取消编组、剪贴蒙版、锁定、文字变形、段落、边界/平滑、扩大选取/选取相似/变换选区、Camera Raw、网格、对齐、4 个新面板。
- `scripts/sync-menu.ts` 已同步并重新生成 `desktop/menu-model.json`（11 主菜单 / 173 命令条目）。
- 支持内联参数命令 id（`free-transform:skew` 等）主进程直发。

### 10. 其它修复
- 修剪空文字图层、图层锁定状态下的工具守卫与状态栏提示。
- 单行/单列选框、点击式工具的 Enter/Esc 生命周期接入全局键盘。

## 二、与任务书对照：仍未实现的模块（下一轮建议）

> 以下为诚实差距清单，均为任务书要求但本轮尚未完成的项：

1. **智能对象 / 智能滤镜**（可开关、可重排的非破坏滤镜链）。
2. **自由钢笔 / 磁性套索 / 转换点 / 路径描边粗细面板化**；路径目前为角点折线，无贝塞尔控制柄编辑。
3. **消失点 / 滤镜库 / 操控变形 / 内容识别缩放**；液化已有（冻结蒙版未做）。
4. **通道操作**（通道混色编辑、专色通道）——通道面板仍为显示 + 载入选区。
5. **切片 / 注释 / 计数工具**；**透视裁剪**。
6. **3D 菜单**（保持灰置占位）。
7. **Worker 化滤镜** —— 已实现（`filter.worker.ts` + `filterWorkerClient.ts`，预览降采样 + 可取消），
   剩余：Rust/napi 原生加速未做。
8. **性能基准自动化**（16ms 笔刷延迟、50 步撤销内存等指标未做基准报告）。
9. **自动更新**（electron-updater 接入位已留）、应用图标、NSIS 打包产物需在 Windows 环境执行 `cd desktop && npm i && npm run dist`。

## 二之二、本轮缺陷修复（2026-12 审查后）

> 全部条目均有对应回归测试或契约测试锁定，见 `tests/`。

### 阻断级
| 编号 | 位置 | 问题 | 修复 |
|---|---|---|---|
| P0-1/2 | `package.json` / `globals.css` / `tailwind.config.ts` | `next` 未安装、`tw-animate-css` 未声明、`tailwind.config.ts` 路径全错且 v4 不加载 | 补 `tw-animate-css` 依赖；删除死配置 `tailwind.config.ts`；`globals.css` 改用 `@source` 声明扫描路径（CSS 构建实测通过） |
| P0-3 | `desktop/electron/main.ts` | 关闭确认 `save`/`discard` 两分支代码完全相同；`requestCloseConfirm` 的 `settled` 提前置位使 3s 兜底失效；与渲染进程异步保存竞争 → **可能丢文件** | 重写 `requestCloseConfirm`（`once` 只注册一次、超时正确兜底）；新增 `saveProjectAsync` 返回 Promise，`ConfirmCloseDialog` 等落盘完成再回复主进程 |
| P0-4 | `desktop/electron/*.ts` | 2 处 TS7006 隐式 any | 补 `Electron.Event` / `Electron.IpcRendererEvent` 标注 |
| P0-5 | `Editor.tsx` / `persistence.ts` | `shouldOfferRestore(true)` 传字面量 + `clearCleanExit()` 在判断前执行 → 自动快照恢复**永不触发** | 改为 `shouldOfferRestore(hasDocs, cleanExit)`，先读 `wasCleanExit()` 再清除 |
| P0-6 | `scripts/post-build.js` | 源目录缺失时静默 return 并打印成功 | 改为 fail-fast + 校验 `standalone/server.js`；`BUILD_TARGET=desktop` 时跳过 |
| P0-7 | `store.ts` `commitTransform` | 无选区时 `f === null` → `drawImage(target.canvas)` 自绘制且未清空 → **原图与变换结果叠加** | `beginTransform` 对所有像素层建 float；`commitTransform` 增加 `fallbackSrc` 备份+清空兜底 |
| P0-8 | `DialogHost.tsx` | 边界/平滑选区对话框调 `runCommand('border-selection')`，而该命令语义是「打开本对话框」→ **确定按钮什么都不做** | 对话框直接调 `borderSelection`/`smoothSelection` |
| P0-9 | `store.ts` `mutateDoc` | 只改 `state.docs[idx]` 不调 `set()` → 网格/对齐/参考线**改了不通知 React** | `mutateDoc` 内部统一通过 `storeSet` 通知；移除 13 处冗余 `set()` |

### 功能错误
| 编号 | 位置 | 问题 | 修复 |
|---|---|---|---|
| P1-1 | `store.ts` 多个 mutator | 改图层字段但无 `version++` → 不透明度/可见性/位置/剪贴/调整参数**无法撤销** | 统一补 `l.version++` |
| P1-2/26 | `render.ts` | 调整图层忽略 opacity/blendMode/clipped/选区 | 生成独立画布后走统一 `drawLayerOn` + `applyMaskMix` |
| P1-3 | `tools.ts` 17 处 | `doc.layers.find` 只查顶层 → **组内图层所有工具失效** | 抽出 `layerTree.ts`，全部改 `getActiveLayer` |
| P1-4 | `tools.ts` 油漆桶 | `putImageData` 覆盖语义 → 清掉选区外 alpha | 改临时画布 + `drawImage` 叠加 |
| P1-5 | `store.ts` `runCommand` | 8 个视图命令无 case → 菜单点击**静默无反应** | 补 `zoom-*`/`fit-screen`/`toggle-rulers`/`toggle-guides`/`reset-workspace`/`toggle-panel` |
| P1-7 | `store.ts` | `save-as` 与 `save` 完全相同 | 新增 `saveProjectAsync({forceDialog})` |
| P1-11 | `FilterDialogWorker.tsx` | 降采样后尺度参数未缩放 → 预览与实际不符 | `scaleParams` 按比例缩放 `radius/cell/distance/size/height/strength` |
| P1-12 | `store.ts` / `tools.ts` | `markDirty` 走 `mutateDoc` 会置脏 → 拖拽预览弹出「未保存」 | 新增 `repaint()`（`keepDirty`），tools.ts 31 处改用它 |
| P1-13 | `store.ts` `trimImage` | `applyCrop` 内部已 commit，再 commit 一次 | 删除重复 commit |
| P1-14 | `store.ts` `exportAs` | `doc.dirty = doc.dirty` 自赋值 | 删除 |
| P1-15 | `store.ts` | `reorderLayer`/`moveLayerOrder`/`setLayerStyle` 只处理顶层 | 改用 `findLayerNode`/`getLayer` 递归 |
| P1-16 | `store.ts` `canvasSize` | 锚点 if 链易错 | 改 `ANCHOR` 查表 |
| P1-18 | `store.ts` | `window.innerWidth - 500` 硬编码 → Dock 改宽后适配错误 | 改 `emitViewCommand('fit')` 由画布实测尺寸适配 |
| P1-19 | `store.ts` `rotateImage` | 文字层翻转未补偿自身宽高 → 位置偏移 | 用 `textBitmap` 取宽高补偿 |
| P1-20 | `blend.ts` | `darker-color`/`lighter-color` 用未归一化值 → **输出溢出到纯白** | 改用归一化 `b`/`s` |
| P1-21 | `blend.ts` | dissolve 用 `Math.random()` 且 `Math.max(a,255)` 恒拉满 alpha | 改确定性 `hashPixel` + source-over 合成 |
| P1-22 | `filter.worker.ts` | `orig` 与 `data` 共享 ArrayBuffer → 羽化遮罩失效 | 改 `buffer.slice(0)` 深拷贝 |
| P1-23/17 | `store.ts` `mergeVisible` | 只过滤顶层可见性 + 隐藏层被永久删除 | 递归 `pruneHidden` + 隐藏层保留 |
| P1-25 | `render.ts` | `baseMask` 是局部变量 → 组内剪贴蒙版失效 | 作为 `parentBase` 参数沿递归传递 |
| P1-27 | `store.ts` `applyFilter` | 硬阈值 `<=8` 与 Worker 线性混合不一致 | 统一用 `applyMaskMix` |
| P1-29 | `store.ts` | crop/canvasSize/rotate 只清 `selection` | 同时清 `lastSelection`（+ 裁剪切 `savedSelections`） |
| P1-30 | `ParagraphPanel.tsx` | 调 `commitAdjustParams` 对文字层是 no-op → 无法撤销 | `commitAdjustParams` 对所有图层类型生效 |
| P1-31 | `ErrorBoundary.tsx` | 重试无次数限制 → 确定性错误无限崩溃循环 | 加 `retryCount`，2 次后只留「重新加载」 |
| P1-32 | `CanvasStage.tsx` | `viewport` state 无消费点 → 每次 resize 白重渲染 | 删除，改 `needFitRef` |
| P1-33 | `CanvasStage.tsx` / `types.ts` | `zoom === 0` 哨兵会被滚轮破坏 → 永不 fit | 改 `needsFit` 标志位 |
| P1-34 | `PropertiesPanel.tsx` | 切图层不重置 `curveLocal`；「复位参数」硬编码 brightness/contrast | `useEffect([activeLayerId])` 重置；改用 `ADJUSTMENTS.defaults` |
| P1-35 | `LayersPanel.tsx` | 折叠组内命中项搜不到 | 搜索时强制展开 |
| P1-36 | `OptionsBar.tsx` | `draft` 外部值变化不重置 → 显示过期值 | `useEffect([value])` 重置 |
| P1-37 | `ToolBox.tsx` | 单击组内非首工具跳回组首 | 统一 `cycleGroupTool` |
| P1-38 | `FileDialogs.tsx` | StrictMode 下弹两次文件框 | `autoOpenedRef` 保证只触发一次 |

### 第二轮增量修复（复核后确认 9 条真实缺陷 + 本轮新发现）

| 编号 | 位置 | 问题 | 修法 |
| --- | --- | --- | --- |
| P0-7 | `store.ts` `beginTransform` | 无选区时 `Ctrl+T` 原图不清空 → 变换结果**叠加**在原图上 | `wantsFloat` 去掉 `hasSel` 条件，无选区时拷贝整层做 float |
| P0-8 | `DialogHost.tsx` | 边界/平滑选区对话框点确定**什么都不做**（`runCommand` 重开对话框后被 `closeDialog()` 关掉） | 对话框直调 `borderSelection(px)` / `smoothSelection(px)` |
| P0-9 | `store.ts` `mutateDoc` | 只改 `state.docs[idx]` 不 `set()` → 网格/对齐/参考线「点了没反应」 | 模块级捕获 `storeSet`，`mutateDoc` 内部统一通知 |
| P1-23 | `store.ts` `mergeVisible` | 只过滤顶层可见性；隐藏层被永久删除 | 递归 `pruneHidden`，`doc.layers = [merged, ...hidden]` |
| P1-24 | `filters.ts` `boxBlur` | 子审查员报「边界像素重复累加」 | **误报**：数值验证（半径 20×3 次，实心色块角落仍精确，与二维参考卷积 maxDiff=1），代码未改 |
| P1-26 | `render.ts` | 调整图层忽略选区，与「图像▸调整」不一致 | 抽 `applyMaskMix`（`selection.ts`）供三处共用 |
| P1-28 | `store.ts` `rasterizeLayer` | 子审查员报「偏移翻倍」 | **误报**（`px.x=0` 冗余但无害）；仍删掉冗余赋值 + 清理恒等三元表达式 |
| P1-38 | `FileDialogs.tsx` | StrictMode 弹两次文件框 | `autoOpenedRef` |
| P2-24 | `store.ts` | `registerAutosave`/`scheduleAutosave` 死代码 | 删除 |
| P2-27 | `tools.ts` | `8 / (zoom ?? 1)`：`zoom===0` 时 `??` 不挡 → `Infinity` → 多边形套索/钢笔**任意位置都判闭合** | 抽 `closeTolerance()`，用 `zoom > 0 ? zoom : 1` + `ZOOM_MIN` 下限 |
| P2-28 | `store.ts` `toggleQuickMask` | 无文档时 `getImageData` 越界抛 `IndexSizeError` | 入口 `if (!doc) return` |
| P2-51 | `ToolBox.tsx` | keydown effect 依赖含 `tool` → 每次切工具重挂监听 | 改 `toolRef`，依赖 `[flyout, setTool]` |

**本轮（审计时）额外发现并修复的问题：**

| 编号 | 位置 | 问题 | 修法 |
| --- | --- | --- | --- |
| 新-1 | `store.ts` `applyAdjustmentDirect` | 仍用 `mask <= 8` 硬阈值 **且逐像素 `getImageData`** → 羽化边缘锯齿 + 4000×3000 选区等于 1200 万次 GPU 回读 | 改 `applyMaskMix` 一次线性混合（与滤镜/调整图层语义统一） |
| 新-2 | **17 处** `src/**` | `doc.layers.find(l => l.id === activeLayerId)` 只查顶层 → **图层组内激活层**上滤镜/液化/文字变形/图层样式/字符/段落/属性面板/自动校正/去色/滤镜对话框全部静默失效 | 全部改用 `layerTree.ts` 的递归 API（`getActiveLayer`/`getActivePixelLayer`/`getActiveTextLayer`/`getLayer`），并加契约测试锁死 |
| 新-3 | `scripts/sync-menu.ts` | `__dirname` 在 ESM 作用域不存在 → bun 迁移到 npm 后**运行即崩**，菜单模型无法再生成 | `dirname(fileURLToPath(import.meta.url))`；加 `npm run sync-menu` 脚本 + 契约测试 |
| 新-4 | `scripts/sync-menu.ts` | 「存储为…」与「存储」同为 `save`、「快速导出为 PNG」与「导出为…」同为 `export` → 桌面壳转发后**行为完全相同**（存储为无对话框） | 改为 `save-as` / `export-png`，并加「同 command 不得出现完全同名项」契约测试 |
| 新-5 | `store.ts` `runCommand` | `expand-selection` / `contract-selection` 硬编码 2px 直接执行，而菜单显示「扩展…/收缩…」应弹对话框 | 新增 `expand-sel` / `contract-sel` 对话框（复用 `RadiusSelectionDialog`） |
| 新-6 | `next.config.ts` | 桌面静态导出默认生成**绝对**资源路径 `/_next/...`，`win.loadFile()` 以 `file://` 加载时解析为 `file:///_next/...` → **整窗白屏** | desktop 分支设 `assetPrefix: "."` 生成相对路径 |
| 新-7 | `Caddyfile` | `reverse_proxy localhost:{query.XTransformPort}` 可转发到**任意本机端口**（SSRF） | 改为端口白名单（3000/3001） |
| 新-8 | `tsconfig.json` | `**/*.ts` 把桌面导出产物 `out/` 扫进类型检查 → `TS2307` | `exclude` 加 `out`、`.next` |
| 新-9 | `ps-desktop.d.ts` | 缺 `saveFile` 声明 → `store.ts` 用内联强转绕过检查，且返回类型写成 `Promise<string\|null>`（与 preload 实际的 `{ok,path?,error?}` 不符） | 补全声明，`downloadBlob` 改用全局类型并处理失败提示 |

### 完善项（部分）
`PanelDock` 拖拽监听补 `pointercancel`/`blur` 兜底、标题双击重复 toggle 移除；`ToolBox` 长按改 5px 容差、拆分 effect 依赖；
`HistoryPanel` 改 `role=button`+键盘可达；`ChannelsPanel` 「存储选区为通道」接线；`PathsPanel` 「新建」= 空路径（矩形另设按钮）；
`SwatchesPanel` 删除色板加确认；`LiquifyDialog` 去掉重复首绘 + `imageRendering`；`HistogramPanel` 降采样到 256px；
`persistence.ts` 缓存 IndexedDB 连接；`ps-desktop.d.ts` 与 preload 对齐（订阅返回取消函数）；
`post-build.js` 支持 desktop 模式；`error.tsx`/`not-found.tsx` 补焦点样式；`MenuBar` 「裁切…」改弹对话框、渐变映射走专用对话框；
`StatusBar` 光标取色改走 `canvasRegistry`（不再 `querySelector` DOM）；`CanvasStage` 画笔工具列表抽 `PAINT_TOOLS`/`PAINT_OR_SHAPE_TOOLS` 常量；
`ActionsPanel` 命令标签从 12 条补齐到 **126 条**（`commandLabels.ts`，脚本提取无遗漏）；`CharacterPanel` 数字输入加本地草稿态。

### 新增测试（共 69 个用例 / 6 个文件）
- `tests/regressions.test.ts` —— 21 个用例：blend 归一化 / dissolve 确定性 / `applyMaskMix` / layerTree 递归 / **growMask 形态学膨胀腐蚀**
- `tests/menuContract.test.ts` —— 8 个用例：175 条目 / 173 命令 id 全覆盖、`filter-*` 校验 `FILTER_META`、
  **「…」菜单项必须开对话框**、**同 command 不得重复同名**、**生成器不得用 ESM 缺失的 `__dirname`**
- `tests/storeContract.test.ts` —— 12 个用例：`mutateDoc` 通知契约、`version++` 契约、历史字节预算契约、
  **图层树递归契约（禁止 `doc.layers.find`）**、**桌面导出 `assetPrefix` 契约**
- `tests/{adjustments,blend,historyCore}.test.ts` —— 算法单测

## 三、构建与运行

```bash
# Web 版（本仓库根目录）
npm install
npm run build && npm run start   # http://localhost:3000

# 桌面版（Electron，Windows 下执行）
npm run build:desktop            # 静态导出到 out/
cd desktop && npm install
npm run dev                      # 开发（连接 localhost:3000）
npm run dist                     # NSIS + portable 安装包（release/）
```
