"use client";

import { AnimatePresence } from "motion/react";
import { Money } from "../Motion";
import type { CaseSseEvent } from "@/lib/sse";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle,
  Heart,
  Clock,
  WarningCircle,
  Hospital,
  Receipt,
  ArrowClockwise,
  X,
} from "@phosphor-icons/react";
import { formatBYN, maskEripTx, type CaseItem, type LotItem } from "@/lib/types";
import {
  formatLedgerTime,
  formatTimeLeft,
  generateIdempotencyKey,
  getCaseStatusMeta,
  getProgressPercent,
  getSpeciesLabel,
  resolvePetPhotoUrl,
} from "./helpers";
import { AdoptModal } from "./AdoptModal";
import { PayLotModal } from "./PayLotModal";
import {
  forgetCaseHolds,
  forgetHold,
  getOwnHold,
  holdCaseScope,
  matchesHoldCase,
  pruneHolds,
  saveHold,
  type SavedHold,
} from "./resumableHolds";

interface CaseDetailClientProps {
  caseId: string;
}

interface ActiveHold {
  lot: LotItem;
  saved: SavedHold;
}

export function CaseDetailClient({ caseId }: CaseDetailClientProps) {
  const [caseItem, setCaseItem] = useState<CaseItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [holdingLotId, setHoldingLotId] = useState<number | null>(null);
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);
  const [activeHold, setActiveHold] = useState<ActiveHold | null>(null);
  const [adoptCaseKey, setAdoptCaseKey] = useState<string | null>(null);
  const [adoptNotice, setAdoptNotice] = useState<string | null>(null);
  const [lotHash, setLotHash] = useState("");
  const handledTarget = useRef<string | null>(null);
  const holdingRef = useRef(false);
  const skipOpeningRef = useRef(false);

  const applySnapshot = useCallback((parsed: CaseItem) => {
    setCaseItem((prev) => {
      if (!prev || prev.id !== parsed.id) return parsed;
      if (parsed.demo_epoch !== prev.demo_epoch) {
        return parsed.demo_epoch > prev.demo_epoch ? parsed : prev;
      }
      if (parsed.version < prev.version) return prev;
      if (parsed.version === prev.version && parsed.adoption_count < prev.adoption_count) {
        return { ...parsed, adoption_count: prev.adoption_count };
      }
      return parsed;
    });
  }, []);

  const fetchCase = useCallback(
    async (silent = false) => {
      if (!silent) setError(null);
      try {
        const res = await fetch(`/api/cases/${encodeURIComponent(caseId)}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          if (res.status === 404) {
            // A demo reset can delete a newly created case entirely.
            forgetCaseHolds(Number(caseId));
            setActiveHold(null);
            setAdoptCaseKey(null);
            setCaseItem(null);
            setError("Кейс не найден или был удалён.");
          } else if (!silent) {
            const body = await res.json().catch(() => null);
            setError(typeof body?.error === "string" ? body.error : `Ошибка загрузки кейса (${res.status})`);
          }
          return;
        }
        const data = await res.json();
        const parsed: CaseItem | null = data?.case
          ? data.case
          : typeof data?.id === "number"
            ? data
            : null;
        if (parsed) {
          applySnapshot(parsed);
          setError(null);
        }
      } catch {
        if (!silent) {
          setError("Нет связи с сервером. Попробуйте обновить страницу.");
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [caseId, applySnapshot]
  );

  // Initial fetch + 2-second polling (Cloudflare Quick Tunnel compatible)
  useEffect(() => {
    void fetchCase(false);
    const poll = setInterval(() => {
      void fetchCase(true);
    }, 2000);
    return () => clearInterval(poll);
  }, [fetchCase]);

  // Quick Tunnels do not support SSE. Polling also recovers missed events.
  const loadedId = caseItem?.id;
  useEffect(() => {
    if (
      String(loadedId) !== caseId ||
      !window.EventSource ||
      location.hostname.endsWith(".trycloudflare.com")
    )
      return;
    const stream = new EventSource(`/api/cases/${caseId}/stream`);
    const receive = (event: MessageEvent<string>) => {
      try {
        const { case_data }: CaseSseEvent = JSON.parse(event.data);
        if (case_data && case_data.id === loadedId) applySnapshot(case_data);
        else void fetchCase(true);
      } catch {
        void fetchCase(true);
      }
    };
    for (const type of ["snapshot", "lot_held", "lot_paid", "case_closed", "case_updated"]) {
      stream.addEventListener(type, receive);
    }
    return () => stream.close();
  }, [caseId, loadedId, applySnapshot, fetchCase]);

  // Reset image fallback state when viewing a different pet or updated photo URL
  useEffect(() => {
    setImgFailed(false);
  }, [caseItem?.id, caseItem?.pet_photo_url]);

  useEffect(() => {
    const syncHash = () => setLotHash(window.location.hash);
    syncHash();
    window.addEventListener("hashchange", syncHash);
    window.addEventListener("popstate", syncHash);
    return () => {
      window.removeEventListener("hashchange", syncHash);
      window.removeEventListener("popstate", syncHash);
    };
  }, [caseId]);

  const selectedLotId = caseItem?.id === Number(caseId)
    ? caseItem.lots.find(lot => lotHash === `#lot-${lot.id}`)?.id
    : undefined;

  useEffect(() => {
    if (selectedLotId === undefined) {
      handledTarget.current = null;
      return;
    }
    if (loading || error) return;
    const target = `${caseId}:${selectedLotId}`;
    if (handledTarget.current === target) return;
    const row = document.getElementById(`lot-${selectedLotId}`);
    if (!row) return;
    handledTarget.current = target;
    // Don't steal focus if the visitor began interacting while the case loaded.
    const focused = document.activeElement;
    if (focused && focused !== document.body && focused !== row) return;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "center" });
  }, [caseId, error, loading, selectedLotId]);

  // 1-second ticker for held countdown badges
  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    if (caseItem) pruneHolds(caseItem, nowMs);
  }, [caseItem, nowMs]);

  useEffect(() => {
    if (holdingLotId === null) return;
    const skipOpening = (event: KeyboardEvent) => {
      if (event.key === "Escape") skipOpeningRef.current = true;
    };
    window.addEventListener("keydown", skipOpening);
    return () => window.removeEventListener("keydown", skipOpening);
  }, [holdingLotId]);

  async function handleHoldLot(lot: LotItem) {
    if (caseItem?.id !== Number(caseId) || holdingRef.current) return;
    const existing = getOwnHold(caseItem, lot, Date.now());
    if (existing) {
      setConflictBanner(null);
      setActiveHold({ lot, saved: existing });
      return;
    }
    if (lot.status !== "open") return;
    holdingRef.current = true;
    skipOpeningRef.current = false;
    setHoldingLotId(lot.id);
    setConflictBanner(null);
    try {
      const res = await fetch(`/api/lots/${lot.id}/hold`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 409) {
        setConflictBanner("Лот уже забронирован другим донором");
        void fetchCase(true);
        return;
      }

      if (!res.ok) {
        setConflictBanner(
          typeof data?.error === "string"
            ? data.error
            : "Не удалось забронировать лот. Попробуйте ещё раз."
        );
        void fetchCase(true);
        return;
      }

      const holdToken =
        typeof data?.hold_token === "string" ? data.hold_token : "";
      const heldUntil =
        typeof data?.held_until === "string"
          ? data.held_until
          : typeof data?.lot?.held_until === "string"
            ? data.lot.held_until
            : null;

      if (!holdToken || !heldUntil || !Number.isFinite(Date.parse(heldUntil))) {
        setConflictBanner("Сервер не вернул данные бронирования.");
        return;
      }

      const saved: SavedHold = {
        ...holdCaseScope(caseItem),
        lotId: lot.id,
        holdToken,
        heldUntil,
        idempotencyKey: generateIdempotencyKey(),
      };
      saveHold(saved);
      if (!skipOpeningRef.current) setActiveHold({ lot, saved });
      void fetchCase(true);
    } catch {
      setConflictBanner("Ошибка сети при бронировании лота.");
    } finally {
      holdingRef.current = false;
      setHoldingLotId(null);
    }
  }

  const paidLots = useMemo(() => {
    if (!caseItem) return [];
    return [...caseItem.lots]
      .filter((l) => l.status === "paid")
      .sort((a, b) => {
        const ta = a.paid_at ? Date.parse(a.paid_at) : 0;
        const tb = b.paid_at ? Date.parse(b.paid_at) : 0;
        return tb - ta;
      });
  }, [caseItem]);

  if (loading) {
    return (
      <div className="space-y-5">
        <div className="h-5 w-40 animate-pulse rounded bg-gray-200" />
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="h-[340px] animate-pulse surface lg:col-span-5" />
          <div className="h-[340px] animate-pulse surface lg:col-span-7" />
        </div>
        <div className="h-48 animate-pulse surface" />
      </div>
    );
  }

  if (error || !caseItem) {
    return (
      <div className="space-y-4">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center gap-1.5 rounded text-sm font-semibold text-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 hover:text-ink"
        >
          <ArrowLeft weight="bold" className="h-4 w-4" />
          <span>Вернуться в каталог</span>
        </Link>
        <div className="surface p-8 text-center">
          <h1 className="text-lg font-semibold text-ink">{error || "Кейс не найден"}</h1>
          <p className="mt-1.5 text-sm text-muted">
            Проверьте ссылку или вернитесь в каталог питомцев.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                void fetchCase(false);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-ink hover:bg-brand-hover"
            >
              <ArrowClockwise weight="bold" className="h-4 w-4" />
              <span>Повторить</span>
            </button>
            <Link
              href="/"
              className="rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm font-semibold text-ink hover:bg-gray-50"
            >
              В каталог
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const caseKey = `${caseItem.demo_epoch}:${caseItem.id}`;
  const percent = getProgressPercent(caseItem.paid_kop, caseItem.total_kop);
  const remainingKop = Math.max(0, caseItem.total_kop - caseItem.paid_kop);
  const statusMeta = getCaseStatusMeta(caseItem.status);
  const photoSrc = resolvePetPhotoUrl(
    caseItem.pet_photo_url,
    caseItem.species,
    caseItem.id,
    imgFailed
  );

  return (
    <div className="flex flex-col gap-6">
      {/* Back link */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center gap-1.5 rounded text-sm font-semibold text-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 transition-colors hover:text-ink"
        >
          <ArrowLeft weight="bold" className="h-4 w-4" />
          <span>Каталог питомцев</span>
        </Link>
        <span className="text-sm text-muted">{statusMeta.label}</span>
      </div>

      {/* Pet Hero Card */}
      <section className="overflow-hidden surface">
        <div className="grid grid-cols-1 lg:grid-cols-12">
          {/* Photo */}
          <div className="relative aspect-[4/3] w-full bg-canvas lg:col-span-5 lg:aspect-auto lg:min-h-[340px]">
            <img
              src={photoSrc}
              alt={`${caseItem.pet_name}, ${caseItem.pet_age}`}
              onError={() => setImgFailed(true)}
              className="absolute inset-0 h-full w-full object-cover object-[50%_22%]"
            />
          </div>

          {/* Info */}
          <div className="flex flex-col justify-between gap-5 p-5 sm:p-6 lg:col-span-7">
            <div className="space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex flex-wrap items-baseline gap-2.5">
                  <h1 className="page-title">{caseItem.pet_name}</h1>
                  <span className="text-lg text-muted">
                    {getSpeciesLabel(caseItem.species)} · {caseItem.pet_age}
                  </span>
                </div>
                <span className="font-mono text-xs text-muted tabular-nums">
                  № {caseItem.id}
                </span>
              </div>

              <p className="text-sm leading-relaxed text-muted sm:text-base">
                {caseItem.story}
              </p>

              {/* Verified Clinic Badge */}
              <div className="border-t border-black/10 pt-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-ink">
                    <Hospital weight="duotone" className="h-4 w-4 text-ink" />
                    <span>{caseItem.clinic_name}</span>
                  </div>
                  {caseItem.clinic_verified && (
                    <span className="inline-flex items-center gap-1 text-xs text-muted">
                      <CheckCircle weight="fill" className="h-3.5 w-3.5 text-paid" />
                      Клиника проверена
                    </span>
                  )}
                </div>
                <div className="mt-2 grid grid-cols-1 gap-1 text-muted sm:grid-cols-2">
                  <div>
                    УНП:{" "}
                    <span className="font-mono font-semibold text-ink tabular-nums">
                      {caseItem.clinic_unp}
                    </span>
                  </div>
                  <div>
                    Карта пациента:{" "}
                    <span className="font-mono font-semibold text-ink tabular-nums">
                      {caseItem.patient_card_no}
                    </span>
                  </div>
                  <div className="sm:col-span-2">
                    Путь ЕРИП:{" "}
                    <span className="font-medium text-ink">{caseItem.clinic_erip_path}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Live Progress + Adopt CTA */}
            <div className="space-y-4 border-t border-gray-100 pt-4">
              <div className="flex flex-wrap justify-between gap-3">
                <div>
                  <p className="text-sm text-muted">
                    Оплачено из {formatBYN(caseItem.total_kop)}
                  </p>
                  <div className="text-xl font-semibold sm:text-3xl">
                    <Money kop={caseItem.paid_kop} />
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-sm text-muted">Осталось</p>
                  <div className="text-xl font-semibold sm:text-3xl">
                    <Money kop={remainingKop} />
                  </div>
                </div>
              </div>
              <div className="meter">
                <div style={{ transform: `scaleX(${percent / 100})` }} />
              </div>

              {/* Mandatory "Забрать в семью" button */}
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setAdoptNotice(null);
                    setAdoptCaseKey(caseKey);
                  }}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-gray-50 sm:flex-initial"
                >
                  <Heart className="h-5 w-5" />
                  <span>Забрать в семью</span>
                  <span className="rounded-md bg-canvas px-1.5 py-0.5 font-mono text-xs text-muted tabular-nums">
                    {caseItem.adoption_count}
                  </span>
                </button>
              </div>
              {adoptNotice && <p role="status" className="text-sm text-muted">{adoptNotice}</p>}
            </div>
          </div>
        </div>
      </section>

      {/* 409 Conflict / Hold Banner */}
      {conflictBanner && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-2xl border border-amber-200 bg-held-tint p-4 text-sm text-amber-900"
        >
          <div className="flex items-start gap-2.5">
            <WarningCircle weight="fill" className="mt-0.5 h-5 w-5 shrink-0 text-held" />
            <div>
              <div className="font-semibold">{conflictBanner}</div>
              <p className="mt-0.5 text-xs text-amber-800">
                Выберите другой свободный микро-лот ниже — список обновляется автоматически.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setConflictBanner(null)}
            aria-label="Закрыть предупреждение"
            className="rounded-lg p-1 text-amber-800/70 hover:bg-amber-200/40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Micro-lots List */}
      <section className="surface p-5 sm:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-ink">Счёт клиники</h2>
            <p className="mt-0.5 text-xs text-muted sm:text-sm">
              После выбора у вас будет 10 минут на оплату.
            </p>
          </div>
          <span className="font-mono text-xs text-muted tabular-nums">
            Оплачено {paidLots.length} из {caseItem.lots.length}
          </span>
        </div>

        <div className="mt-4 divide-y divide-gray-100">
          {caseItem.lots.map((lot) => {
            const heldCountdown =
              lot.status === "held" ? formatTimeLeft(lot.held_until, nowMs) : null;
            const isHolding = holdingLotId === lot.id;
            const ownHold = getOwnHold(caseItem, lot, nowMs);

            return (
              <div
                key={lot.id}
                id={`lot-${lot.id}`}
                tabIndex={-1}
                aria-current={selectedLotId === lot.id ? "location" : undefined}
                className={`scroll-mt-8 flex flex-col gap-3 py-4 first:pt-2 last:pb-0 sm:flex-row sm:items-center sm:justify-between${selectedLotId === lot.id ? " rounded-lg bg-amber-50 ring-2 ring-inset ring-brand" : ""}`}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-ink sm:text-base">
                      {lot.title}
                    </span>
                    <span className="rounded-md bg-canvas px-2 py-0.5 text-[11px] font-medium text-muted">
                      {lot.category}
                    </span>
                  </div>
                  {lot.status === "paid" && lot.paid_at && (
                    <div className="text-xs text-muted">
                      Зачтено {formatLedgerTime(lot.paid_at)} · ЕРИП{" "}
                      <span className="font-mono tabular-nums">
                        {maskEripTx(lot.erip_tx_id)}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
                  <span className="font-mono text-base font-semibold text-ink tabular-nums">
                    {formatBYN(lot.amount_kop)}
                  </span>

                  {ownHold ? (
                    <button
                      type="button"
                      disabled={holdingLotId !== null}
                      onClick={() => void handleHoldLot(lot)}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-brand-hover disabled:opacity-50"
                    >
                      Продолжить оплату
                      <span className="font-mono text-xs">· {formatTimeLeft(ownHold.heldUntil, nowMs)}</span>
                    </button>
                  ) : lot.status === "open" ? (
                    caseItem.status === "active" ? (
                      <button
                        type="button"
                        disabled={holdingLotId !== null}
                        onClick={() => void handleHoldLot(lot)}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-brand-hover disabled:opacity-50"
                      >
                        {isHolding ? "Бронируем..." : "Оплатить лот"}
                      </button>
                    ) : (
                      <span className="rounded-lg border border-gray-200 bg-canvas px-3 py-1.5 text-xs font-semibold text-muted">
                        {caseItem.status === "pending_clinic" ? "Ждёт клинику" : "Недоступно"}
                      </span>
                    )
                  ) : lot.status === "held" ? (
                    <span className="inline-flex items-center gap-1.5 py-2 text-xs font-semibold text-amber-800">
                      <Clock weight="bold" className="h-4 w-4 text-held" />
                      <span>
                        Забронировано
                        {heldCountdown && heldCountdown !== "00:00"
                          ? ` · ${heldCountdown}`
                          : " · скоро освободится"}
                      </span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 py-2 text-xs font-semibold text-emerald-800">
                      <CheckCircle weight="fill" className="h-4 w-4 text-paid" />
                      <span>Оплачено · {lot.paid_by_name || "Добрый донор"}</span>
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Public Ledger */}
      <section className="surface p-5 sm:p-6">
        <div className="flex items-center gap-2">
          <Receipt weight="duotone" className="h-5 w-5 text-ink" />
          <h2 className="text-2xl font-semibold tracking-tight text-ink">
            Публичная выписка по питомцу
          </h2>
        </div>

        {paidLots.length === 0 ? (
          <p className="mt-3 text-sm text-muted">
            Пока нет оплаченных лотов — выберите любую процедуру выше, чтобы стать первым
            донором.
          </p>
        ) : (
          <>
            {/* Mobile stacked ledger (zero horizontal overflow on 390px) */}
            <div className="mt-4 space-y-2.5 md:hidden">
              {paidLots.map((lot) => (
                <div
                  key={lot.id}
                  className="rounded-xl border border-gray-100 bg-canvas p-3.5 text-xs"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-semibold text-ink">
                      {lot.paid_by_name || "Добрый донор"}
                    </span>
                    <span className="font-mono text-sm font-semibold text-paid tabular-nums">
                      {formatBYN(lot.amount_kop)}
                    </span>
                  </div>
                  <div className="mt-1 font-medium text-ink">{lot.title}</div>
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-muted">
                    <span>{lot.category}</span>
                    <span className="font-mono tabular-nums">
                      {maskEripTx(lot.erip_tx_id)} · {formatLedgerTime(lot.paid_at)}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="mt-4 hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-gray-200 text-xs font-semibold text-muted">
                    <th className="py-2.5 pr-4">Донор</th>
                    <th className="py-2.5 pr-4">Лот</th>
                    <th className="py-2.5 pr-4">Категория</th>
                    <th className="py-2.5 pr-4 text-right">Сумма</th>
                    <th className="py-2.5 pr-4">Время</th>
                    <th className="py-2.5 text-right">Транзакция ЕРИП</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {paidLots.map((lot) => (
                    <tr key={lot.id}>
                      <td className="py-3 pr-4 font-medium text-ink">
                        {lot.paid_by_name || "Добрый донор"}
                      </td>
                      <td className="py-3 pr-4 text-ink">{lot.title}</td>
                      <td className="py-3 pr-4">
                        <span className="rounded-md bg-canvas px-2 py-0.5 text-xs text-muted">
                          {lot.category}
                        </span>
                      </td>
                      <td className="py-3 pr-4 text-right font-mono font-semibold text-paid tabular-nums">
                        {formatBYN(lot.amount_kop)}
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs text-muted tabular-nums">
                        {formatLedgerTime(lot.paid_at)}
                      </td>
                      <td className="py-3 text-right font-mono text-xs text-muted tabular-nums">
                        {maskEripTx(lot.erip_tx_id)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <AnimatePresence>
        {adoptCaseKey === caseKey && (
          <AdoptModal
            key={`adopt:${caseKey}`}
            caseItem={caseItem}
            onClose={() => setAdoptCaseKey((prev) => (prev === caseKey ? null : prev))}
            onStale={() => {
              setAdoptCaseKey((prev) => (prev === caseKey ? null : prev));
              setAdoptNotice("Карточка обновилась. Отклик не отправлен.");
              void fetchCase(false);
            }}
            onSuccess={(newCount) => {
              setCaseItem((prev) =>
                prev?.id === caseItem.id && prev.demo_epoch === caseItem.demo_epoch
                  ? { ...prev, adoption_count: Math.max(prev.adoption_count, newCount) }
                  : prev
              );
            }}
          />
        )}

        {activeHold && matchesHoldCase(activeHold.saved, caseItem) && String(caseItem.id) === caseId && (
          <PayLotModal
            key={activeHold.saved.holdToken}
            caseItem={caseItem}
            lot={activeHold.lot}
            holdToken={activeHold.saved.holdToken}
            heldUntil={activeHold.saved.heldUntil}
            initialIdempotencyKey={activeHold.saved.idempotencyKey}
            onIdempotencyKeyChange={(idempotencyKey) => {
              const lot = caseItem.lots.find((item) => item.id === activeHold.lot.id);
              const saved = lot && getOwnHold(caseItem, lot, Date.now());
              if (saved?.holdToken === activeHold.saved.holdToken) saveHold({ ...saved, idempotencyKey });
            }}
            onClose={() => setActiveHold(null)}
            onPaid={async () => {
              forgetHold(activeHold.saved);
              await fetchCase(true);
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
