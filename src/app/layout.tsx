import type { Metadata, Viewport } from "next";
import { Noto_Sans_KR } from "next/font/google";
import "./globals.css";

const interfaceFont = Noto_Sans_KR({
  variable: "--font-planner-interface",
  preload: false,
});

export const metadata: Metadata = {
  title: "플래너",
  description: "할 일, 일정, 노트를 한곳에서 관리하는 개인 플래너",
  icons: {
    icon: [
      { url: "/archive-app-icon-192.png", type: "image/png", sizes: "192x192" },
      { url: "/archive-app-icon-512.png", type: "image/png", sizes: "512x512" },
      { url: "/favicon.ico", sizes: "any" },
    ],
    shortcut: "/archive-app-icon-192.png",
    apple: "/archive-apple-icon.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#201e23",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko" className="dark overflow-x-clip">
      <body className={`${interfaceFont.variable} antialiased font-sans min-h-screen`}>
        {children}
      </body>
    </html>
  );
}
