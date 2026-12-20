import { jsonError } from "@/lib/schemas";
import { PHOTO_ID, readPhoto } from "../store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!PHOTO_ID.test(id)) return jsonError(404, "Фото не найдено.");
  try {
    const jpeg = readPhoto(id);
    if (!jpeg) return jsonError(404, "Фото не найдено.");
    return new Response(new Uint8Array(jpeg), {
      headers: {
        "Content-Type": "image/jpeg",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return jsonError(500, "Не удалось открыть фото.");
  }
}
