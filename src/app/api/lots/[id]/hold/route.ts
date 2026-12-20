import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCaseById, getDb } from "@/lib/db";
import { formatZodError, holdLotSchema, jsonError } from "@/lib/schemas";
import { publishCaseEvent } from "@/lib/sse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const lotId = Number.parseInt(id, 10);
  if (!Number.isInteger(lotId) || lotId <= 0 || String(lotId) !== id) {
    return jsonError(400, "Некорректный идентификатор лота");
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

  const parsed = holdLotSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(400, formatZodError(parsed.error));
  }

  try {
    const db = getDb();

    const holdResult = db.transaction(() => {
      const lotInfo = db
        .prepare(
          `SELECT l.id, l.case_id, l.amount_kop, c.status AS case_status
           FROM lots l
           JOIN cases c ON c.id = l.case_id
           WHERE l.id = ?`
        )
        .get(lotId) as
        | {
            id: number;
            case_id: number;
            amount_kop: number;
            case_status: string;
          }
        | undefined;

      if (!lotInfo) {
        throw new ApiError(404, "Лот не найден");
      }

      if (lotInfo.case_status !== "active") {
        throw new ApiError(409, "Сбор по этому питомцу не активен");
      }

      const now = new Date();
      const nowIso = now.toISOString();
      const heldUntil = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
      const holdToken = crypto.randomUUID();

      const updateRes = db
        .prepare(
          `UPDATE lots
           SET status = 'held', hold_token = ?, held_until = ?
           WHERE id = ? AND (status = 'open' OR (status = 'held' AND held_until < ?))`
        )
        .run(holdToken, heldUntil, lotId, nowIso);

      if (updateRes.changes === 0) {
        throw new ApiError(
          409,
          "Лот уже забронирован или оплачен другим донором"
        );
      }

      db.prepare("UPDATE cases SET version = version + 1 WHERE id = ?").run(
        lotInfo.case_id
      );

      return {
        case_id: lotInfo.case_id,
        amount_kop: lotInfo.amount_kop,
        hold_token: holdToken,
        held_until: heldUntil,
      };
    })();

    const updatedCase = getCaseById(holdResult.case_id);
    const updatedLot =
      updatedCase?.lots.find((l) => l.id === lotId) ?? null;

    if (updatedCase) {
      publishCaseEvent(updatedCase.id, {
        type: "lot_held",
        case_id: updatedCase.id,
        version: updatedCase.version,
        lot_id: lotId,
        amount_kop: holdResult.amount_kop,
        case_data: updatedCase,
        timestamp: new Date().toISOString(),
      });
    }

    return NextResponse.json({
      hold_token: holdResult.hold_token,
      held_until: holdResult.held_until,
      lot: updatedLot,
    });
  } catch (err) {
    if (err instanceof ApiError) {
      return jsonError(err.status, err.message);
    }
    return jsonError(500, "Не удалось забронировать лот");
  }
}
