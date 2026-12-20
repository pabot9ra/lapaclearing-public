import { NextRequest, NextResponse } from "next/server";
import { getReportSummary } from "@/lib/db";
import { jsonError } from "@/lib/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function escapeCsvCell(value: string | number): string {
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function GET(request: NextRequest) {
  try {
    const summary = getReportSummary();
    const format = request.nextUrl.searchParams.get("format")?.trim().toLowerCase();

    if (format === "csv") {
      const header = [
        "Дата",
        "Питомец",
        "Клиника",
        "УНП",
        "Статья расхода",
        "Категория",
        "Сумма (BYN)",
        "Донор",
        "Транзакция ЕРИП",
      ];

      const lines = [
        header.map(escapeCsvCell).join(","),
        ...summary.ledger.map((row) =>
          [
            row.paid_at,
            row.pet_name,
            row.clinic_name,
            row.clinic_unp,
            row.title,
            row.category,
            (row.amount_kop / 100).toFixed(2),
            row.paid_by_name,
            row.erip_tx_id_masked,
          ]
            .map(escapeCsvCell)
            .join(",")
        ),
      ];

      const csvBody = `\uFEFF${lines.join("\r\n")}\r\n`;

      return new Response(csvBody, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="lapaclearing-report.csv"',
          "Cache-Control": "no-store",
        },
      });
    }

    return NextResponse.json(summary);
  } catch {
    return jsonError(500, "Не удалось сформировать прозрачный отчёт");
  }
}
