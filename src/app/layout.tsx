import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "公司訂午餐團購系統",
  description: "免登入、輕量化的公司內部訂午餐團購與對帳管理網頁",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-TW">
      <body className="min-h-screen bg-[#faf8f5] text-stone-900 antialiased">
        {children}
      </body>
    </html>
  );
}
