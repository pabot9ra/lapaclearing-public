import { NextResponse } from "next/server";
import { getAllClinics } from "@/lib/db";
import { jsonError } from "@/lib/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const clinics = getAllClinics();
    return NextResponse.json({ clinics });
  } catch {
    return jsonError(500, "Не удалось загрузить список клиник");
  }
}
