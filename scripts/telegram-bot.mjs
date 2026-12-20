import { isIP } from "node:net";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const label = "Открыть «ЛапаКлиринг»";
const pollSeconds = 25;
const startupAttempts = 5;
const maxStartupRetrySeconds = 120;

// Verified custom emoji IDs from https://t.me/addemoji/tgmacicons
export const TG_MAC_EMOJI = Object.freeze({
  heart: { id: "5258179403652801593", fallback: "❤️" },
  coin: { id: "5258368777350816286", fallback: "🪙" },
  verified: { id: "5260726538302660868", fallback: "✅" },
  report: { id: "5258391025281408576", fallback: "📈" },
  info: { id: "5258503720928288433", fallback: "ℹ️" },
});

function tgEmoji(icon) {
  return `<tg-emoji emoji-id="${icon.id}">${icon.fallback}</tg-emoji>`;
}

export function buildStartMessage() {
  return [
    `<b>${tgEmoji(TG_MAC_EMOJI.heart)} ЛапаКлиринг</b>`,
    "",
    "<blockquote>" +
      `${tgEmoji(TG_MAC_EMOJI.coin)} Оплачивайте конкретные процедуры напрямую на расчётный счёт ветклиники по ЕРИП\n\n` +
      `${tgEmoji(TG_MAC_EMOJI.verified)} Счета проходят проверку УНП и AI-антифрод — без личных карт и пересборов\n\n` +
      `${tgEmoji(TG_MAC_EMOJI.report)} Прозрачный отчёт и выписка по каждому питомцу в реальном времени` +
    "</blockquote>",
    "",
    `${tgEmoji(TG_MAC_EMOJI.info)} <i>Оплата в демоверсии без списания денег.</i>`,
  ].join("\n");
}

function parseHttpsUrl(raw) {
  if (!/^https:\/\//i.test(raw) || /[\s\\]/.test(raw)) return null;
  try {
    const url = new URL(raw);
    // URL normalizes empty userinfo away; reject even that form explicitly.
    const authority = raw.slice(8).split(/[/?#]/, 1)[0];
    if (!authority || authority.includes("@") || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

function hostname(url) {
  return url.hostname.replace(/\.$/, "").replace(/^\[|\]$/g, "");
}

function trustedIpOrigins(raw) {
  if (!raw?.trim()) return new Set();
  return new Set(raw.split(",").map((value) => {
    const entry = value.trim();
    const url = parseHttpsUrl(entry);
    if (!url || !isIP(hostname(url)) || !/^https:\/\/[^/?#]+\/?$/i.test(entry)) {
      throw new Error("TELEGRAM_WEB_APP_TRUSTED_ORIGINS: укажите точные HTTPS-origin IP-адресов, без пути, запроса или учётных данных.");
    }
    return url.origin;
  }));
}

function publicDnsName(host) {
  return host.includes(".") &&
    host.split(".").every(part => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(part)) &&
    !/(?:^|\.)(?:localhost|local|test|invalid|example|internal|lan|home\.arpa)$/i.test(host);
}

export function readConfig(env = process.env) {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token || !/^[1-9]\d*:[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error("Задайте TELEGRAM_BOT_TOKEN в окружении. Не добавляйте его в Git.");
  }

  const url = parseHttpsUrl(env.TELEGRAM_WEB_APP_URL?.trim() ?? "");
  if (!url) throw new Error("TELEGRAM_WEB_APP_URL должен быть HTTPS-адресом без учётных данных.");
  const host = hostname(url);
  const trusted = trustedIpOrigins(env.TELEGRAM_WEB_APP_TRUSTED_ORIGINS);
  if (isIP(host) ? !trusted.has(url.origin) : !publicDnsName(host)) {
    throw new Error("TELEGRAM_WEB_APP_URL должен вести на публичный HTTPS-домен или точно разрешённый HTTPS-origin IP-адреса.");
  }
  return { token, webAppUrl: url.href };
}

const perChatDescriptions = new Map([
  [400, new Set(["bad request: chat not found"])],
  [403, new Set([
    "forbidden: bot was blocked by the user",
    "forbidden: user is deactivated",
    "forbidden: bot can't initiate conversation with a user",
  ])],
]);

class TelegramError extends Error {
  constructor(method, code, retryAfter, httpStatus, description) {
    super(`Telegram ${method}: код ${code ?? "неизвестен"}.`);
    this.code = code;
    this.retryAfter = Number.isSafeInteger(retryAfter) && retryAfter > 0 ? retryAfter : 0;
    this.transient = code === 429 || httpStatus === 429 ||
      (code >= 500 && code < 600) || (httpStatus >= 500 && httpStatus < 600);
    // Store only the classification, never Telegram's description or request content.
    this.perChat = method === "sendMessage" && typeof description === "string" &&
      perChatDescriptions.get(code)?.has(description.trim().toLowerCase()) === true;
    this.customEmojiRejected = method === "sendMessage" && code === 400 &&
      typeof description === "string" && /(?:custom.?emoji|premium)/i.test(description);
  }
}

class TelegramTransportError extends Error {
  constructor(method) {
    super(`Telegram ${method}: нет ответа от сервера.`);
  }
}

function canRetryStartup(error) {
  return error instanceof TelegramTransportError ||
    (error instanceof TelegramError && error.code !== 409 && error.transient);
}

function backoffSeconds(failures) {
  return Math.min(30, 2 ** Math.min(failures, 5));
}

function pollingConflict() {
  return new Error("Уже запущен другой экземпляр бота или настроен webhook. Для long polling нужен один экземпляр.");
}

export async function runBot(
  { token, webAppUrl },
  {
    signal = new AbortController().signal,
    fetcher = globalThis.fetch,
    log = console,
    sleep = (ms, waitSignal) => delay(ms, undefined, { signal: waitSignal }),
  } = {}
) {
  const web_app = { url: webAppUrl };

  async function api(method, payload = {}) {
    try {
      signal.throwIfAborted();
      const deadline = AbortSignal.timeout((method === "getUpdates" ? pollSeconds + 12 : 12) * 1000);
      const response = await fetcher(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        redirect: "error",
        signal: AbortSignal.any([signal, deadline]),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.ok !== true) {
        throw new TelegramError(
          method,
          Number.isInteger(data?.error_code) ? data.error_code : response.status,
          data?.parameters?.retry_after,
          response.status,
          data?.description
        );
      }
      return data.result;
    } catch (error) {
      if (signal.aborted || error instanceof TelegramError) throw error;
      // Never log the request URL, response body, token or message content.
      throw new TelegramTransportError(method);
    }
  }

  async function startup(method, payload) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await api(method, payload);
      } catch (error) {
        if (signal.aborted) throw error;
        if (error instanceof TelegramError && error.code === 409) throw pollingConflict();
        if (attempt >= startupAttempts || !canRetryStartup(error)) throw error;
        const waitSeconds = Math.max(
          backoffSeconds(attempt), error instanceof TelegramError ? error.retryAfter : 0
        );
        // Never retry before Telegram's limit. An excessive wait is a clear startup failure.
        if (waitSeconds > maxStartupRetrySeconds) throw error;
        log.warn(`Telegram ${method}: временный сбой. Повтор через ${waitSeconds} сек.`);
        await sleep(waitSeconds * 1000, signal);
      }
    }
  }

  try {
    const webhook = await startup("getWebhookInfo");
    if (typeof webhook?.url !== "string") {
      throw new Error("Telegram getWebhookInfo: неожиданный ответ.");
    }
    if (webhook.url) {
      throw new Error("У бота уже настроен webhook. Используйте отдельного бота для long polling.");
    }
    const menuSet = await startup("setChatMenuButton", {
      menu_button: { type: "web_app", text: label, web_app },
    });
    if (menuSet !== true) throw new Error("Telegram setChatMenuButton: неожиданный ответ.");
    log.info("Бот «ЛапаКлиринг» запущен. В личном чате доступна команда /start.");

    let offset;
    let failures = 0;
    while (!signal.aborted) {
      try {
        const updates = await api("getUpdates", {
          offset,
          timeout: pollSeconds,
          allowed_updates: ["message"],
        });
        if (!Array.isArray(updates)) throw new Error("Telegram getUpdates: неожиданный ответ.");
        for (const update of updates) {
          if (signal.aborted) break;
          if (!Number.isSafeInteger(update?.update_id)) continue;
          const message = update.message;
          if (
            message?.chat?.type === "private" &&
            Number.isSafeInteger(message.chat.id) &&
            typeof message.text === "string" &&
            /^\/start(?:@[A-Za-z0-9_]+)?(?:\s|$)/i.test(message.text)
          ) {
            try {
              const startText = buildStartMessage();
              try {
                await api("sendMessage", {
                  chat_id: message.chat.id,
                  text: startText,
                  parse_mode: "HTML",
                  reply_markup: {
                    inline_keyboard: [[{
                      text: label,
                      web_app,
                      icon_custom_emoji_id: TG_MAC_EMOJI.heart.id,
                      style: "primary",
                    }]],
                  },
                });
              } catch (error) {
                if (!(error instanceof TelegramError) || !error.customEmojiRejected) throw error;
                await api("sendMessage", {
                  chat_id: message.chat.id,
                  text: startText,
                  parse_mode: "HTML",
                  reply_markup: { inline_keyboard: [[{ text: label, web_app }]] },
                });
              }
            } catch (error) {
              // A blocked bot or a chat that disappeared must not block other updates.
              if (!(error instanceof TelegramError) || !error.perChat || error.transient) throw error;
              log.warn(error.message);
            }
          }
          offset = Math.max(offset ?? 0, update.update_id + 1);
        }
        failures = 0;
      } catch (error) {
        if (signal.aborted) break;
        if (error instanceof TelegramError && error.code === 409) {
          throw pollingConflict();
        }
        if (error instanceof TelegramError && !error.transient) throw error;
        failures += 1;
        const backoff = backoffSeconds(failures);
        const waitSeconds = Math.max(backoff, error instanceof TelegramError ? error.retryAfter : 0);
        log.warn(`Не удалось обработать обновления. Повтор через ${waitSeconds} сек.`);
        await sleep(Math.min(waitSeconds * 1000, 2_147_483_647), signal);
      }
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const controller = new AbortController();
  for (const event of ["SIGINT", "SIGTERM"]) {
    process.once(event, () => controller.abort());
  }
  try {
    await runBot(readConfig(), { signal: controller.signal });
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Не удалось запустить бота.");
    process.exitCode = 1;
  }
}
