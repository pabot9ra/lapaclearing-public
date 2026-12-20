import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { getDbPath } from "@/lib/env";
import {
  type CaseItem,
  type CaseStatus,
  type Clinic,
  type GlobalStats,
  type LotItem,
  type LotStatus,
  type ReportCategoryRow,
  type ReportClinicRow,
  type ReportLedgerRow,
  type ReportSummary,
  type Species,
  maskEripTx,
} from "@/lib/types";

interface DbGlobal {
  __lapaDb?: Database.Database;
}

const globalForDb = globalThis as unknown as DbGlobal;

interface ClinicRow {
  id: number;
  name: string;
  unp: string;
  erip_path: string;
  epos_prefix: string;
  verified: number;
}

interface CaseJoinedRow {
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
  clinic_verified: number;
  patient_card_no: string;
  total_kop: number;
  paid_kop: number;
  status: CaseStatus;
  version: number;
  demo_epoch: number;
  created_at: string;
  adoption_count: number;
}

interface LotRow {
  id: number;
  case_id: number;
  title: string;
  category: string;
  amount_kop: number;
  status: LotStatus;
  hold_token: string | null;
  held_until: string | null;
  paid_by_name: string | null;
  erip_tx_id: string | null;
  paid_at: string | null;
}

function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS clinics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      unp TEXT NOT NULL UNIQUE,
      erip_path TEXT NOT NULL,
      epos_prefix TEXT NOT NULL,
      verified INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS analyses (
      id TEXT PRIMARY KEY,
      invoice_sha256 TEXT NOT NULL,
      clinic_unp TEXT NOT NULL,
      patient_card_no TEXT NOT NULL,
      total_kop INTEGER NOT NULL,
      lots_json TEXT NOT NULL,
      fraud_flags_json TEXT NOT NULL,
      blocked INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      analysis_id TEXT,
      pet_name TEXT NOT NULL,
      pet_age TEXT NOT NULL DEFAULT '1 год',
      species TEXT NOT NULL CHECK (species IN ('cat', 'dog')),
      pet_photo_url TEXT NOT NULL,
      story TEXT NOT NULL,
      clinic_id INTEGER NOT NULL REFERENCES clinics(id),
      patient_card_no TEXT NOT NULL,
      total_kop INTEGER NOT NULL CHECK (total_kop > 0),
      paid_kop INTEGER NOT NULL DEFAULT 0 CHECK (paid_kop >= 0),
      status TEXT NOT NULL CHECK (status IN ('pending_clinic', 'active', 'closed', 'rejected')),
      invoice_sha256 TEXT,
      version INTEGER NOT NULL DEFAULT 1,
      demo_epoch INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pet_photos (
      id TEXT PRIMARY KEY,
      jpeg BLOB NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pet_photos_created_at ON pet_photos (created_at);
    CREATE INDEX IF NOT EXISTS idx_cases_pet_photo_url ON cases (pet_photo_url);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_cases_unique_card_active
      ON cases (clinic_id, patient_card_no, total_kop, demo_epoch)
      WHERE status IN ('active', 'closed');

    CREATE UNIQUE INDEX IF NOT EXISTS idx_cases_unique_invoice_sha
      ON cases (invoice_sha256, demo_epoch)
      WHERE invoice_sha256 IS NOT NULL AND status IN ('active', 'closed');

    CREATE TABLE IF NOT EXISTS lots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      amount_kop INTEGER NOT NULL CHECK (amount_kop > 0),
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'held', 'paid')),
      hold_token TEXT,
      held_until TEXT,
      paid_by_name TEXT,
      erip_tx_id TEXT,
      paid_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_lots_case_id ON lots (case_id);

    CREATE TABLE IF NOT EXISTS receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lot_id INTEGER NOT NULL REFERENCES lots(id) ON DELETE CASCADE,
      idempotency_key TEXT NOT NULL UNIQUE,
      file_sha256 TEXT,
      erip_tx_id TEXT NOT NULL UNIQUE,
      parsed_json TEXT,
      verdict TEXT NOT NULL CHECK (verdict IN ('approved', 'rejected')),
      reject_reason TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS adoption_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      applicant_name TEXT NOT NULL,
      contact TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT 'Интересно забрать в семью',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_adoption_requests_case_id ON adoption_requests (case_id);
  `);

  // Defensive check if an older DB file lacks pet_age
  const columns = db.prepare("PRAGMA table_info(cases)").all() as Array<{ name: string }>;
  if (!columns.some((c) => c.name === "pet_age")) {
    db.exec("ALTER TABLE cases ADD COLUMN pet_age TEXT NOT NULL DEFAULT '1 год'");
  }
}

function seedClinics(db: Database.Database): Record<string, number> {
  const upsert = db.prepare(`
    INSERT OR IGNORE INTO clinics (name, unp, erip_path, epos_prefix, verified)
    VALUES (?, ?, ?, ?, 1)
  `);

  upsert.run(
    "Доктор Вет",
    "190659956",
    "ЕРИП → Ветеринария → Минск → Доктор Вет",
    "EPOS-DV-"
  );
  upsert.run(
    "Альфа-Вет",
    "191234567",
    "ЕРИП → Ветеринария → Минск → Альфа-Вет",
    "EPOS-AV-"
  );
  upsert.run(
    "Сас Энимал Сервис",
    "192345678",
    "ЕРИП → Ветеринария → Минск → Сас Энимал Сервис",
    "EPOS-SAS-"
  );

  const rows = db.prepare("SELECT id, unp FROM clinics").all() as Array<{
    id: number;
    unp: string;
  }>;
  const map: Record<string, number> = {};
  for (const row of rows) {
    map[row.unp] = row.id;
  }
  return map;
}

interface SeedLotInput {
  title: string;
  category: string;
  amount_kop: number;
  paid?: {
    paid_by_name: string;
    erip_tx_id: string;
    paid_at: string;
  };
}

interface SeedCaseInput {
  pet_name: string;
  pet_age: string;
  species: Species;
  pet_photo_url: string;
  story: string;
  clinic_unp: string;
  patient_card_no: string;
  status: CaseStatus;
  created_at: string;
  lots: SeedLotInput[];
}

function seedDemoCases(db: Database.Database, clinicByUnp: Record<string, number>, epoch: number): void {
  const now = Date.now();
  const hoursAgo = (h: number) => new Date(now - h * 3600 * 1000).toISOString();

  const casesToSeed: SeedCaseInput[] = [
    {
      pet_name: "Барсик",
      pet_age: "2 года",
      species: "cat",
      pet_photo_url: "/fixtures/pet-cat-1.svg",
      story:
        "Рыжий кот Барсик попал под велосипед во дворе на Немиге. Перелом передней лапы — операция уже прошла успешно, осталось закрыть счёт за расходники и восстановление в стационаре.",
      clinic_unp: "190659956",
      patient_card_no: "DV-2026-1042",
      status: "active",
      created_at: hoursAgo(18),
      lots: [
        {
          title: "Рентген лапы (2 проекции)",
          category: "Диагностика",
          amount_kop: 3500,
          paid: {
            paid_by_name: "Анна К.",
            erip_tx_id: `ERIP-SEED-${epoch}-1001`,
            paid_at: hoursAgo(12),
          },
        },
        {
          title: "Капельница и обезболивание",
          category: "Препараты",
          amount_kop: 2000,
          paid: {
            paid_by_name: "Дмитрий В.",
            erip_tx_id: `ERIP-SEED-${epoch}-1002`,
            paid_at: hoursAgo(9),
          },
        },
        {
          title: "Расходники для остеосинтеза",
          category: "Операция",
          amount_kop: 5000,
        },
        {
          title: "Стационар под наблюдением (1 сутки)",
          category: "Стационар",
          amount_kop: 3000,
        },
        {
          title: "Лечебный корм на 7 дней",
          category: "Корм и уход",
          amount_kop: 2000,
        },
      ],
    },
    {
      pet_name: "Рекс",
      pet_age: "4 года",
      species: "dog",
      pet_photo_url: "/fixtures/pet-dog-1.svg",
      story:
        "Добродушный метис Рекс найден замерзающим у МКАД с сильным воспалением. Сейчас он в тепле в «Альфа-Вет», сдал анализы крови и ждёт УЗИ и курса антибиотиков.",
      clinic_unp: "191234567",
      patient_card_no: "AV-2026-0881",
      status: "active",
      created_at: hoursAgo(14),
      lots: [
        {
          title: "Общий и биохимический анализ крови",
          category: "Диагностика",
          amount_kop: 4000,
          paid: {
            paid_by_name: "Елена С.",
            erip_tx_id: `ERIP-SEED-${epoch}-1003`,
            paid_at: hoursAgo(8),
          },
        },
        {
          title: "УЗИ брюшной полости",
          category: "Диагностика",
          amount_kop: 3500,
        },
        {
          title: "Курс антибиотиков (5 дней)",
          category: "Препараты",
          amount_kop: 2500,
        },
        {
          title: "Витаминный комплекс и уход",
          category: "Корм и уход",
          amount_kop: 2000,
        },
      ],
    },
    {
      pet_name: "Муся",
      pet_age: "8 месяцев",
      species: "cat",
      pet_photo_url: "/fixtures/pet-cat-2.svg",
      story:
        "Котёнок Муся поступила с тяжёлой инфекцией глаз. Благодаря адресной оплате доноров счёт в клинике полностью закрыт — Муся здорова, активна и ищет любящую семью!",
      clinic_unp: "192345678",
      patient_card_no: "SAS-2026-0319",
      status: "closed",
      created_at: hoursAgo(30),
      lots: [
        {
          title: "Офтальмологический осмотр и тесты",
          category: "Диагностика",
          amount_kop: 3000,
          paid: {
            paid_by_name: "Игорь М.",
            erip_tx_id: `ERIP-SEED-${epoch}-1004`,
            paid_at: hoursAgo(24),
          },
        },
        {
          title: "Противовирусная терапия и капли",
          category: "Препараты",
          amount_kop: 3500,
          paid: {
            paid_by_name: "Ольга П.",
            erip_tx_id: `ERIP-SEED-${epoch}-1005`,
            paid_at: hoursAgo(20),
          },
        },
        {
          title: "Стационар и уход (1 сутки)",
          category: "Стационар",
          amount_kop: 2000,
          paid: {
            paid_by_name: "Максим Т.",
            erip_tx_id: `ERIP-SEED-${epoch}-1006`,
            paid_at: hoursAgo(16),
          },
        },
      ],
    },
    {
      pet_name: "Бим",
      pet_age: "1,5 года",
      species: "dog",
      pet_photo_url: "/fixtures/pet-dog-2.svg",
      story:
        "Молодой и очень ласковый пёс Бим поранил лапу о битое стекло в парке. Требуется хирургическая обработка раны и перевязки, после чего Бим готов переехать в свой дом.",
      clinic_unp: "190659956",
      patient_card_no: "DV-2026-1099",
      status: "active",
      created_at: hoursAgo(6),
      lots: [
        {
          title: "Первичный приём хирурга",
          category: "Диагностика",
          amount_kop: 2500,
          paid: {
            paid_by_name: "Наталья Р.",
            erip_tx_id: `ERIP-SEED-${epoch}-1007`,
            paid_at: hoursAgo(3),
          },
        },
        {
          title: "Хирургическая обработка и швы",
          category: "Операция",
          amount_kop: 4000,
        },
        {
          title: "Перевязки и антисептики (3 визита)",
          category: "Препараты",
          amount_kop: 1500,
        },
        {
          title: "Защитный воротник и корм",
          category: "Корм и уход",
          amount_kop: 1500,
        },
      ],
    },
  ];

  const insertCase = db.prepare(`
    INSERT INTO cases (
      analysis_id, pet_name, pet_age, species, pet_photo_url, story,
      clinic_id, patient_card_no, total_kop, paid_kop, status,
      invoice_sha256, version, demo_epoch, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `);

  const insertLot = db.prepare(`
    INSERT INTO lots (
      case_id, title, category, amount_kop, status,
      hold_token, held_until, paid_by_name, erip_tx_id, paid_at
    ) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)
  `);

  const insertReceipt = db.prepare(`
    INSERT INTO receipts (
      lot_id, idempotency_key, file_sha256, erip_tx_id,
      parsed_json, verdict, reject_reason, created_at
    ) VALUES (?, ?, NULL, ?, ?, 'approved', NULL, ?)
  `);

  let musyaCaseId: number | null = null;

  for (const item of casesToSeed) {
    const clinicId = clinicByUnp[item.clinic_unp];
    const totalKop = item.lots.reduce((sum, l) => sum + l.amount_kop, 0);
    const paidKop = item.lots.reduce((sum, l) => sum + (l.paid ? l.amount_kop : 0), 0);

    const caseRes = insertCase.run(
      null,
      item.pet_name,
      item.pet_age,
      item.species,
      item.pet_photo_url,
      item.story,
      clinicId,
      item.patient_card_no,
      totalKop,
      paidKop,
      item.status,
      null,
      epoch,
      item.created_at
    );
    const caseId = Number(caseRes.lastInsertRowid);
    if (item.pet_name === "Муся") {
      musyaCaseId = caseId;
    }

    for (const lot of item.lots) {
      const lotStatus: LotStatus = lot.paid ? "paid" : "open";
      const lotRes = insertLot.run(
        caseId,
        lot.title,
        lot.category,
        lot.amount_kop,
        lotStatus,
        lot.paid?.paid_by_name ?? null,
        lot.paid?.erip_tx_id ?? null,
        lot.paid?.paid_at ?? null
      );
      if (lot.paid) {
        const lotId = Number(lotRes.lastInsertRowid);
        insertReceipt.run(
          lotId,
          `seed-idem-${epoch}-${lotId}`,
          lot.paid.erip_tx_id,
          JSON.stringify({
            mode: "seed",
            paid_by_name: lot.paid.paid_by_name,
            amount_kop: lot.amount_kop,
          }),
          lot.paid.paid_at
        );
      }
    }
  }

  // Seed one blocked fake invoice analysis so anti-fraud counter starts alive
  db.prepare(`
    INSERT OR IGNORE INTO analyses (
      id, invoice_sha256, clinic_unp, patient_card_no, total_kop,
      lots_json, fraud_flags_json, blocked, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    `seed-blocked-${epoch}`,
    `seed-fake-sha256-${epoch}`,
    "999000111",
    "FAKE-0001",
    25000,
    JSON.stringify([{ title: "Срочная операция", category: "Операция", amount_kop: 25000 }]),
    JSON.stringify(["УНП 999000111 не найден в реестре верифицированных клиник"]),
    hoursAgo(10)
  );

  // Seed one adoption request for Муся
  if (musyaCaseId !== null) {
    db.prepare(`
      INSERT INTO adoption_requests (case_id, applicant_name, contact, message, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      musyaCaseId,
      "Мария",
      "@maria_minsk",
      "Очень хочу познакомиться с Мусей и забрать её домой!",
      hoursAgo(5)
    );
  }
}

function ensureInitialized(db: Database.Database): void {
  initSchema(db);

  const epochRow = db
    .prepare("SELECT value FROM meta WHERE key = 'demo_epoch'")
    .get() as { value: string } | undefined;
  let epoch = 1;
  if (!epochRow) {
    db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('demo_epoch', '1')").run();
  } else {
    epoch = Number.parseInt(epochRow.value, 10) || 1;
  }

  // Seed ONLY when clinics table is empty so server restarts NEVER wipe user-added data
  const countRow = db.prepare("SELECT COUNT(*) as c FROM clinics").get() as { c: number };
  if (countRow.c === 0) {
    const tx = db.transaction(() => {
      const clinicByUnp = seedClinics(db);
      seedDemoCases(db, clinicByUnp, epoch);
    });
    tx();
  }
}

export function getDb(): Database.Database {
  if (globalForDb.__lapaDb) {
    return globalForDb.__lapaDb;
  }

  const dbPath = getDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");

  ensureInitialized(db);
  globalForDb.__lapaDb = db;
  return db;
}

export function getDemoEpoch(): number {
  const db = getDb();
  const row = db
    .prepare("SELECT value FROM meta WHERE key = 'demo_epoch'")
    .get() as { value: string } | undefined;
  return row ? Number.parseInt(row.value, 10) || 1 : 1;
}

export function getAllClinics(): Clinic[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT id, name, unp, erip_path, epos_prefix, verified FROM clinics ORDER BY id ASC")
    .all() as ClinicRow[];
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    unp: r.unp,
    erip_path: r.erip_path,
    epos_prefix: r.epos_prefix,
    verified: Boolean(r.verified),
  }));
}

function mapLotRow(row: LotRow, nowIso: string): LotItem {
  let effectiveStatus: LotStatus = row.status;
  let effectiveHeldUntil: string | null = row.held_until;

  if (effectiveStatus === "held" && (!row.held_until || row.held_until < nowIso)) {
    effectiveStatus = "open";
    effectiveHeldUntil = null;
  }

  return {
    id: row.id,
    case_id: row.case_id,
    title: row.title,
    category: row.category,
    amount_kop: row.amount_kop,
    status: effectiveStatus,
    held_until: effectiveHeldUntil,
    paid_by_name: row.paid_by_name,
    erip_tx_id: row.erip_tx_id,
    paid_at: row.paid_at,
  };
}

function mapCaseRow(row: CaseJoinedRow, lots: LotItem[]): CaseItem {
  return {
    id: row.id,
    analysis_id: row.analysis_id,
    pet_name: row.pet_name,
    pet_age: row.pet_age,
    species: row.species,
    pet_photo_url: row.pet_photo_url,
    story: row.story,
    clinic_id: row.clinic_id,
    clinic_name: row.clinic_name,
    clinic_unp: row.clinic_unp,
    clinic_erip_path: row.clinic_erip_path,
    clinic_epos_prefix: row.clinic_epos_prefix,
    clinic_verified: Boolean(row.clinic_verified),
    patient_card_no: row.patient_card_no,
    total_kop: row.total_kop,
    paid_kop: row.paid_kop,
    status: row.status,
    version: row.version,
    demo_epoch: row.demo_epoch,
    created_at: row.created_at,
    adoption_count: row.adoption_count,
    lots,
  };
}

const BASE_CASE_SELECT = `
  SELECT
    c.id,
    c.analysis_id,
    c.pet_name,
    c.pet_age,
    c.species,
    c.pet_photo_url,
    c.story,
    c.clinic_id,
    cl.name AS clinic_name,
    cl.unp AS clinic_unp,
    cl.erip_path AS clinic_erip_path,
    cl.epos_prefix AS clinic_epos_prefix,
    cl.verified AS clinic_verified,
    c.patient_card_no,
    c.total_kop,
    c.paid_kop,
    c.status,
    c.version,
    c.demo_epoch,
    c.created_at,
    (SELECT COUNT(*) FROM adoption_requests ar WHERE ar.case_id = c.id) AS adoption_count
  FROM cases c
  JOIN clinics cl ON cl.id = c.clinic_id
`;

export function getAllCases(status?: string): CaseItem[] {
  const db = getDb();
  const nowIso = new Date().toISOString();

  let caseRows: CaseJoinedRow[];
  if (status && status !== "all") {
    caseRows = db
      .prepare(`${BASE_CASE_SELECT} WHERE c.status = ? ORDER BY c.id DESC`)
      .all(status) as CaseJoinedRow[];
  } else {
    caseRows = db
      .prepare(`${BASE_CASE_SELECT} ORDER BY c.id DESC`)
      .all() as CaseJoinedRow[];
  }

  if (caseRows.length === 0) {
    return [];
  }

  const caseIds = caseRows.map((c) => c.id);
  const placeholders = caseIds.map(() => "?").join(",");
  const lotRows = db
    .prepare(
      `SELECT id, case_id, title, category, amount_kop, status, hold_token, held_until, paid_by_name, erip_tx_id, paid_at
       FROM lots
       WHERE case_id IN (${placeholders})
       ORDER BY id ASC`
    )
    .all(...caseIds) as LotRow[];

  const lotsByCase = new Map<number, LotItem[]>();
  for (const row of lotRows) {
    const mapped = mapLotRow(row, nowIso);
    const list = lotsByCase.get(row.case_id);
    if (list) {
      list.push(mapped);
    } else {
      lotsByCase.set(row.case_id, [mapped]);
    }
  }

  return caseRows.map((row) => mapCaseRow(row, lotsByCase.get(row.id) ?? []));
}

export function getCaseById(id: number): CaseItem | null {
  const db = getDb();
  const nowIso = new Date().toISOString();

  const row = db
    .prepare(`${BASE_CASE_SELECT} WHERE c.id = ?`)
    .get(id) as CaseJoinedRow | undefined;

  if (!row) {
    return null;
  }

  const lotRows = db
    .prepare(
      `SELECT id, case_id, title, category, amount_kop, status, hold_token, held_until, paid_by_name, erip_tx_id, paid_at
       FROM lots
       WHERE case_id = ?
       ORDER BY id ASC`
    )
    .all(id) as LotRow[];

  return mapCaseRow(
    row,
    lotRows.map((l) => mapLotRow(l, nowIso))
  );
}

export function getGlobalStats(): GlobalStats {
  const db = getDb();

  const totals = db
    .prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN status IN ('active', 'closed') THEN paid_kop ELSE 0 END), 0) AS total_collected_kop,
        COALESCE(SUM(CASE WHEN status IN ('active', 'closed') THEN total_kop ELSE 0 END), 0) AS total_target_kop,
        COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END), 0) AS active_cases_count,
        COALESCE(SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END), 0) AS closed_cases_count
      FROM cases
    `)
    .get() as {
    total_collected_kop: number;
    total_target_kop: number;
    active_cases_count: number;
    closed_cases_count: number;
  };

  const paidLotsRow = db
    .prepare("SELECT COUNT(*) AS c FROM lots WHERE status = 'paid'")
    .get() as { c: number };

  const blockedRow = db
    .prepare("SELECT COUNT(*) AS c FROM analyses WHERE blocked = 1")
    .get() as { c: number };

  return {
    total_collected_kop: Number(totals.total_collected_kop ?? 0),
    total_target_kop: Number(totals.total_target_kop ?? 0),
    active_cases_count: Number(totals.active_cases_count ?? 0),
    closed_cases_count: Number(totals.closed_cases_count ?? 0),
    paid_lots_count: Number(paidLotsRow.c ?? 0),
    blocked_fakes_count: Number(blockedRow.c ?? 0),
  };
}

export function getReportSummary(): ReportSummary {
  const db = getDb();
  const stats = getGlobalStats();

  const byCategory = db
    .prepare(`
      SELECT
        l.category AS category,
        COALESCE(SUM(l.amount_kop), 0) AS amount_kop,
        COUNT(*) AS lots_count
      FROM lots l
      JOIN cases c ON c.id = l.case_id
      WHERE l.status = 'paid'
      GROUP BY l.category
      ORDER BY amount_kop DESC, l.category ASC
    `)
    .all() as ReportCategoryRow[];

  const byClinic = db
    .prepare(`
      SELECT
        cl.id AS clinic_id,
        cl.name AS clinic_name,
        cl.unp AS clinic_unp,
        COALESCE(SUM(l.amount_kop), 0) AS amount_kop,
        COUNT(*) AS lots_count
      FROM lots l
      JOIN cases c ON c.id = l.case_id
      JOIN clinics cl ON cl.id = c.clinic_id
      WHERE l.status = 'paid'
      GROUP BY cl.id
      ORDER BY amount_kop DESC, cl.name ASC
    `)
    .all() as ReportClinicRow[];

  const ledgerRows = db
    .prepare(`
      SELECT
        l.id AS lot_id,
        l.case_id AS case_id,
        c.pet_name AS pet_name,
        cl.name AS clinic_name,
        cl.unp AS clinic_unp,
        l.title AS title,
        l.category AS category,
        l.amount_kop AS amount_kop,
        COALESCE(l.paid_by_name, 'Аноним') AS paid_by_name,
        l.erip_tx_id AS erip_tx_id,
        COALESCE(l.paid_at, c.created_at) AS paid_at
      FROM lots l
      JOIN cases c ON c.id = l.case_id
      JOIN clinics cl ON cl.id = c.clinic_id
      WHERE l.status = 'paid'
      ORDER BY l.paid_at DESC, l.id DESC
    `)
    .all() as Array<{
    lot_id: number;
    case_id: number;
    pet_name: string;
    clinic_name: string;
    clinic_unp: string;
    title: string;
    category: string;
    amount_kop: number;
    paid_by_name: string;
    erip_tx_id: string | null;
    paid_at: string;
  }>;

  const ledger: ReportLedgerRow[] = ledgerRows.map((r) => ({
    lot_id: r.lot_id,
    case_id: r.case_id,
    pet_name: r.pet_name,
    clinic_name: r.clinic_name,
    clinic_unp: r.clinic_unp,
    title: r.title,
    category: r.category,
    amount_kop: r.amount_kop,
    paid_by_name: r.paid_by_name,
    erip_tx_id_masked: maskEripTx(r.erip_tx_id),
    paid_at: r.paid_at,
  }));

  return {
    stats,
    by_category: byCategory,
    by_clinic: byClinic,
    ledger,
  };
}

export function resetDemoData(): { demo_epoch: number } {
  const db = getDb();

  const nextEpoch = db.transaction(() => {
    const currentEpoch = getDemoEpoch();
    const newEpoch = currentEpoch + 1;

    db.prepare(
      "INSERT INTO meta (key, value) VALUES ('demo_epoch', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    ).run(String(newEpoch));

    db.prepare("DELETE FROM receipts").run();
    db.prepare("DELETE FROM adoption_requests").run();
    db.prepare("DELETE FROM lots").run();
    db.prepare("DELETE FROM cases").run();
    db.prepare("DELETE FROM pet_photos").run();
    db.prepare("DELETE FROM analyses").run();

    // Reset autoincrement sequences for clean demo IDs (1..4)
    db.prepare(
      "DELETE FROM sqlite_sequence WHERE name IN ('cases', 'lots', 'receipts', 'adoption_requests')"
    ).run();

    const clinicByUnp = seedClinics(db);
    seedDemoCases(db, clinicByUnp, newEpoch);

    return newEpoch;
  })();

  return { demo_epoch: nextEpoch };
}
