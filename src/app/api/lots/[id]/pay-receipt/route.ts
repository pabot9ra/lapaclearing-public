import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCaseById, getDb, getDemoEpoch } from "@/lib/db";
import { formatZodError, jsonError } from "@/lib/schemas";
import { publishCaseEvent } from "@/lib/sse";
import { formatBYN } from "@/lib/types";
import { analyzeReceiptImage } from "@/lib/vision";

export const runtime = "nodejs";

const payReceiptSchema = z.object({
  hold_token: z.string().trim().min(4, "Требуется hold_token"),
  idempotency_key: z.string().trim().min(4, "Требуется idempotency_key"),
  paid_by_name: z.string().trim().min(1, "Укажите ваше имя").max(60),
  file_base64: z.string().optional(),
  filename: z.string().trim().max(120).optional(),
  erip_tx_id: z.string().trim().max(80).optional(),
});

interface LotCaseClinicRow {
  lot_id: number;
  case_id: number;
  lot_amount_kop: number;
  lot_status: string;
  hold_token: string | null;
  held_until: string | null;
  case_status: string;
  case_total_kop: number;
  case_version: number;
  case_demo_epoch: number;
  clinic_unp: string;
  clinic_name: string;
}

interface ReceiptRow {
  id: number | string;
  lot_id: number;
  erip_tx_id: string | null;
  verdict: string;
  reject_reason: string | null;
}

function sha256FromBase64(fileBase64: string): string {
  const cleaned = fileBase64.replace(/^data:[^;]+;base64,/, "").trim();
  const buf = Buffer.from(cleaned, "base64");
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function insertReceiptRow(
  db: ReturnType<typeof getDb>,
  params: {
    lot_id: number;
    idempotency_key: string;
    file_sha256: string | null;
    erip_tx_id: string;
    parsed_json: string;
    verdict: "approved" | "rejected";
    reject_reason: string | null;
    created_at: string;
  }
) {
  const info = db
    .prepare(
      `INSERT INTO receipts (
        lot_id, idempotency_key, file_sha256, erip_tx_id,
        parsed_json, verdict, reject_reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      params.lot_id,
      params.idempotency_key,
      params.file_sha256,
      params.erip_tx_id,
      params.parsed_json,
      params.verdict,
      params.reject_reason,
      params.created_at
    );
  return Number(info.lastInsertRowid);
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const lotId = Number(id);
  if (!Number.isInteger(lotId) || lotId <= 0) {
    return jsonError(400, "Некорректный идентификатор микро-лота");
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return jsonError(400, "Некорректный формат JSON в теле запроса");
  }

  const parsed = payReceiptSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonError(400, formatZodError(parsed.error));
  }

  const { hold_token, idempotency_key, paid_by_name, file_base64, filename, erip_tx_id } =
    parsed.data;

  try {
    const db = getDb();
    const demoEpoch = getDemoEpoch();

    // Fast-path idempotency check before calling external Vision AI
    const existingReceipt = db
      .prepare(
        "SELECT id, lot_id, erip_tx_id, verdict, reject_reason FROM receipts WHERE idempotency_key = ? LIMIT 1"
      )
      .get(idempotency_key) as ReceiptRow | undefined;

    if (existingReceipt) {
      if (existingReceipt.lot_id !== lotId) {
        return jsonError(409, "Ключ идемпотентности уже использован для другого лота");
      }
      if (existingReceipt.verdict === "approved") {
        const lotRow = db
          .prepare("SELECT case_id FROM lots WHERE id = ? LIMIT 1")
          .get(existingReceipt.lot_id) as { case_id: number } | undefined;
        const caseItem = lotRow ? getCaseById(lotRow.case_id) : null;
        return NextResponse.json(
          {
            ok: true,
            idempotent: true,
            lot_id: existingReceipt.lot_id,
            erip_tx_id: existingReceipt.erip_tx_id,
            case: caseItem,
          },
          { status: 200 }
        );
      }
      return jsonError(
        422,
        existingReceipt.reject_reason || "Чек ранее был отклонён антифродом"
      );
    }

    const row = db
      .prepare(
        `SELECT
          l.id AS lot_id,
          l.case_id AS case_id,
          l.amount_kop AS lot_amount_kop,
          l.status AS lot_status,
          l.hold_token AS hold_token,
          l.held_until AS held_until,
          c.status AS case_status,
          c.total_kop AS case_total_kop,
          c.version AS case_version,
          c.demo_epoch AS case_demo_epoch,
          cl.unp AS clinic_unp,
          cl.name AS clinic_name
         FROM lots l
         JOIN cases c ON c.id = l.case_id
         JOIN clinics cl ON cl.id = c.clinic_id
         WHERE l.id = ?
         LIMIT 1`
      )
      .get(lotId) as LotCaseClinicRow | undefined;

    if (!row) {
      return jsonError(404, "Микро-лот не найден");
    }
    if (row.case_demo_epoch !== demoEpoch) {
      return jsonError(409, "Сбор устарел после сброса демо. Обновите страницу.");
    }
    if (row.case_status !== "active") {
      return jsonError(409, "Оплата недоступна: сбор уже закрыт или ещё не подтверждён клиникой");
    }
    if (row.lot_status === "paid") {
      return jsonError(409, "Этот микро-лот уже оплачен другим донором");
    }

    const heldUntilMs = row.held_until ? Date.parse(row.held_until) : 0;
    if (
      row.lot_status !== "held" ||
      !row.hold_token ||
      row.hold_token !== hold_token ||
      !Number.isFinite(heldUntilMs) ||
      heldUntilMs <= Date.now()
    ) {
      return jsonError(
        409,
        "Бронь лота истекла или принадлежит другому донору. Забронируйте лот повторно."
      );
    }

    const fileSha256 = file_base64 ? sha256FromBase64(file_base64) : null;

    // Analyze receipt outside the synchronous SQLite write transaction
    const analyzedReceipt = await analyzeReceiptImage({
      file_base64,
      filename,
      expected_unp: row.clinic_unp,
      expected_amount_kop: row.lot_amount_kop,
    });

    const finalEripTxId = analyzedReceipt.erip_tx_id.trim();
    const nowIso = new Date().toISOString();

    type TxOutcome =
      | {
          kind: "idempotent";
          lot_id: number;
          case_id: number;
          erip_tx_id: string | null;
        }
      | {
          kind: "error";
          status: number;
          message: string;
        }
      | {
          kind: "paid";
          case_id: number;
          paid_kop: number;
          total_kop: number;
          closed: boolean;
          version: number;
          erip_tx_id: string;
        };

    const tx = db.transaction((): TxOutcome => {
      if (getDemoEpoch() !== demoEpoch) {
        return {
          kind: "error",
          status: 409,
          message: "Демо-данные были сброшены во время проверки чека. Обновите страницу.",
        };
      }

      const dupIdem = db
        .prepare(
          "SELECT id, lot_id, erip_tx_id, verdict, reject_reason FROM receipts WHERE idempotency_key = ? LIMIT 1"
        )
        .get(idempotency_key) as ReceiptRow | undefined;

      if (dupIdem) {
        if (dupIdem.lot_id !== lotId) {
          return {
            kind: "error",
            status: 409,
            message: "Ключ идемпотентности уже использован для другого лота",
          };
        }
        if (dupIdem.verdict === "approved") {
          return {
            kind: "idempotent",
            lot_id: dupIdem.lot_id,
            case_id: row.case_id,
            erip_tx_id: dupIdem.erip_tx_id,
          };
        }
        return {
          kind: "error",
          status: 422,
          message: dupIdem.reject_reason || "Чек ранее был отклонён антифродом",
        };
      }

      // Check file_sha256 uniqueness
      if (fileSha256) {
        const dupFile = db
          .prepare("SELECT id FROM receipts WHERE file_sha256 = ? LIMIT 1")
          .get(fileSha256) as { id: number | string } | undefined;
        if (dupFile) {
          const reason = "Этот файл чека ЕРИП уже был использован ранее (дубликат)";
          insertReceiptRow(db, {
            lot_id: lotId,
            idempotency_key,
            file_sha256: null,
            erip_tx_id: `REJECTED-${crypto.randomUUID()}`,
            parsed_json: JSON.stringify(analyzedReceipt),
            verdict: "rejected",
            reject_reason: reason,
            created_at: nowIso,
          });
          return { kind: "error", status: 409, message: reason };
        }
      }

      // Check erip_tx_id uniqueness in receipts and lots
      const dupTxReceipt = db
        .prepare("SELECT id FROM receipts WHERE erip_tx_id = ? LIMIT 1")
        .get(finalEripTxId) as { id: number | string } | undefined;
      const dupTxLot = db
        .prepare("SELECT id FROM lots WHERE erip_tx_id = ? LIMIT 1")
        .get(finalEripTxId) as { id: number } | undefined;

      if (dupTxReceipt || dupTxLot) {
        const reason = `Операция ЕРИП ${finalEripTxId} уже использована для оплаты другого лота (дубликат)`;
        insertReceiptRow(db, {
          lot_id: lotId,
          idempotency_key,
          file_sha256: fileSha256,
          erip_tx_id: `REJECTED-${crypto.randomUUID()}`,
          parsed_json: JSON.stringify(analyzedReceipt),
          verdict: "rejected",
          reject_reason: reason,
          created_at: nowIso,
        });
        return { kind: "error", status: 409, message: reason };
      }

      // Validate Vision AI verdict, UNP match, and amount match
      let rejectReason: string | null = null;
      if (!analyzedReceipt.ok) {
        rejectReason =
          analyzedReceipt.reject_reason || "Чек ЕРИП не прошёл проверку подлинности";
      } else if (analyzedReceipt.clinic_unp !== row.clinic_unp) {
        rejectReason = `УНП в чеке (${analyzedReceipt.clinic_unp}) не совпадает с УНП клиники «${row.clinic_name}» (${row.clinic_unp})`;
      } else if (analyzedReceipt.amount_kop !== row.lot_amount_kop) {
        rejectReason = `Сумма в чеке (${formatBYN(analyzedReceipt.amount_kop)}) не совпадает со стоимостью лота (${formatBYN(row.lot_amount_kop)})`;
      }

      if (rejectReason) {
        insertReceiptRow(db, {
          lot_id: lotId,
          idempotency_key,
          file_sha256: fileSha256,
          erip_tx_id: `REJECTED-${crypto.randomUUID()}`,
          parsed_json: JSON.stringify(analyzedReceipt),
          verdict: "rejected",
          reject_reason: rejectReason,
          created_at: nowIso,
        });
        return { kind: "error", status: 422, message: rejectReason };
      }

      // Re-verify fresh lot/case state inside transaction
      const fresh = db
        .prepare(
          `SELECT l.status AS lot_status, l.hold_token, l.held_until,
                  c.status AS case_status, c.total_kop, c.demo_epoch, c.version
           FROM lots l
           JOIN cases c ON c.id = l.case_id
           WHERE l.id = ?
           LIMIT 1`
        )
        .get(lotId) as
        | {
            lot_status: string;
            hold_token: string | null;
            held_until: string | null;
            case_status: string;
            total_kop: number;
            demo_epoch: number;
            version: number;
          }
        | undefined;

      if (!fresh || fresh.demo_epoch !== demoEpoch || fresh.case_status !== "active") {
        return {
          kind: "error",
          status: 409,
          message: "Сбор уже закрыт или изменил статус",
        };
      }

      const freshHeldUntil = fresh.held_until ? Date.parse(fresh.held_until) : 0;
      if (
        fresh.lot_status !== "held" ||
        fresh.hold_token !== hold_token ||
        !Number.isFinite(freshHeldUntil) ||
        freshHeldUntil <= Date.now()
      ) {
        return {
          kind: "error",
          status: 409,
          message: "Бронь лота истекла или принадлежит другому донору",
        };
      }

      const updateLot = db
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
        .run(paid_by_name, finalEripTxId, nowIso, lotId, hold_token);

      if (updateLot.changes !== 1) {
        return {
          kind: "error",
          status: 409,
          message: "Не удалось подтвердить оплату лота. Обновите страницу.",
        };
      }

      insertReceiptRow(db, {
        lot_id: lotId,
        idempotency_key,
        file_sha256: fileSha256,
        erip_tx_id: finalEripTxId,
        parsed_json: JSON.stringify(analyzedReceipt),
        verdict: "approved",
        reject_reason: null,
        created_at: nowIso,
      });

      const paidRow = db
        .prepare(
          "SELECT COALESCE(SUM(amount_kop), 0) AS paid_kop FROM lots WHERE case_id = ? AND status = 'paid'"
        )
        .get(row.case_id) as { paid_kop: number };

      const paidKop = paidRow.paid_kop;
      const closed = paidKop >= fresh.total_kop;
      const nextStatus = closed ? "closed" : fresh.case_status;

      db.prepare(
        "UPDATE cases SET paid_kop = ?, status = ?, version = version + 1 WHERE id = ?"
      ).run(paidKop, nextStatus, row.case_id);

      return {
        kind: "paid",
        case_id: row.case_id,
        paid_kop: paidKop,
        total_kop: fresh.total_kop,
        closed,
        version: fresh.version + 1,
        erip_tx_id: finalEripTxId,
      };
    });

    const outcome = tx();

    if (outcome.kind === "error") {
      return jsonError(outcome.status, outcome.message);
    }

    if (outcome.kind === "idempotent") {
      const updatedCase = getCaseById(outcome.case_id);
      return NextResponse.json(
        {
          ok: true,
          idempotent: true,
          lot_id: outcome.lot_id,
          erip_tx_id: outcome.erip_tx_id,
          case: updatedCase,
        },
        { status: 200 }
      );
    }

    const updatedCase = getCaseById(outcome.case_id);

    publishCaseEvent(outcome.case_id, {
      type: outcome.closed ? "case_closed" : "lot_paid",
      case_id: outcome.case_id,
      version: outcome.version,
      lot_id: lotId,
      paid_by_name,
      amount_kop: row.lot_amount_kop,
      case_data: updatedCase ?? undefined,
      timestamp: new Date().toISOString(),
    });

    return NextResponse.json(
      {
        ok: true,
        lot_id: lotId,
        erip_tx_id: outcome.erip_tx_id,
        closed: outcome.closed,
        receipt_source: analyzedReceipt.source,
        case: updatedCase,
      },
      { status: 200 }
    );
  } catch {
    return jsonError(500, "Не удалось обработать чек ЕРИП. Попробуйте ещё раз.");
  }
}
