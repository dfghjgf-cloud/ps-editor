import type { NextConfig } from "next";

// 整改任务书 8.1：删除 typescript.ignoreBuildErrors（构建期必须全量类型检查）；
// reactStrictMode 开启（修复了双调用相关副作用：持久化订阅/快捷键监听均有 cleanup）。
const nextConfig: NextConfig = {
  // Electron 桌面版构建（BUILD_TARGET=desktop）使用静态导出，产物在 out/；
  // 沙箱/常规运行使用 standalone。
  ...(process.env.BUILD_TARGET === "desktop" ? { output: "export" as const } : { output: "standalone" }),
  reactStrictMode: true,
};

export default nextConfig;
