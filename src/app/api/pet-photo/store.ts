import { getDb, getDemoEpoch } from "@/lib/db";

export const MAX_PHOTO_BYTES = 1_500_000;
const MAX_STORAGE_BYTES = 96_000_000;
const ORPHAN_AGE_MS = 24 * 60 * 60 * 1000;
const PHOTO_PATH = "/api/pet-photo/";
export const PHOTO_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function makePhotoUrl(id: string) {
  return PHOTO_PATH + id;
}

/** Existing external URLs/presets are not subject to local photo retention. */
export function isAvailablePhotoReference(url: string): boolean {
  if (!url.startsWith(PHOTO_PATH)) return true;
  const id = url.slice(PHOTO_PATH.length);
  return PHOTO_ID.test(id) && Boolean(getDb().prepare("SELECT 1 FROM pet_photos WHERE id = ?").get(id));
}

/** Call inside the same transaction that removes a case's reference. */
export function discardUnreferencedPhoto(url: string): void {
  if (!url.startsWith(PHOTO_PATH)) return;
  const id = url.slice(PHOTO_PATH.length);
  if (!PHOTO_ID.test(id)) return;
  getDb().prepare(`DELETE FROM pet_photos WHERE id = ?
    AND NOT EXISTS (SELECT 1 FROM cases WHERE pet_photo_url = ?)`).run(id, url);
}

export function readPhoto(id: string): Buffer | undefined {
  const row = getDb().prepare("SELECT jpeg FROM pet_photos WHERE id = ?").get(id) as { jpeg: Buffer } | undefined;
  return row?.jpeg;
}

type SavePhotoResult = { status: "saved"; url: string } | { status: "stale" | "full" };

export function savePhoto(id: string, jpeg: Uint8Array, uploadEpoch: number): SavePhotoResult {
  const db = getDb();
  return db.transaction((): SavePhotoResult => {
    // A stream started in the previous demo must not repopulate the reset store.
    if (getDemoEpoch() !== uploadEpoch) return { status: "stale" };

    const now = Date.now();
    // Bound maintenance work per upload; published or pending cases keep their files.
    db.prepare(`DELETE FROM pet_photos WHERE id IN (
      SELECT p.id FROM pet_photos p
      WHERE p.created_at < ?
        AND NOT EXISTS (SELECT 1 FROM cases WHERE pet_photo_url = ? || p.id)
      ORDER BY p.created_at LIMIT 512
    )`).run(now - ORPHAN_AGE_MS, PHOTO_PATH);
    const { bytes } = db.prepare("SELECT COALESCE(SUM(length(jpeg)), 0) AS bytes FROM pet_photos")
      .get() as { bytes: number };
    if (bytes + jpeg.byteLength > MAX_STORAGE_BYTES) return { status: "full" };
    db.prepare("INSERT INTO pet_photos (id, jpeg, created_at) VALUES (?, ?, ?)")
      .run(id, Buffer.from(jpeg), now);
    return { status: "saved", url: makePhotoUrl(id) };
  }).immediate();
}

/** Accept the same single-scan JPEGs emitted by the picker and strip all metadata segments. */
export function cleanJpeg(bytes: Uint8Array) {
  if (bytes.length < 6 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const parts = [Buffer.from([0xff, 0xd8])];
  let pos = 2, hasFrame = false;
  while (pos + 4 <= bytes.length && bytes[pos] === 0xff) {
    const start = pos, tag = bytes[++pos];
    if (tag === 0xff) continue;
    if (![0xc0, 0xc4, 0xdb, 0xda, 0xdd, 0xfe].includes(tag) && !(tag >= 0xe0 && tag <= 0xef)) return null;
    const size = bytes[pos + 1] * 256 + bytes[pos + 2];
    const end = pos + 1 + size;
    if (size < 2 || end > bytes.length) return null;
    if (tag === 0xc0) {
      if (hasFrame || size < 11 || bytes[pos + 3] !== 8) return null;
      const h = bytes[pos + 4] * 256 + bytes[pos + 5], w = bytes[pos + 6] * 256 + bytes[pos + 7];
      const channels = bytes[pos + 8];
      if (!h || !w || h > 1200 || w > 1200 || ![1, 3].includes(channels) || size !== 8 + 3 * channels) return null;
      hasFrame = true;
    }
    if (tag === 0xda) {
      if (!hasFrame || size < 6) return null;
      for (let i = end; i + 1 < bytes.length; i++) {
        if (bytes[i] !== 0xff) continue;
        const following = bytes[++i];
        if (following === 0xd9 && i === bytes.length - 1) {
          parts.push(Buffer.from(bytes.subarray(start)));
          return Buffer.concat(parts);
        }
        if (following !== 0 && (following < 0xd0 || following > 0xd7)) return null;
      }
      return null;
    }
    if (tag < 0xe0) parts.push(Buffer.from(bytes.subarray(start, end)));
    pos = end;
  }
  return null;
}
