import crypto from "node:crypto";
import { z } from "zod";
import type { AnalysisLotDraft, LotCategory } from "@/lib/types";

export type InvoiceFixtureName = "valid" | "fake_unp" | "duplicate" | "sum_mismatch";

export interface AnalyzeInvoiceInput {
  fixture?: InvoiceFixtureName;
  file_base64?: string;
  filename?: string;
}

export interface ParsedInvoice {
  clinic_unp: string;
  patient_card_no: string;
  total_kop: number;
  lots: AnalysisLotDraft[];
  source: "vision_ai" | "offline_fixture";
}

export interface AnalyzeReceiptInput {
  file_base64?: string;
  filename?: string;
  expected_unp: string;
  expected_amount_kop: number;
}

export interface ParsedReceipt {
  ok: boolean;
  clinic_unp: string;
  amount_kop: number;
  erip_tx_id: string;
  paid_at: string;
  reject_reason?: string;
  source: "vision_ai" | "offline_fixture";
}

const VALID_CATEGORIES: readonly LotCategory[] = [
  "Диагностика",
  "Операция",
  "Стационар",
  "Препараты",
  "Корм и уход",
];

function normalizeCategory(raw: string | undefined): LotCategory {
  if (!raw) return "Диагностика";
  const lower = raw.toLowerCase();
  if (lower.includes("опер") || lower.includes("хирург")) return "Операция";
  if (lower.includes("стацион") || lower.includes("наблюд")) return "Стационар";
  if (lower.includes("препар") || lower.includes("капель") || lower.includes("лекар") || lower.includes("инфуз")) {
    return "Препараты";
  }
  if (lower.includes("корм") || lower.includes("уход")) return "Корм и уход";
  const exact = VALID_CATEGORIES.find((c) => c.toLowerCase() === lower.trim());
  return exact ?? "Диагностика";
}

const visionInvoiceSchema = z.object({
  clinic_unp: z.string().trim().min(6).max(20),
  patient_card_no: z.string().trim().min(2).max(40),
  total_kop: z.number().int().positive(),
  lots: z
    .array(
      z.object({
        title: z.string().trim().min(2).max(120),
        category: z.string().trim().optional(),
        amount_kop: z.number().int().positive(),
      })
    )
    .min(1)
    .max(20),
});

const visionReceiptSchema = z.object({
  is_valid_erip_receipt: z.boolean().default(true),
  clinic_unp: z.string().trim().min(6).max(20),
  amount_kop: z.number().int().positive(),
  erip_tx_id: z.string().trim().min(4).max(80),
  paid_at: z.string().trim().optional(),
  reject_reason: z.string().trim().optional(),
});

function getOfflineInvoiceFixture(fixture: InvoiceFixtureName): ParsedInvoice {
  switch (fixture) {
    case "valid":
      return {
        clinic_unp: "190659956",
        patient_card_no: "DV-2026-4412",
        total_kop: 9500,
        lots: [
          {
            title: "Рентген грудной клетки и лапы",
            category: "Диагностика",
            amount_kop: 3500,
          },
          {
            title: "Общий и биохимический анализ крови",
            category: "Диагностика",
            amount_kop: 2500,
          },
          {
            title: "Капельница и инфузионная терапия",
            category: "Препараты",
            amount_kop: 2000,
          },
          {
            title: "Сутки в стационаре под наблюдением",
            category: "Стационар",
            amount_kop: 1500,
          },
        ],
        source: "offline_fixture",
      };

    case "fake_unp":
      return {
        clinic_unp: "199999999",
        patient_card_no: "FK-2026-9001",
        total_kop: 8000,
        lots: [
          {
            title: "Срочный осмотр и УЗИ",
            category: "Диагностика",
            amount_kop: 4500,
          },
          {
            title: "Медикаменты и перевязка",
            category: "Препараты",
            amount_kop: 3500,
          },
        ],
        source: "offline_fixture",
      };

    case "duplicate":
      return {
        clinic_unp: "190659956",
        patient_card_no: "DV-2026-1001",
        total_kop: 9500,
        lots: [
          {
            title: "Рентген лапы (повторный счёт)",
            category: "Диагностика",
            amount_kop: 3500,
          },
          {
            title: "Операция остеосинтеза",
            category: "Операция",
            amount_kop: 4000,
          },
          {
            title: "Стационар и обезболивание",
            category: "Стационар",
            amount_kop: 2000,
          },
        ],
        source: "offline_fixture",
      };

    case "sum_mismatch":
      return {
        clinic_unp: "190659956",
        patient_card_no: "DV-2026-5590",
        total_kop: 12000,
        lots: [
          {
            title: "Рентген в двух проекциях",
            category: "Диагностика",
            amount_kop: 3500,
          },
          {
            title: "Хирургическая обработка раны",
            category: "Операция",
            amount_kop: 4000,
          },
        ],
        source: "offline_fixture",
      };
  }
}

function inferFixtureFromFilename(filename?: string): InvoiceFixtureName {
  const lower = (filename || "").toLowerCase();
  if (lower.includes("fake") || lower.includes("поддел") || lower.includes("unp")) {
    return "fake_unp";
  }
  if (lower.includes("dup") || lower.includes("дубл")) {
    return "duplicate";
  }
  if (lower.includes("mismatch") || lower.includes("сумм")) {
    return "sum_mismatch";
  }
  return "valid";
}

function toDataUrl(fileBase64: string, filename?: string): string {
  const trimmed = fileBase64.trim();
  if (trimmed.startsWith("data:")) {
    return trimmed;
  }
  const lower = (filename || "").toLowerCase();
  let mime = "image/jpeg";
  if (lower.endsWith(".png")) mime = "image/png";
  else if (lower.endsWith(".webp")) mime = "image/webp";
  else if (lower.endsWith(".gif")) mime = "image/gif";
  else if (lower.endsWith(".svg")) mime = "image/svg+xml";
  return `data:${mime};base64,${trimmed}`;
}

function extractJsonObject(rawText: string): unknown {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("JSON object not found in model response");
  }
  return JSON.parse(cleaned.slice(start, end + 1));
}

async function callOpenRouterVision(
  prompt: string,
  fileBase64: string,
  filename?: string
): Promise<unknown | null> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return null;

  const model = process.env.OPENROUTER_VISION_MODEL?.trim() || "google/gemini-2.5-flash";
  const imageUrl = toDataUrl(fileBase64, filename);

  try {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.PUBLIC_BASE_URL || "http://localhost:3000",
        "X-Title": "LapaClearing",
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: imageUrl } },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      return null;
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
    };

    const content = data.choices?.[0]?.message?.content;
    const text =
      typeof content === "string"
        ? content
        : Array.isArray(content)
          ? content.map((part) => part.text || "").join("")
          : "";

    if (!text) return null;
    return extractJsonObject(text);
  } catch {
    return null;
  }
}

export async function analyzeInvoiceImage(input: AnalyzeInvoiceInput): Promise<ParsedInvoice> {
  if (input.fixture) {
    return getOfflineInvoiceFixture(input.fixture);
  }

  const inferred = inferFixtureFromFilename(input.filename);

  if (input.file_base64 && process.env.OPENROUTER_API_KEY?.trim()) {
    const prompt = [
      "Ты парсер счетов ветеринарных клиник Беларуси.",
      "Извлеки данные со счёта строго в JSON без пояснений:",
      '{ "clinic_unp": "9 цифр УНП", "patient_card_no": "номер карты/счёта", "total_kop": 9500, "lots": [{ "title": "название услуги", "category": "Диагностика|Операция|Стационар|Препараты|Корм и уход", "amount_kop": 3500 }] }',
      "Все суммы переведи строго в целые копейки BYN (например 35.00 BYN = 3500).",
      "Если на изображении несоответствие суммы строк и итога — передай точные числа с изображения, не подгоняй их.",
    ].join("\n");

    const raw = await callOpenRouterVision(prompt, input.file_base64, input.filename);
    if (raw) {
      const parsed = visionInvoiceSchema.safeParse(raw);
      if (parsed.success) {
        return {
          clinic_unp: parsed.data.clinic_unp.replace(/\D/g, "") || parsed.data.clinic_unp,
          patient_card_no: parsed.data.patient_card_no,
          total_kop: parsed.data.total_kop,
          lots: parsed.data.lots.map((lot) => ({
            title: lot.title,
            category: normalizeCategory(lot.category),
            amount_kop: lot.amount_kop,
          })),
          source: "vision_ai",
        };
      }
    }
  }

  return getOfflineInvoiceFixture(inferred);
}

export async function analyzeReceiptImage(input: AnalyzeReceiptInput): Promise<ParsedReceipt> {
  const lowerFilename = (input.filename || "").toLowerCase();
  const nowIso = new Date().toISOString();

  if (
    lowerFilename.includes("fake") ||
    lowerFilename.includes("поддел") ||
    lowerFilename.includes("invalid") ||
    lowerFilename.includes("wrong")
  ) {
    return {
      ok: false,
      clinic_unp: "199999999",
      amount_kop: Math.max(100, input.expected_amount_kop - 500),
      erip_tx_id: `ERIP-FAKE-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
      paid_at: nowIso,
      reject_reason: "Обнаружены признаки подделки чека ЕРИП: не совпадают реквизиты получателя или сумма",
      source: "offline_fixture",
    };
  }

  if (lowerFilename.includes("dup") || lowerFilename.includes("дубл")) {
    return {
      ok: false,
      clinic_unp: input.expected_unp,
      amount_kop: input.expected_amount_kop,
      erip_tx_id: "ERIP-DUP-00000001",
      paid_at: nowIso,
      reject_reason: "Чек ЕРИП отклонён: обнаружен дубликат ранее использованной квитанции",
      source: "offline_fixture",
    };
  }

  if (input.file_base64 && process.env.OPENROUTER_API_KEY?.trim()) {
    const prompt = [
      "Ты проверяешь чек об оплате через ЕРИП / E-POS в Беларуси.",
      `Ожидаемый УНП получателя: ${input.expected_unp}.`,
      `Ожидаемая сумма в копейках BYN: ${input.expected_amount_kop}.`,
      "Верни строго JSON без пояснений:",
      '{ "is_valid_erip_receipt": true, "clinic_unp": "9 цифр УНП", "amount_kop": 3500, "erip_tx_id": "номер операции ЕРИП", "paid_at": "ISO-8601 дата", "reject_reason": "причина если невалиден" }',
      "Если на изображении не чек ЕРИП или видны признаки редактирования, поставь is_valid_erip_receipt: false и укажи reject_reason на русском.",
    ].join("\n");

    const raw = await callOpenRouterVision(prompt, input.file_base64, input.filename);
    if (raw) {
      const parsed = visionReceiptSchema.safeParse(raw);
      if (parsed.success) {
        const cleanUnp = parsed.data.clinic_unp.replace(/\D/g, "") || parsed.data.clinic_unp;
        return {
          ok: parsed.data.is_valid_erip_receipt,
          clinic_unp: cleanUnp,
          amount_kop: parsed.data.amount_kop,
          erip_tx_id: parsed.data.erip_tx_id,
          paid_at: parsed.data.paid_at || nowIso,
          reject_reason: parsed.data.is_valid_erip_receipt
            ? undefined
            : parsed.data.reject_reason || "Чек не прошёл проверку Vision AI",
          source: "vision_ai",
        };
      }
    }
  }

  return {
    ok: true,
    clinic_unp: input.expected_unp,
    amount_kop: input.expected_amount_kop,
    erip_tx_id: `ERIP-${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
    paid_at: nowIso,
    source: "offline_fixture",
  };
}
