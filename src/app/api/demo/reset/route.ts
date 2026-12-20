import { NextRequest, NextResponse } from "next/server";
import { resetDemoData } from "@/lib/db";
import { isAuthorizedDemoRequest } from "@/lib/env";
import { jsonError } from "@/lib/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  let bodyPin: string | undefined;
  try {
    const raw = await request.text();
    if (raw.trim().length > 0) {
      const parsed = JSON.parse(raw) as { pin?: unknown };
      if (typeof parsed.pin === "string") {
        bodyPin = parsed.pin;
      }
    }
  } catch {
    // Ignore malformed optional body; header auth may still be valid
  }

  if (!isAuthorizedDemoRequest(request.headers, bodyPin)) {
    return jsonError(401, "Требуется авторизация (X-Demo-Key или PIN)");
  }

  try {
    const { demo_epoch } = resetDemoData();
    return NextResponse.json({ ok: true, demo_epoch });
  } catch {
    return jsonError(500, "Не удалось сбросить демо-данные");
  }
}
