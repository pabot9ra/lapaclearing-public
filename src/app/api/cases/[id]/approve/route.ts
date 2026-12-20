import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCaseById, getDb } from "@/lib/db";
import { isAuthorizedDemoRequest } from "@/lib/env";
import { formatZodError, jsonError } from "@/lib/schemas";
import { publishCaseEvent } from "@/lib/sse";

export const runtime = "nodejs";

const approveCaseSchema = z.object({
  action: z.enum(["approve", "reject"]).default("approve"),
  pin: z.string().trim().max(64).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const caseId = Number(id);
  if (!Number.isInteger(caseId) || caseId <= 0) {
    return jsonError(400, "Некорректный идентификатор заявки");
  }

  let rawBody: unknown = {};
  const rawText = await req.text();
  if (rawText.trim().length > 0) {
    try {
      rawBody = JSON.parse(rawText);
    } catch {
      return jsonError(400, "Некорректный формат JSON в теле запроса");
    }
  }

  const parsed = approveCaseSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonError(400, formatZodError(parsed.error));
  }

  const { action, pin } = parsed.data;

  if (!isAuthorizedDemoRequest(req.headers, pin)) {
    return jsonError(401, "Неверный PIN-код клиники или ключ доступа");
  }

  try {
    const db = getDb();
    const existing = getCaseById(caseId);

    if (!existing) {
      return jsonError(404, "Заявка на сбор не найдена");
    }

    if (existing.status !== "pending_clinic") {
      return jsonError(
        409,
        "Изменять можно только заявки, ожидающие подтверждения клиники"
      );
    }

    const nextStatus = action === "reject" ? "rejected" : "active";

    try {
      db.prepare(
        "UPDATE cases SET status = ?, version = version + 1 WHERE id = ? AND status = 'pending_clinic'"
      ).run(nextStatus, caseId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("UNIQUE")) {
        return jsonError(
          409,
          "Сбор с таким счётом или картой пациента уже активен в системе"
        );
      }
      throw err;
    }

    const updatedCase = getCaseById(caseId);

    publishCaseEvent(caseId, {
      type: "case_updated",
      case_id: caseId,
      version: updatedCase?.version ?? existing.version + 1,
      case_data: updatedCase ?? undefined,
      timestamp: new Date().toISOString(),
    });

    return NextResponse.json(
      {
        ok: true,
        case: updatedCase,
      },
      { status: 200 }
    );
  } catch {
    return jsonError(500, "Не удалось обновить статус заявки");
  }
}
