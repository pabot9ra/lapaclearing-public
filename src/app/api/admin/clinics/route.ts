import { z } from "zod";
import { getDb } from "@/lib/db";
import { isAuthorizedDemoRequest } from "@/lib/env";

export const runtime = "nodejs";

const verified = z.union([z.literal(0), z.literal(1)]);
const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  unp: z.string().trim().regex(/^\d{9}$/),
  city: z.string().trim().min(1).max(80),
  epos_prefix: z.string().trim().min(1).max(40),
  verified: verified.default(1),
}).strict();

const updateSchema = z.object({
  id: z.number().int().positive().safe(),
  verified,
}).strict();

function failure(status: number, error: string) {
  return Response.json({ error }, { status });
}

export async function POST(request: Request) {
  if (!isAuthorizedDemoRequest(request.headers)) return failure(401, "Требуется авторизация");
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return failure(400, "Заполните все поля и укажите 9 цифр УНП");

  try {
    const { name, unp, city, epos_prefix, verified } = parsed.data;
    const path = `ЕРИП → Ветеринария → ${city} → ${name}`;
    const result = getDb().prepare(`
      INSERT INTO clinics (name, unp, erip_path, epos_prefix, verified)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(unp) DO NOTHING
    `).run(name, unp, path, epos_prefix, verified);
    if (!result.changes) return failure(409, "Клиника с таким УНП уже есть в реестре");
    return Response.json({ ok: true, id: Number(result.lastInsertRowid) }, { status: 201 });
  } catch {
    return failure(500, "Не удалось добавить клинику");
  }
}

export async function PATCH(request: Request) {
  if (!isAuthorizedDemoRequest(request.headers)) return failure(401, "Требуется авторизация");
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return failure(400, "Проверьте номер и статус клиники");

  try {
    const { id, verified } = parsed.data;
    const result = getDb().prepare("UPDATE clinics SET verified = ? WHERE id = ?").run(verified, id);
    if (!result.changes) return failure(404, "Клиника не найдена");
    return Response.json({ ok: true, id, verified });
  } catch {
    return failure(500, "Не удалось изменить статус клиники");
  }
}
