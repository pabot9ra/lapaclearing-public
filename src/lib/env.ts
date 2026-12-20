import path from "node:path";

export function getPublicBaseUrl(): string {
  return (process.env.PUBLIC_BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
}

export function getDbPath(): string {
  const raw = process.env.DB_PATH || "data/lapaclearing.db";
  return path.isAbsolute(raw) ? raw : path.join(process.cwd(), raw);
}

const DEV_DEMO_PIN = "2026";
const DEV_DEMO_KEY = "lapa-demo-key";
const PUBLIC_DEV_CREDENTIALS = new Set([DEV_DEMO_PIN, DEV_DEMO_KEY]);

function getDemoAuthConfig(): { pin: string; key: string } | null {
  const pin = process.env.DEMO_PIN?.trim();
  const key = process.env.DEMO_KEY?.trim();

  if (process.env.NODE_ENV === "development") {
    return { pin: pin || DEV_DEMO_PIN, key: key || DEV_DEMO_KEY };
  }
  // An incomplete configuration must not leave the other credential usable.
  if (!pin || !key || PUBLIC_DEV_CREDENTIALS.has(pin.toLowerCase()) ||
      PUBLIC_DEV_CREDENTIALS.has(key.toLowerCase())) {
    return null;
  }
  return { pin, key };
}

export function isDemoAuthConfigured(): boolean {
  return getDemoAuthConfig() !== null;
}

export function isAuthorizedDemoRequest(headers: Headers, bodyPin?: string): boolean {
  const auth = getDemoAuthConfig();
  if (!auth) return false;

  const keyHeader = headers.get("x-demo-key")?.trim();
  const pinHeader = headers.get("x-demo-pin")?.trim();
  const pin = (bodyPin || pinHeader || "").trim();
  return keyHeader === auth.key || pin === auth.pin;
}
