"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { BookmarkSimple, WarningCircle } from "@phosphor-icons/react";

export const FAVORITES_STORAGE_KEY = "lapaclearing:favorites:v1";
export const FAVORITES_CHANGE_EVENT = "lapaclearing:favorites-change";

export interface ReadFavoritesResult {
  available: boolean;
  ids: string[];
}

const POSITIVE_INT_ID_RE = /^[1-9]\d*$/;

export function normalizeFavoriteId(raw: unknown): string | null {
  if (typeof raw === "number") {
    if (!Number.isSafeInteger(raw) || raw <= 0) return null;
    return String(raw);
  }
  if (typeof raw !== "string" || !POSITIVE_INT_ID_RE.test(raw)) {
    return null;
  }
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num <= 0 || String(num) !== raw) {
    return null;
  }
  return raw;
}

export function extractCaseIdFromPath(pathname: string | null): string | null {
  if (!pathname) return null;
  const match = pathname.match(/^\/case\/([^/]+)\/?$/);
  if (!match) return null;
  try {
    const decoded = decodeURIComponent(match[1]);
    return normalizeFavoriteId(decoded);
  } catch {
    return null;
  }
}

export function normalizeFavoriteIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const item of raw) {
    const id = normalizeFavoriteId(item);
    if (id !== null && !seen.has(id)) {
      seen.add(id);
      unique.push(id);
    }
  }
  return unique;
}

export function readFavoriteIds(): ReadFavoritesResult {
  if (typeof window === "undefined") {
    return { available: true, ids: [] };
  }
  try {
    const storage = window.localStorage;
    const raw = storage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) {
      return { available: true, ids: [] };
    }
    const parsed: unknown = JSON.parse(raw);
    return { available: true, ids: normalizeFavoriteIds(parsed) };
  } catch (err) {
    if (err instanceof SyntaxError) {
      return { available: true, ids: [] };
    }
    return { available: false, ids: [] };
  }
}

export function writeFavoriteIds(ids: string[]): boolean {
  if (typeof window === "undefined") return false;
  try {
    const unique = normalizeFavoriteIds(ids);
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(unique));
    window.dispatchEvent(new Event(FAVORITES_CHANGE_EVENT));
    return true;
  } catch {
    return false;
  }
}

/** A swipe is add-only. Repeating it must not remove a saved pet. */
export function addFavoriteId(rawId: unknown): boolean {
  const id = normalizeFavoriteId(rawId);
  if (id === null) return false;
  const current = readFavoriteIds();
  if (!current.available) return false;
  return current.ids.includes(id) || writeFavoriteIds([id, ...current.ids]);
}

export function FavoriteToggle() {
  const pathname = usePathname();
  const caseId = extractCaseIdFromPath(pathname);

  const [isFavorite, setIsFavorite] = useState(false);
  const [storageUnavailable, setStorageUnavailable] = useState(false);

  const syncFromStorage = useCallback(() => {
    if (!caseId) {
      setIsFavorite(false);
      return;
    }
    const result = readFavoriteIds();
    if (!result.available) {
      setStorageUnavailable(true);
      setIsFavorite(false);
      return;
    }
    setStorageUnavailable(false);
    setIsFavorite(result.ids.includes(caseId));
  }, [caseId]);

  useEffect(() => {
    syncFromStorage();
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === FAVORITES_STORAGE_KEY) {
        syncFromStorage();
      }
    };
    const onLocalChange = () => syncFromStorage();
    window.addEventListener("storage", onStorage);
    window.addEventListener(FAVORITES_CHANGE_EVENT, onLocalChange);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(FAVORITES_CHANGE_EVENT, onLocalChange);
    };
  }, [syncFromStorage]);

  if (!caseId) return null;

  function handleToggle() {
    if (!caseId) return;
    const current = readFavoriteIds();
    if (!current.available) {
      setStorageUnavailable(true);
      return;
    }

    const exists = current.ids.includes(caseId);
    const next = exists
      ? current.ids.filter((id) => id !== caseId)
      : [caseId, ...current.ids];

    const saved = writeFavoriteIds(next);
    if (!saved) {
      setStorageUnavailable(true);
      return;
    }

    setStorageUnavailable(false);
    setIsFavorite(!exists);
  }

  return (
    <div className="border-t border-gray-100 bg-canvas/80">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-6">
        <div className="min-w-0 text-xs font-medium text-muted">
          Карточка питомца{" "}
          <span className="font-mono tabular-nums text-ink">#{caseId}</span>
        </div>

        <button
          type="button"
          onClick={handleToggle}
          aria-pressed={isFavorite}
          aria-label={
            isFavorite
              ? "Убрать карточку из избранного"
              : "Добавить карточку в избранное"
          }
          className={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors sm:text-sm ${
            isFavorite
              ? "border-brand-hover bg-brand text-ink hover:bg-brand-hover"
              : "border-gray-200 bg-white text-ink hover:bg-gray-100"
          }`}
        >
          <BookmarkSimple
            weight={isFavorite ? "fill" : "regular"}
            className="h-4 w-4 shrink-0"
          />
          <span>{isFavorite ? "В избранном" : "В избранное"}</span>
        </button>

        {storageUnavailable ? (
          <p
            role="status"
            aria-live="polite"
            className="flex w-full items-start gap-2 rounded-lg border border-amber-200 bg-held-tint px-3 py-2 text-xs font-medium text-amber-900"
          >
            <WarningCircle
              weight="fill"
              className="mt-0.5 h-4 w-4 shrink-0 text-held"
            />
            <span>
              Хранилище браузера недоступно — избранное не сохраняется. Вы
              можете продолжать пользоваться каталогом и навигацией.
            </span>
          </p>
        ) : null}
      </div>
    </div>
  );
}
