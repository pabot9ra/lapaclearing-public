"use client";

import { useEffect } from "react";

interface TelegramWebApp {
  platform?: string;
  isExpanded?: boolean;
  isVersionAtLeast?: (version: string) => boolean;
  ready?: () => void;
  expand?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
}

type TelegramWindow = Window & { Telegram?: { WebApp?: TelegramWebApp } };

function tryBridgeAction(action: () => void) {
  // An older client or a normal browser must never interrupt the site.
  try { action(); } catch { /* Optional host capability */ }
}

export function TelegramMiniApp() {
  useEffect(() => {
    const app = (window as TelegramWindow).Telegram?.WebApp;
    // Only choose the layout. Neither this platform flag nor Telegram launch data is authentication.
    if (!app?.platform || app.platform === "unknown") return;

    const root = document.documentElement;
    root.dataset.telegramMiniApp = "true";
    tryBridgeAction(() => { app.ready?.(); });
    tryBridgeAction(() => { if (!app.isExpanded) app.expand?.(); });
    // Match Telegram's surrounding chrome to the existing high-contrast site palette.
    tryBridgeAction(() => { if (app.isVersionAtLeast?.("6.9")) app.setHeaderColor?.("#F7F7F8"); });
    tryBridgeAction(() => { if (app.isVersionAtLeast?.("6.1")) app.setBackgroundColor?.("#F7F7F8"); });
    return () => { delete root.dataset.telegramMiniApp; };
  }, []);

  return null;
}
