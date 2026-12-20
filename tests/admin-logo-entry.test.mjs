import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const regularClick = {
  button: 0, detail: 1, isTrusted: true, defaultPrevented: false,
  altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
};

async function loadCounter() {
  const ts = (await import("typescript")).default;
  const source = await readFile(new URL("../src/components/adminLogoClicks.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return (await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`)).advanceAdminLogoClicks;
}

test("the public nav and catalog hide staff routes, keeping the real homepage link", async () => {
  const nav = await readFile(new URL("../src/components/Navbar.tsx", import.meta.url), "utf8");
  const catalog = await readFile(new URL("../src/components/case/CatalogView.tsx", import.meta.url), "utf8");
  const normalItems = nav.split("const items = [")[1].split("];")[0];
  assert.doesNotMatch(normalItems, /["']\/(admin|upload|clinic|demo)["']/);
  assert.match(nav, /<Link\s+href=["']\/["']/);
  assert.doesNotMatch(catalog, /href=["']\/(admin|upload|clinic|demo)["']/);
});

test("only the fifth regular click in 3 seconds opens the chooser and resets the sequence", async () => {
  const advance = await loadCounter();
  let sequence = null;
  for (const now of [0, 100, 200, 300]) {
    const next = advance(sequence, regularClick, now);
    assert.equal(next.openMenu, false);
    sequence = next.sequence;
  }
  assert.deepEqual(advance(sequence, regularClick, 3000), { sequence: null, openMenu: true });
  assert.equal(advance(null, regularClick, 3010).openMenu, false);
});

test("a gap outside the window starts over instead of accumulating clicks", async () => {
  const advance = await loadCounter();
  let sequence = null;
  for (const now of [0, 100, 200, 300]) sequence = advance(sequence, regularClick, now).sequence;
  assert.deepEqual(advance(sequence, regularClick, 3001), {
    sequence: { startedAt: 3001, count: 1 }, openMenu: false,
  });
});

test("untracked keyboard, modified, middle/right, untrusted or cancelled clicks do not open the chooser", async () => {
  const advance = await loadCounter();
  let sequence = null;
  for (const now of [0, 100, 200, 300]) sequence = advance(sequence, regularClick, now).sequence;
  for (const special of [
    { detail: 0 }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true },
    { button: 1 }, { button: 2 }, { isTrusted: false }, { defaultPrevented: true },
  ]) {
    assert.deepEqual(advance(sequence, { ...regularClick, ...special }, 400), {
      sequence: null, openMenu: false,
    });
  }
});

test("five individually armed Enter activations work, but an unarmed repeat clears the count", async () => {
  const advance = await loadCounter();
  const enterClick = { ...regularClick, detail: 0 };
  let sequence = null;
  for (const now of [0, 100, 200, 300]) sequence = advance(sequence, enterClick, now, true).sequence;
  assert.equal(advance(sequence, enterClick, 500, true).openMenu, true);
  assert.deepEqual(advance(sequence, enterClick, 500), { sequence: null, openMenu: false });
});

test("the native modal chooser contains exactly the four existing routes", async () => {
  const nav = await readFile(new URL("../src/components/Navbar.tsx", import.meta.url), "utf8");
  const staffItems = nav.split("const staffItems = [")[1].split("];")[0];
  const routes = [...staffItems.matchAll(/\["(\/[^"]+)",/g)].map(([, route]) => route);
  assert.deepEqual(routes.sort(), ["/admin", "/clinic", "/demo", "/upload"]);
  assert.match(nav, /<dialog\s+ref=\{staffDialog\}\s+aria-labelledby="staff-menu-title"/);
  assert.match(nav, /if \(next\.openMenu && dialog && !dialog\.open\) \{\s+dialog\.showModal\(\);\s+event\.preventDefault\(\);/);
  assert.match(nav, /onNavigate=\{closeStaffDialog\}/);
});
