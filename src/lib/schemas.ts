import { NextResponse } from "next/server";
import { z } from "zod";

export const lotDraftSchema = z.object({
  title: z.string().trim().min(2, "Название позиции минимум 2 символа").max(120),
  category: z.string().trim().min(2).max(40).default("Диагностика"),
  amount_kop: z
    .number()
    .int("Сумма должна быть целым числом в копейках")
    .positive("Сумма позиции должна быть больше 0")
    .max(50_000_00, "Слишком большая сумма позиции"),
});

export const createCaseSchema = z.object({
  analysis_id: z.string().trim().min(1).optional().nullable(),
  pet_name: z.string().trim().min(2, "Укажите кличку питомца").max(60),
  pet_age: z.string().trim().min(1, "Укажите возраст питомца").max(40).default("1 год"),
  species: z.enum(["cat", "dog"], { message: "Выберите вид: cat или dog" }),
  pet_photo_url: z.string().trim().min(1).max(500).default("/fixtures/pet-cat-1.svg"),
  story: z.string().trim().min(10, "Опишите ситуацию (минимум 10 символов)").max(1000),
  clinic_id: z.number().int().positive("Выберите клинику"),
  patient_card_no: z.string().trim().min(2, "Укажите номер карты пациента").max(40),
  publish_immediately: z.boolean().default(true),
  lots: z.array(lotDraftSchema).min(1, "Добавьте хотя бы один микро-лот").max(20),
});

export const adoptCaseSchema = z.object({
  demo_epoch: z.number({ message: "Обновите карточку питомца" })
    .int("Некорректная версия демо")
    .positive("Некорректная версия демо"),
  applicant_name: z.string().trim().min(1, "Укажите имя").max(60).default("Гость"),
  contact: z.string().trim().max(100).default(""),
  message: z.string().trim().min(1).max(500).default("Интересно забрать в семью"),
});

export const holdLotSchema = z.object({
  donor_name: z.string().trim().max(60).optional(),
});

export const paySandboxSchema = z.object({
  hold_token: z.string().trim().min(4, "Требуется hold_token"),
  idempotency_key: z.string().trim().min(4, "Требуется idempotency_key"),
  paid_by_name: z.string().trim().min(1, "Укажите ваше имя").max(60),
});

export const analyzeInvoiceSchema = z.object({
  fixture: z.enum(["valid", "fake_unp", "duplicate", "sum_mismatch"]).optional(),
  file_base64: z.string().optional(),
  filename: z.string().max(120).optional(),
});

export function jsonError(status: number, message: string, details?: unknown) {
  return NextResponse.json(
    details ? { error: message, details } : { error: message },
    { status }
  );
}

export function formatZodError(err: z.ZodError): string {
  return err.issues.map((i) => i.message).join("; ");
}
