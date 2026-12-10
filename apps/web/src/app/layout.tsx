import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "智审跨境 CrossBorder-Audit-Harness | pi Agent Loop & Sandbox",
  description:
    "基于开源 pi 范式与隔离案件沙箱的跨境电商多模态合规取证与自进化工作台",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
