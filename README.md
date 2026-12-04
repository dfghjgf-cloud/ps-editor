# ps-editor

Photoshop 交互规范的 Web 图像编辑器（Next.js 16 + React 19 + Canvas 2D + zustand），附带 Electron 桌面壳。

## 功能概览

- **38 个工具**：选框/套索/魔棒、画笔/铅笔/橡皮（含背景与魔术橡皮）、仿制图章/图案图章、
  修复画笔/污点修复、历史记录画笔、渐变/油漆桶、模糊/锐化/涂抹/减淡/加深/海绵、
  钢笔/文字/形状、标尺/抓手/缩放
- **图层系统**：图层组（递归）、剪贴蒙版、图层蒙版、图层样式（投影/发光/描边/浮雕等 9 类）、
  智能滤镜链、混合模式 27 种
- **选区引擎**：矩形/椭圆/单行/单列/套索/多边形/魔棒、羽化/边界/平滑/扩展/收缩、
  扩大选取/选取相似、变换选区、快速蒙版、存储与载入选区
- **调整与滤镜**：15 种调整（含调整图层）、30+ 滤镜（Web Worker 计算，预览降采样 + 可取消）
- **历史**：差分快照（内容型操作只存变更图层），30 步 / 512MB 预算，历史画笔
- **其它**：路径面板、动作录制、工具预设、参考线/网格/对齐、Camera Raw、液化、文字变形

## 构建与运行

```bash
# 依赖（必须完整安装，缺 next / tw-animate-css 会导致构建失败）
npm install

# 开发
npm run dev            # http://localhost:3000

# 生产（standalone 输出）
npm run build
npm run start

# 类型检查 / 测试 / 静态检查
npx tsc --noEmit
npm test
npm run lint
```

### 桌面版（Electron，Windows）

```bash
npm run build:desktop          # 静态导出到 out/
cd desktop && npm install
npm run dev                    # 开发（连接 localhost:3000）
npm run dist                   # NSIS + portable 安装包（release/）
```

## 测试

```bash
npm test
```

包含三类：
1. **算法单测** —— 调整算法、混合模式、差分历史、选区纯函数
2. **回归测试**（`tests/regressions.test.ts`）—— 锁定已修复的缺陷
3. **契约测试** —— 菜单命令覆盖（`menuContract`）、store 通知与历史契约（`storeContract`）

契约测试的意义：本项目历史上出现过「菜单项存在但命令无实现」「state 改了但 UI 不更新」
「字段改了但历史没记」这类**单测测不到、只在集成时才暴露**的静默失效，用静态分析式契约测试兜住。

## 目录结构

```
src/
  app/                     Next App Router（layout / page / error / not-found）
  components/
    editor/                编辑器外壳：Editor / CanvasStage / MenuBar / OptionsBar / ToolBox / StatusBar
      panels/              14 个面板（图层/历史/颜色/调整/属性/直方图/导航/色板/通道/字符/段落/路径/动作/预设）
      dialogs/             对话框（含滤镜、液化、图层样式、文件、宿主 DialogHost）
    ui/                    shadcn/ui 基础组件
  lib/editor/              核心库
    store.ts               全局状态 + 历史 + 命令分发
    layerTree.ts           图层树递归工具（store 与 tools 共用）
    render.ts              合成管线（组/剪贴蒙版/图层样式/智能滤镜）
    tools.ts               工具状态机
    blend.ts / adjustments.ts / filters.ts / filterOps.ts   像素算法
    selection.ts           选区引擎（含 applyMaskMix）
    historyCore.ts         差分历史纯逻辑
    persistence.ts         IndexedDB 自动快照 + localStorage UI 状态
desktop/electron/          Electron 主进程 + preload
scripts/                   post-build / sync-menu
tests/                     单测 + 回归 + 契约测试
```

## 已知限制

见 [CHANGELOG-DEV.md](./CHANGELOG-DEV.md) 第二节的差距清单（智能对象、贝塞尔路径编辑、
消失点/滤镜库/操控变形、通道混色、切片/注释/计数、3D、自动更新等）。
