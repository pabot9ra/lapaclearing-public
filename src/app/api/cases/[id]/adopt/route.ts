import { NextRequest, NextResponse } from "next/server";
import { getDb, getDemoEpoch } from "@/lib/db";
import { adoptCaseSchema, formatZodError, jsonError } from "@/lib/schemas";
import type { AdoptionRequest } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const caseId = Number.parseInt(id, 10);
  if (!Number.isInteger(caseId) || caseId <= 0 || String(caseId) !== id) {
    return jsonError(400, "Некорректный идентификатор кейса");
  }

  let body: unknown = {};
  try {
    const raw = await request.text();
    if (raw.trim().length > 0) {
      body = JSON.parse(raw);
    }
  } catch {
    return jsonError(400, "Некорректный JSON в теле запроса");
  }

  const parsed = adoptCaseSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(400, formatZodError(parsed.error));
  }

  try {
    const db = getDb();
    const createdAt = new Date().toISOString();

    const result = db.transaction(() => {
      // Reset and submission must not interleave: a reset can reuse this numerical case ID.
      if (parsed.data.demo_epoch !== getDemoEpoch()) return "stale" as const;
      const pet = db.prepare("SELECT demo_epoch FROM cases WHERE id = ?").get(caseId) as { demo_epoch: number } | undefined;
      if (!pet) return "missing" as const;
      if (pet.demo_epoch !== parsed.data.demo_epoch) return "stale" as const;
      const insertRes = db
        .prepare(
          `INSERT INTO adoption_requests (case_id, applicant_name, contact, message, created_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(
          caseId,
          parsed.data.applicant_name,
          parsed.data.contact,
          parsed.data.message,
          createdAt
        );

      const reqId = Number(insertRes.lastInsertRowid);
      const countRow = db
        .prepare("SELECT COUNT(*) AS c FROM adoption_requests WHERE case_id = ?")
        .get(caseId) as { c: number };

      const adoptionRequest: AdoptionRequest = {
        id: reqId,
        case_id: caseId,
        applicant_name: parsed.data.applicant_name,
        contact: parsed.data.contact,
        message: parsed.data.message,
        created_at: createdAt,
      };

      return {
        adoption_count: Number(countRow.c ?? 0),
        request: adoptionRequest,
      };
    }).immediate();
    if (result === "stale") return jsonError(409, "Демо обновлено. Откройте карточку питомца заново.");
    if (result === "missing") return jsonError(404, "Питомец не найден");

    return NextResponse.json(
      {
        ok: true,
        adoption_count: result.adoption_count,
        request: result.request,
      },
      { status: 201 }
    );
  } catch {
    return jsonError(500, "Не удалось сохранить заявку на усыновление");
  }
}
