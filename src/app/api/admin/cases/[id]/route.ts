import { z } from "zod";
import { getCaseById, getDb } from "@/lib/db";
import { isAuthorizedDemoRequest } from "@/lib/env";
import { discardUnreferencedPhoto, isAvailablePhotoReference } from "@/app/api/pet-photo/store";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };
const caseId = z.string().regex(/^[1-9]\d*$/).transform(Number).refine(Number.isSafeInteger);

const patchSchema = z.object({
  pet_name: z.string().trim().min(2).max(60),
  pet_age: z.string().trim().min(1).max(40),
  species: z.enum(["cat", "dog"]),
  story: z.string().trim().min(10).max(1000),
  photo_url: z.string().trim().max(500).refine((url) => {
    if (/[\\\r\n\t]/.test(url)) return false;
    if (url.startsWith("/")) return !url.startsWith("//");
    return /^https?:\/\/[^/]/i.test(url) && URL.canParse(url);
  }),
  status: z.enum(["pending_clinic", "active", "closed", "rejected"]),
}).partial().strict().refine((data) => Object.keys(data).length > 0);

function failure(status: number, error: string) {
  return Response.json({ error }, { status });
}

export async function PATCH(request: Request, context: Context) {
  if (!isAuthorizedDemoRequest(request.headers)) return failure(401, "Требуется авторизация");
  const id = caseId.safeParse((await context.params).id);
  if (!id.success) return failure(400, "Некорректный номер сбора");

  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return failure(400, parsed.error.issues[0]?.path[0] === "photo_url"
      ? "Укажите адрес фото с http://, https:// или путь от корня сайта"
      : "Проверьте поля карточки питомца");
  }

  try {
    const db = getDb();
    const updated = db.transaction(() => {
      const data = parsed.data;
      const previous = db.prepare(
        "SELECT pet_photo_url, paid_kop, total_kop FROM cases WHERE id = ?",
      ).get(id.data) as { pet_photo_url: string; paid_kop: number; total_kop: number } | undefined;
      if (!previous) return null;

      if (data.status === "closed" || data.status === "rejected" || data.status === "pending_clinic") {
        // Check inside the same write transaction, so a concurrent donation
        // cannot slip between the ledger check and the status update.
        const ledger = db.prepare(`
          SELECT COUNT(*) AS lot_count,
            COUNT(CASE WHEN status = 'paid' THEN 1 END) AS paid_count,
            COALESCE(SUM(CASE WHEN status = 'paid' THEN amount_kop ELSE 0 END), 0) AS lot_paid_kop
          FROM lots WHERE case_id = ?
        `).get(id.data) as { lot_count: number; paid_count: number; lot_paid_kop: number };

        if (data.status === "closed") {
          if (ledger.lot_count === 0 || ledger.paid_count !== ledger.lot_count ||
              previous.paid_kop !== previous.total_kop || ledger.lot_paid_kop !== previous.total_kop) {
            return "payment-incomplete" as const;
          }
        } else if (previous.paid_kop > 0 || ledger.paid_count > 0) {
          // Only active and closed cases count in the public collected totals.
          return "has-payments" as const;
        }
      }

      if (data.photo_url !== undefined && !isAvailablePhotoReference(data.photo_url)) return false;
      const result = db.prepare(`
        UPDATE cases SET pet_name = COALESCE(?, pet_name), pet_age = COALESCE(?, pet_age),
          species = COALESCE(?, species), story = COALESCE(?, story),
          pet_photo_url = COALESCE(?, pet_photo_url), status = COALESCE(?, status),
          version = version + 1
        WHERE id = ?
      `).run(
        data.pet_name ?? null, data.pet_age ?? null, data.species ?? null,
        data.story ?? null, data.photo_url ?? null, data.status ?? null, id.data
      );
      if (!result.changes) return null;
      if (data.photo_url !== undefined && previous.pet_photo_url !== data.photo_url) {
        discardUnreferencedPhoto(previous.pet_photo_url);
      }
      return getCaseById(id.data);
    }).immediate();
    if (updated === "payment-incomplete") {
      return failure(409, "Закрыть сбор можно только после полной оплаты всех лотов.");
    }
    if (updated === "has-payments") {
      return failure(409, parsed.data.status === "rejected"
        ? "Сбор нельзя отклонить: по нему уже есть оплата."
        : "Сбор нельзя вернуть на проверку клиники: по нему уже есть оплата.");
    }
    if (updated === false) return failure(409, "Фото больше недоступно. Загрузите его заново или выберите другое.");
    if (!updated) return failure(404, "Сбор не найден");
    for (const lot of updated.lots) lot.erip_tx_id = null;
    return Response.json({ case: updated });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return failure(409, "Сбор по этому счёту уже опубликован");
    }
    return failure(500, "Не удалось обновить карточку");
  }
}

export async function DELETE(request: Request, context: Context) {
  if (!isAuthorizedDemoRequest(request.headers)) return failure(401, "Требуется авторизация");
  const id = caseId.safeParse((await context.params).id);
  if (!id.success) return failure(400, "Некорректный номер сбора");

  try {
    const db = getDb();
    const deleted = db.transaction(() => {
      const previous = db.prepare("SELECT pet_photo_url FROM cases WHERE id = ?").get(id.data) as { pet_photo_url: string } | undefined;
      if (!previous) return 0;
      // All child references (including receipts via lots) use ON DELETE CASCADE.
      const count = db.prepare("DELETE FROM cases WHERE id = ?").run(id.data).changes;
      if (count) discardUnreferencedPhoto(previous.pet_photo_url);
      return count;
    }).immediate();
    if (!deleted) return failure(404, "Сбор не найден");
    return Response.json({ ok: true, deletedId: id.data });
  } catch {
    return failure(500, "Не удалось удалить сбор");
  }
}
