"use server";

import { z } from "zod";
import { isAuthorizedDemoRequest } from "@/lib/env";

export type VerifyClinicPinResult =
  | { ok: true }
  | { ok: false; error: string };

const clinicPinSchema = z
  .string({ invalid_type_error: "Введите PIN-код сотрудника клиники." })
  .trim()
  .min(1, "Введите PIN-код сотрудника клиники.")
  .max(64, "Неверный PIN-код клиники. Проверьте доступ и попробуйте снова.");

export async function verifyClinicPin(
  rawPin: string
): Promise<VerifyClinicPinResult> {
  const parsed = clinicPinSchema.safeParse(rawPin);
  if (!parsed.success) {
    return {
      ok: false,
      error:
        parsed.error.issues[0]?.message ||
        "Введите PIN-код сотрудника клиники.",
    };
  }

  const authorized = isAuthorizedDemoRequest(new Headers(), parsed.data);
  if (!authorized) {
    return {
      ok: false,
      error: "Неверный PIN-код клиники. Проверьте доступ и попробуйте снова.",
    };
  }

  return { ok: true };
}
