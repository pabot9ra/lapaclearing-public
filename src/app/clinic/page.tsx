"use client";

import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  type FormEvent,
} from "react";
import Link from "next/link";
import {
  LockKey,
  CheckCircle,
  XCircle,
  Clock,
  ArrowClockwise,
  SignOut,
  ArrowUpRight,
  SpinnerGap,
} from "@phosphor-icons/react";
import { formatBYN, type CaseItem, type CaseStatus } from "@/lib/types";
import { verifyClinicPin } from "./actions";

const SESSION_PIN_KEY = "lapaclearing_clinic_pin";

function readSavedPin(): string {
  try {
    const raw = sessionStorage.getItem(SESSION_PIN_KEY);
    if (raw === null) return "";
    const trimmed = raw.trim();
    if (!trimmed) {
      sessionStorage.removeItem(SESSION_PIN_KEY);
      return "";
    }
    return trimmed;
  } catch {
    return "";
  }
}

function savePin(value: string): void {
  try {
    sessionStorage.setItem(SESSION_PIN_KEY, value);
  } catch {
    // ignore storage errors
  }
}

function clearSavedPin(): void {
  try {
    sessionStorage.removeItem(SESSION_PIN_KEY);
  } catch {
    // ignore storage errors
  }
}

type RegistryFilter = "all" | "active" | "closed" | "rejected";

function getStatusBadge(status: CaseStatus) {
  switch (status) {
    case "active":
      return {
        label: "Активен",
        cls: "bg-paid-tint text-paid border-paid/30",
      };
    case "closed":
      return {
        label: "Закрыт",
        cls: "bg-gray-100 text-ink border-gray-200",
      };
    case "pending_clinic":
      return {
        label: "На проверке",
        cls: "bg-held-tint text-held border-held/30",
      };
    case "rejected":
      return {
        label: "Отклонён",
        cls: "bg-danger-tint text-danger border-danger/30",
      };
  }
}

export default function ClinicPage() {
  const [pin, setPin] = useState("");
  const [pinInput, setPinInput] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [focusRequestCount, setFocusRequestCount] = useState(0);

  const pinInputRef = useRef<HTMLInputElement>(null);

  const [cases, setCases] = useState<CaseItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyCaseId, setBusyCaseId] = useState<number | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    type: "success" | "error";
    text: string;
    caseId?: number;
  } | null>(null);
  const [registryFilter, setRegistryFilter] = useState<RegistryFilter>("all");

  const handleAccessDenied = useCallback((message: string) => {
    clearSavedPin();
    setUnlocked(false);
    setPin("");
    setPinInput("");
    setCases([]);
    setLoadError(null);
    setActionFeedback(null);
    setPinError(message);
    setFocusRequestCount((n) => n + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function restoreAndVerifySession() {
      const saved = readSavedPin();
      if (!saved) {
        if (!cancelled) {
          setCheckingSession(false);
        }
        return;
      }

      try {
        const result = await verifyClinicPin(saved);
        if (cancelled) return;

        if (result.ok) {
          setPin(saved);
          setPinError(null);
          setUnlocked(true);
        } else {
          handleAccessDenied(result.error);
        }
      } catch {
        if (cancelled) return;
        handleAccessDenied(
          "Не удалось проверить доступ. Введите PIN-код сотрудника клиники снова."
        );
      } finally {
        if (!cancelled) {
          setCheckingSession(false);
        }
      }
    }

    void restoreAndVerifySession();

    return () => {
      cancelled = true;
    };
  }, [handleAccessDenied]);

  useEffect(() => {
    if (!unlocked && !checkingSession && !verifying && focusRequestCount > 0) {
      pinInputRef.current?.focus();
    }
  }, [unlocked, checkingSession, verifying, focusRequestCount]);

  const loadCases = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/cases?status=all", { cache: "no-store" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(
          typeof body?.error === "string"
            ? body.error
            : `Не удалось загрузить заявки (HTTP ${res.status})`
        );
      }
      const data = await res.json();
      const list: CaseItem[] = Array.isArray(data?.cases)
        ? data.cases
        : Array.isArray(data)
          ? data
          : [];
      setCases(list);
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : "Ошибка при загрузке заявок клиники."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (unlocked) {
      void loadCases();
    }
  }, [unlocked, loadCases]);

  const handlePinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (checkingSession || verifying) return;

    const cleaned = pinInput.trim();
    setVerifying(true);
    setPinError(null);

    try {
      const result = await verifyClinicPin(cleaned);
      if (!result.ok) {
        handleAccessDenied(result.error);
        return;
      }

      savePin(cleaned);
      setPin(cleaned);
      setPinInput("");
      setPinError(null);
      setUnlocked(true);
    } catch {
      handleAccessDenied(
        "Не удалось проверить PIN-код клиники. Попробуйте снова."
      );
    } finally {
      setVerifying(false);
    }
  };

  const handleLogout = () => {
    clearSavedPin();
    setUnlocked(false);
    setPin("");
    setPinInput("");
    setPinError(null);
    setCases([]);
    setLoadError(null);
    setActionFeedback(null);
    setBusyCaseId(null);
    setFocusRequestCount((n) => n + 1);
  };

  const handleDecision = async (caseItem: CaseItem, action: "approve" | "reject") => {
    setBusyCaseId(caseItem.id);
    setActionFeedback(null);
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (/^[\x20-\x7E]+$/.test(pin)) {
        headers["x-demo-pin"] = pin;
      }

      const res = await fetch(`/api/cases/${caseItem.id}/approve`, {
        method: "POST",
        headers,
        body: JSON.stringify({ action, pin }),
      });
      const data = await res.json().catch(() => null);

      if (res.status === 401 || res.status === 403) {
        handleAccessDenied(
          typeof data?.error === "string"
            ? data.error
            : "Доступ отклонён. Введите действующий PIN-код клиники."
        );
        return;
      }

      if (!res.ok) {
        throw new Error(
          typeof data?.error === "string"
            ? data.error
            : `Не удалось обновить статус (HTTP ${res.status})`
        );
      }

      setActionFeedback({
        type: "success",
        text:
          action === "approve"
            ? `Долг по питомцу «${caseItem.pet_name}» подтверждён. Кейс открыт для оплаты в каталоге.`
            : `Заявка по питомцу «${caseItem.pet_name}» отклонена.`,
        caseId: action === "approve" ? caseItem.id : undefined,
      });

      await loadCases();
    } catch (err) {
      setActionFeedback({
        type: "error",
        text:
          err instanceof Error ? err.message : "Ошибка при обработке заявки.",
      });
    } finally {
      setBusyCaseId(null);
    }
  };

  const pendingCases = useMemo(
    () => cases.filter((c) => c.status === "pending_clinic"),
    [cases]
  );

  const nonPendingCases = useMemo(() => {
    const base = cases.filter((c) => c.status !== "pending_clinic");
    if (registryFilter === "all") return base;
    return base.filter((c) => c.status === registryFilter);
  }, [cases, registryFilter]);

  if (!unlocked) {
    return (
      <div className="mx-auto max-w-md py-6 sm:py-12">
        <section className="space-y-5 surface p-6">
          <h1 className="text-3xl font-semibold">Кабинет ветклиники</h1>

          <form onSubmit={handlePinSubmit} noValidate className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="clinic_pin" className="block text-xs font-semibold text-ink">
                PIN-код доступа
              </label>
              <div className="relative">
                <LockKey className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                <input
                  ref={pinInputRef}
                  id="clinic_pin"
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="Введите PIN-код"
                  disabled={checkingSession || verifying}
                  aria-invalid={pinError ? true : undefined}
                  aria-describedby={pinError ? "clinic_pin_error" : undefined}
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  className="w-full min-h-[46px] rounded-xl border border-gray-200 bg-white py-2.5 pl-10 pr-4 font-mono text-base tracking-widest text-ink placeholder:font-sans placeholder:tracking-normal placeholder:text-muted/60 focus:border-ink focus:outline-none disabled:bg-canvas disabled:opacity-60"
                />
              </div>
            </div>

            {pinError && (
              <div
                id="clinic_pin_error"
                role="alert"
                className="rounded-xl border border-danger/40 bg-danger-tint px-3.5 py-2.5 text-xs font-semibold text-danger"
              >
                {pinError}
              </div>
            )}

            <button
              type="submit"
              disabled={checkingSession || verifying}
              className="inline-flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-brand-hover disabled:opacity-60"
            >
              {(checkingSession || verifying) && (
                <SpinnerGap className="h-4 w-4 animate-spin" />
              )}
              <span>
                {checkingSession || verifying
                  ? "Проверка доступа..."
                  : "Войти в кабинет клиники"}
              </span>
            </button>
          </form>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="page-title">
          Кабинет ветклиники
        </h1>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadCases}
            disabled={loading}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm font-semibold text-ink transition-colors hover:bg-gray-50 disabled:opacity-50"
          >
            <ArrowClockwise className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            <span>Обновить</span>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm font-semibold text-muted transition-colors hover:bg-gray-50 hover:text-ink"
          >
            <SignOut className="h-4 w-4" />
            <span>Выйти</span>
          </button>
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="rounded-2xl border border-danger/40 bg-danger-tint p-4 text-sm font-medium text-danger"
        >
          {loadError}
        </div>
      )}

      {actionFeedback && (
        <div
          role={actionFeedback.type === "error" ? "alert" : "status"}
          className={`flex flex-col gap-2 rounded-2xl border p-4 sm:flex-row sm:items-center sm:justify-between ${
            actionFeedback.type === "success"
              ? "border-paid/40 bg-paid-tint text-ink"
              : "border-danger/40 bg-danger-tint text-danger"
          }`}
        >
          <div className="text-sm font-semibold">{actionFeedback.text}</div>
          {actionFeedback.caseId && (
            <Link
              href={`/case/${actionFeedback.caseId}`}
              className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-ink underline underline-offset-4"
            >
              <span>Открыть карточку</span>
              <ArrowUpRight className="h-4 w-4" />
            </Link>
          )}
        </div>
      )}

      {/* Pending Clinic Approvals */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock weight="fill" className="h-5 w-5 text-held" />
            <h2 className="text-lg font-semibold text-ink">
              На проверке
            </h2>
            <span className="rounded-full bg-held-tint px-2.5 py-0.5 font-mono text-xs font-semibold text-held tabular-nums">
              {pendingCases.length}
            </span>
          </div>
          <Link
            href="/upload"
            className="action shrink-0 whitespace-nowrap"
          >
            + Новая заявка
          </Link>
        </div>

        {pendingCases.length === 0 ? (
          <p className="border-y border-black/10 py-6 text-sm text-muted">
            Сейчас нет заявок на проверку. Новые счета появятся здесь, когда волонтёр
            отправит их на проверку.
          </p>
        ) : (
          <div className="space-y-3">
            {pendingCases.map((c) => {
              const isBusy = busyCaseId === c.id;
              return (
                <article
                  key={c.id}
                  className="space-y-4 surface p-5"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex items-start gap-3">
                      <img
                        src={c.pet_photo_url || "/fixtures/pet-cat-1.svg"}
                        alt={c.pet_name}
                        className="h-14 w-14 shrink-0 rounded-xl border border-gray-200 bg-canvas object-cover"
                      />
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-semibold text-ink">
                            {c.pet_name}
                          </h3>
                          <span className="rounded-md bg-canvas px-2 py-0.5 text-xs font-medium text-muted">
                            {c.species === "cat" ? "Кот" : "Собака"} · {c.pet_age}
                          </span>
                        </div>
                        <div className="font-mono text-xs text-muted tabular-nums">
                          {c.clinic_name} (УНП {c.clinic_unp}) · Карта {c.patient_card_no}
                        </div>
                        <p className="text-sm text-ink/85">{c.story}</p>
                      </div>
                    </div>

                    <div className="shrink-0 rounded-xl bg-held-tint px-3.5 py-2 text-left sm:text-right">
                      <div className="text-[11px] font-semibold text-held">
                        Сумма счёта
                      </div>
                      <div className="font-mono text-lg font-semibold text-ink tabular-nums">
                        {formatBYN(c.total_kop)}
                      </div>
                    </div>
                  </div>

                  {/* Lots preview */}
                  <div className="rounded-xl bg-canvas p-3">
                    <div className="mb-2 text-xs font-semibold text-muted">
                      Позиции счёта ({c.lots.length}):
                    </div>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {c.lots.map((lot) => (
                        <div
                          key={lot.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 truncate">
                            <span className="font-semibold text-ink">{lot.title}</span>
                            <span className="ml-1.5 text-muted">· {lot.category}</span>
                          </div>
                          <span className="shrink-0 font-mono font-semibold text-ink tabular-nums">
                            {formatBYN(lot.amount_kop)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* 1-click Approve / Reject Actions */}
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDecision(c, "reject")}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-danger/40 bg-danger-tint px-4 py-2.5 text-sm font-semibold text-danger transition-colors hover:bg-red-100 disabled:opacity-50"
                    >
                      <XCircle weight="bold" className="h-4 w-4" />
                      <span>Отклонить</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDecision(c, "approve")}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-brand-hover disabled:opacity-50"
                    >
                      {isBusy ? (
                        <SpinnerGap className="h-4 w-4 animate-spin" />
                      ) : (
                        <CheckCircle weight="fill" className="h-4 w-4" />
                      )}
                      <span>Подтвердить долг ✓</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Active & Closed Clinic Cases Registry */}
      <section className="surface">
        <div className="flex flex-col gap-3 border-b border-gray-200 p-5 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-base font-semibold text-ink">
            Реестр счетов
          </h2>

          <div className="grid grid-cols-2 gap-1 sm:flex sm:flex-wrap">
            {(
              [
                { id: "all", label: "Все" },
                { id: "active", label: "Активные" },
                { id: "closed", label: "Закрытые" },
                { id: "rejected", label: "Отклонённые" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRegistryFilter(tab.id)}
                aria-pressed={registryFilter === tab.id}
                className={`min-h-[36px] rounded-lg px-3 text-xs font-medium transition-colors ${
                  registryFilter === tab.id
                    ? "bg-ink text-white"
                    : "bg-canvas text-muted hover:text-ink"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {nonPendingCases.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted">
            Кейсов с выбранным статусом нет.
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-canvas text-xs font-semibold text-muted">
                    <th className="px-4 py-3">Питомец</th>
                    <th className="px-4 py-3">Клиника / Карта</th>
                    <th className="px-4 py-3">Статус</th>
                    <th className="px-4 py-3 text-right">Оплачено / Итого</th>
                    <th className="px-4 py-3 text-right">Лоты</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {nonPendingCases.map((c) => {
                    const badge = getStatusBadge(c.status);
                    const paidLots = c.lots.filter((l) => l.status === "paid").length;
                    return (
                      <tr key={c.id} className="hover:bg-canvas/60">
                        <td className="px-4 py-3">
                          <Link
                            href={`/case/${c.id}`}
                            className="inline-flex items-center gap-1 font-semibold text-ink underline decoration-gray-300 underline-offset-4 hover:decoration-ink"
                          >
                            <span>{c.pet_name}</span>
                            <ArrowUpRight className="h-3.5 w-3.5 text-muted" />
                          </Link>
                          <div className="text-xs text-muted">{c.pet_age}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-ink">{c.clinic_name}</div>
                          <div className="font-mono text-[11px] text-muted tabular-nums">
                            УНП {c.clinic_unp} · {c.patient_card_no}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-mono tabular-nums">
                          <span className="font-semibold text-paid">
                            {formatBYN(c.paid_kop)}
                          </span>{" "}
                          <span className="text-muted">/ {formatBYN(c.total_kop)}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs text-muted tabular-nums">
                          {paidLots} / {c.lots.length}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="divide-y divide-gray-100 md:hidden">
              {nonPendingCases.map((c) => {
                const badge = getStatusBadge(c.status);
                const paidLots = c.lots.filter((l) => l.status === "paid").length;
                return (
                  <div key={c.id} className="space-y-2 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <Link
                        href={`/case/${c.id}`}
                        className="inline-flex items-center gap-1 text-sm font-semibold text-ink underline decoration-gray-300 underline-offset-4"
                      >
                        <span>{c.pet_name}</span>
                        <ArrowUpRight className="h-3.5 w-3.5 text-muted" />
                      </Link>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                    </div>
                    <div className="font-mono text-xs text-muted tabular-nums">
                      {c.clinic_name} · Карта {c.patient_card_no}
                    </div>
                    <div className="flex items-center justify-between font-mono text-xs tabular-nums">
                      <span>
                        <strong className="text-paid">{formatBYN(c.paid_kop)}</strong> /{" "}
                        {formatBYN(c.total_kop)}
                      </span>
                      <span className="text-muted">
                        Лоты: {paidLots}/{c.lots.length}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
