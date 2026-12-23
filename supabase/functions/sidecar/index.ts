// Supabase Edge Function entry (Deno). Wires real services into the pure app in
// ./src and is the only file that imports from npm.
//
// Secrets (Supabase dashboard → Edge Functions → Secrets, or entered by an admin in the
// app under Settings → เชื่อมระบบ, which keeps them in Supabase Vault; the dashboard wins):
//   SIDECAR_LINE_CHANNEL_SECRET, SIDECAR_LINE_CHANNEL_ACCESS_TOKEN   Messaging API channel of the sales OA
//   ANTHROPIC_API_KEY                                                Claude API
// Optional:
//   SIDECAR_ADMIN_KEY             any long random string; mints staff tokens with POST /api/admin/staff
//   SIDECAR_TELEGRAM_BOT_TOKEN    the shop's Telegram bot (BotFather): staff alerts and invites, no LINE quota
//   SIDECAR_PROFILE               "retail" (default) or "real_estate": stage names, card fields, prompts
//   SIDECAR_LIFF_CHANNEL_ID       LINE Login channel id, lets staff sign in from the LIFF page
//   SIDECAR_MODEL                 defaults to the profile's model (retail claude-opus-5-5, real_estate claude-haiku-5-5)
//   SIDECAR_DEBOUNCE_MS           defaults to 8000
//   SIDECAR_FORWARD_WEBHOOK_URL   https URL that every verified webhook call is relayed to, unchanged,
//                                 for a second system on the same LINE channel (one channel, one webhook URL)
//   SIDECAR_APP_URL               the staff web app (https); LINE alerts to staff link to it
//
// Optional, for the Facebook Page (Messenger); both can be entered in the app instead:
//   SIDECAR_FB_PAGE_TOKEN, SIDECAR_FB_APP_SECRET   Page access token and the Meta app's secret
//   Webhook: <function url>/webhook/messenger, verify token shown under Settings → เชื่อมระบบ
//
// Function secrets are shared by every function in the project, and this project's
// `line-webhook` / `line-send` functions already use LINE_CHANNEL_SECRET and
// LINE_CHANNEL_ACCESS_TOKEN for another LINE channel. Sidecar therefore reads its own
// names and never falls back to those, so connecting it cannot repoint or break them.
// SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SUPABASE_DB_URL are provided by Supabase.

import postgres from "npm:postgres@3.4.5";
import Anthropic from "npm:@anthropic-ai/sdk@1.12.0";
import { createClient } from "npm:@supabase/supabase-js@2";

import { handle } from "./src/router.ts";
import { BrainError, createBrain } from "./src/brain.ts";
import { defaultModel } from "./src/profiles.ts";
import type { Brain, Deps } from "./src/types.ts";
import { sha256Hex } from "./src/util.ts";
import { recordUsage } from "./src/repo.ts";

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

const env = (name: string): string => Deno.env.get(name) ?? "";

const REQUIRED = ["SIDECAR_LINE_CHANNEL_SECRET", "SIDECAR_LINE_CHANNEL_ACCESS_TOKEN", "ANTHROPIC_API_KEY"];

const BUCKET = "sidecar-media";

// One connection per function instance. Transaction-mode poolers do not support
// prepared statements, so they are off.
let sqlClient: ReturnType<typeof postgres> | null = null;
function sql() {
  sqlClient ??= postgres(env("SUPABASE_DB_URL"), { prepare: false, max: 1, idle_timeout: 20 });
  return sqlClient;
}

const db: Deps["db"] = {
  async query(text, params = []) {
    const rows = await sql().unsafe(text, params as never[]);
    return { rows: [...rows] };
  },
};

const supabase = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const storage: Deps["storage"] = {
  async upload(path, bytes, contentType) {
    const { error } = await supabase.storage.from(BUCKET).upload(path, bytes, { contentType, upsert: true });
    if (error) throw new Error(`Storage upload failed: ${error.message}`);
  },
  async signedUrl(path, expiresSec) {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, expiresSec);
    if (error || !data) throw new Error(`Signed URL failed: ${error?.message ?? "no data"}`);
    return data.signedUrl;
  },
};

const lineHeaders = (token?: string) => ({ Authorization: `Bearer ${token ?? deps.env.LINE_CHANNEL_ACCESS_TOKEN}` });

const line: Deps["line"] = {
  async getProfile(userId) {
    const res = await fetch(`https://api.line.me/v2/bot/profile/${encodeURIComponent(userId)}`, { headers: lineHeaders() });
    if (!res.ok) return null;
    const body = await res.json();
    return { displayName: body.displayName, pictureUrl: body.pictureUrl };
  },
  async getContent(messageId) {
    const res = await fetch(
      `https://api-data.line.me/v2/bot/message/${encodeURIComponent(messageId)}/content`,
      { headers: lineHeaders() },
    );
    if (!res.ok) throw new Error(`LINE content ${messageId}: HTTP ${res.status}`);
    return {
      bytes: new Uint8Array(await res.arrayBuffer()),
      contentType: res.headers.get("content-type") ?? "image/jpeg",
    };
  },
  async verifyIdToken(idToken) {
    const clientId = env("SIDECAR_LIFF_CHANNEL_ID");
    if (!clientId) return null;
    const res = await fetch("https://api.line.me/oauth2/v2.1/verify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ id_token: idToken, client_id: clientId }),
    });
    if (!res.ok) return null;
    const body = await res.json();
    return typeof body.sub === "string" ? { sub: body.sub, name: body.name } : null;
  },
  // Staff alerts. A push counts toward the OA's monthly message quota; a reply does not.
  async push(to, text) {
    await lineSend("https://api.line.me/v2/bot/message/push", { to, messages: [{ type: "text", text }] });
  },
  async reply(replyToken, text) {
    await lineSend("https://api.line.me/v2/bot/message/reply", { replyToken, messages: [{ type: "text", text }] });
  },
  async basicId() {
    if (basicIdCache !== undefined) return basicIdCache;
    const res = await fetch("https://api.line.me/v2/bot/info", { headers: lineHeaders() });
    if (!res.ok) return null;
    const body = await res.json();
    const id = typeof body.basicId === "string" ? body.basicId : null;
    basicIdCache = id;
    return id;
  },
};

let basicIdCache: string | null | undefined;

async function lineSend(url: string, body: unknown): Promise<void> {
  const res = await fetch(url, {
    method: "POST",
    headers: { ...lineHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`LINE ${new URL(url).pathname}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
}

const notConfigured = async (): Promise<never> => {
  throw new BrainError("bad_output", "ANTHROPIC_API_KEY is not set");
};

function makeBrain(apiKey: string): Brain {
  if (!apiKey) return { analyzeConversation: notConfigured, analyzeImage: notConfigured };
  return createBrain(
    // The card is filled in the background, so a slow call only delays it; cap it
    // well inside the edge function's background-task window.
    new Anthropic({ apiKey, timeout: 60_000, maxRetries: 2 }),
    {
      model: env("SIDECAR_MODEL") || defaultModel(env("SIDECAR_PROFILE")),
      // Token counts per day, for the cost report in Settings and the bot's /usage.
      onUsage: (usage) => {
        recordUsage(db, new Date(), usage).catch((err) => console.error("[sidecar] recording AI usage failed", err));
      },
    },
  );
}

// Relays a verified LINE webhook call to a second system, byte for byte, so the
// receiver can check the same signature. Only https targets are accepted.
function forwardUrl(): string | null {
  try {
    const url = new URL(env("SIDECAR_FORWARD_WEBHOOK_URL"));
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}
const relayTo = forwardUrl();
if (env("SIDECAR_FORWARD_WEBHOOK_URL") && !relayTo) {
  console.error("[sidecar] SIDECAR_FORWARD_WEBHOOK_URL is not an https URL; relaying is off");
}

const forward: Deps["forward"] = relayTo
  ? async (rawBody, signature) => {
    const res = await fetch(relayTo, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-line-signature": signature },
      body: rawBody,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Relay answered HTTP ${res.status}`);
  }
  : undefined;

// ---- secrets entered in the app, kept in Supabase Vault ----

const TELEGRAM_TOKEN = "SIDECAR_TELEGRAM_BOT_TOKEN";
// Facebook Page (Messenger). Optional: without both, the Messenger channel is off.
const FB_PAGE_TOKEN = "SIDECAR_FB_PAGE_TOKEN";
const FB_APP_SECRET = "SIDECAR_FB_APP_SECRET";
const VAULT_NAMES = [...REQUIRED, TELEGRAM_TOKEN, FB_PAGE_TOKEN, FB_APP_SECRET]; // the vault secret is named like the dashboard secret
let telegramToken = "";
let vaultValues: Record<string, string> = {};
let vaultReadAt = 0;
let brainKey = "";
let messengerKey = "";

async function readVault(): Promise<Record<string, string>> {
  const { rows } = await db.query(
    `select name, decrypted_secret from vault.decrypted_secrets
      where name in ('SIDECAR_LINE_CHANNEL_SECRET', 'SIDECAR_LINE_CHANNEL_ACCESS_TOKEN', 'ANTHROPIC_API_KEY',
                     'SIDECAR_TELEGRAM_BOT_TOKEN', 'SIDECAR_FB_PAGE_TOKEN', 'SIDECAR_FB_APP_SECRET')`,
  );
  return Object.fromEntries(rows.map((r: { name: string; decrypted_secret: string }) => [r.name, r.decrypted_secret ?? ""]));
}

const value = (name: string): string => env(name) || vaultValues[name] || "";

// Re-reads the vault at most every 30 seconds while something is missing, and
// applies what it finds. With every secret in the dashboard it never queries.
async function refreshSecrets(force = false): Promise<void> {
  const needVault = VAULT_NAMES.some((name) => !env(name));
  if (needVault && (force || Date.now() - vaultReadAt > 30_000)) {
    vaultReadAt = Date.now();
    try {
      vaultValues = await readVault();
    } catch (err) {
      console.error("[sidecar] reading secrets from Vault failed", err);
    }
  }
  deps.env.LINE_CHANNEL_SECRET = value("SIDECAR_LINE_CHANNEL_SECRET");
  if (deps.env.LINE_CHANNEL_ACCESS_TOKEN !== value("SIDECAR_LINE_CHANNEL_ACCESS_TOKEN")) basicIdCache = undefined;
  deps.env.LINE_CHANNEL_ACCESS_TOKEN = value("SIDECAR_LINE_CHANNEL_ACCESS_TOKEN");
  const key = value("ANTHROPIC_API_KEY");
  if (key !== brainKey) {
    brainKey = key;
    deps.brain = makeBrain(key);
  }
  const tg = value(TELEGRAM_TOKEN);
  if (tg !== telegramToken) {
    telegramToken = tg;
    deps.telegram = tg ? makeTelegram(tg) : undefined;
  }
  const pageToken = value(FB_PAGE_TOKEN);
  const appSecret = value(FB_APP_SECRET);
  if (`${pageToken}|${appSecret}` !== messengerKey) {
    messengerKey = `${pageToken}|${appSecret}`;
    deps.messenger = pageToken && appSecret ? makeMessenger(pageToken, appSecret) : undefined;
  }
  deps.missing = REQUIRED.filter((name) => !value(name));
}

// ---- Facebook Page (Messenger Platform) ----
//
// Calls carry no version in the path, so Meta serves the oldest version the app
// still supports and nothing here expires on a schedule.
const GRAPH = "https://graph.facebook.com";

async function graph(path: string, token: string, init?: { method?: string; body?: unknown }): Promise<any> {
  const res = await fetch(`${GRAPH}${path}`, {
    method: init?.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, ...(init?.body ? { "Content-Type": "application/json" } : {}) },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = body?.error ?? {};
    throw new Error(`Graph HTTP ${res.status} (#${e.code ?? "?"}) subcode ${e.error_subcode ?? "-"}: ${String(e.message ?? "").slice(0, 160)}`);
  }
  return body;
}

// Attachments are downloaded only from Meta's own hosts.
const META_MEDIA_HOST = /(^|\.)(fbcdn\.net|fbsbx\.com|facebook\.com)$/i;

function makeMessenger(pageToken: string, appSecret: string): NonNullable<Deps["messenger"]> {
  let page: Promise<string | null> | undefined;
  return {
    appSecret,
    async send(psid, text) {
      const body = await graph("/me/messages", pageToken, {
        method: "POST",
        body: { recipient: { id: psid }, messaging_type: "RESPONSE", message: { text } },
      });
      return typeof body.message_id === "string" ? body.message_id : null;
    },
    async getProfile(psid) {
      try {
        const body = await graph(`/${encodeURIComponent(psid)}?fields=first_name,last_name,profile_pic`, pageToken);
        const name = [body.first_name, body.last_name].filter(Boolean).join(" ").trim();
        return name ? { displayName: name, pictureUrl: body.profile_pic } : null;
      } catch {
        return null; // the app has no access to profiles yet
      }
    },
    async getContent(url) {
      const target = new URL(url);
      if (target.protocol !== "https:" || !META_MEDIA_HOST.test(target.hostname)) throw new Error("Attachment host is not Meta's");
      const res = await fetch(target, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`Messenger attachment: HTTP ${res.status}`);
      return { bytes: new Uint8Array(await res.arrayBuffer()), contentType: res.headers.get("content-type") ?? "image/jpeg" };
    },
    pageName() {
      page ??= graph("/me?fields=name", pageToken).then((b) => (typeof b.name === "string" ? b.name : null)).catch(() => null);
      return page;
    },
  };
}

// Asks Meta to send this Page's messages (and the echoes of its replies) to the app's webhook.
async function subscribePage(pageToken: string): Promise<void> {
  await graph("/me/subscribed_apps?subscribed_fields=messages,message_echoes", pageToken, { method: "POST" });
}

// ---- Telegram bot ----

function telegramApi(token: string, method: string, body?: unknown): Promise<Response> {
  return fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(10_000),
  });
}

async function telegramUsername(token: string): Promise<string | null> {
  const res = await telegramApi(token, "getMe");
  if (!res.ok) return null;
  const body = await res.json();
  return typeof body?.result?.username === "string" ? body.result.username : null;
}

// Derived from the bot token, so nothing else has to be stored.
const telegramSecret = async (token: string) => (await sha256Hex("sidecar-telegram:" + token)).slice(0, 48);

function makeTelegram(token: string): NonNullable<Deps["telegram"]> {
  let username: string | null | undefined;
  return {
    async send(chatId, text, button) {
      const res = await telegramApi(token, "sendMessage", {
        chat_id: chatId, text, disable_web_page_preview: true,
        ...(button ? { reply_markup: { inline_keyboard: [[button]] } } : {}),
      });
      if (!res.ok) throw new Error(`Telegram sendMessage: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    },
    async username() {
      if (username === undefined || username === null) username = await telegramUsername(token);
      return username;
    },
    webhookSecret: () => telegramSecret(token),
  };
}

// Points the bot's webhook at this function. Called when an admin saves the token.
async function connectTelegram(token: string): Promise<void> {
  const url = `${env("SUPABASE_URL")}/functions/v1/sidecar/telegram`;
  const res = await telegramApi(token, "setWebhook", {
    url, secret_token: await telegramSecret(token), allowed_updates: ["message"], drop_pending_updates: true,
  });
  if (!res.ok) throw new Error(`Telegram setWebhook: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  await telegramApi(token, "setMyCommands", {
    commands: [
      { command: "login", description: "รับลิงก์เข้าแอปใหม่" },
      { command: "invite", description: "เชิญพนักงาน (แอดมิน): /invite ชื่อ" },
      { command: "team", description: "ดูทีม (แอดมิน)" },
      { command: "usage", description: "ค่าใช้จ่าย AI รายวัน (แอดมิน)" },
      { command: "adduser", description: "สร้างผู้ใช้ + รหัสผ่าน (แอดมิน): /adduser ชื่อ" },
      { command: "resetpw", description: "ออกรหัสผ่านใหม่ (แอดมิน): /resetpw ชื่อ" },
      { command: "password", description: "ขอรหัสผ่านใหม่ของตัวเอง" },
      { command: "remove", description: "ปิดบัญชีพนักงาน (แอดมิน): /remove ชื่อ" },
    ],
  }).catch(() => {});
}

const secrets: Deps["secrets"] = {
  async status() {
    return Object.fromEntries(VAULT_NAMES.map((name) => [name, !!value(name)]));
  },
  async save(values) {
    for (const [name, secret] of Object.entries(values)) {
      if (!VAULT_NAMES.includes(name)) continue;
      const { rows } = await db.query(`select id from vault.secrets where name = $1`, [name]);
      if (rows[0]) await db.query(`select vault.update_secret($1::uuid, $2)`, [rows[0].id, secret]);
      else await db.query(`select vault.create_secret($1, $2, 'Sidecar: entered in the app')`, [secret, name]);
    }
    await refreshSecrets(true);
    if (values[TELEGRAM_TOKEN]) await connectTelegram(values[TELEGRAM_TOKEN]);
    if (values[FB_PAGE_TOKEN]) {
      await subscribePage(values[FB_PAGE_TOKEN]).catch((err) => console.error("[sidecar] subscribing the Page failed", err));
    }
  },
  async checkPageToken(token) {
    try {
      const body = await graph("/me?fields=id,name,category", token);
      // A user token answers too, but has no category: only a Page token is accepted.
      return typeof body.name === "string" && body.category ? body.name : null;
    } catch {
      return null;
    }
  },
  checkTelegramToken: (token) => telegramUsername(token).catch(() => null),
  async checkAnthropicKey(key) {
    try {
      const res = await fetch("https://api.anthropic.com/v1/models?limit=1", {
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
        signal: AbortSignal.timeout(10_000),
      });
      return res.status !== 401 && res.status !== 403;
    } catch {
      return true; // Anthropic unreachable: do not block saving over a network problem
    }
  },
  async checkLineToken(token) {
    const res = await fetch("https://api.line.me/v2/bot/info", { headers: lineHeaders(token) });
    if (!res.ok) return null;
    const body = await res.json();
    return typeof body.basicId === "string" && body.basicId ? body.basicId : "(OA)";
  },
};

const deps: Deps = {
  db,
  env: {
    LINE_CHANNEL_SECRET: "",
    LINE_CHANNEL_ACCESS_TOKEN: "",
    SIDECAR_ADMIN_KEY: env("SIDECAR_ADMIN_KEY"),
    LIFF_CHANNEL_ID: env("SIDECAR_LIFF_CHANNEL_ID") || undefined,
    DEBOUNCE_MS: env("SIDECAR_DEBOUNCE_MS") || undefined,
    PROFILE: env("SIDECAR_PROFILE") || undefined,
    FORWARD_WEBHOOK_URL: relayTo ?? undefined,
    APP_URL: env("SIDECAR_APP_URL") || undefined,
  },
  forward,
  line,
  storage,
  brain: makeBrain(""),
  secrets,
  defer(promise) {
    const guarded = promise.catch((err) => console.error("[sidecar] background task failed", err));
    if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(guarded);
  },
  // Training-log copies (Google Sheets through Apps Script, Lark Base through its webhook).
  // Apps Script answers a POST with a redirect to the result, which fetch follows.
  async post(url, body) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 120)}`);
  },
  now: () => new Date(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  missing: [...REQUIRED],
  log: (message, detail) => console.error(`[sidecar] ${message}`, detail ?? ""),
};

Deno.serve(async (req) => {
  await refreshSecrets();
  return handle(req, deps);
});
