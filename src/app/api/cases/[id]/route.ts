import { NextRequest, NextResponse } from "next/server";
import { getCaseById } from "@/lib/db";
import { jsonError } from "@/lib/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const caseId = Number.parseInt(id, 10);
  if (!Number.isInteger(caseId) || caseId <= 0 || String(caseId) !== id) {
    return jsonError(400, "Некорректный идентификатор кейса");
  }

  try {
    const item = getCaseById(caseId);
    if (!item) {
      return jsonError(404, "Кейс не найден");
    }
    return NextResponse.json({ case: item });
  } catch {
    return jsonError(500, "Не удалось загрузить данные кейса");
  }
}
