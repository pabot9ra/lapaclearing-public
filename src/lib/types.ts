export type Species = "cat" | "dog";
export type CaseStatus = "pending_clinic" | "active" | "closed" | "rejected";
export type LotStatus = "open" | "held" | "paid";
export type LotCategory =
  | "Диагностика"
  | "Операция"
  | "Стационар"
  | "Препараты"
  | "Корм и уход";

export interface Clinic {
  id: number;
  name: string;
  unp: string;
  erip_path: string;
  epos_prefix: string;
  verified: boolean;
}

export interface LotItem {
  id: number;
  case_id: number;
  title: string;
  category: LotCategory | string;
  amount_kop: number;
  status: LotStatus;
  held_until: string | null;
  paid_by_name: string | null;
  erip_tx_id: string | null;
  paid_at: string | null;
}

export interface AdoptionRequest {
  id: number;
  case_id: number;
  applicant_name: string;
  contact: string;
  message: string;
  created_at: string;
}

export interface CaseItem {
  id: number;
  analysis_id: string | null;
  pet_name: string;
  pet_age: string;
  species: Species;
  pet_photo_url: string;
  story: string;
  clinic_id: number;
  clinic_name: string;
  clinic_unp: string;
  clinic_erip_path: string;
  clinic_epos_prefix: string;
  clinic_verified: boolean;
  patient_card_no: string;
  total_kop: number;
  paid_kop: number;
  status: CaseStatus;
  version: number;
  demo_epoch: number;
  created_at: string;
  adoption_count: number;
  lots: LotItem[];
}

export interface GlobalStats {
  total_collected_kop: number;
  total_target_kop: number;
  active_cases_count: number;
  closed_cases_count: number;
  paid_lots_count: number;
  blocked_fakes_count: number;
}

export interface AnalysisLotDraft {
  title: string;
  category: LotCategory | string;
  amount_kop: number;
}

export interface AnalysisResult {
  analysis_id: string;
  invoice_sha256: string;
  clinic_unp: string;
  clinic_name: string | null;
  patient_card_no: string;
  total_kop: number;
  lots: AnalysisLotDraft[];
  fraud_flags: string[];
  blocked: boolean;
  source: "vision_ai" | "offline_fixture";
}

export interface ReportCategoryRow {
  category: string;
  amount_kop: number;
  lots_count: number;
}

export interface ReportClinicRow {
  clinic_id: number;
  clinic_name: string;
  clinic_unp: string;
  amount_kop: number;
  lots_count: number;
}

export interface ReportLedgerRow {
  lot_id: number;
  case_id: number;
  pet_name: string;
  clinic_name: string;
  clinic_unp: string;
  title: string;
  category: string;
  amount_kop: number;
  paid_by_name: string;
  erip_tx_id_masked: string;
  paid_at: string;
}

export interface ReportSummary {
  stats: GlobalStats;
  by_category: ReportCategoryRow[];
  by_clinic: ReportClinicRow[];
  ledger: ReportLedgerRow[];
}

export function formatBYN(kop: number): string {
  const safe = Number.isFinite(kop) ? Math.round(kop) : 0;
  const rubles = (safe / 100).toFixed(2);
  return `${rubles.replace(/\.00$/, "")} BYN`;
}

export function maskEripTx(tx: string | null | undefined): string {
  if (!tx) return "—";
  const clean = tx.trim();
  if (clean.length <= 6) return clean;
  return `${clean.slice(0, 4)}•••${clean.slice(-4)}`;
}
