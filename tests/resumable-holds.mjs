import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

// Keep this browser-storage unit test usable on Node 20 without a TS loader.
const source = await readFile(new URL("../src/components/case/resumableHolds.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
});
let importCount = 0;
const loadFresh = () => import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}#${++importCount}`);

function storage() {
  const data = new Map();
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
    key: index => Array.from(data.keys())[index] ?? null,
    get length() { return data.size; },
  };
}

const now = Date.parse("2026-12-20T08:00:00Z");
const heldUntil = new Date(now + 600_000).toISOString();
const lot = { id: 17, status: "held", held_until: heldUntil };
const item = { id: 2, demo_epoch: 3, created_at: "2026-12-20", status: "active", lots: [lot] };
const hold = {
  caseId: item.id, epoch: item.demo_epoch, caseCreatedAt: item.created_at, lotId: lot.id,
  holdToken: "fixture-hold-token", idempotencyKey: "fixture-payment-key", heldUntil,
};

test("reload uses the same payment key after an ambiguous network failure", async () => {
  globalThis.sessionStorage = storage();
  const initial = await loadFresh();
  initial.saveHold(hold);
  const reloaded = await loadFresh();
  assert.deepEqual(reloaded.getOwnHold(item, lot, now + 20_000), hold);
  assert.equal(reloaded.getOwnHold(item, { ...lot, status: "open" }, now)?.idempotencyKey, hold.idempotencyKey);
  reloaded.pruneHolds({ ...item, lots: [{ ...lot, status: "paid" }] }, now);
  assert.equal(sessionStorage.length, 0);
});

test("fresh tab, reused IDs, and another hold cannot use the private token", async () => {
  const firstTab = storage();
  globalThis.sessionStorage = firstTab;
  const holds = await loadFresh();
  holds.saveHold(hold);
  assert.equal(holds.getOwnHold({ ...item, demo_epoch: 4 }, lot, now), undefined);
  assert.equal(holds.getOwnHold({ ...item, created_at: "2026-12-21" }, lot, now), undefined);
  assert.equal(holds.getOwnHold(item, { ...lot, held_until: new Date(now + 599_999).toISOString() }, now), undefined);
  globalThis.sessionStorage = storage();
  const other = await loadFresh();
  assert.equal(other.getOwnHold(item, lot, now), undefined);
  globalThis.sessionStorage = firstTab;
  assert.deepEqual(holds.getOwnHold(item, lot, now), hold);
});

test("expiry, reset, and deleted cases clean up storage without clearing unrelated holds", async () => {
  globalThis.sessionStorage = storage();
  const holds = await loadFresh();
  holds.saveHold(hold);
  assert.equal(holds.getOwnHold(item, lot, now + 600_000), undefined);
  holds.pruneHolds(item, now + 600_000);
  assert.equal(sessionStorage.length, 0);

  holds.saveHold(hold);
  holds.pruneHolds({ ...item, demo_epoch: 4 }, now);
  assert.equal(sessionStorage.length, 0);
  holds.saveHold(hold);
  const other = { ...hold, caseId: 3 };
  holds.saveHold(other);
  holds.forgetCaseHolds(item.id);
  assert.equal(sessionStorage.length, 1);
  assert.deepEqual(holds.getOwnHold({ ...item, id: 3 }, lot, now), other);
});

test("stale callbacks do not clear a newer hold", async () => {
  globalThis.sessionStorage = storage();
  const holds = await loadFresh();
  holds.saveHold(hold);
  const newer = { ...hold, holdToken: "fixture-new-token" };
  holds.saveHold(newer);
  holds.forgetHold(hold);
  assert.deepEqual(holds.getOwnHold(item, lot, now), newer);
});
