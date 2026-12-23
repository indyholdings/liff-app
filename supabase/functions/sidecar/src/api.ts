// Staff API. Every route needs a staff token (or a LIFF id token bound to a
// staff row), except minting a token, which needs the admin key.

import type { Channel, Deps, Lead, Order, Staff, Stage, TopicStatus } from "./types.ts";
import {
  CHANNELS, LOCKABLE_FIELDS, MEDIA_CATEGORIES, ORDER_STATUSES, PAYMENT_METHODS, STAGES, TOPIC_STATUSES,
} from "./types.ts";
import * as repo from "./repo.ts";
import { analyseLead, analyseLeadsWithoutCard } from "./agent.ts";
import { buildOrderSummary } from "./summary.ts";
import { cleanDetail, getProfile } from "./profiles.ts";
import { usageReport } from "./usage.ts";
import { appUrl, DEFAULT_REMIND_MINUTES, remindMinutes } from "./notify.ts";
import { closeWithReply, httpsUrl, REASON_LABELS, STATUS_LABELS, SYNC_SETTINGS, syncTopics } from "./training.ts";
import { VERIFY_SETTING } from "./messenger.ts";
import { credentialsText, hashPassword, issueCredentials, login, verifyPassword } from "./auth.ts";
import {
  badRequest, cleanText, HttpError, isoOrNull, normalizePhone, notFound, ok, randomToken,
  round2, sha256Hex, timingSafeEqual, uniqueStrings,
} from "./util.ts";

type Handler = (ctx: Ctx) => Promise<Response>;
interface Ctx { req: Request; url: URL; deps: Deps; params: string[]; staff: Staff; body: Record<string, unknown>; }

async function authenticate(req: Request, deps: Deps): Promise<Staff> {
  const header = req.headers.get("authorization") ?? "";
  const bearer = /^Bearer\s+(.+)$/i.exec(header)?.[1]?.trim();
  if (bearer) {
    const staff = await repo.staffByTokenHash(deps.db, await sha256Hex(bearer));
    if (staff) return staff;
    throw new HttpError("unauthorized", "Unknown staff token");
  }
  const idToken = req.headers.get("x-line-id-token");
  if (idToken) {
    const identity = await deps.line.verifyIdToken(idToken);
    const staff = identity ? await repo.staffByLineUser(deps.db, identity.sub) : null;
    if (staff) return staff;
    throw new HttpError("unauthorized", "This LINE account is not linked to a staff member");
  }
  throw new HttpError("unauthorized", "Staff token required");
}

async function readBody(req: Request): Promise<Record<string, unknown>> {
  if (req.method === "GET" || req.method === "DELETE") return {};
  const text = await req.text();
  if (!text.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw badRequest("Body is not JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw badRequest("Body must be a JSON object");
  return parsed as Record<string, unknown>;
}

function intParam(value: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw badRequest("Invalid id");
  return n;
}

function money(value: unknown, field: string, fallback: number): number {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw badRequest(`${field} must be a number of 0 or more`);
  return round2(n);
}

async function requireLead(deps: Deps, id: number): Promise<Lead> {
  const lead = await repo.leadById(deps.db, id);
  if (!lead) throw notFound("Lead not found");
  return lead;
}

function publicOrder(order: repo.OrderWithFlag | null): Order | null {
  if (!order) return null;
  const { staff_edited: _flag, ...rest } = order;
  return rest;
}

async function bundle(deps: Deps, lead: Lead, match: "chat_id" | "id") {
  const [notes, mediaRows, order, messages, samePhone] = await Promise.all([
    repo.listNotes(deps.db, lead.id),
    repo.listMedia(deps.db, lead.id),
    repo.currentOrder(deps.db, lead.id),
    repo.recentMessages(deps.db, lead.id, 30),
    lead.phone ? repo.leadsWithPhone(deps.db, lead.phone, lead.id) : Promise.resolve([]),
  ]);
  const media = await Promise.all(mediaRows.map((row) => repo.toMedia(row, (path, expires) => deps.storage.signedUrl(path, expires))));
  return {
    lead, match, candidates: [], notes, media, order: publicOrder(order),
    messages: messages.map((m) => ({
      id: m.id, direction: m.direction, type: m.type, text: m.text, media_id: m.media_id, sent_at: m.sent_at,
      channel: m.channel ?? "line", staff_name: m.staff_name ?? null, status: m.status ?? "sent",
    })),
    same_phone: samePhone,
  };
}

const emptyBundle = (candidates: unknown[]) => ({
  lead: null, match: "none", candidates, notes: [], media: [], order: null, messages: [], same_phone: [],
});

// ---- handlers ----

const me: Handler = async ({ staff }) => ok({ staff });

const config: Handler = async ({ deps }) => ok({ config: getProfile(deps.env.PROFILE) });

const staffList: Handler = async ({ deps }) => ok({ staff: await repo.listStaff(deps.db) });

const leadsList: Handler = async ({ url, deps }) => {
  const stage = url.searchParams.get("stage") || undefined;
  if (stage && !(STAGES as readonly string[]).includes(stage)) throw badRequest("Unknown stage");
  const channel = url.searchParams.get("channel") || undefined;
  if (channel && !(CHANNELS as readonly string[]).includes(channel)) throw badRequest("Unknown channel");
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 200);
  const offset = Math.max(Number(url.searchParams.get("offset")) || 0, 0);
  const result = await repo.listLeads(deps.db, {
    stage: stage as Stage | undefined,
    q: url.searchParams.get("q")?.trim() || undefined,
    due: url.searchParams.get("due") === "1",
    takeover: url.searchParams.get("takeover") === "1",
    channel: channel as Channel | undefined,
    limit, offset, now: deps.now(),
  });
  return ok(result);
};

const leadGet: Handler = async ({ deps, params }) => ok(await bundle(deps, await requireLead(deps, intParam(params[0])), "id"));

const leadByChat: Handler = async ({ url, deps, params }) => {
  let chatId: string;
  try {
    chatId = decodeURIComponent(params[0]);
  } catch {
    throw badRequest("Invalid chat id");
  }
  const lead = await repo.leadByChat(deps.db, chatId);
  if (lead) return ok(await bundle(deps, lead, "chat_id"));
  const name = url.searchParams.get("name")?.trim();
  return ok(emptyBundle(name ? await repo.leadsByDisplayName(deps.db, name) : []));
};

const leadPatch: Handler = async ({ deps, params, body }) => {
  const lead = await requireLead(deps, intParam(params[0]));
  const patch: Record<string, unknown> = {};
  const locked = new Set(lead.locked_fields);

  for (const field of ["full_name", "address", "postcode"] as const) {
    if (body[field] === undefined) continue;
    if (body[field] !== null && typeof body[field] !== "string") throw badRequest(`${field} must be text`);
    patch[field] = cleanText(body[field], 500);
  }
  if (body.phone !== undefined) {
    if (body.phone === null || body.phone === "") patch.phone = null;
    else {
      const phone = normalizePhone(body.phone);
      if (!phone) throw badRequest("phone does not look like a Thai phone number");
      patch.phone = phone;
    }
  }
  if (body.stage !== undefined) {
    if (!(STAGES as readonly string[]).includes(body.stage as string)) throw badRequest("Unknown stage");
    patch.stage = body.stage;
  }
  for (const field of ["tags", "interests"] as const) {
    if (body[field] === undefined) continue;
    if (!Array.isArray(body[field])) throw badRequest(`${field} must be a list`);
    patch[field] = uniqueStrings(body[field], 30);
  }
  if (body.assignee_id !== undefined) {
    if (body.assignee_id === null) patch.assignee_id = null;
    else {
      const assignee = Number.isInteger(body.assignee_id) ? await repo.staffById(deps.db, body.assignee_id as number) : null;
      if (!assignee) throw badRequest("Unknown assignee");
      patch.assignee_id = assignee.id;
    }
  }
  if (body.follow_up_at !== undefined) {
    if (body.follow_up_at === null || body.follow_up_at === "") patch.follow_up_at = null;
    else {
      const when = isoOrNull(body.follow_up_at);
      if (!when) throw badRequest("follow_up_at must be a date");
      patch.follow_up_at = when;
    }
  }

  // Profile fields: keys are merged, an empty value removes the key. The same
  // lock rule applies, under the name details.<key>.
  if (body.details !== undefined) {
    if (!body.details || typeof body.details !== "object" || Array.isArray(body.details)) {
      throw badRequest("details must be an object");
    }
    const fields = new Map(getProfile(deps.env.PROFILE).detail_fields.map((f) => [f.key, f]));
    const details = { ...(lead.details ?? {}) };
    for (const [key, raw] of Object.entries(body.details as Record<string, unknown>)) {
      const field = fields.get(key);
      if (!field) throw badRequest(`Unknown detail: ${key}`);
      if (raw === null || (typeof raw === "string" && !raw.trim())) {
        delete details[key];
        locked.delete(`details.${key}`);
        continue;
      }
      const value = cleanDetail(field, raw);
      if (!value) {
        throw badRequest(field.type === "select" ? `details.${key} is not one of the listed values` : `details.${key} must be text`);
      }
      details[key] = value;
      locked.add(`details.${key}`);
    }
    patch.details = details;
  }

  // A staff edit wins over the agent from now on. Clearing a field hands it back.
  for (const field of LOCKABLE_FIELDS) {
    if (!(field in patch)) continue;
    if (patch[field] === null) locked.delete(field);
    else locked.add(field);
  }
  if (Array.isArray(body.unlock)) for (const field of body.unlock) locked.delete(String(field));
  patch.locked_fields = [...locked];

  await repo.updateLead(deps.db, lead.id, patch, deps.now());
  return ok({ lead: await repo.leadById(deps.db, lead.id) });
};

const leadLinkChat: Handler = async ({ deps, params, body }) => {
  const lead = await requireLead(deps, intParam(params[0]));
  const chatId = cleanText(body.chat_id, 200);
  if (!chatId) throw badRequest("chat_id is required");
  await repo.linkChat(deps.db, lead.id, chatId, deps.now());
  return ok({ lead: await repo.leadById(deps.db, lead.id) });
};

const leadAnalyze: Handler = async ({ deps, params }) => {
  const lead = await requireLead(deps, intParam(params[0]));
  await analyseLead(deps, lead.id);
  return ok(await bundle(deps, (await repo.leadById(deps.db, lead.id))!, "id"));
};

// ---- replying from the app, and takeover ----

function sentPreview(text: string): string {
  return ("↩ " + text.replace(/\s+/g, " ")).slice(0, 80);
}

// Sends a text to the customer on the channel they wrote on, and keeps it in the
// conversation with the sender's name. On LINE a push counts toward the OA's monthly
// message quota. The send is the admin's real answer, so it closes the takeover and
// fills the training log.
const SEND_FAILED = "ส่งไม่สำเร็จ ข้อความยังไม่ถึงลูกค้า ลองส่งอีกครั้ง";

async function sendOnChannel(deps: Deps, lead: Lead, text: string): Promise<string | null> {
  if (lead.channel === "messenger") {
    const messenger = deps.messenger;
    const psid = await repo.identityOf(deps.db, lead.id, "messenger");
    if (!messenger || !psid) {
      throw new HttpError("not_configured", "ยังไม่ได้เชื่อม Facebook Page จึงส่งข้อความไม่ได้ (แอดมิน: ตั้งค่า → เชื่อมระบบ)");
    }
    try {
      return await messenger.send(psid, text);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      // Meta only lets a Page answer within 24 hours of the customer's last message.
      const late = /2018278|outside of allowed window|\(#10\)/i.test(detail);
      throw new SendError(detail, late
        ? "Facebook ไม่รับข้อความ: เกิน 24 ชั่วโมงนับจากข้อความล่าสุดของลูกค้า ต้องรอลูกค้าทักมาก่อน หรือตอบใน Meta Business Suite"
        : SEND_FAILED + " หรือตอบใน Meta Business Suite แทน");
    }
  }
  const push = deps.line.push;
  if (!push || deps.missing?.length || !lead.line_user_id) {
    throw new HttpError("not_configured", "ยังไม่ได้เชื่อม LINE OA จึงส่งข้อความไม่ได้");
  }
  try {
    await push(lead.line_user_id, text);
    return null;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new SendError(detail, /\b429\b/.test(detail)
      ? "LINE ไม่รับข้อความ: โควตาข้อความของ OA เดือนนี้หมดแล้ว ข้อความยังไม่ถึงลูกค้า"
      : SEND_FAILED + " หรือตอบใน LINE OA แทน");
  }
}

// The channel refused the message. `detail` is kept with the failed message; `message` is shown to staff.
class SendError extends HttpError {
  detail: string;
  constructor(detail: string, message: string) {
    super("send_failed", message);
    this.detail = detail;
  }
}

const messageSend: Handler = async ({ deps, params, body, staff }) => {
  const lead = await requireLead(deps, intParam(params[0]));
  const text = cleanText(body.text, lead.channel === "messenger" ? 2000 : 5000);
  if (!text) throw badRequest("พิมพ์ข้อความก่อนส่ง");
  const now = deps.now();
  const message = { lead_id: lead.id, line_message_id: null as string | null, direction: "out" as const, type: "text" as const,
    text, sent_at: now, channel: lead.channel, staff_id: staff.id, staff_name: staff.name };
  try {
    message.line_message_id = await sendOnChannel(deps, lead, text);
  } catch (err) {
    if (err instanceof SendError) {
      await repo.insertMessage(deps.db, { ...message, status: "failed", error: err.detail.slice(0, 300) });
    }
    throw err;
  }
  // On Messenger the echo of this send can arrive first and store the message; it then gets the sender's name here.
  if ((await repo.insertMessage(deps.db, message)) === null && message.line_message_id) {
    await repo.nameSender(deps.db, message.line_message_id, staff.id, staff.name);
  }
  await repo.updateLead(deps.db, lead.id, {
    last_message_at: now.toISOString(), last_message_preview: sentPreview(text), suggested_reply: null,
  }, now);
  await closeWithReply(deps, lead.id, text, staff.name, now);
  return ok(await bundle(deps, (await repo.leadById(deps.db, lead.id))!, "id"));
};

// "รับเรื่อง": the first staff member to press it owns the takeover.
const takeoverClaim: Handler = async ({ deps, params, staff }) => {
  const lead = await requireLead(deps, intParam(params[0]));
  if (!lead.takeover_at) throw badRequest("แชทนี้ไม่ได้รอ Takeover แล้ว");
  if (!(await repo.claimTakeover(deps.db, lead.id, staff.id, deps.now()))) {
    throw badRequest(`คุณ${lead.takeover_by_name ?? "คนอื่น"}รับเรื่องนี้ไปแล้ว`);
  }
  return ok(await bundle(deps, (await repo.leadById(deps.db, lead.id))!, "id"));
};

const noteAdd: Handler = async ({ deps, params, body, staff }) => {
  const lead = await requireLead(deps, intParam(params[0]));
  const text = cleanText(body.body, 5000);
  if (!text) throw badRequest("body is required");
  return ok({ note: await repo.addNote(deps.db, lead.id, text, "staff", staff.name, body.pinned === true) });
};

const noteDelete: Handler = async ({ deps, params, staff }) => {
  const by = { name: staff.name, isAdmin: staff.role === "admin" };
  if (!(await repo.deleteNote(deps.db, intParam(params[0]), by))) throw notFound("Note not found or not yours to delete");
  return ok();
};

const mediaPatch: Handler = async ({ deps, params, body }) => {
  const id = intParam(params[0]);
  const patch: { category?: (typeof MEDIA_CATEGORIES)[number]; caption?: string | null } = {};
  if (body.category !== undefined) {
    if (!(MEDIA_CATEGORIES as readonly string[]).includes(body.category as string)) throw badRequest("Unknown category");
    patch.category = body.category as (typeof MEDIA_CATEGORIES)[number];
  }
  if (body.caption !== undefined) patch.caption = cleanText(body.caption, 300);
  const row = await repo.updateMedia(deps.db, id, patch);
  if (!row) throw notFound("Media not found");
  return ok({ media: await repo.toMedia(row, (path, expires) => deps.storage.signedUrl(path, expires)) });
};

const orderPut: Handler = async ({ deps, params, body }) => {
  const lead = await requireLead(deps, intParam(params[0]));
  if (!Array.isArray(body.items)) throw badRequest("items must be a list");
  if (body.items.length > 50) throw badRequest("Too many items");
  const items = body.items.map((raw, i) => {
    const it = (raw ?? {}) as Record<string, unknown>;
    const name = cleanText(it.name, 200);
    if (!name) throw badRequest(`items[${i}].name is required`);
    const qty = Number(it.qty ?? 1);
    if (!Number.isInteger(qty) || qty <= 0 || qty > 9999) throw badRequest(`items[${i}].qty must be a whole number above 0`);
    const productId = it.product_id == null ? null : Number(it.product_id);
    if (productId !== null && (!Number.isInteger(productId) || productId <= 0)) throw badRequest(`items[${i}].product_id is invalid`);
    return { product_id: productId, name, qty, unit_price: money(it.unit_price, `items[${i}].unit_price`, 0) };
  });
  const method = body.payment_method ?? null;
  if (method !== null && !(PAYMENT_METHODS as readonly string[]).includes(method as string)) throw badRequest("Unknown payment_method");
  const deposit = body.deposit_amount == null || body.deposit_amount === "" ? null : money(body.deposit_amount, "deposit_amount", 0);
  const order = await repo.saveOpenOrder(deps.db, lead.id, {
    items,
    discount: money(body.discount, "discount", 0),
    shipping_fee: money(body.shipping_fee, "shipping_fee", 0),
    payment_method: method as (typeof PAYMENT_METHODS)[number] | null,
    deposit_amount: deposit,
    note: cleanText(body.note, 1000),
  }, true, deps.now());
  return ok({ order: publicOrder(order) });
};

const orderStatus: Handler = async ({ deps, params, body }) => {
  const existing = await repo.orderById(deps.db, intParam(params[0]));
  if (!existing) throw notFound("Order not found");
  if (!(ORDER_STATUSES as readonly string[]).includes(body.status as string)) throw badRequest("Unknown status");
  const status = body.status as (typeof ORDER_STATUSES)[number];
  const order = await repo.setOrderStatus(deps.db, existing.id, status, deps.now());
  const lead = await requireLead(deps, existing.lead_id);
  if ((status === "awaiting_payment" || status === "paid") && !lead.locked_fields.includes("stage") && lead.stage !== status) {
    await repo.updateLead(deps.db, lead.id, { stage: status }, deps.now());
  }
  return ok({ order: publicOrder(order), lead: await repo.leadById(deps.db, lead.id) });
};

const leadSummary: Handler = async ({ deps, params }) => {
  const lead = await requireLead(deps, intParam(params[0]));
  const order = await repo.currentOrder(deps.db, lead.id);
  if (!order || !order.items.length) throw notFound("This lead has no order yet");
  const profile = getProfile(deps.env.PROFILE).profile;
  return ok({ text: buildOrderSummary(order, lead, await repo.getSettings(deps.db), profile) });
};

const productsList: Handler = async ({ url, deps }) =>
  ok({
    products: await repo.listProducts(deps.db, {
      q: url.searchParams.get("q")?.trim() || undefined,
      includeInactive: url.searchParams.get("all") === "1",
    }),
  });

const productCreate: Handler = async ({ deps, body }) => {
  const name = cleanText(body.name, 200);
  if (!name) throw badRequest("name is required");
  return ok({
    product: await repo.createProduct(deps.db, {
      sku: cleanText(body.sku, 80), name, price: money(body.price, "price", 0), category: cleanText(body.category, 80),
    }),
  });
};

const productPatch: Handler = async ({ deps, params, body }) => {
  const patch: Parameters<typeof repo.updateProduct>[2] = {};
  if (body.name !== undefined) {
    const name = cleanText(body.name, 200);
    if (!name) throw badRequest("name cannot be empty");
    patch.name = name;
  }
  if (body.price !== undefined) patch.price = money(body.price, "price", 0);
  if (body.category !== undefined) patch.category = cleanText(body.category, 80);
  if (body.sku !== undefined) patch.sku = cleanText(body.sku, 80);
  if (body.active !== undefined) {
    if (typeof body.active !== "boolean") throw badRequest("active must be true or false");
    patch.active = body.active;
  }
  const product = await repo.updateProduct(deps.db, intParam(params[0]), patch);
  if (!product) throw notFound("Product not found");
  return ok({ product });
};

const settingsGet: Handler = async ({ deps }) => ok({ settings: await repo.getSettings(deps.db) });

const settingsPut: Handler = async ({ deps, body, staff }) => {
  if (staff.role !== "admin") throw new HttpError("forbidden", "Only an admin can change settings");
  const patch: Record<string, string> = {};
  for (const key of ["shop_name", "payment_instructions"] as const) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== "string") throw badRequest(`${key} must be text`);
    patch[key] = (body[key] as string).trim().slice(0, 2000);
  }
  return ok({ settings: await repo.putSettings(deps.db, patch) });
};

const staffLinkLine: Handler = async ({ req, deps, staff }) => {
  const idToken = req.headers.get("x-line-id-token");
  if (!idToken) throw badRequest("X-Line-Id-Token header is required");
  const identity = await deps.line.verifyIdToken(idToken);
  if (!identity) throw new HttpError("unauthorized", "LINE id token could not be verified");
  return ok({ staff: await repo.bindStaffLine(deps.db, staff.id, identity.sub) });
};

// ---- staff alerts in LINE ----

const NOTIFY_CODE_MINUTES = 15;

// A one-time code the staff member sends to the OA from their own LINE.
const notifyCode: Handler = async ({ deps, staff }) => {
  if (!deps.line.push) throw new HttpError("not_configured", "LINE alerts are not available on this server");
  const expires = new Date(deps.now().getTime() + NOTIFY_CODE_MINUTES * 60_000);
  let code = "";
  for (let attempt = 0; attempt < 5 && !code; attempt++) {
    const candidate = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
    try {
      await repo.setNotifyCode(deps.db, staff.id, candidate, expires);
      code = candidate;
    } catch { /* another staff member holds the same code right now; draw again */ }
  }
  if (!code) throw new HttpError("internal", "Could not create a code, try again");
  const message = `เชื่อม ${code}`;
  const basicId = deps.line.basicId ? await deps.line.basicId().catch(() => null) : null;
  return ok({
    code, message, expires_at: expires.toISOString(), oa_basic_id: basicId,
    oa_link: basicId ? `https://line.me/R/oaMessage/${encodeURIComponent(basicId)}/?${encodeURIComponent(message)}` : null,
  });
};

const notifyOff: Handler = async ({ deps, staff }) => {
  await repo.clearNotify(deps.db, staff.id);
  return ok();
};

const notifyTest: Handler = async ({ deps, staff }) => {
  const text = `🔔 ทดสอบการแจ้งเตือนจาก Sidecar\nถึงคุณ${staff.name} ใช้งานได้แล้ว`;
  const me = await repo.staffByTokenHashOrId(deps.db, staff.id);
  if (me?.telegram_chat_id && deps.telegram) {
    await deps.telegram.send(me.telegram_chat_id, text);
    return ok({ via: "telegram" });
  }
  const push = deps.line.push;
  if (me?.notify_user_id && push) {
    await push(me.notify_user_id, text);
    return ok({ via: "line" });
  }
  throw badRequest("บัญชีนี้ยังไม่ได้เชื่อมการแจ้งเตือน");
};

// A one-tap link to the shop's Telegram bot that ties this chat to the caller.
const telegramCode: Handler = async ({ deps, staff }) => {
  const tg = deps.telegram;
  const bot = tg ? await tg.username().catch(() => null) : null;
  if (!tg || !bot) throw new HttpError("not_configured", "ยังไม่ได้เชื่อม Telegram bot (แอดมิน: ตั้งค่า → เชื่อมระบบ)");
  const code = randomToken().slice(3, 15).replace(/[-_]/g, "x");
  const expires = new Date(deps.now().getTime() + NOTIFY_CODE_MINUTES * 60_000);
  await repo.setTelegramCode(deps.db, staff.id, code, expires);
  return ok({ link: `https://t.me/${bot}?start=lnk_${code}`, bot, expires_at: expires.toISOString() });
};

const telegramOff: Handler = async ({ deps, staff }) => {
  await repo.clearTelegram(deps.db, staff.id);
  return ok();
};

// ---- connecting the deployment (admin) ----

// What an admin can enter in the app, by request field.
const APP_SECRETS = {
  line_channel_secret: "SIDECAR_LINE_CHANNEL_SECRET",
  line_channel_access_token: "SIDECAR_LINE_CHANNEL_ACCESS_TOKEN",
  anthropic_api_key: "ANTHROPIC_API_KEY",
  telegram_bot_token: "SIDECAR_TELEGRAM_BOT_TOKEN",
  fb_page_token: "SIDECAR_FB_PAGE_TOKEN",
  fb_app_secret: "SIDECAR_FB_APP_SECRET",
} as const;

// What the settings screen shows about the Facebook Page: whether it is connected,
// and the token Meta asks for when the webhook URL is entered in the app dashboard.
async function messengerInfo(deps: Deps, pageName?: string | null) {
  let verify = await repo.getSettingValue(deps.db, VERIFY_SETTING);
  if (!verify) {
    verify = randomToken();
    await repo.putSettingValue(deps.db, VERIFY_SETTING, verify);
  }
  const name = pageName ?? (deps.messenger?.pageName ? await deps.messenger.pageName().catch(() => null) : null);
  return { connected: !!deps.messenger, page_name: name, verify_token: verify, webhook_path: "/webhook/messenger" };
}

function requireAdmin(staff: Staff): void {
  if (staff.role !== "admin") throw new HttpError("forbidden", "Only an admin can do this");
}

const secretsGet: Handler = async ({ deps, staff }) => {
  requireAdmin(staff);
  if (!deps.secrets) throw new HttpError("not_configured", "This server takes secrets from the dashboard only");
  const basicId = deps.line.basicId ? await deps.line.basicId().catch(() => null) : null;
  const bot = deps.telegram ? await deps.telegram.username().catch(() => null) : null;
  return ok({
    secrets: await deps.secrets.status(), missing: deps.missing ?? [], oa_basic_id: basicId, telegram_bot: bot,
    messenger: await messengerInfo(deps),
  });
};

// Checks each value before anything is stored, so a paste into the wrong box is
// caught here rather than by failed webhooks later.
const secretsPut: Handler = async ({ deps, staff, body }) => {
  requireAdmin(staff);
  const store = deps.secrets;
  if (!store) throw new HttpError("not_configured", "This server takes secrets from the dashboard only");
  const values: Record<string, string> = {};
  for (const [field, name] of Object.entries(APP_SECRETS)) {
    const raw = body[field];
    if (raw === undefined || raw === null || raw === "") continue;
    if (typeof raw !== "string") throw badRequest(`${field} must be text`);
    const value = raw.trim();
    if (value.length > 1000 || /\s/.test(value)) throw badRequest(`ค่าใน ${field} ดูไม่ถูกต้อง: ต้องเป็นข้อความต่อกันไม่มีช่องว่าง`);
    values[name] = value;
  }
  if (!Object.keys(values).length) throw badRequest("ยังไม่ได้วางค่าใด ๆ");
  const secret = values.SIDECAR_LINE_CHANNEL_SECRET;
  if (secret && !/^[0-9a-f]{32}$/i.test(secret)) {
    throw badRequest("Channel secret ต้องเป็นตัวอักษรและตัวเลข 32 ตัว (Basic settings → Channel secret) ไม่ใช่ Channel ID หรือ access token");
  }
  const key = values.ANTHROPIC_API_KEY;
  if (key && !key.startsWith("sk-ant-")) throw badRequest("Claude API key ต้องขึ้นต้นด้วย sk-ant-");
  if (key && !(await store.checkAnthropicKey(key))) {
    throw badRequest("Anthropic ไม่รับ Claude API key นี้ (key ผิด ถูกลบ หรือคัดลอกมาไม่ครบ) สร้าง key ใหม่แล้ววางอีกครั้ง");
  }
  let bot: string | null = null;
  const botToken = values.SIDECAR_TELEGRAM_BOT_TOKEN;
  if (botToken) {
    bot = await store.checkTelegramToken(botToken);
    if (!bot) throw badRequest("Telegram ไม่รับ bot token นี้ (BotFather → /mybots → เลือกบอท → API Token)");
  }
  const appSecret = values.SIDECAR_FB_APP_SECRET;
  if (appSecret && !/^[0-9a-f]{32}$/i.test(appSecret)) {
    throw badRequest("App secret ของ Meta ต้องเป็นตัวอักษรและตัวเลข 32 ตัว (App settings → Basic → App secret)");
  }
  let pageName: string | null = null;
  const pageToken = values.SIDECAR_FB_PAGE_TOKEN;
  if (pageToken && store.checkPageToken) {
    pageName = await store.checkPageToken(pageToken);
    if (!pageName) throw badRequest("Facebook ไม่รับ Page access token นี้ ต้องเป็น token ของเพจ (ไม่ใช่ของผู้ใช้) และมีสิทธิ์ pages_messaging");
  }
  let basicId: string | null = null;
  const token = values.SIDECAR_LINE_CHANNEL_ACCESS_TOKEN;
  if (token) {
    basicId = await store.checkLineToken(token);
    if (!basicId) throw badRequest("LINE ไม่รับ Channel access token นี้ ลองกด Issue ใหม่ในแท็บ Messaging API แล้ววางอีกครั้ง");
  }
  await store.save(values);
  // Chats that arrived while the key was missing or wrong get their card now.
  if (key) deps.defer(analyseLeadsWithoutCard(deps));
  return ok({
    saved: Object.keys(values), secrets: await store.status(), missing: deps.missing ?? [], oa_basic_id: basicId, telegram_bot: bot,
    messenger: await messengerInfo(deps, pageName),
  });
};

// ---- training log (admin) ----

async function trainingSettings(deps: Deps) {
  const [sheets, lark, key, minutes] = await Promise.all([
    repo.getSettingValue(deps.db, SYNC_SETTINGS.sheets), repo.getSettingValue(deps.db, SYNC_SETTINGS.lark),
    repo.getSettingValue(deps.db, "training_sync_key"), remindMinutes(deps),
  ]);
  return { sheets_url: sheets ?? "", lark_url: lark ?? "", sync_key: key ?? "", remind_minutes: minutes, sync_available: !!deps.post };
}

const trainingGet: Handler = async ({ deps, staff, url }) => {
  requireAdmin(staff);
  const status = url.searchParams.get("status") || undefined;
  if (status && !(TOPIC_STATUSES as readonly string[]).includes(status)) throw badRequest("Unknown status");
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 200);
  const offset = Math.max(Number(url.searchParams.get("offset")) || 0, 0);
  const [topics, counts, popular, settings, sent] = await Promise.all([
    repo.listTopics(deps.db, { status: status as TopicStatus | undefined, limit, offset }),
    repo.topicCounts(deps.db), repo.popularTopics(deps.db, deps.now(), 30),
    trainingSettings(deps), repo.sentThisMonth(deps.db, deps.now()),
  ]);
  return ok({
    topics, counts, popular, settings, line_sent_month: sent,
    labels: { reasons: REASON_LABELS, statuses: STATUS_LABELS },
  });
};

async function reviewTopic(deps: Deps, id: number, body: Record<string, unknown>, by: string) {
  const topic = await repo.topicById(deps.db, id);
  if (!topic) throw notFound("ไม่พบรายการนี้ในสมุดฝึก");
  const patch: Parameters<typeof repo.reviewTopic>[2] = {};
  if (body.answer !== undefined) patch.answer = cleanText(body.answer, 5000);
  if (body.topic !== undefined) patch.topic = cleanText(body.topic, 60);
  if (body.status !== undefined) {
    if (body.status !== "approved" && body.status !== "rejected" && body.status !== "answered") {
      throw badRequest("status ต้องเป็น approved, rejected หรือ answered");
    }
    patch.status = body.status;
  }
  const answer = patch.answer !== undefined ? patch.answer : topic.answer;
  if (patch.status === "approved" && !answer) throw badRequest("ยังไม่มีคำตอบให้อนุมัติ ใส่คำตอบก่อน");
  const row = await repo.reviewTopic(deps.db, id, patch, by, deps.now());
  deps.defer(syncTopics(deps));
  return row;
}

const trainingPatch: Handler = async ({ deps, staff, params, body }) => {
  requireAdmin(staff);
  return ok({ topic: await reviewTopic(deps, intParam(params[0]), body, staff.name) });
};

const trainingSettingsPut: Handler = async ({ deps, staff, body }) => {
  requireAdmin(staff);
  for (const [field, key] of [["sheets_url", SYNC_SETTINGS.sheets], ["lark_url", SYNC_SETTINGS.lark]] as const) {
    const raw = body[field];
    if (raw === undefined) continue;
    if (raw === null || raw === "") { await repo.putSettingValue(deps.db, key, ""); continue; }
    const url = typeof raw === "string" ? httpsUrl(raw.trim()) : null;
    if (!url || url.length > 1000) throw badRequest("ลิงก์ต้องขึ้นต้นด้วย https://");
    await repo.putSettingValue(deps.db, key, url);
  }
  if (body.remind_minutes !== undefined) {
    const n = Number(body.remind_minutes);
    if (!Number.isInteger(n) || n < 1 || n > 1440) throw badRequest(`เวลาเตือนซ้ำต้องเป็นจำนวนนาที 1 ถึง 1440 (ค่าเริ่มต้น ${DEFAULT_REMIND_MINUTES})`);
    await repo.putSettingValue(deps.db, "takeover_remind_minutes", String(n));
  }
  // The key the copies carry, and that a sheet sends back when it approves an answer.
  if (!(await repo.getSettingValue(deps.db, "training_sync_key"))) {
    await repo.putSettingValue(deps.db, "training_sync_key", randomToken());
  }
  // A copy that was just connected receives everything logged so far.
  deps.defer(syncTopics(deps));
  return ok({ settings: await trainingSettings(deps) });
};

// Called by the Google Sheet when the approver ticks a row: { key, id, status, answer? }.
export async function handleTrainingHook(req: Request, deps: Deps): Promise<Response> {
  const body = await readBody(req);
  const key = await repo.getSettingValue(deps.db, "training_sync_key");
  if (!key || typeof body.key !== "string" || !timingSafeEqual(body.key, key)) {
    throw new HttpError("unauthorized", "Invalid key");
  }
  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid id");
  const by = cleanText(body.by, 60) ?? "Google Sheets";
  return ok({ topic: await reviewTopic(deps, id, { status: body.status, answer: body.answer }, by) });
}

// ---- AI cost (admin) ----

const usageGet: Handler = async ({ deps, staff, url }) => {
  requireAdmin(staff);
  const days = Math.min(Math.max(Number(url.searchParams.get("days")) || 30, 1), 90);
  return ok({ usage: await usageReport(deps, days) });
};

const usageRate: Handler = async ({ deps, staff, body }) => {
  requireAdmin(staff);
  const rate = Number(body.usd_thb);
  if (!Number.isFinite(rate) || rate < 1 || rate > 1000) throw badRequest("อัตราแลกเปลี่ยนต้องเป็นตัวเลข เช่น 33");
  await deps.db.query(
    `insert into sidecar.settings (key, value) values ('usd_thb', $1) on conflict (key) do update set value = excluded.value`,
    [String(round2(rate))],
  );
  return ok({ usage: await usageReport(deps, 30) });
};

// ---- team (admin console) ----

const INVITE_HOURS = 48;

// A new sign-in link for a staff member (their old token stops working), and a
// Telegram link that turns their alerts on, valid 48 hours.
async function accessLinks(deps: Deps, staffId: number) {
  const token = randomToken();
  await repo.setTokenHash(deps.db, staffId, await sha256Hex(token));
  const app = await appUrl(deps, {}, "token=" + token);
  let telegram: string | null = null;
  const bot = deps.telegram ? await deps.telegram.username().catch(() => null) : null;
  if (bot) {
    const code = randomToken().slice(3, 15).replace(/[-_]/g, "x");
    await repo.setTelegramCode(deps.db, staffId, code, new Date(deps.now().getTime() + INVITE_HOURS * 3_600_000));
    telegram = `https://t.me/${bot}?start=lnk_${code}`;
  }
  // Without an app address the token itself is returned, to paste into the app by hand.
  return { app_link: app, telegram_link: telegram, ...(app ? {} : { token }) };
}

function cleanName(raw: unknown): string {
  const name = cleanText(raw, 60);
  if (!name) throw badRequest("ใส่ชื่อพนักงาน");
  return name;
}

function cleanRole(raw: unknown): "admin" | "agent" {
  if (raw === undefined || raw === null || raw === "") return "agent";
  if (raw !== "admin" && raw !== "agent") throw badRequest("สิทธิ์ต้องเป็น admin หรือ agent");
  return raw;
}

const teamList: Handler = async ({ deps, staff }) => {
  requireAdmin(staff);
  return ok({ team: await repo.teamMembers(deps.db), me: staff.id });
};

const teamAdd: Handler = async ({ deps, staff, body }) => {
  requireAdmin(staff);
  const name = cleanName(body.name);
  const role = cleanRole(body.role);
  const created = await repo.createStaff(deps.db, name, role, await sha256Hex(randomToken()));
  const credentials = await issueCredentials(deps, created, await appUrl(deps));
  return ok({ member: await repo.teamMember(deps.db, created.id), ...(await accessLinks(deps, created.id)), credentials });
};

// A new password for a staff member (username kept, or made). Returned once.
const teamPassword: Handler = async ({ deps, staff, params }) => {
  requireAdmin(staff);
  const member = await repo.teamMember(deps.db, intParam(params[0]));
  if (!member) throw notFound("ไม่พบพนักงาน");
  if (!member.active) throw badRequest("บัญชีนี้ถูกปิดอยู่ เปิดบัญชีก่อน");
  const credentials = await issueCredentials(deps, member, await appUrl(deps));
  return ok({ member: await repo.teamMember(deps.db, member.id), credentials, text: credentialsText(member.name, credentials) });
};

const changeOwnPassword: Handler = async ({ deps, staff, body }) => {
  const next = typeof body.password === "string" ? body.password : "";
  if (next.length < 8 || next.length > 128) throw badRequest("รหัสผ่านใหม่ต้องยาว 8 ตัวขึ้นไป");
  const row = await repo.passwordHashOf(deps.db, staff.id);
  if (row?.password_hash && !(await verifyPassword(String(body.current ?? ""), row.password_hash))) {
    throw badRequest("รหัสผ่านเดิมไม่ถูกต้อง");
  }
  await repo.setPasswordHash(deps.db, staff.id, await hashPassword(next));
  return ok();
};

async function passwordLogin(req: Request, deps: Deps): Promise<Response> {
  const body = await readBody(req);
  const result = await login(deps, body.username, body.password, randomToken, sha256Hex);
  if (!result.ok) {
    throw new HttpError("unauthorized", result.reason === "locked"
      ? "ใส่รหัสผิดหลายครั้ง บัญชีถูกล็อกชั่วคราว ลองใหม่ใน 15 นาที หรือขอรหัสใหม่จากแอดมิน"
      : "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง");
  }
  return ok({ token: result.token, staff: result.staff });
}

const teamPatch: Handler = async ({ deps, staff, params, body }) => {
  requireAdmin(staff);
  const id = intParam(params[0]);
  const member = await repo.teamMember(deps.db, id);
  if (!member) throw notFound("ไม่พบพนักงาน");
  const patch: { role?: string; active?: boolean; name?: string } = {};
  if (body.name !== undefined) patch.name = cleanName(body.name);
  if (body.role !== undefined) patch.role = cleanRole(body.role);
  if (body.active !== undefined) {
    if (typeof body.active !== "boolean") throw badRequest("active ต้องเป็น true หรือ false");
    patch.active = body.active;
  }
  const losesAdmin = member.active && member.role === "admin" && (patch.role === "agent" || patch.active === false);
  if (id === staff.id && losesAdmin) throw badRequest("ปิดหรือลดสิทธิ์บัญชีตัวเองไม่ได้ ให้แอดมินคนอื่นทำแทน");
  if (losesAdmin && (await repo.countActiveAdmins(deps.db)) <= 1) throw badRequest("ต้องมีแอดมินอย่างน้อย 1 คน");
  await repo.updateTeamMember(deps.db, id, patch);
  return ok({ member: await repo.teamMember(deps.db, id) });
};

const teamLinks: Handler = async ({ deps, staff, params }) => {
  requireAdmin(staff);
  const id = intParam(params[0]);
  const member = await repo.teamMember(deps.db, id);
  if (!member) throw notFound("ไม่พบพนักงาน");
  if (!member.active) throw badRequest("บัญชีนี้ถูกปิดอยู่ เปิดบัญชีก่อน");
  return ok({ member, ...(await accessLinks(deps, id)) });
};

async function adminCreateStaff(req: Request, deps: Deps): Promise<Response> {
  const key = req.headers.get("x-admin-key") ?? "";
  if (!deps.env.SIDECAR_ADMIN_KEY) throw new HttpError("not_configured", "SIDECAR_ADMIN_KEY is not set");
  if (!key || !timingSafeEqual(key, deps.env.SIDECAR_ADMIN_KEY)) throw new HttpError("unauthorized", "Invalid admin key");
  const body = await readBody(req);
  const name = cleanText(body.name, 120);
  if (!name) throw badRequest("name is required");
  const role = body.role ?? "agent";
  if (role !== "admin" && role !== "agent") throw badRequest("role must be admin or agent");
  const token = randomToken();
  const staff = await repo.createStaff(deps.db, name, role, await sha256Hex(token));
  return ok({ staff, token });
}

const ROUTES: [string, RegExp, Handler][] = [
  ["GET", /^\/api\/me$/, me],
  ["GET", /^\/api\/config$/, config],
  ["GET", /^\/api\/staff$/, staffList],
  ["POST", /^\/api\/staff\/link-line$/, staffLinkLine],
  ["POST", /^\/api\/staff\/notify-code$/, notifyCode],
  ["POST", /^\/api\/staff\/notify-test$/, notifyTest],
  ["DELETE", /^\/api\/staff\/notify$/, notifyOff],
  ["POST", /^\/api\/staff\/telegram-code$/, telegramCode],
  ["DELETE", /^\/api\/staff\/telegram$/, telegramOff],
  ["GET", /^\/api\/admin\/team$/, teamList],
  ["POST", /^\/api\/admin\/team$/, teamAdd],
  ["PATCH", /^\/api\/admin\/team\/(\d+)$/, teamPatch],
  ["POST", /^\/api\/admin\/team\/(\d+)\/links$/, teamLinks],
  ["POST", /^\/api\/admin\/team\/(\d+)\/password$/, teamPassword],
  ["PUT", /^\/api\/me\/password$/, changeOwnPassword],
  ["GET", /^\/api\/admin\/usage$/, usageGet],
  ["PUT", /^\/api\/admin\/usage-rate$/, usageRate],
  ["GET", /^\/api\/admin\/training$/, trainingGet],
  ["PUT", /^\/api\/admin\/training\/settings$/, trainingSettingsPut],
  ["PATCH", /^\/api\/admin\/training\/(\d+)$/, trainingPatch],
  ["GET", /^\/api\/admin\/secrets$/, secretsGet],
  ["PUT", /^\/api\/admin\/secrets$/, secretsPut],
  ["GET", /^\/api\/leads$/, leadsList],
  ["GET", /^\/api\/leads\/by-chat\/([^/]+)$/, leadByChat],
  ["GET", /^\/api\/leads\/(\d+)$/, leadGet],
  ["PATCH", /^\/api\/leads\/(\d+)$/, leadPatch],
  ["POST", /^\/api\/leads\/(\d+)\/link-chat$/, leadLinkChat],
  ["POST", /^\/api\/leads\/(\d+)\/analyze$/, leadAnalyze],
  ["POST", /^\/api\/leads\/(\d+)\/messages$/, messageSend],
  ["POST", /^\/api\/leads\/(\d+)\/takeover$/, takeoverClaim],
  ["POST", /^\/api\/leads\/(\d+)\/notes$/, noteAdd],
  ["DELETE", /^\/api\/notes\/(\d+)$/, noteDelete],
  ["PATCH", /^\/api\/media\/(\d+)$/, mediaPatch],
  ["PUT", /^\/api\/leads\/(\d+)\/order$/, orderPut],
  ["POST", /^\/api\/orders\/(\d+)\/status$/, orderStatus],
  ["GET", /^\/api\/leads\/(\d+)\/summary$/, leadSummary],
  ["GET", /^\/api\/products$/, productsList],
  ["POST", /^\/api\/products$/, productCreate],
  ["PATCH", /^\/api\/products\/(\d+)$/, productPatch],
  ["GET", /^\/api\/settings$/, settingsGet],
  ["PUT", /^\/api\/settings$/, settingsPut],
];

export async function handleApi(req: Request, url: URL, path: string, deps: Deps): Promise<Response> {
  if (path === "/api/admin/staff" && req.method === "POST") return adminCreateStaff(req, deps);
  if (path === "/api/login" && req.method === "POST") return passwordLogin(req, deps);
  for (const [method, pattern, handler] of ROUTES) {
    if (method !== req.method) continue;
    const match = pattern.exec(path);
    if (!match) continue;
    const staff = await authenticate(req, deps);
    return handler({ req, url, deps, params: match.slice(1), staff, body: await readBody(req) });
  }
  // Unknown routes still require a valid token before they reveal anything.
  await authenticate(req, deps);
  throw notFound("No such route");
}
