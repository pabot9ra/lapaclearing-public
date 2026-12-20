"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  ArrowClockwise,
  BookmarkSimple,
  CheckCircle,
  Hospital,
  Trash,
  WarningCircle,
} from "@phosphor-icons/react";
import { formatBYN, type CaseItem } from "@/lib/types";
import {
  FAVORITES_CHANGE_EVENT,
  FAVORITES_STORAGE_KEY,
  readFavoriteIds,
  writeFavoriteIds,
} from "@/components/FavoriteToggle";
import {
  getCaseStatusMeta,
  getProgressPercent,
  getSpeciesLabel,
  resolvePetPhotoUrl,
} from "@/components/case/helpers";

export default function FavoritesPage() {
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);
  const [cases, setCases] = useState<CaseItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const [imgFailed, setImgFailed] = useState<Record<number, boolean>>({});

  const syncFavorites = useCallback(() => {
    const result = readFavoriteIds();
    if (!result.available) {
      setStorageUnavailable(true);
      setFavoriteIds([]);
      return;
    }
    setStorageUnavailable(false);
    setFavoriteIds(result.ids);
  }, []);

  const loadCases = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/cases", { cache: "no-store" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(
          typeof body?.error === "string"
            ? body.error
            : `Не удалось загрузить каталог (${res.status})`
        );
      }
      const data = await res.json();
      const loadedCases: CaseItem[] = Array.isArray(data?.cases)
        ? data.cases
        : Array.isArray(data)
          ? data
          : [];
      setCases(loadedCases);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Не удалось загрузить список питомцев. Проверьте соединение."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    syncFavorites();
    void loadCases();

    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === FAVORITES_STORAGE_KEY) {
        syncFavorites();
      }
    };
    const onLocalChange = () => syncFavorites();

    window.addEventListener("storage", onStorage);
    window.addEventListener(FAVORITES_CHANGE_EVENT, onLocalChange);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(FAVORITES_CHANGE_EVENT, onLocalChange);
    };
  }, [syncFavorites, loadCases]);

  const matchedCases = useMemo(() => {
    const byId = new Map<string, CaseItem>();
    for (const item of cases) {
      byId.set(String(item.id), item);
    }
    const ordered: CaseItem[] = [];
    for (const id of favoriteIds) {
      const found = byId.get(id);
      if (found) {
        ordered.push(found);
      }
    }
    return ordered;
  }, [cases, favoriteIds]);

  const missingCount = useMemo(
    () => (loading || error ? 0 : Math.max(0, favoriteIds.length - matchedCases.length)),
    [loading, error, favoriteIds.length, matchedCases.length]
  );

  function handleRemove(id: number) {
    const targetId = String(id);
    const current = readFavoriteIds();
    if (!current.available) {
      setStorageUnavailable(true);
      return;
    }

    const next = current.ids.filter((savedId) => savedId !== targetId);
    const saved = writeFavoriteIds(next);
    if (!saved) {
      setStorageUnavailable(true);
      return;
    }

    setStorageUnavailable(false);
    setFavoriteIds(next);
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
              Избранное
            </h1>
            {!loading && !storageUnavailable ? (
              <span className="inline-flex items-center rounded-full border border-gray-200 bg-white px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-ink">
                {matchedCases.length}
              </span>
            ) : null}
          </div>
        </div>

        <Link
          href="/"
          className="inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-gray-100 sm:w-auto"
        >
          <ArrowLeft weight="bold" className="h-4 w-4 shrink-0" />
          <span>Вернуться в каталог</span>
        </Link>
      </div>

      {/* Unavailable localStorage notice */}
      {storageUnavailable ? (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-held-tint p-4 text-sm text-amber-900"
        >
          <WarningCircle
            weight="fill"
            className="mt-0.5 h-5 w-5 shrink-0 text-held"
          />
          <div className="min-w-0 space-y-1">
            <p className="font-semibold">Хранилище браузера недоступно</p>
            <p className="text-amber-800">
              Браузер запретил доступ к localStorage (например, в режиме инкогнито
              или из-за настроек приватности). Вы можете продолжать просматривать
              каталог и открывать карточки питомцев.
            </p>
          </div>
        </div>
      ) : null}

      {/* API Error state */}
      {error ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-2xl border border-red-200 bg-danger-tint p-5 text-sm text-red-800 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <WarningCircle
              weight="fill"
              className="mt-0.5 h-5 w-5 shrink-0 text-danger"
            />
            <span className="break-words">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadCases()}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-700 transition-colors hover:bg-red-50"
          >
            <ArrowClockwise className="h-4 w-4 shrink-0" />
            <span>Повторить</span>
          </button>
        </div>
      ) : null}

      {/* Loading skeleton */}
      {loading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Загрузка избранного">
          {[0, 1].map((idx) => (
            <div
              key={idx}
              className="flex flex-col gap-4 rounded-2xl border border-gray-200 bg-white p-4 sm:flex-row sm:items-center"
            >
              <div className="h-40 w-full animate-pulse rounded-xl bg-gray-100 sm:h-24 sm:w-28 sm:shrink-0" />
              <div className="min-w-0 flex-1 space-y-2.5">
                <div className="h-5 w-40 animate-pulse rounded bg-gray-100" />
                <div className="h-4 w-56 max-w-full animate-pulse rounded bg-gray-100" />
                <div className="h-2 w-full animate-pulse rounded-full bg-gray-100" />
              </div>
              <div className="h-11 w-full animate-pulse rounded-xl bg-gray-100 sm:w-28" />
            </div>
          ))}
        </div>
      ) : null}

      {/* Empty state */}
      {!loading && !error && matchedCases.length === 0 ? (
        <section className="rounded-2xl border border-gray-200 bg-white px-5 py-10 text-center sm:px-8">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-canvas text-muted">
            <BookmarkSimple weight="duotone" className="h-6 w-6" />
          </div>
          <h2 className="text-lg font-bold text-ink">
            В избранном пока пусто
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted">
            {storageUnavailable
              ? "В этом браузере отключено локальное хранилище, поэтому список не сохраняется. Перейдите в каталог, чтобы помочь питомцам напрямую."
              : missingCount > 0
                ? "Ранее сохранённые карточки больше недоступны в каталоге. Выберите актуального питомца из списка."
                : "Откройте карточку питомца в каталоге и нажмите кнопку «В избранное», чтобы быстро вернуться к ней позже."}
          </p>
          <div className="mt-6 flex justify-center">
            <Link
              href="/"
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-brand-hover sm:w-auto"
            >
              <span>Перейти в каталог</span>
              <ArrowRight weight="bold" className="h-4 w-4 shrink-0" />
            </Link>
          </div>
        </section>
      ) : null}

      {/* Favorites list */}
      {!loading && !error && matchedCases.length > 0 ? (
        <div className="space-y-3">
          {missingCount > 0 ? (
            <p className="rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-xs font-medium text-muted">
              Скрыто недоступных записей:{" "}
              <span className="font-mono tabular-nums text-ink">{missingCount}</span>
              . Показаны только актуальные карточки из каталога.
            </p>
          ) : null}

          <ul className="space-y-3">
            {matchedCases.map((item) => {
              const statusMeta = getCaseStatusMeta(item.status);
              const progress = getProgressPercent(item.paid_kop, item.total_kop);
              const remainingKop = Math.max(0, item.total_kop - item.paid_kop);
              const photoSrc = resolvePetPhotoUrl(
                item.pet_photo_url,
                item.species,
                item.id,
                !!imgFailed[item.id]
              );

              return (
                <li
                  key={item.id}
                  className="rounded-2xl border border-gray-200 bg-white p-4 transition-colors hover:border-gray-300"
                >
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                    <Link
                      href={`/case/${item.id}`}
                      className="group flex min-w-0 flex-1 flex-col gap-4 sm:flex-row sm:items-center"
                    >
                      <div className="relative h-44 w-full shrink-0 overflow-hidden rounded-xl bg-canvas sm:h-24 sm:w-28">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={photoSrc}
                          alt={item.pet_name}
                          onError={() =>
                            setImgFailed((prev) =>
                              prev[item.id] ? prev : { ...prev, [item.id]: true }
                            )
                          }
                          className="h-full w-full object-cover object-[50%_22%] transition-transform duration-200 group-hover:scale-[1.03]"
                        />
                      </div>

                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="truncate text-lg font-bold text-ink group-hover:underline">
                            {item.pet_name}
                          </h2>
                          <span className="shrink-0 text-xs font-medium text-muted">
                            {getSpeciesLabel(item.species)} · {item.pet_age}
                          </span>
                          <span
                            className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusMeta.className}`}
                          >
                            {statusMeta.label}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                          <Hospital className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{item.clinic_name}</span>
                          {item.clinic_verified ? (
                            <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                              <CheckCircle weight="fill" className="h-3.5 w-3.5" />
                              Проверено
                            </span>
                          ) : null}
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-baseline justify-between gap-2 text-xs">
                            <span className="font-mono font-semibold tabular-nums text-ink">
                              {formatBYN(item.paid_kop)}{" "}
                              <span className="font-normal text-muted">
                                из {formatBYN(item.total_kop)}
                              </span>
                            </span>
                            <span className="shrink-0 font-mono tabular-nums text-muted">
                              {remainingKop > 0
                                ? `осталось ${formatBYN(remainingKop)}`
                                : "закрыт"}
                            </span>
                          </div>
                          <div className="h-2 w-full overflow-hidden rounded-full bg-gray-100">
                            <div
                              className={`h-full rounded-full transition-all duration-200 ${
                                item.status === "closed" ? "bg-paid" : "bg-brand"
                              }`}
                              style={{ width: `${progress}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    </Link>

                    <div className="flex shrink-0 items-center gap-2 sm:flex-col sm:items-stretch">
                      <Link
                        href={`/case/${item.id}`}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand px-3.5 py-2 text-xs font-semibold text-ink transition-colors hover:bg-brand-hover sm:flex-none sm:text-sm"
                      >
                        <span>Открыть</span>
                        <ArrowRight weight="bold" className="h-3.5 w-3.5 shrink-0" />
                      </Link>
                      <button
                        type="button"
                        onClick={() => handleRemove(item.id)}
                        aria-label={`Удалить ${item.pet_name} из избранного`}
                        className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-muted transition-colors hover:border-red-200 hover:bg-danger-tint hover:text-red-700"
                      >
                        <Trash className="h-4 w-4 shrink-0" />
                        <span>Удалить</span>
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
