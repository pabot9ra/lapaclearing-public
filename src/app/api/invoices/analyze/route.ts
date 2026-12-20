import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { runInvoiceAntifraud } from "@/lib/antifraud";
import { getDb, getDemoEpoch } from "@/lib/db";
import { analyzeInvoiceSchema, formatZodError, jsonError } from "@/lib/schemas";
import type { AnalysisLotDraft, AnalysisResult } from "@/lib/types";
import { analyzeInvoiceImage } from "@/lib/vision";

export const runtime = "nodejs";

function sha256FromBase64(fileBase64: string): string {
  const cleaned = fileBase64.replace(/^data:[^;]+;base64,/, "").trim();
  const buf = Buffer.from(cleaned, "base64");
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function sha256FromText(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function scaleLotsToTotal(lots: AnalysisLotDraft[], targetTotalKop: number): AnalysisLotDraft[] {
  if (lots.length === 0 || targetTotalKop <= 0) return lots;
  const currentSum = lots.reduce((sum, item) => sum + item.amount_kop, 0);
  if (currentSum === targetTotalKop) return lots;
  const adjusted = lots.map((item) => ({ ...item }));
  const diff = targetTotalKop - currentSum;
  if (adjusted[adjusted.length - 1].amount_kop + diff > 0) {
    adjusted[adjusted.length - 1].amount_kop += diff;
    return adjusted;
  }
  return [
    {
      title: adjusted[0].title,
      category: adjusted[0].category,
      amount_kop: targetTotalKop,
    },
  ];
}

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return jsonError(400, "Некорректный формат JSON в теле запроса");
  }

  const parsed = analyzeInvoiceSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonError(400, formatZodError(parsed.error));
  }

  const { fixture, file_base64, filename } = parsed.data;
  if (!fixture && !file_base64) {
    return jsonError(400, "Загрузите изображение счёта или выберите тестовую фикстуру");
  }

  try {
    const db = getDb();
    const demoEpoch = getDemoEpoch();

    const visionResult = await analyzeInvoiceImage({
      fixture,
      file_base64,
      filename,
    });

    let clinicUnp = visionResult.clinic_unp;
    let patientCardNo = visionResult.patient_card_no;
    let totalKop = visionResult.total_kop;
    let lots = visionResult.lots;
    let invoiceSha256 = file_base64
      ? sha256FromBase64(file_base64)
      : sha256FromText(`fixture:${fixture}:${clinicUnp}:${patientCardNo}:${totalKop}`);

    // Ensure the "duplicate" fixture authentically collides with an existing case in SQLite
    if (fixture === "duplicate") {
      const existingCase = db
        .prepare(
          `SELECT c.invoice_sha256, c.patient_card_no, c.total_kop, cl.unp AS clinic_unp
           FROM cases c
           JOIN clinics cl ON cl.id = c.clinic_id
           WHERE c.demo_epoch = ?
             AND c.status IN ('active', 'closed')
           ORDER BY c.id ASC
           LIMIT 1`
        )
        .get(demoEpoch) as
        | {
            invoice_sha256: string | null;
            patient_card_no: string;
            total_kop: number;
            clinic_unp: string;
          }
        | undefined;

      if (existingCase) {
        clinicUnp = existingCase.clinic_unp;
        patientCardNo = existingCase.patient_card_no;
        totalKop = existingCase.total_kop;
        lots = scaleLotsToTotal(lots, totalKop);
        if (existingCase.invoice_sha256) {
          invoiceSha256 = existingCase.invoice_sha256;
        }
      }
    }

    const antifraud = runInvoiceAntifraud({
      invoice_sha256: invoiceSha256,
      clinic_unp: clinicUnp,
      patient_card_no: patientCardNo,
      total_kop: totalKop,
      lots,
    });

    const analysisId = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    db.prepare(
      `INSERT INTO analyses (
        id, invoice_sha256, clinic_unp, patient_card_no, total_kop,
        lots_json, fraud_flags_json, blocked, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      analysisId,
      invoiceSha256,
      clinicUnp,
      patientCardNo,
      totalKop,
      JSON.stringify(lots),
      JSON.stringify(antifraud.fraud_flags),
      antifraud.blocked ? 1 : 0,
      createdAt
    );

    const result: AnalysisResult = {
      analysis_id: analysisId,
      invoice_sha256: invoiceSha256,
      clinic_unp: clinicUnp,
      clinic_name: antifraud.clinic?.name ?? null,
      patient_card_no: patientCardNo,
      total_kop: totalKop,
      lots,
      fraud_flags: antifraud.fraud_flags,
      blocked: antifraud.blocked,
      source: visionResult.source,
    };

    return NextResponse.json(result, { status: 200 });
  } catch {
    return jsonError(500, "Не удалось выполнить анализ счёта. Попробуйте ещё раз.");
  }
}
