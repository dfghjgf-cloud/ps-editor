import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

export const metadata: Metadata = {
  title: "PS-Editor — 图像编辑器",
  description: "按 Photoshop 交互规范实现的图像编辑器：图层/混合模式/调整图层/历史记录/选区引擎",
  keywords: ["PS-Editor", "图像编辑器", "Photoshop", "图层", "Canvas"],
  // 内联 SVG favicon（移除外部 CDN 依赖，整改任务书 8.3）
  icons: {
    icon:
      "data:image/svg+xml," +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#1e1e1e"/><text x="16" y="22" font-size="16" font-family="Arial" fill="#38bdf8" text-anchor="middle">Ps</text></svg>',
      ),
  },
};

export const viewport: Viewport = {
  themeColor: "#1e1e1e",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // 离线构建：系统字体栈替代 next/font/google（国内/断网不再阻塞 build，整改任务书 8.3）
    <html lang="zh-CN" suppressHydrationWarning className="dark">
      <body
        className="antialiased bg-[#1e1e1e] text-neutral-200"
        style={{
          fontFamily:
            'ui-sans-serif, system-ui, "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif',
        }}
      >
        {children}
        <Toaster />
      </body>
    </html>
  );
}
