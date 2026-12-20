import { NextRequest, NextResponse } from "next/server";
import {
  getAllCases,
  getAllClinics,
  getCaseById,
  getDb,
  getDemoEpoch,
  getGlobalStats,
} from "@/lib/db";
import { createCaseSchema, formatZodError, jsonError } from "@/lib/schemas";
import { isAvailablePhotoReference } from "../pet-photo/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_STATUSES = new Set([
  "all",
  "active",
  "closed",
  "pending_clinic",
  "rejected",
]);

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function GET(request: NextRequest) {
  try {
    const rawStatus = request.nextUrl.searchParams.get("status")?.trim() || "all";
    if (!ALLOWED_STATUSES.has(rawStatus)) {
      return jsonError(400, "Недопустимый фильтр статуса");
    }

    const cases = getAllCases(rawStatus);
    const stats = getGlobalStats();
    const clinics = getAllClinics();

    return NextResponse.json({ cases, stats, clinics });
  } catch {
    return jsonError(500, "Не удалось загрузить список кейсов");
  }
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Некорректный JSON в теле запроса");
  }

  const parsed = createCaseSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(400, formatZodError(parsed.error));
  }

  const data = parsed.data;
  const totalKop = data.lots.reduce((sum, lot) => sum + lot.amount_kop, 0);
  if (totalKop <= 0) {
    return jsonError(400, "Итоговая сумма микро-лотов должна быть больше 0");
  }

  try {
    const db = getDb();

    const createdCaseId = db.transaction(() => {
      const clinic = db
        .prepare("SELECT id, unp FROM clinics WHERE id = ?")
        .get(data.clinic_id) as { id: number; unp: string } | undefined;
      if (!clinic) {
        throw new ApiError(400, "Выбранная клиника не найдена в реестре");
      }

      const demoEpoch = getDemoEpoch();
      if (!isAvailablePhotoReference(data.pet_photo_url)) {
        throw new ApiError(409, "Фото больше недоступно. Загрузите его заново или выберите другое.");
      }
      let invoiceSha256: string | null = null;

      if (data.analysis_id) {
        const analysis = db
          .prepare(
            "SELECT id, invoice_sha256, clinic_unp, patient_card_no, total_kop, blocked FROM analyses WHERE id = ?"
          )
          .get(data.analysis_id) as
          | {
              id: string;
              invoice_sha256: string;
              clinic_unp: string | null;
              patient_card_no: string | null;
              total_kop: number;
              blocked: number;
            }
          | undefined;

        if (!analysis) {
          throw new ApiError(400, "Результат анализа счёта не найден");
        }
        if (analysis.blocked !== 0) {
          throw new ApiError(
            400,
            "Счёт заблокирован системой антифрода и не может быть опубликован"
          );
        }
        if (analysis.clinic_unp && analysis.clinic_unp !== clinic.unp) {
          throw new ApiError(
            400,
            "Выбранная клиника не совпадает с УНП проверенного счёта"
          );
        }
        if (
          analysis.patient_card_no &&
          analysis.patient_card_no.trim() !== data.patient_card_no.trim()
        ) {
          throw new ApiError(
            400,
            "Номер карты пациента не совпадает с проверенным счётом"
          );
        }
        if (totalKop !== analysis.total_kop) {
          throw new ApiError(
            400,
            "Сумма микро-лотов не совпадает с итоговой суммой проверенного счёта"
          );
        }
        invoiceSha256 = analysis.invoice_sha256;
      }

      const duplicateByCard = db
        .prepare(
          `SELECT id FROM cases
           WHERE clinic_id = ? AND patient_card_no = ? AND total_kop = ? AND demo_epoch = ?
             AND status IN ('active', 'closed')
           LIMIT 1`
        )
        .get(data.clinic_id, data.patient_card_no, totalKop, demoEpoch) as
        | { id: number }
        | undefined;

      if (duplicateByCard) {
        throw new ApiError(
          409,
          "Сбор с этой картой пациента и суммой уже существует в системе (дубликат)"
        );
      }

      if (invoiceSha256) {
        const duplicateByHash = db
          .prepare(
            `SELECT id FROM cases
             WHERE invoice_sha256 = ? AND demo_epoch = ?
               AND status IN ('active', 'closed')
             LIMIT 1`
          )
          .get(invoiceSha256, demoEpoch) as { id: number } | undefined;

        if (duplicateByHash) {
          throw new ApiError(
            409,
            "Этот файл счёта уже был использован для другого активного или закрытого сбора"
          );
        }
      }

      const status = data.publish_immediately ? "active" : "pending_clinic";
      const createdAt = new Date().toISOString();

      const caseRes = db
        .prepare(
          `INSERT INTO cases (
            analysis_id, pet_name, pet_age, species, pet_photo_url, story,
            clinic_id, patient_card_no, total_kop, paid_kop, status,
            invoice_sha256, version, demo_epoch, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 1, ?, ?)`
        )
        .run(
          data.analysis_id ?? null,
          data.pet_name,
          data.pet_age,
          data.species,
          data.pet_photo_url,
          data.story,
          data.clinic_id,
          data.patient_card_no,
          totalKop,
          status,
          invoiceSha256,
          demoEpoch,
          createdAt
        );

      const caseId = Number(caseRes.lastInsertRowid);

      const insertLot = db.prepare(
        `INSERT INTO lots (case_id, title, category, amount_kop, status)
         VALUES (?, ?, ?, ?, 'open')`
      );
      for (const lot of data.lots) {
        insertLot.run(caseId, lot.title, lot.category, lot.amount_kop);
      }

      return caseId;
    })();

    const created = getCaseById(createdCaseId);
    if (!created) {
      return jsonError(500, "Кейс создан, но не удалось прочитать его из базы данных");
    }

    return NextResponse.json({ case: created }, { status: 201 });
  } catch (err) {
    if (err instanceof ApiError) {
      return jsonError(err.status, err.message);
    }
    const message = err instanceof Error ? err.message : "";
    if (message.includes("UNIQUE constraint failed")) {
      return jsonError(
        409,
        "Такой счёт уже зарегистрирован в системе (обнаружен дубликат)"
      );
    }
    return jsonError(500, "Не удалось создать кейс");
  }
}
