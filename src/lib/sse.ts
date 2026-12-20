import type { CaseItem } from "@/lib/types";

export type CaseSseEventType =
  | "snapshot"
  | "lot_held"
  | "lot_paid"
  | "case_closed"
  | "case_updated";

export interface CaseSseEvent {
  type: CaseSseEventType;
  case_id: number;
  version: number;
  lot_id?: number;
  paid_by_name?: string | null;
  amount_kop?: number;
  case_data?: CaseItem;
  timestamp: string;
}

type CaseEventCallback = (event: CaseSseEvent) => void;

interface SseGlobal {
  __lapaSseSubscribers?: Map<number, Set<CaseEventCallback>>;
}

const globalForSse = globalThis as unknown as SseGlobal;

function getRegistry(): Map<number, Set<CaseEventCallback>> {
  if (!globalForSse.__lapaSseSubscribers) {
    globalForSse.__lapaSseSubscribers = new Map<number, Set<CaseEventCallback>>();
  }
  return globalForSse.__lapaSseSubscribers;
}

export function subscribeCase(caseId: number, cb: CaseEventCallback): () => void {
  const registry = getRegistry();
  let set = registry.get(caseId);
  if (!set) {
    set = new Set<CaseEventCallback>();
    registry.set(caseId, set);
  }
  set.add(cb);

  return () => {
    const current = registry.get(caseId);
    if (!current) return;
    current.delete(cb);
    if (current.size === 0) {
      registry.delete(caseId);
    }
  };
}

export function publishCaseEvent(caseId: number, event: CaseSseEvent): void {
  const registry = getRegistry();
  const set = registry.get(caseId);
  if (!set || set.size === 0) return;

  for (const cb of Array.from(set)) {
    try {
      cb(event);
    } catch {
      // Ignore closed or broken subscriber streams
    }
  }
}
