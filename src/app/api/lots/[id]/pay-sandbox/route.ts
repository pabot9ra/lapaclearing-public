import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCaseById, getDb } from "@/lib/db";
import { formatZodError, jsonError, paySandboxSchema } from "@/lib/schemas";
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

function generateEripTxId(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  const suffix = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `ERIP-${y}${m}${d}-${suffix}`;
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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Некорректный JSON в теле запроса");
  }

  const parsed = paySandboxSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(400, formatZodError(parsed.error));
  }

  const { hold_token, idempotency_key, paid_by_name } = parsed.data;

  try {
    const db = getDb();

    const txResult = db.transaction(() => {
      // 1. Idempotency check
      const existingReceipt = db
        .prepare(
          `SELECT r.lot_id, r.erip_tx_id, r.verdict, r.reject_reason, l.case_id
           FROM receipts r
           JOIN lots l ON l.id = r.lot_id
           WHERE r.idempotency_key = ?`
        )
        .get(idempotency_key) as
        | {
            lot_id: number;
            erip_tx_id: string;
            verdict: string;
            reject_reason: string | null;
            case_id: number;
          }
        | undefined;

      if (existingReceipt) {
        if (existingReceipt.lot_id !== lotId) {
          throw new ApiError(
            409,
            "Ключ идемпотентности уже использован для другого лота"
          );
        }
        if (existingReceipt.verdict !== "approved") {
          throw new ApiError(
            422,
            existingReceipt.reject_reason ||
              "Платёж по этому ключу ранее был отклонён"
          );
        }
        return {
          idempotent: true,
          case_id: existingReceipt.case_id,
          erip_tx_id: existingReceipt.erip_tx_id,
          amount_kop: 0,
          closed: false,
        };
      }

      // 2. Load lot & parent case
      const lotRow = db
        .prepare(
          `SELECT
             l.id,
             l.case_id,
             l.amount_kop,
             l.status,
             l.hold_token,
             l.held_until,
             c.status AS case_status,
             c.total_kop AS case_total_kop
           FROM lots l
           JOIN cases c ON c.id = l.case_id
           WHERE l.id = ?`
        )
        .get(lotId) as
        | {
            id: number;
            case_id: number;
            amount_kop: number;
            status: string;
            hold_token: string | null;
            held_until: string | null;
            case_status: string;
            case_total_kop: number;
          }
        | undefined;

      if (!lotRow) {
        throw new ApiError(404, "Лот не найден");
      }

      if (lotRow.case_status !== "active") {
        throw new ApiError(
          409,
          "Сбор уже закрыт или ожидает подтверждения клиники"
        );
      }

      if (lotRow.status === "paid") {
        throw new ApiError(409, "Этот лот уже оплачен");
      }

      const nowIso = new Date().toISOString();

      if (lotRow.status !== "held" || lotRow.hold_token !== hold_token) {
        throw new ApiError(
          409,
          "Недействительный токен бронирования. Забронируйте лот заново"
        );
      }

      if (!lotRow.held_until || lotRow.held_until < nowIso) {
        throw new ApiError(
          409,
          "Время бронирования лота истекло. Забронируйте лот заново"
        );
      }

      const eripTxId = generateEripTxId();

      const updateLotRes = db
        .prepare(
          `UPDATE lots
           SET status = 'paid',
               paid_by_name = ?,
               erip_tx_id = ?,
               paid_at = ?,
               hold_token = NULL,
               held_until = NULL
           WHERE id = ? AND status = 'held' AND hold_token = ?`
        )
        .run(paid_by_name, eripTxId, nowIso, lotId, hold_token);

      if (updateLotRes.changes === 0) {
        throw new ApiError(409, "Бронь лота была изменена. Попробуйте снова");
      }

      db.prepare(
        `INSERT INTO receipts (
          lot_id, idempotency_key, file_sha256, erip_tx_id,
          parsed_json, verdict, reject_reason, created_at
        ) VALUES (?, ?, NULL, ?, ?, 'approved', NULL, ?)`
      ).run(
        lotId,
        idempotency_key,
        eripTxId,
        JSON.stringify({
          mode: "sandbox",
          paid_by_name,
          amount_kop: lotRow.amount_kop,
        }),
        nowIso
      );

      const paidSumRow = db
        .prepare(
          "SELECT COALESCE(SUM(amount_kop), 0) AS paid_kop FROM lots WHERE case_id = ? AND status = 'paid'"
        )
        .get(lotRow.case_id) as { paid_kop: number };

      const newPaidKop = Number(paidSumRow.paid_kop ?? 0);
      const isClosed = newPaidKop >= lotRow.case_total_kop;
      const newCaseStatus = isClosed ? "closed" : "active";

      db.prepare(
        "UPDATE cases SET paid_kop = ?, status = ?, version = version + 1 WHERE id = ?"
      ).run(newPaidKop, newCaseStatus, lotRow.case_id);

      return {
        idempotent: false,
        case_id: lotRow.case_id,
        erip_tx_id: eripTxId,
        amount_kop: lotRow.amount_kop,
        closed: isClosed,
      };
    })();

    const updatedCase = getCaseById(txResult.case_id);
    const updatedLot =
      updatedCase?.lots.find((l) => l.id === lotId) ?? null;

    if (!txResult.idempotent && updatedCase) {
      const ts = new Date().toISOString();
      publishCaseEvent(updatedCase.id, {
        type: "lot_paid",
        case_id: updatedCase.id,
        version: updatedCase.version,
        lot_id: lotId,
        paid_by_name,
        amount_kop: txResult.amount_kop,
        case_data: updatedCase,
        timestamp: ts,
      });

      if (txResult.closed) {
        publishCaseEvent(updatedCase.id, {
          type: "case_closed",
          case_id: updatedCase.id,
          version: updatedCase.version,
          lot_id: lotId,
          paid_by_name,
          amount_kop: txResult.amount_kop,
          case_data: updatedCase,
          timestamp: ts,
        });
      }
    }

    return NextResponse.json({
      ok: true,
      case: updatedCase,
      lot: updatedLot,
      erip_tx_id: txResult.erip_tx_id,
    });
  } catch (err) {
    if (err instanceof ApiError) {
      return jsonError(err.status, err.message);
    }
    return jsonError(500, "Не удалось провести оплату в песочнице ЕРИП");
  }
}
