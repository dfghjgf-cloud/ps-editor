import type { NextConfig } from "next";

// 整改任务书 8.1：删除 typescript.ignoreBuildErrors（构建期必须全量类型检查）；
// reactStrictMode 开启（修复了双调用相关副作用：持久化订阅/快捷键监听均有 cleanup）。
const isDesktop = process.env.BUILD_TARGET === "desktop";

const nextConfig: NextConfig = {
  // Electron 桌面版构建（BUILD_TARGET=desktop）使用静态导出，产物在 out/；
  // 沙箱/常规运行使用 standalone。
  ...(isDesktop ? { output: "export" as const } : { output: "standalone" }),
  /**
   * 桌面版必须用相对资源路径。
   *
   * 生产环境主进程用 `win.loadFile(resources/renderer/index.html)` 加载，页面协议是
   * `file://`。此时默认的绝对路径 `/_next/static/...` 会被解析成
   * `file:///_next/static/...`（磁盘根目录）→ 所有 JS/CSS 404 → 整窗白屏。
   * 设为 "." 后 Next 生成 `./_next/static/...`，相对 index.html 解析，file:// 下可用。
   *
   * Web 版（standalone）保持默认绝对路径，否则多级路由下的相对路径会解析错。
   */
  ...(isDesktop ? { assetPrefix: "." } : {}),
  reactStrictMode: true,
};

export default nextConfig;
