#!/usr/bin/env node
// Приёмочный E2E-тест ЛапаКлиринга: сценарий жюри из BRIEF.md и чек-лист SPEC.md §8.
// Без зависимостей — только Node 20+ (встроенный fetch, child_process).
//
//   node tests/acceptance.mjs --self-host
//       Сам поднимает `next start` на свободном порту с ВРЕМЕННОЙ БД и случайными PIN/ключом,
//       прогоняет сценарий, перезапускает сервер, проверяет сохранность данных и сброс демо.
//       Рабочую БД не трогает. Нужна предварительная `npm run build`.
//
//   BASE_URL=http://127.0.0.1:3000 node tests/acceptance.mjs
//       Против уже запущенного сервера — для одноразового стенда. Оставляет в его БД тестового
//       питомца «E2E …», его оплаты и отклик «Забрать в семью». Проверки доступа и сброса
//       в этом режиме не выполняются: при сломанной авторизации они изменили бы чужие данные.
//
// Код выхода: 0 — все проверки прошли, 1 — есть провалы, 130/143 — прерван (Ctrl+C / SIGTERM).

import { spawn } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SELF_HOST = process.argv.includes("--self-host");
const REQUEST_TIMEOUT_MS = 60_000; // next dev компилирует страницу при первом запросе

/** Выставляется по Ctrl+C / SIGTERM: оставшиеся шаги пропускаются, идёт очистка. */
let aborting = false;

// ---------------------------------------------------------------------------
// Вывод и учёт результатов
// ---------------------------------------------------------------------------

const color = process.stdout.isTTY
  ? { green: (s) => `\x1b[32m${s}\x1b[0m`, red: (s) => `\x1b[31m${s}\x1b[0m`, yellow: (s) => `\x1b[33m${s}\x1b[0m`, bold: (s) => `\x1b[1m${s}\x1b[0m` }
  : { green: (s) => s, red: (s) => s, yellow: (s) => s, bold: (s) => s };

const tally = { pass: 0, fail: 0, warn: 0, skip: 0 };

function check(name, ok, detail) {
  if (ok) {
    tally.pass++;
    console.log(`  ${color.green("✓")} ${name}`);
  } else {
    tally.fail++;
    console.log(`  ${color.red("✗")} ${name}${detail === undefined ? "" : color.red(` — ${short(detail)}`)}`);
  }
  return Boolean(ok);
}

function warn(name, detail) {
  tally.warn++;
  console.log(`  ${color.yellow("!")} ${name}${detail ? color.yellow(` — ${short(detail)}`) : ""}`);
}

function skip(name, reason) {
  tally.skip++;
  console.log(`  – ${name} — ${reason}`);
}

function short(value) {
  const s = typeof value === "string" ? value : JSON.stringify(value);
  return s.length > 300 ? `${s.slice(0, 300)}…` : s;
}

/** Шаг сценария: исключение внутри — провал шага, а не падение всего прогона. */
async function step(title, fn) {
  if (aborting) return undefined;
  console.log(`\n${color.bold(title)}`);
  try {
    return await fn();
  } catch (err) {
    if (!aborting) check("шаг выполнился без исключений", false, err?.stack ?? String(err));
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

async function http(base, method, urlPath, { json, rawBody, headers = {} } = {}) {
  const res = await fetch(base + urlPath, {
    method,
    headers: json !== undefined || rawBody !== undefined ? { "content-type": "application/json", ...headers } : headers,
    body: rawBody ?? (json === undefined ? undefined : JSON.stringify(json)),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const bytes = new Uint8Array(await res.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    // не JSON — для страниц и CSV это нормально
  }
  return { status: res.status, headers: res.headers, bytes, text, body };
}

/** Ошибка API в формате рубрики: JSON { error } по-русски, без стектрейса и внутренних деталей. */
function isCleanError(res) {
  return (
    res.body !== null &&
    typeof res.body.error === "string" &&
    /[А-Яа-яЁё]/.test(res.body.error) &&
    !/\bat .+:\d+:\d+|node_modules|SqliteError|ZodError|TypeError|SQLITE_/.test(res.text)
  );
}

// ---------------------------------------------------------------------------
// Сценарий жюри
// ---------------------------------------------------------------------------

/**
 * @param {string} base
 * @param {{ isolated: boolean, auth?: { pin: string, key: string }, dbPath?: string }} mode
 *   isolated — БД временная и только наша: можно строго требовать чистого состояния
 *   и проверять действия, которые меняют чужие данные (вход клиники, сброс).
 */
// Synthetic 3×3 baseline JPEG, generated once; no real pet or metadata.
const TEST_JPEG = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAADAAMDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD0WiiivzM9w//Z", "base64");

async function checkPhotoUpload(base, ctx, dbPath) {
  const upload = (bytes, headers = {}) => http(base, "POST", "/api/pet-photo", {
    rawBody: bytes, headers: { "content-type": "image/jpeg", ...headers },
  });
  await step("4a. Фото питомца: тип, метаданные и срок хранения", async () => {
    const wrongType = await upload(TEST_JPEG, { "content-type": "image/png" });
    check("неподходящий MIME → 415", wrongType.status === 415, wrongType.status);
    const tooBig = await upload(Buffer.alloc(1_500_001));
    check("слишком большое фото → 413", tooBig.status === 413, tooBig.status);
    const damaged = await upload(TEST_JPEG.subarray(0, -2));
    check("повреждённое JPEG → 400", damaged.status === 400, damaged.status);

    const marker = Buffer.from("PRIVATE_TEST_METADATA");
    const app = Buffer.alloc(4);
    app[0] = 0xff; app[1] = 0xe1; app.writeUInt16BE(marker.length + 2, 2);
    const original = Buffer.concat([TEST_JPEG.subarray(0, 2), app, marker, TEST_JPEG.subarray(2)]);
    const stored = await upload(original);
    if (!check("загрузка фото → 201", stored.status === 201, stored.status)) return;
    if (!check("URL — путь к локальному фото", /^\/api\/pet-photo\/[0-9a-f-]{36}$/.test(stored.body?.url ?? ""), stored.body)) return;
    ctx.photoUrl = stored.body.url;
    const served = await http(base, "GET", ctx.photoUrl);
    check("фото — JPEG без метаданных и без кэширования", served.status === 200 &&
      served.headers.get("content-type") === "image/jpeg" &&
      served.headers.get("cache-control")?.includes("no-store") &&
      !Buffer.from(served.bytes).includes(marker), served.status);

    const abandoned = await upload(TEST_JPEG);
    if (!check("можно загрузить черновик фото", abandoned.status === 201, abandoned.status)) return;
    ctx.abandonedPhotoUrl = abandoned.body.url;
    ctx.photoDbPath = dbPath;
  });
}

async function runScenario(base, mode) {
  // Случайная часть — чтобы параллельные прогоны против одного сервера не столкнулись
  // на антидубле (клиника, карта, сумма) и ключах идемпотентности.
  const runId = randomBytes(3).toString("hex");
  const runTag = `${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}-${runId}`;
  const ctx = { runTag, petName: `E2E Пушок ${runId}` };

  await step("1. Каталог: сид-питомцы с возрастом", async () => {
    const res = await http(base, "GET", "/api/cases");
    if (!check("GET /api/cases → 200", res.status === 200, res.status)) return;
    const cases = res.body?.cases;
    if (!check("в каталоге есть питомцы", Array.isArray(cases) && cases.length > 0, res.body)) return;
    const incomplete = cases.filter(
      (c) => !c.pet_name || !c.pet_age?.trim() || !c.pet_photo_url || !c.story,
    );
    check(
      "у каждой карточки есть имя, возраст, фото и описание",
      incomplete.length === 0,
      incomplete.map((c) => `#${c.id}`).join(", "),
    );
    check("итоги сборов приходят вместе с каталогом", Number.isInteger(res.body?.stats?.total_collected_kop), res.body?.stats);
    ctx.seedCaseId = cases[0].id;
    ctx.seedCount = cases.length;
    ctx.collectedBefore = res.body.stats.total_collected_kop;
    ctx.clinicId = res.body.clinics?.[0]?.id ?? cases[0].clinic_id;
  });

  await step("2. Все 6 страниц открываются", async () => {
    const pages = ["/", "/upload", "/report", "/clinic", "/demo"];
    if (ctx.seedCaseId) pages.push(`/case/${ctx.seedCaseId}`);
    for (const page of pages) {
      const res = await http(base, "GET", page);
      check(
        `GET ${page} → 200 HTML`,
        res.status === 200 && (res.headers.get("content-type") ?? "").includes("text/html"),
        res.status,
      );
    }
  });

  await step("3. AI-антифрод счетов (офлайн-фикстуры)", async () => {
    const fake = await http(base, "POST", "/api/invoices/analyze", { json: { fixture: "fake_unp" } });
    check("фейковый УНП → blocked: true", fake.status === 200 && fake.body?.blocked === true, fake.body ?? fake.status);
    check("у блокировки есть понятная причина", fake.body?.fraud_flags?.length > 0, fake.body?.fraud_flags);

    const valid = await http(base, "POST", "/api/invoices/analyze", { json: { fixture: "valid" } });
    const flags = valid.body?.fraud_flags;
    // На чужой БД по этой фикстуре уже мог быть открыт сбор — тогда блокировка честная.
    // Признаём это только при непустом списке, где ВСЕ флаги — дубликаты: [].every(...) === true.
    const onlyDuplicateFlags =
      Array.isArray(flags) && flags.length > 0 && flags.every((f) => /дубликат/i.test(f));
    if (!mode.isolated && valid.status === 200 && valid.body?.blocked === true && onlyDuplicateFlags) {
      warn("валидный счёт помечен как дубликат: в этой БД по нему уже есть сбор", "строгая проверка — в --self-host");
    } else {
      check("валидный счёт → 200, blocked: false", valid.status === 200 && valid.body?.blocked === false, valid.body ?? valid.status);
    }
  });

  await step("4. Валидация входа: понятные ошибки без стектрейсов", async () => {
    const badJson = await http(base, "POST", "/api/cases", { rawBody: "{не json" });
    check("битый JSON → 400 с русским сообщением", badJson.status === 400 && isCleanError(badJson), badJson.text);

    const empty = await http(base, "POST", "/api/cases", { json: {} });
    check("пустая форма → 400 с русским сообщением", empty.status === 400 && isCleanError(empty), empty.text);

    const floatMoney = await http(base, "POST", "/api/cases", {
      json: newPetBody(ctx, "float", [{ title: "Дробные копейки", category: "Диагностика", amount_kop: 10.5 }]),
    });
    check("дробные копейки → 400", floatMoney.status === 400 && isCleanError(floatMoney), floatMoney.text);
  });

  if (mode.isolated && mode.dbPath) await checkPhotoUpload(base, ctx, mode.dbPath);

  await step("5. Добавить питомца (сразу в каталог)", async () => {
    const lots = [
      { title: "E2E: анализ крови", category: "Диагностика", amount_kop: 1500 },
      { title: "E2E: капельница", category: "Стационар", amount_kop: 2500 },
    ];
    const res = await http(base, "POST", "/api/cases", { json: newPetBody(ctx, "main", lots) });
    if (!check("POST /api/cases → 201", res.status === 201, res.body ?? res.status)) return;
    const created = res.body.case;
    check("статус active — можно сразу жертвовать", created?.status === "active", created?.status);
    check("итог = сумма лотов (4000 коп.)", created?.total_kop === 4000, created?.total_kop);
    check("возраст сохранён", created?.pet_age === "2 года", created?.pet_age);
    check("2 лота, все open", created?.lots?.length === 2 && created.lots.every((l) => l.status === "open"), created?.lots);
    ctx.caseId = created.id;
    ctx.caseEpoch = created.demo_epoch;
    ctx.lots = created.lots;

    const list = await http(base, "GET", "/api/cases");
    check("новый питомец виден в каталоге", list.body?.cases?.some((c) => c.id === ctx.caseId));
    const page = await http(base, "GET", `/case/${ctx.caseId}`);
    check(`страница /case/${ctx.caseId} → 200`, page.status === 200, page.status);
  });

  if (mode.isolated) await step("5a. Админ: статусы неоплаченного сбора", async () => {
    if (!requireCase(ctx)) return;
    const url = `/api/admin/cases/${ctx.caseId}`;
    const headers = { "x-demo-key": mode.auth.key };
    const edit = status => http(base, "PATCH", url, { json: { status }, headers });

    const earlyClose = await edit("closed");
    check("неоплаченный сбор нельзя закрыть → 409", earlyClose.status === 409 && isCleanError(earlyClose));
    for (const status of ["pending_clinic", "rejected", "active"]) {
      const result = await edit(status);
      check(`неоплаченный сбор можно перевести в ${status}`, result.status === 200 && result.body?.case?.status === status);
    }
  });

  await step("6. «Забрать в семью»", async () => {
    if (!requireCase(ctx)) return;
    const before = (await http(base, "GET", `/api/cases/${ctx.caseId}`)).body?.case?.adoption_count ?? 0;
    const res = await http(base, "POST", `/api/cases/${ctx.caseId}/adopt`, {
      json: { demo_epoch: ctx.caseEpoch, applicant_name: "E2E Тестер", contact: "@e2e_test" },
    });
    check("POST /adopt → 201", res.status === 201, res.body ?? res.status);
    check("adoption_count вырос на 1", res.body?.adoption_count === before + 1, { before, after: res.body?.adoption_count });
    const after = (await http(base, "GET", `/api/cases/${ctx.caseId}`)).body?.case?.adoption_count;
    check("отклик сохранён в БД", after === before + 1, { before, after });
    ctx.adoptionCount = after;
  });

  await step("7. Бронь лота: гонка двух доноров", async () => {
    if (!requireCase(ctx)) return;
    const lot = ctx.lots[0];
    const [a, b] = await Promise.all([
      http(base, "POST", `/api/lots/${lot.id}/hold`, { json: { donor_name: "Донор А" } }),
      http(base, "POST", `/api/lots/${lot.id}/hold`, { json: { donor_name: "Донор Б" } }),
    ]);
    const statuses = [a.status, b.status].sort();
    check("ровно одна бронь проходит, вторая → 409", statuses[0] === 200 && statuses[1] === 409, statuses);
    const loser = a.status === 409 ? a : b;
    check("проигравший видит понятное сообщение", isCleanError(loser), loser.text);
    ctx.holdToken = (a.status === 200 ? a : b).body?.hold_token;
  });

  await step("8. Пожертвование (песочница ЕРИП)", async () => {
    if (!requireCase(ctx) || !ctx.holdToken) return check("есть бронь из шага 7", false);
    const lot = ctx.lots[0];
    // один и тот же объект для оплаты и её повтора — тот же idempotency_key
    const payment = { hold_token: ctx.holdToken, idempotency_key: `e2e-${ctx.runTag}-a`, paid_by_name: "E2E Донор" };

    const paid = await http(base, "POST", `/api/lots/${lot.id}/pay-sandbox`, { json: payment });
    check("оплата → 200", paid.status === 200, paid.body ?? paid.status);
    check(`paid_kop вырос на сумму лота (${lot.amount_kop})`, paid.body?.case?.paid_kop === lot.amount_kop, paid.body?.case?.paid_kop);

    const replay = await http(base, "POST", `/api/lots/${lot.id}/pay-sandbox`, { json: payment });
    check(
      "повтор с тем же idempotency_key не задваивает сумму",
      replay.status === 200 && replay.body?.case?.paid_kop === lot.amount_kop,
      { status: replay.status, paid_kop: replay.body?.case?.paid_kop },
    );

    const forged = await http(base, "POST", `/api/lots/${ctx.lots[1].id}/pay-sandbox`, {
      json: { hold_token: "чужой-токен", idempotency_key: `e2e-${ctx.runTag}-forged`, paid_by_name: "Хитрец" },
    });
    check("оплата без своей брони → 409", forged.status === 409 && isCleanError(forged), forged.text);
  });

  if (mode.isolated) await step("8a. Админ: частично оплаченный сбор нельзя скрыть или закрыть", async () => {
    if (!requireCase(ctx)) return;
    const route = `/api/admin/cases/${ctx.caseId}`;
    const headers = { "x-demo-key": mode.auth.key };
    const snapshot = async () => (await http(base, "GET", `/api/cases/${ctx.caseId}`)).body?.case;
    for (const status of ["rejected", "pending_clinic", "closed"]) {
      const before = await snapshot();
      const response = await http(base, "PATCH", route, {
        json: { status, pet_name: "Не должно сохраниться", pet_age: "14 лет" },
        headers,
      });
      check(`частичная оплата блокирует статус ${status} → 409`, response.status === 409 && isCleanError(response));
      const after = await snapshot();
      check(
        `запрещённый PATCH ${status} не меняет данные карточки и платежей`,
        before?.status === "active" && before.paid_kop === 1500 &&
          JSON.stringify(after) === JSON.stringify(before),
      );
      if (response.status === 200 && before) {
        // Keep later assertions independent when run against an unfixed build.
        await http(base, "PATCH", route, {
          json: { status: before.status, pet_name: before.pet_name, pet_age: before.pet_age },
          headers,
        });
      }
    }
  });

  await step("9. Последний лот закрывает сбор", async () => {
    if (!requireCase(ctx)) return;
    const lot = ctx.lots[1];
    const hold = await http(base, "POST", `/api/lots/${lot.id}/hold`, { json: {} });
    if (!check("бронь второго лота → 200", hold.status === 200, hold.body ?? hold.status)) return;
    const paid = await http(base, "POST", `/api/lots/${lot.id}/pay-sandbox`, {
      json: { hold_token: hold.body.hold_token, idempotency_key: `e2e-${ctx.runTag}-b`, paid_by_name: "E2E Донор 2" },
    });
    const c = paid.body?.case;
    check("paid_kop == total_kop", c?.paid_kop === c?.total_kop && c?.total_kop === 4000, { paid: c?.paid_kop, total: c?.total_kop });
    check("статус closed", c?.status === "closed", c?.status);
    const late = await http(base, "POST", `/api/lots/${lot.id}/hold`, { json: {} });
    check("закрытый сбор не даёт бронировать → 409", late.status === 409, late.status);
  });

  if (mode.isolated) await step("9a. Админ: полностью оплаченный сбор остаётся закрытым", async () => {
    if (!requireCase(ctx)) return;
    const res = await http(base, "PATCH", `/api/admin/cases/${ctx.caseId}`, {
      json: { status: "closed" },
      headers: { "x-demo-key": mode.auth.key },
    });
    const item = res.body?.case;
    check("подтвердить закрытие полностью оплаченного сбора → 200",
      res.status === 200 && item?.status === "closed" && item.paid_kop === 4000 &&
        item.lots.length === 2 && item.lots.every(lot => lot.status === "paid"));
  });

  await step("10. Прозрачный отчёт и CSV", async () => {
    const res = await http(base, "GET", "/api/report");
    if (!check("GET /api/report → 200", res.status === 200, res.status)) return;
    const report = res.body;
    if (ctx.collectedBefore !== undefined && ctx.caseId) {
      // ≥, а не ==: параллельно могут платить другие
      check(
        "«Собрано» выросло на наши 40 BYN",
        report?.stats?.total_collected_kop >= ctx.collectedBefore + 4000,
        { before: ctx.collectedBefore, after: report?.stats?.total_collected_kop },
      );
    }
    check("есть разбивка по категориям и клиникам", report?.by_category?.length > 0 && report?.by_clinic?.length > 0);
    const ours = (report?.ledger ?? []).filter((r) => r.case_id === ctx.caseId);
    if (ctx.caseId) {
      check("в реестре 2 наши оплаты на 40 BYN", ours.length === 2 && ours.reduce((s, r) => s + r.amount_kop, 0) === 4000, ours);
      check("tx ЕРИП в реестре замаскирован", ours.every((r) => r.erip_tx_id_masked?.includes("•")), ours.map((r) => r.erip_tx_id_masked));
    }

    const csv = await http(base, "GET", "/api/report?format=csv");
    check("CSV → 200 text/csv", csv.status === 200 && (csv.headers.get("content-type") ?? "").includes("text/csv"), csv.status);
    // проверяем байты: TextDecoder и Response.text() молча съедают BOM
    check("CSV начинается с UTF-8 BOM (Excel откроет кириллицу)", csv.bytes[0] === 0xef && csv.bytes[1] === 0xbb && csv.bytes[2] === 0xbf);
    const lines = csv.text.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    check("в CSV есть заголовок", lines[0]?.includes("Питомец") && lines[0]?.includes("Сумма"), lines[0]);
    if (ctx.caseId) {
      // считаем только свои строки: общий размер реестра между двумя запросами могли изменить другие
      const ourLines = lines.filter((l) => l.includes(ctx.petName));
      check("в CSV ровно 2 строки наших оплат", ourLines.length === 2, ourLines);
    }
    ctx.collectedAfter = report?.stats?.total_collected_kop;
  });

  await step("11. Кабинет клиники и защита ключом", async () => {
    if (!mode.isolated) {
      return skip("вход клиники и сброс", "меняют данные — проверяются только в --self-host");
    }
    const pending = await http(base, "POST", "/api/cases", {
      json: {
        ...newPetBody(ctx, "pending", [{ title: "E2E: УЗИ", category: "Диагностика", amount_kop: 3000 }]),
        publish_immediately: false,
      },
    });
    check("заявка на проверку → 201, pending_clinic", pending.status === 201 && pending.body?.case?.status === "pending_clinic", pending.body ?? pending.status);
    const pendingId = pending.body?.case?.id;
    if (!pendingId) return;

    const approvePath = `/api/cases/${pendingId}/approve`;
    const noPin = await http(base, "POST", approvePath, { json: { action: "approve" } });
    check("подтверждение без PIN → 401/403", [401, 403].includes(noPin.status) && isCleanError(noPin), noPin.text);
    const wrongPin = await http(base, "POST", approvePath, { json: { action: "approve" }, headers: { "x-demo-pin": `${mode.auth.pin}0` } });
    check("подтверждение с неверным PIN → 401/403", [401, 403].includes(wrongPin.status), wrongPin.text);
    const okPin = await http(base, "POST", approvePath, { json: { action: "approve" }, headers: { "x-demo-pin": mode.auth.pin } });
    check("подтверждение с верным PIN → 200, active", okPin.status === 200 && okPin.body?.case?.status === "active", okPin.body ?? okPin.status);

    const reset = await http(base, "POST", "/api/demo/reset", { json: {} });
    check("сброс демо без X-Demo-Key → 401/403", [401, 403].includes(reset.status) && isCleanError(reset), reset.text);
  });

  return ctx;
}

function newPetBody(ctx, suffix, lots) {
  return {
    pet_name: ctx.petName,
    pet_age: "2 года",
    species: "cat",
    pet_photo_url: ctx.photoUrl ?? "/fixtures/pet-cat-1.svg",
    story: "Тестовый питомец приёмочного прогона: проверяем сценарий жюри от начала до конца.",
    clinic_id: ctx.clinicId ?? 1,
    // ≤ 40 символов (лимит схемы): "E2E-" + 21 + "-" + суффикс ≤ 7
    patient_card_no: `E2E-${ctx.runTag}-${suffix}`,
    publish_immediately: true,
    lots,
  };
}

function requireCase(ctx) {
  if (ctx.caseId) return true;
  check("есть питомец из шага 5", false, "шаг пропущен");
  return false;
}

async function verifyAfterRestart(base, ctx, auth) {
  await step("12. Перезапуск сервера: данные на месте", async () => {
    const page = await http(base, "GET", "/");
    check("после рестарта каталог открывается", page.status === 200, page.status);
    if (!requireCase(ctx)) return;
    const res = await http(base, "GET", `/api/cases/${ctx.caseId}`);
    const c = res.body?.case;
    check("добавленный питомец сохранился", res.status === 200 && c?.pet_name === ctx.petName, res.body ?? res.status);
    check("оплаты сохранились: сбор закрыт на 40 BYN", c?.status === "closed" && c?.paid_kop === 4000, { status: c?.status, paid: c?.paid_kop });
    check("отклик «Забрать в семью» сохранился", c?.adoption_count === ctx.adoptionCount, { before: ctx.adoptionCount, after: c?.adoption_count });
    const report = await http(base, "GET", "/api/report");
    check("итог в отчёте тот же", report.body?.stats?.total_collected_kop === ctx.collectedAfter, { before: ctx.collectedAfter, after: report.body?.stats?.total_collected_kop });
  });

  if (ctx.photoUrl && ctx.abandonedPhotoUrl && ctx.photoDbPath) {
    await step("12a. Фото после перезапуска и очистка брошенных черновиков", async () => {
      const current = await http(base, "GET", ctx.photoUrl);
      check("фото привязанного питомца сохранилось после рестарта", current.status === 200, current.status);
      const { default: Database } = await import("better-sqlite3");
      const db = new Database(ctx.photoDbPath, { fileMustExist: true });
      try {
        db.prepare("UPDATE pet_photos SET created_at = ? WHERE id IN (?, ?)")
          .run(Date.now() - 48 * 60 * 60 * 1000, ctx.photoUrl.split("/").at(-1), ctx.abandonedPhotoUrl.split("/").at(-1));
      } finally {
        db.close();
      }
      const fresh = await http(base, "POST", "/api/pet-photo", { rawBody: TEST_JPEG, headers: { "content-type": "image/jpeg" } });
      check("после очистки можно сохранить новое фото", fresh.status === 201, fresh.status);
      ctx.freshPhotoUrl = fresh.body?.url;
      const [old, linked] = await Promise.all([http(base, "GET", ctx.abandonedPhotoUrl), http(base, "GET", ctx.photoUrl)]);
      check("старый черновик удалён, связанное фото сохранилось", old.status === 404 && linked.status === 200, { old: old.status, linked: linked.status });

      const shared = await http(base, "POST", "/api/pet-photo", { rawBody: TEST_JPEG, headers: { "content-type": "image/jpeg" } });
      if (!check("фото для проверки удаления загружено", shared.status === 201, shared.status)) return;
      const sharedCtx = { ...ctx, photoUrl: shared.body.url };
      const oneLot = [{ title: "Приём и осмотр", category: "Диагностика", amount_kop: 1500 }];
      const first = await http(base, "POST", "/api/cases", { json: newPetBody(sharedCtx, "photo-a", oneLot) });
      const second = await http(base, "POST", "/api/cases", { json: newPetBody(sharedCtx, "photo-b", oneLot) });
      if (!check("два сбора могут ссылаться на одно фото", first.status === 201 && second.status === 201, [first.status, second.status])) return;
      const headers = { "x-demo-key": auth.key };
      const removeFirst = await http(base, "DELETE", `/api/admin/cases/${first.body.case.id}`, { headers });
      const kept = await http(base, "GET", sharedCtx.photoUrl);
      check("удаление одного сбора сохраняет общее фото", removeFirst.status === 200 && kept.status === 200, [removeFirst.status, kept.status]);
      const replaceLast = await http(base, "PATCH", `/api/admin/cases/${second.body.case.id}`, {
        json: { photo_url: "/fixtures/pet-cat-1.svg" }, headers,
      });
      const removed = await http(base, "GET", sharedCtx.photoUrl);
      check("замена последней ссылки удаляет фото немедленно", replaceLast.status === 200 && removed.status === 404, [replaceLast.status, removed.status]);
      const staleEdit = await http(base, "PATCH", `/api/admin/cases/${second.body.case.id}`, {
        json: { photo_url: sharedCtx.photoUrl }, headers,
      });
      check("редактор не может вернуть удалённое фото", staleEdit.status === 409 && isCleanError(staleEdit), staleEdit.status);

      const own = await http(base, "POST", "/api/pet-photo", { rawBody: TEST_JPEG, headers: { "content-type": "image/jpeg" } });
      if (!check("новое фото для единственного сбора загружено", own.status === 201, own.status)) return;
      const attach = await http(base, "PATCH", `/api/admin/cases/${second.body.case.id}`, {
        json: { photo_url: own.body.url }, headers,
      });
      const deleteLast = await http(base, "DELETE", `/api/admin/cases/${second.body.case.id}`, { headers });
      const gone = await http(base, "GET", own.body.url);
      check("удаление последней карточки немедленно удаляет её фото", attach.status === 200 && deleteLast.status === 200 && gone.status === 404, [attach.status, deleteLast.status, gone.status]);
    });
  }

  await step("13. «Сбросить демо» перед показом", async () => {
    const res = await http(base, "POST", "/api/demo/reset", { json: {}, headers: { "x-demo-key": auth.key } });
    check("сброс с X-Demo-Key → 200", res.status === 200 && res.body?.ok === true, res.body ?? res.status);
    const list = await http(base, "GET", "/api/cases");
    const cases = list.body?.cases ?? [];
    check("тестовые питомцы удалены", !cases.some((c) => c.pet_name?.startsWith("E2E")), cases.map((c) => c.pet_name));
    check("сид восстановлен", cases.length === ctx.seedCount, { expected: ctx.seedCount, got: cases.length });
    if (ctx.photoUrl && ctx.freshPhotoUrl && ctx.photoDbPath) {
      const previous = await Promise.all([ctx.photoUrl, ctx.freshPhotoUrl].map((url) => http(base, "GET", url)));
      check("сброс закрывает старые URL и опубликованных, и брошенных фото", previous.every((r) => r.status === 404), previous.map((r) => r.status));
      const { default: Database } = await import("better-sqlite3");
      const db = new Database(ctx.photoDbPath, { fileMustExist: true, readonly: true });
      try {
        const { bytes } = db.prepare("SELECT COALESCE(SUM(length(jpeg)), 0) AS bytes FROM pet_photos").get();
        check("сброс возвращает всю квоту фото", bytes === 0, bytes);
      } finally {
        db.close();
      }
      const stale = await http(base, "POST", "/api/cases", {
        json: newPetBody(ctx, "stale", [{ title: "Тест фото", category: "Диагностика", amount_kop: 1500 }]),
      });
      check("кейс с фото из прошлого демо отклонён", stale.status === 409 && isCleanError(stale), stale.status);
    }
    ctx.resetEpoch = res.body?.demo_epoch;
  });

  await step("14. Старая форма не отправляет отклик другому питомцу", async () => {
    if (!requireCase(ctx)) return;
    if (!check("сброс увеличил номер поколения демо", Number.isInteger(ctx.resetEpoch) && ctx.resetEpoch > ctx.caseEpoch)) return;

    const path = `/api/cases/${ctx.caseId}`;
    const missing = await http(base, "POST", `${path}/adopt`, { json: { demo_epoch: ctx.resetEpoch } });
    check("несуществующий ID в текущем демо → 404", missing.status === 404 && isCleanError(missing), missing.body ?? missing.status);

    const replacement = await http(base, "POST", "/api/cases", {
      json: newPetBody({ ...ctx, photoUrl: undefined, petName: "E2E Новый питомец" }, "reset", [
        { title: "E2E: осмотр", category: "Диагностика", amount_kop: 1500 },
      ]),
    });
    const newPet = replacement.body?.case;
    if (!check("другой питомец получил тот же ID в новом демо",
      replacement.status === 201 && newPet?.id === ctx.caseId && newPet.demo_epoch === ctx.resetEpoch && newPet.pet_name !== ctx.petName,
      newPet ?? replacement.status)) return;

    const stale = await http(base, "POST", `${path}/adopt`, { json: { demo_epoch: ctx.caseEpoch } });
    check("отклик из старого демо → 409", stale.status === 409 && isCleanError(stale), stale.body ?? stale.status);
    const missingEpoch = await http(base, "POST", `${path}/adopt`, { json: {} });
    check("отклик без номера поколения → 400", missingEpoch.status === 400 && isCleanError(missingEpoch), missingEpoch.body ?? missingEpoch.status);
    const afterRejects = (await http(base, "GET", path)).body?.case?.adoption_count;
    check("отклики нового питомца не изменились", afterRejects === newPet.adoption_count, afterRejects);

    const fresh = await http(base, "POST", `${path}/adopt`, { json: { demo_epoch: newPet.demo_epoch } });
    check("отклик из текущего демо → 201", fresh.status === 201, fresh.body ?? fresh.status);
    const afterFresh = (await http(base, "GET", path)).body?.case?.adoption_count;
    check("ровно один актуальный отклик сохранён", afterFresh === newPet.adoption_count + 1, afterFresh);
  });
}

// ---------------------------------------------------------------------------
// --self-host: свой next start на временной БД
// ---------------------------------------------------------------------------

async function freePort() {
  const srv = net.createServer();
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  const { port } = srv.address();
  srv.close();
  await once(srv, "close");
  return port;
}

function startServer(port, dbPath, auth) {
  const nextBin = path.join(PROJECT_ROOT, "node_modules", "next", "dist", "bin", "next");
  // переменные окружения сильнее .env.local: Next не перезаписывает уже заданные
  const child = spawn(process.execPath, [nextBin, "start", "-p", String(port), "-H", "127.0.0.1"], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, DB_PATH: dbPath, DEMO_PIN: auth.pin, DEMO_KEY: auth.key, NODE_ENV: "production" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  // промис создаём сразу: событие exit может прийти раньше, чем его начнут ждать
  const exited = once(child, "exit").catch(() => {});
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  return {
    exited,
    log: () => log,
    // убитый сигналом процесс имеет exitCode === null, но signalCode !== null
    running: () => child.exitCode === null && child.signalCode === null,
    kill: (signal) => child.kill(signal),
  };
}

async function stopServer(server) {
  let timer;
  if (server.running()) {
    server.kill("SIGTERM");
    timer = setTimeout(() => server.kill("SIGKILL"), 10_000);
  }
  await server.exited;
  clearTimeout(timer);
}

async function waitReady(base, server, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !aborting) {
    if (!server.running()) throw new Error(`next start завершился:\n${server.log()}`);
    try {
      const res = await fetch(`${base}/api/cases`, { signal: AbortSignal.timeout(5_000) });
      if (res.ok) return;
    } catch {
      // ещё не слушает порт
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  if (!aborting) throw new Error(`сервер не ответил за ${timeoutMs / 1000} с:\n${server.log()}`);
}

async function selfHosted() {
  if (!fs.existsSync(path.join(PROJECT_ROOT, ".next", "BUILD_ID"))) {
    console.error(color.red("Нет production-сборки. Сначала: npm run build"));
    process.exit(1);
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lapa-e2e-"));
  const dbPath = path.join(tmpDir, "acceptance.db");
  // свои одноразовые PIN и ключ: тест проверяет и отказ, и успешный вход, не зная боевых значений
  const auth = { pin: String(randomInt(100_000, 1_000_000)), key: randomBytes(16).toString("hex") };
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  console.log(`Сервер: ${base} · временная БД: ${dbPath}`);

  let server = null;
  let cleanupPromise = null;
  // одна очистка на все пути выхода: обычное завершение, ошибка, Ctrl+C, SIGTERM
  const cleanup = () =>
    (cleanupPromise ??= (async () => {
      if (server) await stopServer(server);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    })());

  const onSignal = (signal, exitCode) => {
    if (aborting) return;
    aborting = true;
    console.error(color.yellow(`\n${signal}: останавливаю сервер и удаляю временную БД…`));
    // process.exit обходит finally, поэтому выходим только после очистки
    cleanup().finally(() => process.exit(exitCode));
  };
  process.once("SIGINT", () => onSignal("SIGINT", 130));
  process.once("SIGTERM", () => onSignal("SIGTERM", 143));

  const launch = async () => {
    if (aborting) return false;
    server = startServer(port, dbPath, auth);
    await waitReady(base, server);
    return !aborting;
  };

  try {
    if (!(await launch())) return;
    const ctx = await runScenario(base, { isolated: true, auth, dbPath });
    if (aborting) return;

    console.log(`\n${color.bold("— перезапуск сервера —")}`);
    await stopServer(server);
    if (!(await launch())) return;
    await verifyAfterRestart(base, ctx, auth);
  } finally {
    await cleanup();
  }
}

// ---------------------------------------------------------------------------

async function main() {
  console.log(color.bold("ЛапаКлиринг · приёмочный прогон сценария жюри"));
  if (SELF_HOST) {
    await selfHosted();
  } else {
    const base = (process.env.BASE_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
    console.log(`Сервер: ${base} — одноразовый стенд: тест оставит в его БД питомца «E2E …», оплаты и отклик`);
    try {
      await fetch(`${base}/api/cases`, { signal: AbortSignal.timeout(5_000) });
    } catch {
      console.error(color.red(`Сервер ${base} не отвечает. Запустите npm run dev / npm run start или используйте --self-host.`));
      process.exit(1);
    }
    await runScenario(base, { isolated: false });
  }
  if (aborting) return; // выход с кодом сигнала сделает onSignal после очистки

  const summary = `${tally.pass} прошло · ${tally.fail} провалено · ${tally.warn} предупреждений · ${tally.skip} пропущено`;
  console.log(`\n${tally.fail === 0 ? color.green(color.bold(`ИТОГ: ${summary}`)) : color.red(color.bold(`ИТОГ: ${summary}`))}`);
  process.exit(tally.fail === 0 ? 0 : 1);
}

main().catch((err) => {
  if (aborting) return;
  console.error(color.red(err?.stack ?? String(err)));
  process.exit(1);
});
