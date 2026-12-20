import assert from "node:assert/strict";
import test from "node:test";
import { readConfig, runBot } from "../scripts/telegram-bot.mjs";

const token = "111111:test-only-secret";
const webAppUrl = "https://stage.product-demo.net/pets";
const origin = "https://192.0.2.10:8443"; // RFC 5737 documentation address, never contacted.
const response = (code, result, extra) => ({
  status: code,
  ok: code >= 200 && code < 300,
  json: async () => code === 200 ? {ok: true, result} : {ok: false, error_code: code, ...extra},
});
const update = (id, type, text = "/start") => ({update_id: id, message: {text, chat: {type, id: id + 100}}});

function harness(handler, onSleep = () => {}) {
  const ctl = new AbortController(), requests = [], delays = [], logs = [];
  const opts = {
    signal: ctl.signal,
    fetcher: async (url, params) => {
      assert.equal(new URL(url).origin, "https://api.telegram.org");
      const method = url.split("/").at(-1), payload = JSON.parse(params.body);
      requests.push([method, payload]);
      assert.equal(params.redirect, "error");
      return handler(method, payload, ctl, params.signal);
    },
    sleep: async (ms, signal) => {
      delays.push(ms);
      await onSleep(ctl);
      signal.throwIfAborted();
    },
    log: {info: m => logs.push(m), warn: m => logs.push(m)},
  };
  return {requests, delays, logs, go: () => runBot({token,webAppUrl}, opts)};
}

test("public domain remains available; invalid/mismatched IP, HTTP, userinfo fail closed", () => {
  const valid = (url, trusted = "") => readConfig({TELEGRAM_BOT_TOKEN: token, TELEGRAM_WEB_APP_URL: url, TELEGRAM_WEB_APP_TRUSTED_ORIGINS: trusted});
  assert.equal(valid(webAppUrl).webAppUrl, webAppUrl);
  assert.equal(valid(origin + "/staging", origin).webAppUrl, origin + "/staging");
  assert.equal(valid("https://[2001:db8::1]:8443/staging", "https://[2001:db8::1]:8443").webAppUrl, "https://[2001:db8::1]:8443/staging");
  for (const [url, trusted] of [
    [origin, ""], [origin, "https://192.0.2.10"], [origin, origin + "/staging"],
    [origin, origin + "/./"], [origin, origin + "?foo=bar"], [origin, origin + ", http://192.0.2.10"],
    ["http://192.0.2.10:8443", origin], ["https://user@192.0.2.10:8443", origin],
    ["https://app.localhost", ""], ["https://app.home.arpa", ""],
  ]) assert.throws(() => valid(url, trusted), /TELEGRAM_WEB_APP/);
});

test("retries getWebhookInfo and setChatMenuButton on rate limits", async () => {
  let webhooks = 0, buttons = 0;
  const h = harness((method, body, ct) => {
    if (method === "getWebhookInfo") return ++webhooks === 1 ? response(429, null, {parameters:{retry_after: 3}}) : response(200,{url:""});
    if (method === "setChatMenuButton") {
      assert.equal(body.menu_button.web_app.url, webAppUrl);
      assert.match(body.menu_button.text,/ЛапаКлиринг/);
      return ++buttons === 1 ? response(429, null, {parameters:{retry_after: 5}}) : response(200,true);
    }
    assert.equal(method,"getUpdates"); ct.abort(); return response(200,[]);
  });
  await h.go();
  assert.deepEqual(h.delays,[3000,5000]);
  assert.deepEqual(h.requests.map(([m])=>m), ["getWebhookInfo","getWebhookInfo","setChatMenuButton","setChatMenuButton","getUpdates"]);
});

test("retries transient fetch errors and 5xx at startup without recording raw payloads", async () => {
  let first = true, second = true;
  const h = harness((method, _body, ct) => {
    if (method === "getWebhookInfo" && first) { first = false; throw new Error(token); }
    if (method === "getWebhookInfo") return response(200,{url:""});
    if (method === "setChatMenuButton" && second) { second = false; return response(503,null,{description:token}); }
    if (method === "setChatMenuButton") return response(200,true);
    ct.abort(); return response(200,[]);
  });
  await h.go();
  assert.equal(h.delays.length,2);
  assert.ok(h.delays.every(ms=>ms>0&&ms<=30000));
  assert.ok(!h.logs.join("\n").includes(token));
});

test("startup retries are bounded and refuse excessive server retry_after", async () => {
  const ordinary = harness(() => response(502, null, {description:token}));
  await assert.rejects(ordinary.go(), e => /getWebhookInfo/.test(e.message) && !e.message.includes(token));
  assert.ok(ordinary.requests.length >= 2 && ordinary.requests.length <= 6);
  const excessive = harness(() => response(429,null,{parameters:{retry_after:99_999_999}}));
  await assert.rejects(excessive.go(), /getWebhookInfo/);
  assert.deepEqual(excessive.delays,[]);
});

test("abort during startup retry stops before any second request", async () => {
  const h = harness(() => response(429,null,{parameters:{retry_after:6}}), ct => ct.abort());
  await h.go();
  assert.equal(h.requests.length,1);
  assert.deepEqual(h.delays,[6000]);
});

test("production wait observes cancellation without actually sleeping", async () => {
  const ctl = new AbortController();
  const seen = [];
  await runBot({token,webAppUrl}, {
    signal: ctl.signal,
    fetcher: async (_url, params) => {
      seen.push(params.signal);
      return response(429,null,{parameters:{retry_after:30}});
    },
    log: {info: () => {}, warn: () => setImmediate(() => ctl.abort())},
  });
  assert.equal(seen.length,1);
  assert.ok(seen[0].aborted);
});

test("existing webhook and 409 conflict fail without clearing webhook or polling again", async () => {
  const webhook = harness(() => response(200,{url:`https://fake.net/${token}`}));
  await assert.rejects(webhook.go(), e => /webhook/.test(e.message) && !e.message.includes(token));
  assert.deepEqual(webhook.requests.map(([m])=>m),["getWebhookInfo"]);
  const conflict = harness(method => method === "getWebhookInfo" ? response(200,{url:""})
    : method === "setChatMenuButton" ? response(200,true) : response(409,null));
  await assert.rejects(conflict.go(),/long polling/);
  assert.equal(conflict.requests.at(-1)[0],"getUpdates");
  assert.deepEqual(conflict.delays,[]);
});

test("only private /start sends the app button; known per-chat failures do not block later updates", async () => {
  let polls = 0;
  const h = harness((method, body, ct) => {
    if (method === "getWebhookInfo") return response(200,{url:""});
    if (method === "setChatMenuButton") return response(200,true);
    if (method === "getUpdates") {
      if (++polls === 1) return response(200,[update(20,"group"), update(21,"private","не команда"), update(22,"private"), update(23,"private"), update(24,"private","/start demo")]);
      assert.equal(body.offset,25);
      ct.abort(); return response(200,[]);
    }
    assert.equal(method,"sendMessage");
    assert.equal(body.parse_mode, "HTML");
    assert.equal(body.reply_markup.inline_keyboard[0][0].web_app.url, webAppUrl);
    assert.equal(body.reply_markup.inline_keyboard[0][0].icon_custom_emoji_id, "5258179403652801593");
    assert.match(body.text,/ЛапаКлиринг/);
    assert.match(body.text,/<tg-emoji emoji-id="5258179403652801593">❤️<\/tg-emoji>/);
    if (body.chat_id === 122) return response(400,null,{description:"Bad Request: chat not found"});
    if (body.chat_id === 123) return response(403,null,{description:"Forbidden: bot was blocked by the user"});
    return response(200,{message_id:33});
  });
  await h.go();
  assert.deepEqual(h.requests.filter(([m])=>m==="sendMessage").map(([,body])=>body.chat_id), [122,123,124]);
  assert.deepEqual(h.delays,[]);
});

test("falls back to plain button when Telegram rejects custom emoji on inline button", async () => {
  let polls = 0;
  let sends = 0;
  const h = harness((method, body, ct) => {
    if (method === "getWebhookInfo") return response(200,{url:""});
    if (method === "setChatMenuButton") return response(200,true);
    if (method === "getUpdates") {
      if (++polls > 1) { ct.abort(); return response(200,[]); }
      return response(200,[update(20,"private")]);
    }
    sends += 1;
    if (sends === 1) {
      assert.equal(body.reply_markup.inline_keyboard[0][0].icon_custom_emoji_id, "5258179403652801593");
      return response(400,null,{description:"Bad Request: CUSTOM_EMOJI_INVALID"});
    }
    assert.equal(body.reply_markup.inline_keyboard[0][0].icon_custom_emoji_id, undefined);
    assert.equal(body.reply_markup.inline_keyboard[0][0].web_app.url, webAppUrl);
    return response(200,{message_id:34});
  });
  await h.go();
  assert.equal(sends,2);
});

test("unrecognized chat errors fail visibly without skipping later updates or leaking descriptions", async () => {
  let polls = 0;
  const h = harness((method, _body, ct) => {
    if (method === "getWebhookInfo") return response(200,{url:""});
    if (method === "setChatMenuButton") return response(200,true);
    if (method === "getUpdates") {
      if (++polls > 1) { ct.abort(); return response(200,[]); }
      return response(200,[update(20,"private"),update(21,"private")]);
    }
    return response(400,null,{description:`Bad Request: invalid button (${token})`});
  });
  await assert.rejects(h.go(), e => /sendMessage/.test(e.message) && !e.message.includes(token));
  assert.equal(h.requests.filter(([m])=>m==="sendMessage").length,1);
  assert.deepEqual(h.delays,[]);
});
