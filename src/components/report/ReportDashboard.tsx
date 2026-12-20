"use client";

import NumberFlow from "@number-flow/react";
import { Money } from "../Motion";

import { useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import {
  DownloadSimple,
  ArrowClockwise,
  CheckCircle,
  Hospital,
  ChartBar,
  MagnifyingGlass,
  ArrowUpRight,
} from "@phosphor-icons/react";
import { formatBYN, type ReportSummary } from "@/lib/types";

const EMPTY_REPORT: ReportSummary = {
  stats: {
    total_collected_kop: 0,
    total_target_kop: 0,
    active_cases_count: 0,
    closed_cases_count: 0,
    paid_lots_count: 0,
    blocked_fakes_count: 0,
  },
  by_category: [],
  by_clinic: [],
  ledger: [],
};

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function pluralizeLots(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} процедура`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${n} процедуры`;
  }
  return `${n} процедур`;
}

export function ReportDashboard() {
  const [report, setReport] = useState<ReportSummary>(EMPTY_REPORT);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const loadReport = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/report", { cache: "no-store" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(
          typeof body?.error === "string"
            ? body.error
            : `Не удалось загрузить отчёт (HTTP ${res.status})`
        );
      }
      const data = await res.json();
      setReport({
        stats: { ...EMPTY_REPORT.stats, ...(data?.stats || {}) },
        by_category: Array.isArray(data?.by_category) ? data.by_category : [],
        by_clinic: Array.isArray(data?.by_clinic) ? data.by_clinic : [],
        ledger: Array.isArray(data?.ledger) ? data.ledger : [],
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка при загрузке прозрачного отчёта.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const totalCategoryKop = useMemo(
    () => report.by_category.reduce((acc, r) => acc + (r.amount_kop || 0), 0),
    [report.by_category]
  );

  const totalClinicKop = useMemo(
    () => report.by_clinic.reduce((acc, r) => acc + (r.amount_kop || 0), 0),
    [report.by_clinic]
  );

  const filteredLedger = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return report.ledger;
    return report.ledger.filter(
      (row) =>
        row.pet_name.toLowerCase().includes(q) ||
        row.clinic_name.toLowerCase().includes(q) ||
        row.clinic_unp.toLowerCase().includes(q) ||
        row.title.toLowerCase().includes(q) ||
        row.category.toLowerCase().includes(q) ||
        row.paid_by_name.toLowerCase().includes(q) ||
        row.erip_tx_id_masked.toLowerCase().includes(q)
    );
  }, [report.ledger, search]);

  return (
    <div className="space-y-6">
      {/* Header + CSV Export */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <h1 className="page-title">Отчёт прозрачности</h1>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadReport}
            disabled={loading}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm font-semibold text-ink transition-colors hover:bg-gray-50 disabled:opacity-50"
          >
            <ArrowClockwise className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            <span>Обновить</span>
          </button>
          <a
            href="/api/report?format=csv"
            download="lapaclearing-report.csv"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-brand-hover"
          >
            <DownloadSimple weight="bold" className="h-4 w-4" />
            <span>Скачать CSV</span>
          </a>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-danger/40 bg-danger-tint p-4 text-sm font-medium text-danger">
          {error}
        </div>
      )}

      <section className="grid grid-cols-2 gap-5 border-y border-black/10 py-6 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div>
          <p className="text-sm text-muted">Собрано на лечение</p>
          <div className="my-1 text-xl font-semibold tracking-tight sm:text-3xl">
            <Money kop={report.stats.total_collected_kop} />
          </div>
          <p className="text-xs text-muted">из {formatBYN(report.stats.total_target_kop)}</p>
        </div>
        <div>
          <p className="text-sm text-muted">Оплачено процедур</p>
          <NumberFlow
            className="text-3xl font-semibold"
            value={report.stats.paid_lots_count}
          />
        </div>
        <div>
          <p className="text-sm text-muted">Закрыто сборов</p>
          <NumberFlow
            className="text-3xl font-semibold"
            value={report.stats.closed_cases_count}
          />
          <p className="text-xs text-muted">
            Активных сборов — {report.stats.active_cases_count}
          </p>
        </div>
        <div>
          <p className="text-sm text-muted">Заблокировано счетов</p>
          <NumberFlow
            className="text-3xl font-semibold"
            value={report.stats.blocked_fakes_count}
          />
        </div>
      </section>

      {/* Visual Breakdowns: By Category & By Clinic */}
      {!report.ledger.length && !loading ? (
        <div className="py-10 text-center">
          <h2 className="text-xl font-medium">Пока нет оплаченных процедур</h2>
          <Link className="action mt-4" href="/">
            Выбрать питомца
          </Link>
        </div>
      ) : (
        <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* By Category */}
          <div className="surface p-5">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ChartBar weight="duotone" className="h-5 w-5 text-ink" />
                <h2 className="text-base font-semibold text-ink">На что пошли средства</h2>
              </div>
            </div>

            {report.by_category.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">
                Пока нет оплаченных процедур.
              </p>
            ) : (
              <div className="space-y-4">
                {report.by_category.map((row) => {
                  const pct =
                    totalCategoryKop > 0
                      ? Math.round((row.amount_kop / totalCategoryKop) * 100)
                      : 0;
                  return (
                    <div key={row.category} className="space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2 text-sm">
                        <div className="min-w-0">
                          <span className="font-semibold text-ink">{row.category}</span>
                          <span className="ml-2 text-xs text-muted">
                            ({pluralizeLots(row.lots_count)})
                          </span>
                        </div>
                        <div className="shrink-0 font-mono text-sm font-semibold text-ink tabular-nums">
                          {formatBYN(row.amount_kop)}{" "}
                          <span className="text-xs font-medium text-muted">{pct}%</span>
                        </div>
                      </div>
                      <div className="meter">
                        <div style={{ transform: `scaleX(${pct / 100})` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* By Clinic */}
          <div className="surface p-5">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Hospital weight="duotone" className="h-5 w-5 text-ink" />
                <h2 className="text-base font-semibold text-ink">По клиникам</h2>
              </div>
            </div>

            {report.by_clinic.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">
                Пока нет переводов в ветклиники.
              </p>
            ) : (
              <div className="space-y-4">
                {report.by_clinic.map((row) => {
                  const pct =
                    totalClinicKop > 0
                      ? Math.round((row.amount_kop / totalClinicKop) * 100)
                      : 0;

                  return (
                    <div key={row.clinic_id} className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                            <CheckCircle
                              weight="fill"
                              className="h-4 w-4 shrink-0 text-paid"
                            />
                            <span className="truncate">{row.clinic_name}</span>
                          </div>
                          <div className="mt-0.5 font-mono text-xs text-muted tabular-nums">
                            УНП {row.clinic_unp} · {pluralizeLots(row.lots_count)}
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono text-sm font-semibold text-ink tabular-nums">
                          <div>{formatBYN(row.amount_kop)}</div>
                          <div className="text-[11px] font-medium text-muted">{pct}%</div>
                        </div>
                      </div>
                      <div className="meter">
                        <div style={{ transform: `scaleX(${pct / 100})` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Public Ledger */}
      <section className="surface">
        <div className="flex flex-col gap-3 border-b border-gray-200 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-ink">
              Публичный реестр оплаченных процедур
            </h2>
            <p className="text-xs text-muted">
              Каждая запись подтверждена транзакцией ЕРИП на расчётный счёт клиники.
            </p>
          </div>

          <div className="relative w-full sm:w-64">
            <MagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="search"
              placeholder="Поиск по питомцу, клинике…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-gray-200 bg-canvas py-2 pl-9 pr-3 text-xs text-ink placeholder:text-muted/70 focus:border-ink focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        {filteredLedger.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted">
            {report.ledger.length === 0
              ? "В реестре пока нет оплаченных микро-лотов."
              : "По вашему запросу записей не найдено."}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-canvas text-xs font-semibold text-muted">
                    <th className="px-4 py-3">Дата</th>
                    <th className="px-4 py-3">Питомец</th>
                    <th className="px-4 py-3">Клиника и УНП</th>
                    <th className="px-4 py-3">Процедура / категория</th>
                    <th className="px-4 py-3">Донор</th>
                    <th className="px-4 py-3 text-right">Сумма</th>
                    <th className="px-4 py-3 text-right">ЕРИП ID</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredLedger.map((row) => (
                    <tr key={row.lot_id} className="transition-colors hover:bg-canvas/60">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-muted tabular-nums">
                        {formatDateTime(row.paid_at)}
                      </td>
                      <td className="px-4 py-0">
                        <Link
                          href={`/case/${row.case_id}`}
                          className="inline-flex min-h-11 min-w-11 max-w-full items-center gap-1 rounded py-1 text-left font-semibold text-ink underline decoration-gray-300 underline-offset-4 [overflow-wrap:anywhere] hover:decoration-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                        >
                          <span>{row.pet_name}</span>
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-ink">{row.clinic_name}</div>
                        <div className="font-mono text-[11px] text-muted tabular-nums">
                          УНП {row.clinic_unp}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-ink">{row.title}</div>
                        <span className="mt-0.5 inline-block rounded-md bg-canvas px-1.5 py-0.5 text-[11px] font-medium text-muted">
                          {row.category}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-ink">{row.paid_by_name}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-semibold text-paid tabular-nums">
                        {formatBYN(row.amount_kop)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs text-muted tabular-nums">
                        {row.erip_tx_id_masked}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards (390px friendly, zero horizontal scroll) */}
            <div className="divide-y divide-gray-100 md:hidden">
              {filteredLedger.map((row) => (
                <div key={row.lot_id} className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <Link
                      href={`/case/${row.case_id}`}
                      className="inline-flex min-h-11 min-w-11 max-w-full items-center gap-1 rounded py-1 text-sm font-semibold text-ink underline decoration-gray-300 underline-offset-4 [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                    >
                      <span>{row.pet_name}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
                    </Link>
                    <span className="shrink-0 font-mono text-sm font-semibold text-paid tabular-nums">
                      {formatBYN(row.amount_kop)}
                    </span>
                  </div>

                  <div className="text-sm font-medium text-ink">
                    {row.title}{" "}
                    <span className="ml-1 inline-block rounded bg-canvas px-1.5 py-0.5 text-[11px] text-muted">
                      {row.category}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted">
                    <span>
                      {row.clinic_name}{" "}
                      <span className="font-mono tabular-nums">(УНП {row.clinic_unp})</span>
                    </span>
                    <span>Донор: {row.paid_by_name}</span>
                  </div>

                  <div className="flex items-center justify-between font-mono text-[11px] text-muted tabular-nums">
                    <span>{formatDateTime(row.paid_at)}</span>
                    <span>ЕРИП {row.erip_tx_id_masked}</span>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
