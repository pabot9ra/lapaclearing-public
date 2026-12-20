import { getAllCases, getAllClinics, getDb, getGlobalStats } from "@/lib/db";
import { isAuthorizedDemoRequest } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isAuthorizedDemoRequest(request.headers)) {
    return Response.json({ error: "Требуется авторизация" }, { status: 401 });
  }

  try {
    const db = getDb();
    const overview = db.transaction(() => ({
      stats: getGlobalStats(),
      cases: getAllCases().map((item) => ({
        ...item,
        lots: item.lots.map((lot) => ({ ...lot, erip_tx_id: null })),
      })),
      clinics: getAllClinics(),
      adoptions: db.prepare(`
        SELECT a.id, a.case_id, a.applicant_name, a.contact, a.message, a.created_at,
               c.pet_name, c.species, c.status
        FROM adoption_requests a JOIN cases c ON c.id = a.case_id
        ORDER BY a.id DESC
      `).all(),
      recentReceipts: db.prepare(`
        SELECT r.id, r.created_at, l.id AS lot_id, l.title, l.amount_kop, c.id AS case_id,
               c.pet_name, 'ERIP•••' || CASE WHEN length(trim(r.erip_tx_id)) > 4
                 THEN substr(trim(r.erip_tx_id), -4) ELSE '••••' END AS erip_tx_id_masked
        FROM receipts r
        JOIN lots l ON l.id = r.lot_id
        JOIN cases c ON c.id = l.case_id
        WHERE r.verdict = 'approved' AND l.status = 'paid'
        ORDER BY r.created_at DESC, r.id DESC LIMIT 25
      `).all(),
    }))();

    return Response.json(overview, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return Response.json({ error: "Не удалось загрузить данные приюта" }, { status: 500 });
  }
}
