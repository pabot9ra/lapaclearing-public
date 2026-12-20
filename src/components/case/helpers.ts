import type { CaseStatus, Species } from "@/lib/types";

const LOCAL_PET_PHOTO_MAP = new Map<string, string>([
  ["/fixtures/pet-cat-1.svg", "/pets/cat-1.jpg"],
  ["/fixtures/pet-cat-2.svg", "/pets/cat-2.jpg"],
  ["/fixtures/pet-dog-1.svg", "/pets/dog-1.jpg"],
  ["/fixtures/pet-dog-2.svg", "/pets/dog-2.jpg"],
]);

export function getPetFallbackPhoto(species: Species, id: number): string {
  const variant = id % 2 === 0 ? 2 : 1;
  return `/fixtures/pet-${species === "dog" ? "dog" : "cat"}-${variant}.svg`;
}

export function resolvePetPhotoUrl(
  photoUrl: string | null | undefined,
  species: Species,
  id: number,
  failed = false
): string {
  if (failed) {
    return getPetFallbackPhoto(species, id);
  }
  const normalized = photoUrl?.trim();
  if (!normalized) {
    return getPetFallbackPhoto(species, id);
  }
  return LOCAL_PET_PHOTO_MAP.get(normalized) ?? normalized;
}

export function getSpeciesLabel(species: Species): string {
  return species === "dog" ? "Собака" : "Кот";
}

export function getCaseStatusMeta(status: CaseStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case "active":
      return {
        label: "Активный сбор",
        className: "bg-brand/25 text-ink border-brand",
      };
    case "closed":
      return {
        label: "Сбор закрыт",
        className: "bg-paid-tint text-emerald-800 border-emerald-200",
      };
    case "pending_clinic":
      return {
        label: "На проверке клиники",
        className: "bg-held-tint text-amber-800 border-amber-200",
      };
    case "rejected":
      return {
        label: "Отклонён",
        className: "bg-danger-tint text-red-700 border-red-200",
      };
  }
}

export function getProgressPercent(paidKop: number, totalKop: number): number {
  if (!totalKop || totalKop <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((paidKop / totalKop) * 100)));
}

export function formatTimeLeft(heldUntilIso: string | null, nowMs: number): string | null {
  if (!heldUntilIso) return null;
  const target = Date.parse(heldUntilIso);
  if (!Number.isFinite(target)) return null;
  const diffSec = Math.max(0, Math.floor((target - nowMs) / 1000));
  if (diffSec <= 0) return "00:00";
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatLedgerTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("ru-BY", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}
