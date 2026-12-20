import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { once } from "node:events";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import test from "node:test";

const DEV_PIN = "2026";
const DEV_KEY = "lapa-demo-key";
const fixture = {
  DEMO_PIN: String(randomInt(100_000, 1_000_000)),
  DEMO_KEY: randomBytes(18).toString("hex"),
};

async function authResponses(env, attempts) {
  const ts = (await import("typescript")).default;
  const source = await readFile(new URL("../src/lib/env.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const url = `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { isAuthorizedDemoRequest } from ${JSON.stringify(url)};
    const attempts = ${JSON.stringify(attempts)};
    console.log(JSON.stringify(attempts.map(({key, pin, bodyPin}) =>
      isAuthorizedDemoRequest(new Headers({
        ...(key && {"x-demo-key": key}), ...(pin && {"x-demo-pin": pin}),
      }), bodyPin)
    )));
  `], { env, encoding: "utf8" });
  assert.equal(child.status, 0, "test child completed");
  return JSON.parse(child.stdout);
}

const attempts = [
  {}, { key: DEV_KEY }, { pin: DEV_PIN }, { bodyPin: DEV_PIN },
  { key: fixture.DEMO_KEY }, { pin: fixture.DEMO_PIN }, { bodyPin: fixture.DEMO_PIN },
];

test("production fails closed for missing, partial and published development credentials", async () => {
  for (const [label, variables] of [
    ["missing", {}],
    ["blank", { DEMO_PIN: " ", DEMO_KEY: " " }],
    ["only-pin", { DEMO_PIN: fixture.DEMO_PIN }],
    ["only-key", { DEMO_KEY: fixture.DEMO_KEY }],
    ["published-pin", { ...fixture, DEMO_PIN: DEV_PIN }],
    ["published-key", { ...fixture, DEMO_KEY: DEV_KEY }],
    ["swapped-dev-values", { DEMO_PIN: DEV_KEY, DEMO_KEY: DEV_PIN }],
    ["case-variant-dev-key", { ...fixture, DEMO_KEY: DEV_KEY.toUpperCase() }],
  ]) {
    assert.deepEqual(await authResponses({ NODE_ENV: "production", ...variables }, [
      ...attempts,
      { pin: variables.DEMO_PIN }, { key: variables.DEMO_KEY },
    ]), Array(9).fill(false), label);
  }
});

test("production with two explicit test credentials accepts either supported channel", async () => {
  assert.deepEqual(await authResponses({ NODE_ENV: "production", ...fixture }, attempts), [
    false, false, false, false, true, true, true,
  ]);
});

test("only explicit development mode uses the documented local fallback", async () => {
  assert.deepEqual(await authResponses({ NODE_ENV: "development" }, attempts), [
    false, true, true, true, false, false, false,
  ]);
  assert.deepEqual(await authResponses({ NODE_ENV: "test" }, attempts), Array(7).fill(false));
  assert.deepEqual(await authResponses({}, attempts), Array(7).fill(false));
});

test("production HTTP catalog stays public and admin reads fail closed without setup", { timeout: 30_000 }, async () => {
  async function check(variables, expected) {
    const listener = net.createServer();
    listener.listen(0, "127.0.0.1");
    await once(listener, "listening");
    const { port } = listener.address();
    await new Promise((resolve) => listener.close(resolve));

    const dir = await mkdtemp(join(os.tmpdir(), "lapa-demo-auth-test-"));
    const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
      env: {
        NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1",
        DB_PATH: join(dir, "test.sqlite"), DEMO_PIN: "", DEMO_KEY: "", ...variables,
      },
      stdio: "ignore",
    });
    try {
      const base = `http://127.0.0.1:${port}`;
      let publicResult;
      for (let i = 0; i < 30; i++) {
        try {
          publicResult = await fetch(base + "/api/cases");
          if (publicResult.ok) break;
        } catch { /* Wait for the isolated process. */ }
        if (server.exitCode !== null) break;
        await sleep(250);
      }
      assert.equal(publicResult?.status, 200);
      assert.ok((await publicResult.json()).cases.length > 0);
      assert.equal((await fetch(base + "/api/admin/overview")).status, 401);
      assert.equal((await fetch(base + "/api/admin/overview", {
        headers: { "X-Demo-Pin": expected === 200 ? fixture.DEMO_PIN : DEV_PIN },
      })).status, expected);
      assert.equal((await fetch(base + "/api/admin/overview", {
        headers: { "X-Demo-Key": expected === 200 ? fixture.DEMO_KEY : DEV_KEY },
      })).status, expected);
    } finally {
      if (server.exitCode === null && server.signalCode === null) {
        const exited = once(server, "exit");
        server.kill();
        await exited;
      }
      await rm(dir, { recursive: true, force: true });
    }
  }

  await check({}, 401);
  await check({ DEMO_PIN: DEV_PIN, DEMO_KEY: DEV_KEY }, 401);
  await check(fixture, 200);
});
