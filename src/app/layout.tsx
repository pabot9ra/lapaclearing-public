import type { Metadata } from "next";
import Script from "next/script";
import "@fontsource/ibm-plex-sans/latin-400.css";
import "@fontsource/ibm-plex-sans/latin-500.css";
import "@fontsource/ibm-plex-sans/latin-600.css";
import "@fontsource/ibm-plex-sans/cyrillic-400.css";
import "@fontsource/ibm-plex-sans/cyrillic-500.css";
import "@fontsource/ibm-plex-sans/cyrillic-600.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "@fontsource/ibm-plex-mono/latin-600.css";
import "@fontsource/ibm-plex-mono/cyrillic-400.css";
import "@fontsource/ibm-plex-mono/cyrillic-500.css";
import "@fontsource/ibm-plex-mono/cyrillic-600.css";
import { MotionProvider } from "@/components/Motion";
import { Navbar } from "@/components/Navbar";
import { TelegramMiniApp } from "@/components/TelegramMiniApp";
import "./globals.css";

export const metadata: Metadata = {
  icons: { icon: "/brand/paw.png" },
  title: "ЛапаКлиринг — Прямая оплата ветсчетов через ЕРИП",
  description:
    "Адресная оплата микро-лотов ветеринарных клиник Беларуси без личных карт, с AI-антифродом и прозрачным отчётом.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ru">
      <body className="min-h-screen bg-canvas font-sans text-ink">
        <Script
          src="https://telegram.org/js/telegram-web-app.js"
          strategy="afterInteractive"
        />
        <TelegramMiniApp />
        <MotionProvider>
          <Navbar />
          <main className="mx-auto w-full max-w-[1200px] px-3 pb-10 pt-2.5 sm:px-6 sm:pb-16 sm:pt-6">
            {children}
          </main>
        </MotionProvider>
      </body>
    </html>
  );
}
