import type { CaseItem, LotItem } from "@/lib/types";

export type SavedHold = {
  epoch: number;
  caseId: number;
  caseCreatedAt: string;
  lotId: number;
  holdToken: string;
  heldUntil: string;
  idempotencyKey: string;
};

const prefix = "lapa.hold.v1:";
const fallback = new Map<string, SavedHold>();
type CaseScope = Pick<SavedHold, "epoch" | "caseId" | "caseCreatedAt">;

export function holdCaseScope(item: CaseItem): CaseScope {
  return { epoch: item.demo_epoch, caseId: item.id, caseCreatedAt: item.created_at };
}

function key(scope: CaseScope, lotId: number) {
  return `${prefix}${scope.epoch}:${scope.caseId}:${scope.caseCreatedAt}:${lotId}`;
}

export function matchesHoldCase(hold: SavedHold, item: CaseItem) {
  return hold.epoch === item.demo_epoch && hold.caseId === item.id && hold.caseCreatedAt === item.created_at;
}

function read(storageKey: string): SavedHold | undefined {
  const cached = fallback.get(storageKey);
  if (cached) return cached;
  try {
    const value = sessionStorage.getItem(storageKey);
    if (value !== null) {
      const hold: SavedHold = JSON.parse(value);
      if (
        hold && Number.isSafeInteger(hold.epoch) && Number.isSafeInteger(hold.caseId) &&
        Number.isSafeInteger(hold.lotId) && typeof hold.caseCreatedAt === "string" &&
        typeof hold.holdToken === "string" && hold.holdToken.length >= 4 &&
        typeof hold.idempotencyKey === "string" && hold.idempotencyKey.length >= 4 &&
        typeof hold.heldUntil === "string" && Number.isFinite(Date.parse(hold.heldUntil)) &&
        storageKey === key(hold, hold.lotId)
      ) return hold;
    }
  } catch { /* Storage may be disabled; fall back for this tab during this visit. */ }
  return undefined;
}

export function saveHold(hold: SavedHold) {
  const storageKey = key(hold, hold.lotId);
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(hold));
    fallback.delete(storageKey);
  } catch {
    fallback.set(storageKey, hold);
  }
}

export function forgetHold(hold: SavedHold) {
  const storageKey = key(hold, hold.lotId);
  if (read(storageKey)?.holdToken !== hold.holdToken) return;
  fallback.delete(storageKey);
  try { sessionStorage.removeItem(storageKey); } catch { /* In-memory copy already cleared. */ }
}

export function getOwnHold(item: CaseItem, lot: LotItem, nowMs: number) {
  if (item.status !== "active" || lot.status === "paid") return;
  const hold = read(key(holdCaseScope(item), lot.id));
  if (!hold || Date.parse(hold.heldUntil) <= nowMs) return;
  // A case refresh can still show "open" just after our successful hold POST.
  // A hold with a different server timestamp is not ours.
  if (lot.status === "held" && lot.held_until !== hold.heldUntil) return;
  return hold;
}

function storedHoldKeys() {
  const keys = new Set(fallback.keys());
  try {
    for (let i = 0; i < sessionStorage.length; i++) {
      const storageKey = sessionStorage.key(i);
      if (storageKey?.startsWith(prefix)) keys.add(storageKey);
    }
  } catch { /* In-memory copy is still checked. */ }
  return keys;
}

export function forgetCaseHolds(caseId: number) {
  for (const storageKey of storedHoldKeys()) {
    const hold = read(storageKey);
    if (hold?.caseId === caseId) forgetHold(hold);
  }
}

export function pruneHolds(item: CaseItem, nowMs: number) {
  const currentLots = new Map(item.lots.map(lot => [lot.id, lot]));
  for (const storageKey of storedHoldKeys()) {
    const hold = read(storageKey);
    if (!hold) {
      try { sessionStorage.removeItem(storageKey); } catch { /* Invalid storage entry. */ }
      continue;
    }
    const lot = currentLots.get(hold.lotId);
    if (
      Date.parse(hold.heldUntil) <= nowMs ||
      hold.epoch < item.demo_epoch ||
      (hold.caseId === item.id && !matchesHoldCase(hold, item)) ||
      (matchesHoldCase(hold, item) && (!lot || lot.status === "paid" || item.status !== "active"))
    ) forgetHold(hold);
  }
}
