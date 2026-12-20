"use server";

import { isAuthorizedDemoRequest } from "@/lib/env";

export async function verifyAdminPin(pin: string): Promise<{ ok: boolean; error?: string }> {
  if (typeof pin !== "string" || pin.length > 64 || !pin.trim()) {
    return { ok: false, error: "Введите PIN-код длиной до 64 символов." };
  }

  const normalized = pin.trim();
  return isAuthorizedDemoRequest(new Headers(), normalized)
    ? { ok: true }
    : { ok: false, error: "Неверный PIN-код. Попробуйте ещё раз." };
}
