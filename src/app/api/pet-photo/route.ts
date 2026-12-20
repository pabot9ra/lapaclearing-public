import { randomUUID } from "node:crypto";
import { getDemoEpoch } from "@/lib/db";
import { jsonError } from "@/lib/schemas";
import { cleanJpeg, MAX_PHOTO_BYTES, savePhoto } from "./store";

export const runtime = "nodejs";

export async function POST(req: Request) {
  if (req.headers.get("sec-fetch-site") === "cross-site") return jsonError(403, "Недопустимый источник запроса.");
  if (req.headers.get("content-type") !== "image/jpeg") return jsonError(415, "Ожидается фотография в формате JPEG.");
  if (Number(req.headers.get("content-length")) > MAX_PHOTO_BYTES) return jsonError(413, "Фото превышает допустимый размер.");
  if (!req.body) return jsonError(400, "Фотография не получена.");

  try {
    const uploadEpoch = getDemoEpoch();
    const reader = req.body.getReader();
    const parts: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_PHOTO_BYTES) {
          void reader.cancel().catch(() => {});
          return jsonError(413, "Фото превышает допустимый размер.");
        }
        parts.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    const jpeg = cleanJpeg(Buffer.concat(parts, total));
    if (!jpeg) return jsonError(400, "Не удалось прочитать фото. Попробуйте выбрать другое.");
    const saved = savePhoto(randomUUID(), jpeg, uploadEpoch);
    if (saved.status === "saved") return Response.json({ url: saved.url }, { status: 201 });
    if (saved.status === "stale") return jsonError(409, "Демо было сброшено. Выберите фото заново.");
    return jsonError(507, "Хранилище фото заполнено. Выберите иллюстрацию или ссылку на фото.");
  } catch {
    return jsonError(500, "Не удалось сохранить фото. Попробуйте ещё раз.");
  }
}
