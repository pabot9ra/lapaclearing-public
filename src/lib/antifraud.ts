import { getDb, getDemoEpoch } from "@/lib/db";
import { formatBYN, type AnalysisLotDraft } from "@/lib/types";

export interface ClinicRow {
  id: number;
  name: string;
  unp: string;
  erip_path: string;
  epos_prefix: string;
  verified: number;
}

export interface AntifraudCheckInput {
  invoice_sha256: string;
  clinic_unp: string;
  patient_card_no: string;
  total_kop: number;
  lots: AnalysisLotDraft[];
}

export interface AntifraudCheckResult {
  clinic: ClinicRow | null;
  fraud_flags: string[];
  blocked: boolean;
}

export function runInvoiceAntifraud(input: AntifraudCheckInput): AntifraudCheckResult {
  const db = getDb();
  const demoEpoch = getDemoEpoch();
  const fraudFlags: string[] = [];

  const normalizedUnp = input.clinic_unp.trim();
  const normalizedCard = input.patient_card_no.trim();

  // 1. Unknown UNP check against verified clinics registry
  const clinic = db
    .prepare(
      "SELECT id, name, unp, erip_path, epos_prefix, verified FROM clinics WHERE unp = ? LIMIT 1"
    )
    .get(normalizedUnp) as ClinicRow | undefined;

  if (!clinic) {
    fraudFlags.push(
      `Неизвестный УНП ${normalizedUnp}: клиника отсутствует в реестре верифицированных ветклиник`
    );
  } else if (!clinic.verified) {
    fraudFlags.push(
      `Клиника «${clinic.name}» (УНП ${normalizedUnp}) приостановлена в реестре верифицированных ветклиник`
    );
  }

  // 2. Strict sum invariant: SUM(lots.amount_kop) === total_kop
  const lotsSum = input.lots.reduce(
    (acc, lot) => acc + (Number.isInteger(lot.amount_kop) ? lot.amount_kop : 0),
    0
  );
  const hasInvalidLot =
    input.lots.length === 0 ||
    input.lots.some((lot) => !Number.isInteger(lot.amount_kop) || lot.amount_kop <= 0);

  if (hasInvalidLot || !Number.isInteger(input.total_kop) || input.total_kop <= 0) {
    fraudFlags.push("Некорректные суммы позиций или итоговая сумма счёта");
  } else if (lotsSum !== input.total_kop) {
    fraudFlags.push(
      `Несовпадение суммы позиций (${formatBYN(lotsSum)}) с итогом счёта (${formatBYN(input.total_kop)})`
    );
  }

  // 3. Duplicate invoice_sha256 in active/closed cases of current demo_epoch
  const dupByHash = db
    .prepare(
      `SELECT id, pet_name FROM cases
       WHERE invoice_sha256 = ?
         AND demo_epoch = ?
         AND status IN ('pending_clinic', 'active', 'closed')
       LIMIT 1`
    )
    .get(input.invoice_sha256, demoEpoch) as { id: number; pet_name: string } | undefined;

  if (dupByHash) {
    fraudFlags.push(
      `Обнаружен дубликат файла счёта: этот документ уже использован в сборе #${dupByHash.id} («${dupByHash.pet_name}»)`
    );
  }

  // 4. Duplicate (clinic_id, patient_card_no, total_kop) in active/closed cases of current demo_epoch
  if (clinic) {
    const dupByComposite = db
      .prepare(
        `SELECT id, pet_name FROM cases
         WHERE clinic_id = ?
           AND patient_card_no = ?
           AND total_kop = ?
           AND demo_epoch = ?
           AND status IN ('pending_clinic', 'active', 'closed')
         LIMIT 1`
      )
      .get(clinic.id, normalizedCard, input.total_kop, demoEpoch) as
      | { id: number; pet_name: string }
      | undefined;

    if (dupByComposite) {
      fraudFlags.push(
        `Обнаружен дубликат счёта: карта ${normalizedCard} на сумму ${formatBYN(input.total_kop)} в клинике «${clinic.name}» уже открыта в сборе #${dupByComposite.id} («${dupByComposite.pet_name}»)`
      );
    }
  }

  return {
    clinic: clinic ?? null,
    fraud_flags: fraudFlags,
    blocked: fraudFlags.length > 0,
  };
}
