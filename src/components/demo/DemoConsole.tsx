"use client";

import { AnimatePresence, motion } from "motion/react";
import { Money } from "../Motion";
import { getCaseStatusMeta } from "../case/helpers";

import { useState, useEffect, useCallback, useMemo, useRef, type FormEvent } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import {
  ArrowClockwise,
  LockKey,
  Trash,
  Copy,
  Check,
  ArrowUpRight,
  SpinnerGap,
  SlidersHorizontal,
} from "@phosphor-icons/react";
import { formatBYN, maskEripTx, type CaseItem } from "@/lib/types";

interface DemoConsoleProps {
  initialPublicBaseUrl: string;
}

type ConnectionMode = "sse" | "polling";

function formatTime(iso: string | null | undefined): string {
  if (!iso) return "только что";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function DemoConsole({ initialPublicBaseUrl }: DemoConsoleProps) {
  const [cases, setCases] = useState<CaseItem[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [activeCase, setActiveCase] = useState<CaseItem | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [baseUrl, setBaseUrl] = useState(initialPublicBaseUrl);
  const [showUrlEdit, setShowUrlEdit] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [copied, setCopied] = useState(false);

  const [connectionMode, setConnectionMode] = useState<ConnectionMode>("polling");
  const [lastUpdateAt, setLastUpdateAt] = useState<string>("");
  const [recentEventText, setRecentEventText] = useState<string | null>(null);

  // Reset modal / panel state
  const [showResetBox, setShowResetBox] = useState(false);
  const [resetPin, setResetPin] = useState("");
  const [resetting, setResetting] = useState(false);
  const [resetFeedback, setResetFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const sseConnectedRef = useRef(false);

  // Resolve effective public URL on client if server had default localhost
  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      initialPublicBaseUrl.includes("localhost") &&
      !window.location.origin.includes("localhost")
    ) {
      setBaseUrl(window.location.origin.replace(/\/+$/, ""));
    }
  }, [initialPublicBaseUrl]);

  const loadCaseList = useCallback(async (preferredId?: number | null) => {
    setLoadingList(true);
    setError(null);
    try {
      const res = await fetch("/api/cases?status=all", { cache: "no-store" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(
          typeof body?.error === "string"
            ? body.error
            : `Не удалось загрузить кейсы (HTTP ${res.status})`
        );
      }
      const data = await res.json();
      const list: CaseItem[] = Array.isArray(data?.cases)
        ? data.cases
        : Array.isArray(data)
          ? data
          : [];
      setCases(list);

      if (list.length === 0) {
        setSelectedId(null);
        setActiveCase(null);
        return;
      }

      setSelectedId((prev) => {
        const targetId = preferredId ?? prev;
        if (targetId && list.some((c) => c.id === targetId)) {
          return targetId;
        }
        const firstActive = list.find((c) => c.status === "active");
        return (firstActive ?? list[0]).id;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка загрузки списка кейсов.");
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    loadCaseList();
  }, [loadCaseList]);

  // Sync activeCase initially from list when selectedId changes
  useEffect(() => {
    if (selectedId == null) return;
    const found = cases.find((c) => c.id === selectedId);
    if (found) {
      setActiveCase(found);
    }
  }, [selectedId, cases]);

  const fetchSingleCase = useCallback(async (id: number) => {
    try {
      const res = await fetch(`/api/cases/${id}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const parsed: CaseItem | null = data?.case ?? (data?.id ? data : null);
      if (parsed) {
        setActiveCase((prev) => {
          if (
            prev &&
            prev.id === parsed.id &&
            prev.demo_epoch === parsed.demo_epoch &&
            parsed.version < prev.version
          ) {
            return prev;
          }
          return parsed;
        });
        setCases((prev) =>
          prev.map((item) => {
            if (item.id !== parsed.id) return item;
            if (item.demo_epoch === parsed.demo_epoch && parsed.version < item.version) {
              return item;
            }
            return parsed;
          })
        );
        setLastUpdateAt(new Date().toLocaleTimeString("ru-RU"));
      }
    } catch {
      // silent polling error
    }
  }, []);

  // SSE stream + 1s polling fallback
  useEffect(() => {
    if (selectedId == null) return;

    let closed = false;
    sseConnectedRef.current = false;
    setConnectionMode("polling");

    // Immediate fresh fetch
    fetchSingleCase(selectedId);

    let es: EventSource | null = null;
    try {
      es = new EventSource(`/api/cases/${selectedId}/stream`);

      const applyIncomingPayload = (rawData: string, eventType?: string) => {
        if (closed) return;
        try {
          const parsed = JSON.parse(rawData);
          const nextCase: CaseItem | null =
            parsed?.case_data ??
            parsed?.case ??
            parsed?.snapshot ??
            (parsed?.id && Array.isArray(parsed?.lots) ? parsed : null);

          if (nextCase) {
            setActiveCase((prev) => {
              if (
                prev &&
                prev.id === nextCase.id &&
                prev.demo_epoch === nextCase.demo_epoch &&
                nextCase.version < prev.version
              ) {
                return prev;
              }
              return nextCase;
            });
            setCases((prev) =>
              prev.map((item) => {
                if (item.id !== nextCase.id) return item;
                if (
                  item.demo_epoch === nextCase.demo_epoch &&
                  nextCase.version < item.version
                ) {
                  return item;
                }
                return nextCase;
              })
            );
          } else {
            // Event without full case payload -> re-fetch cleanly
            fetchSingleCase(selectedId);
          }

          setLastUpdateAt(new Date().toLocaleTimeString("ru-RU"));
          const kind = eventType || parsed?.type;
          if (kind === "lot_paid") {
            setRecentEventText("Поступила новая оплата по ЕРИП");
          } else if (kind === "lot_held") {
            setRecentEventText("Донор забронировал микро-лот на 10 минут");
          } else if (kind === "case_closed") {
            setRecentEventText("Сбор полностью закрыт! Долг клинике 0 BYN");
          }
        } catch {
          // ignore malformed SSE heartbeat
        }
      };

      es.onopen = () => {
        if (closed) return;
        sseConnectedRef.current = true;
        setConnectionMode("sse");
      };

      es.onmessage = (ev) => applyIncomingPayload(ev.data);

      for (const named of [
        "snapshot",
        "lot_held",
        "lot_paid",
        "case_closed",
        "case_updated",
      ]) {
        es.addEventListener(named, (ev) => {
          const msgEv = ev as MessageEvent<string>;
          applyIncomingPayload(msgEv.data, named);
        });
      }

      es.onerror = () => {
        if (closed) return;
        sseConnectedRef.current = false;
        setConnectionMode("polling");
      };
    } catch {
      sseConnectedRef.current = false;
      setConnectionMode("polling");
    }

    // 1s polling fallback (runs whenever SSE drops)
    const interval = window.setInterval(() => {
      if (closed) return;
      if (!sseConnectedRef.current) {
        fetchSingleCase(selectedId);
      }
    }, 1000);

    return () => {
      closed = true;
      sseConnectedRef.current = false;
      if (es) es.close();
      window.clearInterval(interval);
    };
  }, [selectedId, fetchSingleCase]);

  const targetUrl = useMemo(() => {
    const cleanBase = baseUrl.trim().replace(/\/+$/, "") || "http://localhost:3000";
    return selectedId != null ? `${cleanBase}/case/${selectedId}` : cleanBase;
  }, [baseUrl, selectedId]);

  // Generate crisp QR code
  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(targetUrl, {
      width: 1024,
      margin: 4,
      errorCorrectionLevel: "M",
      color: {
        dark: "#111315",
        light: "#FFFFFF",
      },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl("");
      });
    return () => {
      cancelled = true;
    };
  }, [targetUrl]);

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(targetUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDemoReset = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = resetPin.trim();
    if (!cleaned) {
      setResetFeedback({ type: "error", text: "Введите PIN-код." });
      return;
    }

    setResetting(true);
    setResetFeedback(null);
    try {
      const res = await fetch("/api/demo/reset", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-demo-pin": cleaned,
        },
        body: JSON.stringify({ pin: cleaned }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(
          typeof data?.error === "string" ? data.error : `Сброс отклонён (HTTP ${res.status})`
        );
      }
      setResetFeedback({
        type: "success",
        text: "Демо-данные сброшены к исходному состоянию.",
      });
      setResetPin("");
      setShowResetBox(false);
      setRecentEventText(null);
      await loadCaseList(null);
    } catch (err) {
      setResetFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Не удалось сбросить демо.",
      });
    } finally {
      setResetting(false);
    }
  };

  const paidFeed = useMemo(() => {
    if (!activeCase) return [];
    return activeCase.lots
      .filter((l) => l.status === "paid")
      .sort((a, b) => {
        const ta = a.paid_at ? new Date(a.paid_at).getTime() : 0;
        const tb = b.paid_at ? new Date(b.paid_at).getTime() : 0;
        return tb - ta;
      });
  }, [activeCase]);

  const progressPct = useMemo(() => {
    if (!activeCase || activeCase.total_kop <= 0) return 0;
    return Math.min(100, Math.round((activeCase.paid_kop / activeCase.total_kop) * 100));
  }, [activeCase]);

  const remainingKop = useMemo(() => {
    if (!activeCase) return 0;
    return Math.max(0, activeCase.total_kop - activeCase.paid_kop);
  }, [activeCase]);

  return (
    <div className="space-y-5">
      {/* Top Control Bar */}
      <section className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-3xl font-semibold">Сбор в прямом эфире</h1>
          <p className="text-sm text-muted">
            {connectionMode === "sse" ? "Прямое подключение" : "Обновление раз в секунду"}
            {lastUpdateAt && ` · ${lastUpdateAt}`}
          </p>
        </div>

        {/* Case Selector & Actions */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <select
            aria-label="Выберите активный кейс"
            value={selectedId ?? ""}
            onChange={(e) => {
              setSelectedId(Number(e.target.value));
              setRecentEventText(null);
            }}
            disabled={loadingList || cases.length === 0}
            className="min-h-[44px] w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-ink focus:border-ink focus:bg-white focus:outline-none sm:w-80"
          >
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                #{c.id} · {c.pet_name} ({formatBYN(c.paid_kop)} / {formatBYN(c.total_kop)}) —{" "}
                {getCaseStatusMeta(c.status).label}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => loadCaseList(selectedId)}
              disabled={loadingList}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white p-2.5 text-sm font-medium text-ink hover:bg-gray-50 disabled:opacity-50"
            >
              <ArrowClockwise className={`h-4 w-4 ${loadingList ? "animate-spin" : ""}`} />
              <span>Обновить</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowResetBox((v) => !v);
                setResetFeedback(null);
              }}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white p-2.5 text-sm font-medium hover:text-red-700"
            >
              <Trash className="h-4 w-4" />
              <span>Сбросить демо</span>
            </button>
          </div>
        </div>
      </section>

      {/* PIN-Protected Reset Panel */}
      {showResetBox && (
        <form
          onSubmit={handleDemoReset}
          className="flex flex-col gap-3 rounded-2xl border border-danger/40 bg-danger-tint p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="space-y-0.5">
            <div className="text-sm font-bold text-danger">
              Сброс демо-базы к исходным кейсам
            </div>
            <div className="text-xs text-ink/80">
              Все тестовые оплаты и анализы будут очищены.
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <LockKey className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input
                type="password"
                inputMode="numeric"
                placeholder="PIN-код"
                value={resetPin}
                onChange={(e) => setResetPin(e.target.value)}
                className="min-h-[40px] w-36 rounded-xl border border-danger/30 bg-white py-2 pl-9 pr-3 font-mono text-sm text-ink focus:border-danger focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={resetting}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-danger px-4 py-2 text-xs font-bold text-white hover:bg-red-600 disabled:opacity-50"
            >
              {resetting && <SpinnerGap className="h-3.5 w-3.5 animate-spin" />}
              <span>Подтвердить сброс</span>
            </button>
          </div>
        </form>
      )}

      {resetFeedback && (
        <div
          className={`rounded-2xl border p-3.5 text-sm font-semibold ${
            resetFeedback.type === "success"
              ? "border-paid/40 bg-paid-tint text-ink"
              : "border-danger/40 bg-danger-tint text-danger"
          }`}
        >
          {resetFeedback.text}
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-danger/40 bg-danger-tint p-4 text-sm font-medium text-danger">
          {error}
        </div>
      )}

      {/* Main Projector Grid */}
      {!activeCase ? (
        <div className="rounded-2xl border border-gray-200 bg-white p-10 text-center text-sm text-muted">
          {loadingList
            ? "Загружаем активные кейсы…"
            : "Нет доступных кейсов. Добавьте питомца на /upload."}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left Column: Huge Crisp QR Code */}
          <section className="surface flex min-w-0 flex-col items-center gap-2 p-4 text-center lg:col-span-5 lg:self-start">
            <h2 className="mt-2 text-xl font-medium">Сканируйте, чтобы помочь</h2>
            <div className="flex aspect-square w-full max-w-[460px] items-center justify-center">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`QR-код на страницу питомца ${activeCase.pet_name}`}
                  className="h-auto w-full [image-rendering:pixelated]"
                />
              ) : (
                <div className="flex h-64 w-64 items-center justify-center text-xs text-muted">
                  Генерация QR…
                </div>
              )}
            </div>

            <div className="w-full space-y-2">
              <div className="flex items-center justify-between gap-2 border-t border-black/10 pt-2 text-left">
                <span className="truncate font-mono text-xs text-ink">{targetUrl}</span>
                <button
                  type="button"
                  onClick={handleCopyUrl}
                  aria-label="Скопировать ссылку"
                  className="shrink-0 rounded-lg p-2.5 text-muted hover:bg-white hover:text-ink"
                >
                  {copied ? (
                    <Check weight="bold" className="h-4 w-4 text-paid" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </button>
              </div>

              <div className="flex items-center justify-between gap-2">
                <Link
                  href={`/case/${activeCase.id}`}
                  className="inline-flex min-h-[44px] items-center gap-1 p-2.5 text-sm font-semibold text-ink underline underline-offset-4 hover:text-muted"
                >
                  <span>Открыть карточку здесь</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
                <button
                  type="button"
                  onClick={() => setShowUrlEdit((v) => !v)}
                  className="inline-flex min-h-[44px] items-center gap-1 p-2.5 text-sm font-medium text-muted hover:text-ink"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>Домен QR</span>
                </button>
              </div>

              {showUrlEdit && (
                <input
                  type="url"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://xxxx.trycloudflare.com"
                  className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 font-mono text-xs text-ink focus:border-ink focus:outline-none"
                />
              )}
            </div>
          </section>

          <div className="min-w-0 space-y-6 lg:col-span-7">
            <section className="space-y-5 rounded-[22px] bg-ink p-5 text-white sm:p-8">
              <div>
                <h2 className="text-3xl font-semibold sm:text-4xl">
                  {activeCase.pet_name} · {activeCase.pet_age}
                </h2>
                <p className="mt-1 text-sm text-white/75">
                  {activeCase.clinic_name} · УНП {activeCase.clinic_unp} · Карта{" "}
                  {activeCase.patient_card_no}
                </p>
              </div>
              <div className="flex flex-wrap justify-between gap-3">
                <div>
                  <p className="text-white/75">Оплачено</p>
                  <div className="text-2xl font-semibold tracking-tight sm:text-5xl">
                    <Money kop={activeCase.paid_kop} />
                  </div>
                </div>
                <div>
                  <p className="text-white/75">Осталось</p>
                  <div className="text-2xl font-semibold tracking-tight text-brand sm:text-5xl">
                    <Money kop={remainingKop} />
                  </div>
                </div>
              </div>
              <div>
                <div className="meter h-3 bg-white/20">
                  <div style={{ transform: `scaleX(${progressPct / 100})` }} />
                </div>
                <div className="mt-2 flex justify-between text-white/80">
                  <span>Счёт на {formatBYN(activeCase.total_kop)}</span>
                  <span>{progressPct}%</span>
                </div>
              </div>
              <p role="status" className="text-sm text-white/80">
                {!remainingKop
                  ? "Сбор закрыт. Все процедуры оплачены."
                  : recentEventText ||
                    "Выберите процедуру на телефоне и оплатите её через ЕРИП."}
              </p>
            </section>
            <section>
              <h2 className="mb-2 text-xl font-semibold">Поступления</h2>
              {!paidFeed.length && <p className="text-muted">Пока нет оплат</p>}
              <AnimatePresence>
                {paidFeed.map((lot) => (
                  <motion.div
                    key={lot.id}
                    initial={{ opacity: 0, y: -8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.18 }}
                    className="flex items-center justify-between gap-2 border-t border-black/10 py-3"
                  >
                    <div className="min-w-0">
                      <p className="text-lg font-medium">
                        {lot.paid_by_name || "Анонимный донор"} · {lot.title}
                      </p>
                      <p className="font-mono text-xs text-muted">
                        {formatTime(lot.paid_at)} · ЕРИП {maskEripTx(lot.erip_tx_id)}
                      </p>
                    </div>
                    <div className="shrink-0 text-xl font-semibold text-emerald-800">
                      +{formatBYN(lot.amount_kop)}
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>
            </section>
            <section>
              <h2 className="mb-2 text-xl font-semibold">
                Процедуры · {paidFeed.length} из {activeCase.lots.length} оплачено
              </h2>
              {activeCase.lots.map((lot) => (
                <div
                  key={lot.id}
                  className="flex items-center justify-between gap-3 border-t border-black/10 py-3"
                >
                  <span className="flex-1 font-medium">{lot.title}</span>
                  <span className={lot.status === "paid" ? "text-emerald-800" : "text-muted"}>
                    {lot.status === "paid"
                      ? "Оплачено"
                      : lot.status === "held"
                        ? "Бронь"
                        : "Свободно"}
                  </span>
                  <span className="min-w-20 text-right font-medium">
                    {formatBYN(lot.amount_kop)}
                  </span>
                </div>
              ))}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
