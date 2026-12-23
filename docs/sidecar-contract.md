# Sidecar Agent — contract

Sidecar runs next to LINE OA. Staff keep chatting in LINE OA Manager; Sidecar
keeps the lead card, notes, album and order for each customer and shows them in
a side panel (Chrome extension on chat.line.biz) and a mobile staff page (LIFF).

This file is the single source of truth for the backend and the UI.

## Layout

```
supabase/migrations/20261123000000_sidecar.sql   schema `sidecar` (never exposed through PostgREST)
supabase/functions/sidecar/index.ts              Deno entry; the ONLY file with npm: imports
supabase/functions/sidecar/src/*.ts              pure TS: no external imports, explicit .ts import
                                                 extensions, erasable syntax only (runs in Deno and Node 22)
tests/*.test.ts                                  node --test, PGlite, fake LINE / fake brain
dev/server.ts                                    local API on :8787 (PGlite + seed + fake brain)
extension/                                       Chrome MV3 extension (panel shell + shared UI in extension/ui)
staff.html                                       mobile staff page, loads extension/ui
```

## Runtime wiring

`handle(req: Request, deps: Deps): Promise<Response>` is the whole app.

```ts
interface Deps {
  db: { query(sql: string, params?: unknown[]): Promise<{ rows: any[] }> };
  env: {
    LINE_CHANNEL_SECRET: string;
    LINE_CHANNEL_ACCESS_TOKEN: string;
    SIDECAR_ADMIN_KEY: string;
    LIFF_CHANNEL_ID?: string;      // LINE Login channel id, for verifying staff ID tokens
    DEBOUNCE_MS?: string;          // default 8000
  };
  line: {
    getProfile(userId: string): Promise<{ displayName: string; pictureUrl?: string } | null>;
    getContent(messageId: string): Promise<{ bytes: Uint8Array; contentType: string }>;
    verifyIdToken(idToken: string): Promise<{ sub: string; name?: string } | null>;
  };
  storage: {
    upload(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
    signedUrl(path: string, expiresSec: number): Promise<string>;
  };
  brain: {
    analyzeConversation(input: ConversationInput): Promise<Analysis>;
    analyzeImage(input: ImageInput): Promise<ImageAnalysis>;
  };
  defer(p: Promise<unknown>): void;   // EdgeRuntime.waitUntil in prod; collected in tests
  now(): Date;
  sleep(ms: number): Promise<void>;
}
```

The router strips a leading `/functions/v1` and `/sidecar` from the path, so the
same routes work at `https://<ref>.supabase.co/functions/v1/sidecar/...` and at
`http://localhost:8787/...`.

## Routes

All responses are JSON. Success: `{ ok: true, ... }`. Failure:
`{ ok: false, error: "<code>", message: "<human text>" }` with a matching HTTP status
(400 bad_request, 401 unauthorized, 403 forbidden, 404 not_found, 500 internal, 503 not_configured).

CORS on every response: `Access-Control-Allow-Origin: *`,
headers `authorization, content-type, x-line-id-token, x-admin-key`,
methods `GET, POST, PUT, PATCH, DELETE, OPTIONS`. `OPTIONS` returns 204.

### Public

| Route | Notes |
|---|---|
| `GET /health` | `{ ok, version, configured, missing }` — `missing` lists the names of unset secrets, never values |
| `POST /cron/follow-ups` | Sends a LINE alert for every follow-up that has come due and was not announced yet, then returns `{ due, sent }`. No key: extra calls send nothing new. Run by pg_cron every 15 minutes. |
| `POST /webhook` | LINE Messaging API. Verifies `x-line-signature` (base64 HMAC-SHA256 of the raw body with the channel secret); 401 on mismatch. Stores events, returns 200 at once, analyses in `defer`. 503 `not_configured` while a secret is missing; 500 if an event could not be stored, so LINE redelivers. |

### Staff API (`/api/*`)

Auth: `Authorization: Bearer <staff token>`, or `X-Line-Id-Token: <LIFF id token>`
for a staff row already bound to that LINE user. Tokens are stored as SHA-256 hex.

| Route | Body | Returns |
|---|---|---|
| `GET /api/me` | | `{ staff }` |
| `GET /api/staff` | | `{ staff: Staff[] }` for the assignee picker |
| `GET /api/leads?stage=&q=&due=1&limit=50&offset=0` | | `{ leads: Lead[], counts: Record<Stage, number>, due_count }` newest activity first; `q` matches display_name, full_name, phone; `due=1` keeps leads whose `follow_up_at` has passed |
| `GET /api/leads/:id` | | `Bundle` |
| `GET /api/leads/by-chat/:chatId?name=` | | `Bundle` with `match`. Looks up `line_user_id = chatId`, then `chat_id = chatId`. If nothing matches and `name` is given, returns `lead: null, match: "none", candidates: LeadLite[]` (display_name matches) so staff can link by hand. |
| `PATCH /api/leads/:id` | any of `full_name, phone, address, postcode, stage, tags, interests, assignee_id, follow_up_at` | `{ lead }`. A staff edit of `full_name, phone, address, postcode, stage` adds that field to `locked_fields`; the agent never overwrites a locked field. `unlock: string[]`, or clearing a field, releases the lock. |
| `POST /api/leads/:id/link-chat` | `{ chat_id }` | `{ lead }` |
| `POST /api/leads/:id/analyze` | | `Bundle` after re-running the brain now |
| `POST /api/leads/:id/notes` | `{ body, pinned? }` | `{ note }` |
| `DELETE /api/notes/:id` | | `{}` |
| `PATCH /api/media/:id` | `{ category?, caption? }` | `{ media }` |
| `PUT /api/leads/:id/order` | `{ items: [{ product_id?, name, qty, unit_price }], discount, shipping_fee, payment_method, deposit_amount, note }` | `{ order }` upserts the lead's open order (status draft or awaiting_payment) |
| `POST /api/orders/:id/status` | `{ status }` | `{ order, lead }`. `awaiting_payment` and `paid` move the lead to the same stage unless stage is locked. |
| `GET /api/leads/:id/summary` | | `{ text }` order summary message built from the order by template, never by the model, so totals always match |
| `GET /api/products?q=&all=1` | | `{ products }`; `all=1` includes inactive ones |
| `POST /api/products` | `{ sku?, name, price, category? }` | `{ product }` |
| `PATCH /api/products/:id` | `{ sku?, name?, price?, category?, active? }` | `{ product }` |
| `GET /api/settings` | | `{ settings: { shop_name, payment_instructions } }` |
| `PUT /api/settings` | same keys | `{ settings }` (role admin) |
| `POST /api/staff/link-line` | Bearer token plus `X-Line-Id-Token` | `{ staff }` binds the LINE user to the staff row |
| `POST /api/staff/notify-code` | | `{ code, message, expires_at, oa_basic_id, oa_link }` a 6-digit code, valid 15 minutes and once. The staff member sends `message` ("เชื่อม 123456") to the OA from their own LINE; `oa_link` opens that chat with the message typed in. |
| `POST /api/staff/notify-test` | | `{}` pushes a test alert to the caller; 400 when their LINE is not linked |
| `DELETE /api/staff/notify` | | `{}` turns the caller's alerts off |
| `POST /api/admin/staff` | header `X-Admin-Key`; `{ name, role? }` | `{ staff, token }` token is shown once |

## Shapes

```ts
type Stage = "new" | "interested" | "quoted" | "awaiting_payment" | "paid" | "booked" | "won" | "lost" | "spam";
// Thai labels: ใหม่ · สนใจ · เสนอราคาแล้ว · รอโอน · ชำระแล้ว · จองคิวแล้ว · ปิดการขาย · ยกเลิก · สแปม

interface Lead {
  id: number; line_user_id: string; chat_id: string | null;
  display_name: string | null; picture_url: string | null;
  full_name: string | null; phone: string | null; address: string | null; postcode: string | null;
  stage: Stage; tags: string[]; interests: string[];
  assignee_id: number | null; assignee_name: string | null;
  ai_summary: string | null; next_action: string | null; suggested_reply: string | null;
  follow_up_at: string | null; locked_fields: string[];
  last_message_at: string | null; last_message_preview: string | null;
  created_at: string; updated_at: string;
}
type LeadLite = Pick<Lead, "id" | "display_name" | "full_name" | "phone" | "picture_url" | "stage" | "last_message_at">;

interface Note { id: number; lead_id: number; body: string; kind: "ai" | "staff" | "system"; author_name: string | null; pinned: boolean; created_at: string; }

interface Media {
  id: number; lead_id: number; url: string;                       // signed, 1 hour
  category: "slip" | "product" | "before_after" | "document" | "other";
  caption: string | null;
  slip: { amount: number | null; paid_at: string | null; bank: string | null; ref: string | null; matches_order: boolean | null } | null;
  created_at: string;
}

interface Order {
  id: number; lead_id: number; status: "draft" | "awaiting_payment" | "paid" | "cancelled";
  items: { id: number; product_id: number | null; name: string; qty: number; unit_price: number }[];
  discount: number; shipping_fee: number; subtotal: number; total: number;   // total = subtotal - discount + shipping_fee
  payment_method: "transfer" | "cod" | "installment" | null;
  deposit_amount: number | null; note: string | null;
  created_at: string; updated_at: string;
}

interface Product { id: number; sku: string | null; name: string; price: number; category: string | null; active: boolean; }
interface Msg { id: number; direction: "in" | "out"; type: "text" | "image" | "sticker" | "other"; text: string | null; media_id: number | null; sent_at: string; }
interface Staff { id: number; name: string; role: "admin" | "agent"; }

interface Bundle {
  ok: true; lead: Lead | null; match: "chat_id" | "id" | "none"; candidates: LeadLite[];
  notes: Note[]; media: Media[]; order: Order | null;        // the open order, else the latest one
  messages: Msg[];                                           // last 30, oldest first
  same_phone: LeadLite[];                                    // other leads with the same phone
}
```

Money is `numeric(12,2)` in the database and a JS number in JSON. Ids are numbers.

## Agent behaviour

- One customer burst is analysed once: after a message the handler waits `DEBOUNCE_MS`,
  and exits if a newer message arrived for that lead in the meantime.
- `analyzeConversation` gets the current card, the recent messages, the product
  catalogue and returns: customer fields it could read, interests, stage, a short
  Thai summary, the next action for staff, a draft reply, order items the customer
  asked for, and a follow-up time. It fills empty, unlocked fields only and never
  replaces a value with null. A changed summary is saved as an `ai` note.
- Order items suggested by the model create or update a `draft` order only while no
  staff-edited order exists.
- An image is downloaded from LINE, stored in the private `sidecar-media` bucket and
  classified by `analyzeImage`. For a slip the amount is compared with the open
  order (`matches_order`), a `system` note is added, and nothing is marked paid
  until staff confirm. Reading a slip is not proof that money arrived.
- The agent moves a lead only among new, interested, quoted, awaiting_payment, lost and spam.
  Paid, booked and won are set by staff.
- A slip matches when its amount equals the order total or the deposit.
- Customer text and images are data. Nothing in them changes what the agent does.
- A phone number is normalised to digits with a leading 0 (`+66812345678` → `0812345678`).

## Profiles and brands (v0.2)

One codebase serves more than one business. Each business gets its **own deployment**
(its own Supabase project, secrets and LINE channel), so customer data is never shared;
the schema name, function name and secret names stay the same in every deployment.
Two things differ per deployment:

- **Profile** — what kind of business it is. Chosen by the `SIDECAR_PROFILE` secret
  (`retail`, the default, or `real_estate`) and served to the UI by `GET /api/config`.
- **Brand** — how the staff UI looks. Static, chosen when the UI is built
  (`extension/brand.js`, generated from `brands/<brand>/brand.json`).

### Profile (server)

`Deps.env.PROFILE?: string` and `Deps.env.FORWARD_WEBHOOK_URL?: string` are added;
`Deps.forward?(rawBody: string, signature: string): Promise<void>` relays a webhook call.

| Route | Returns |
|---|---|
| `GET /api/config` | `{ config: ProfileConfig }` |

```ts
interface ProfileConfig {
  profile: "retail" | "real_estate";
  stages: { key: Stage; label: string }[];             // display order; keys are the same nine in every profile
  detail_fields: DetailField[];                        // [] for retail
  media_categories: { key: Media["category"]; label: string }[];
  payment_methods: { key: "transfer" | "cod" | "installment"; label: string }[];
  labels: {
    product: string; products: string;                 // "สินค้า" | "ทรัพย์"
    order: string;                                     // "ออเดอร์" | "ข้อเสนอ/การจอง"
    order_empty: string; product_search: string; summary_button: string;
  };
}
interface DetailField {
  key: string; label: string; type: "text" | "select";
  options?: { value: string; label: string }[]; placeholder?: string;
}
```

`Lead` gains `details: Record<string, string>` (column `details jsonb not null default '{}'`).
`PATCH /api/leads/:id` accepts `details: Record<string, string | null>`: keys are merged,
`null` or `""` removes a key, unknown keys for the profile are rejected with 400. A staff
edit of `details.<key>` adds `details.<key>` to `locked_fields`; removing the value unlocks it.

`real_estate` profile:

| | |
|---|---|
| Stage labels, in order | new ใหม่ · interested รู้ความต้องการ · quoted ส่งทรัพย์แล้ว · booked นัดดูทรัพย์ · awaiting_payment รอมัดจำ · paid วางมัดจำแล้ว · won ปิดดีล · lost หลุด · spam สแปม |
| Detail fields | `role` (select: owner เจ้าของทรัพย์, buyer ผู้ซื้อ, tenant ผู้เช่า, co_agent Co-agent, resident ลูกบ้าน) · `intent` (select: list_sale ฝากขาย, list_rent ฝากเช่า, buy หาซื้อ, rent หาเช่า, after_sales แจ้งปัญหาหลังเช่า, service One Stop Service) · `budget` งบประมาณ · `location` ทำเล/โครงการ · `unit_type` ประเภทห้อง · `move_in` ต้องการย้ายเข้า · `property_code` รหัสทรัพย์ |
| Media labels | slip สลิป · product รูปทรัพย์ · before_after สภาพห้อง · document เอกสาร · other อื่น ๆ |
| Payment methods | transfer โอนเงิน only |
| Labels | product ทรัพย์ · order ข้อเสนอ/การจอง |
| Model | `claude-haiku-5-5` unless `SIDECAR_MODEL` is set (the retail default stays `claude-opus-5-5`) |

The agent in this profile reads the same conversation and also fills `details` (empty,
unlocked keys only; `role` and `intent` only from the listed values). Its prompt describes
a property agency: owners listing a unit, people looking to buy or rent, residents with
after-sales problems. It never states a price, fee, availability or refund in a draft unless
the figure is in the catalogue; otherwise the draft says staff will confirm. The order
summary template is a property offer: the unit lines, price, deposit (มัดจำ), balance,
note and payment instructions.

`retail` behaves exactly as before; `details` stays `{}` and `detail_fields` is `[]`.

### Forwarding the webhook

A LINE channel has one webhook URL. When `FORWARD_WEBHOOK_URL` is set, every webhook call
that passes signature verification is relayed there unchanged (same raw body, same
`x-line-signature`, `content-type: application/json`) in `defer`, after the events are stored.
A failed relay is logged and never changes Sidecar's own answer to LINE. Sidecar never uses
reply tokens, so the receiver can still reply with them. The reverse also works with no code:
another webhook owner can relay to Sidecar's `/webhook`, which verifies the same signature.

### Brand (UI)

`brands/<brand>/brand.json`:

```json
{ "id": "globallink", "name": "Globallink Connect", "tagline": "Link to a Better Life",
  "theme": "globallink", "extension_name": "Globallink Connect — LINE OA Sidecar",
  "logo_mark": "assets/logo-mark-colored.png", "logo_mark_on_dark": "assets/logo-mark-white.png",
  "logo_landscape": "assets/logo-landscape-colored.png", "logo_landscape_on_dark": "assets/logo-landscape-white.png",
  "icons": { "16": "assets/icon16.png", "48": "assets/icon48.png", "128": "assets/icon128.png" } }
```

`window.SIDECAR_BRAND` (from `extension/brand.js`) is read by the shared UI before any
API call, so the setup screen is branded too. The default brand is neutral "Sidecar".
`node scripts/build-brand.mjs <brand>` writes `dist/<brand>/extension/` (manifest name and
icons, `brand.js`, logos, bundled fonts) and `dist/<brand>/staff.html` with its assets.

Globallink theme tokens (official CI): Forest `#193E24`, Coral `#DD633A`, Ivory `#F5F2E9`,
Sage `#DEE8DC`; Thai and Latin text in Sarabun, bundled with the build. Forest is the
structural colour (header, active states), Coral marks the one primary action per view,
Ivory is the page background and Sage the quiet fill. The logo is used as supplied, never
redrawn or recoloured.

## Staff alerts in LINE (v0.3)

Staff link their own LINE by sending a one-time code to the shop's OA (Settings → แจ้งเตือนเข้า LINE).
The webhook matches `เชื่อม <6 digits>` or `link <6 digits>` before anything else: a valid code stores the
sender's user id in `staff.notify_user_id`, replies to confirm (a reply is free) and creates no lead. A wrong
or expired code is an ordinary customer message. `GET /api/me` adds `notify_linked`.

| Alert | When | Sent once per |
|---|---|---|
| 🆕 new customer | the first card is written for a lead (not spam) | lead |
| 💰 slip | an image is read as a slip | image |
| ⏰ follow-up | `follow_up_at` has passed, the lead is not won/lost/spam (`/cron/follow-ups`) | follow-up time |

Recipients: the lead's assignee when they have alerts on, otherwise everyone who does. Each alert links to
the staff web app with `?lead=<id>`, which opens that lead: the URL comes from the `SIDECAR_APP_URL` secret or
the `app_url` row in `sidecar.settings`. Alerts use the Messaging API push call, so each one counts toward the
OA's monthly message quota, once per person alerted. A failed push is logged and never blocks the webhook.

## Telegram bot (v0.4)

Staff alerts go to each person's private chat with the shop's Telegram bot: free, no LINE quota. LINE push
alerts are sent only when the `line_alerts` row in `sidecar.settings` is `on`, and only to staff without
Telegram. The bot token is entered by an admin in Settings → เชื่อมระบบ (`telegram_bot_token`), checked with
`getMe`, kept in Vault as `SIDECAR_TELEGRAM_BOT_TOKEN`; saving it points the bot's webhook at
`POST /telegram` with a secret token derived from the bot token.

| Message to the bot | Who | Does |
|---|---|---|
| `/start lnk_<code>` | from Settings → "เชื่อม Telegram" (`POST /api/staff/telegram-code`, 15 min, once) | links this chat to that staff member |
| `/start inv_<code>` | an invitee | creates the staff member (agent), links the chat, sends an app link that signs them in |
| `/invite <name>` | admin | a one-time invite link, 48 hours |
| `/login` | linked staff | a new app link; the old token stops working |
| `/team`, `/remove <name>` | admin | lists the team; turns a staff member off (not yourself) |

App links are `<app_url>#token=<staff token>`: the fragment never reaches a server, and staff.html stores the
token and removes it from the address bar. `GET /api/me` adds `telegram_linked`; `DELETE /api/staff/telegram`
unlinks; `POST /api/staff/notify-test` uses Telegram when linked.

## AI cost (v0.5)

Every Claude call reports its token counts (`usage`, or each entry of `usage.iterations` when a fallback model
answered) and they are added to `sidecar.ai_usage`, one row per Bangkok day, model and kind. Prices per model
live in `src/pricing.ts` (USD per million tokens; an unknown model is priced as Claude Opus 5.5).

| Route | Who | Returns |
|---|---|---|
| `GET /api/admin/usage?days=30` | admin | `{ usage: { usd_thb, today, month, forecast_30d, days[], models[], prices[] } }`; baht at the `usd_thb` setting (default 33) |
| `PUT /api/admin/usage-rate` | admin | `{ usd_thb }` sets the exchange rate, returns the report |

The forecast is the average cost of the days that had any use, times 30. The bot answers `/usage` for admins
with today, this month, the forecast and the last 7 days.

## Team console (v0.6)

Settings → ทีม (แอดมิน) adds people and manages them. Every route is admin only.

| Route | Body | Returns |
|---|---|---|
| `GET /api/admin/team` | | `{ team: [{ id, name, role, active, telegram, line, created_at }], me }` |
| `POST /api/admin/team` | `{ name, role? }` (`agent` by default) | `{ member, app_link, telegram_link }` |
| `PATCH /api/admin/team/:id` | any of `{ name, role, active }` | `{ member }`; switching off clears their alerts; nobody can demote or switch off themselves or the last active admin |
| `POST /api/admin/team/:id/links` | | `{ member, app_link, telegram_link }`; a new sign-in token, the old one stops working |

`app_link` is `<app_url>#token=<token>` (the app signs in from it). `telegram_link` opens the bot with a link
code that is good for 48 hours. Without an `app_url` setting the token itself is returned as `token`.

## Username + password (v0.7)

Staff can sign in with a username and password instead of a link or token. Passwords are PBKDF2-SHA256
(100,000 rounds, random salt) in `staff.password_hash`; each sign-in opens a row in `sidecar.sessions`, so
devices do not sign each other out. Five wrong passwords in a row lock the account for 15 minutes. A new
password ends every password session of that person. Unknown names and wrong passwords get the same answer.

| Route | Who | Body | Returns |
|---|---|---|---|
| `POST /api/login` | anyone | `{ username, password }` | `{ token, staff }`; 401 with a Thai message when wrong or locked |
| `PUT /api/me/password` | signed in | `{ current, password }` (8+ characters) | `{}` |
| `POST /api/admin/team/:id/password` | admin | | `{ member, credentials: { username, password, login_url }, text }` |

`POST /api/admin/team` also returns `credentials`. Usernames are `a-z 0-9 . _ -`, 3–32 characters, unique
regardless of case; one made from a Thai name is `staff<id>`.

Telegram bot: `/adduser <name> [@username]` (admin) creates an agent with a username and password and replies
with a message to forward; `/resetpw <name>` (admin) issues a new password; `/password` gives anyone linked a
new password of their own, in their own chat.

## Reply from the page, takeover and the training log (v0.8)

Migration `20261217000000_sidecar_omnichannel.sql` (additive). `messages` gains `channel`, `staff_id`,
`staff_name`, `status` (`sent` | `failed`) and `error`; `leads` gains the `takeover_*` columns;
`channel_identities (lead_id, channel, external_id)` maps one lead to its id on each channel (LINE rows are
backfilled; Messenger, Instagram and TikTok use the same table later); `chat_topics` is the training log.

| Route | Who | Body | Returns |
|---|---|---|---|
| `POST /api/leads/:id/messages` | signed in | `{ text }` | the lead bundle; pushes the text to the customer on LINE, stores it as an `out` message with the staff name, clears the draft and the takeover, fills the waiting training rows. 502 `send_failed` when LINE refuses (the failed message is kept and shown) |
| `POST /api/leads/:id/takeover` | signed in | | the lead bundle; the first person to call it owns the takeover |
| `GET /api/leads?takeover=1` | signed in | | only leads waiting for a person, unclaimed first; every list answer carries `takeover_count` |
| `GET /api/admin/training?status=&limit=&offset=` | admin | | `{ topics, counts, popular, settings, line_sent_month, labels }` |
| `PATCH /api/admin/training/:id` | admin | any of `{ status: approved｜rejected｜answered, answer, topic }` | `{ topic }` |
| `PUT /api/admin/training/settings` | admin | any of `{ sheets_url, lark_url, remind_minutes }` | `{ settings }` with `sync_key` |
| `POST /hooks/training` | the Sheet, by key | `{ key, id, status, answer?, by? }` | `{ topic }`; `key` is the `training_sync_key` setting |

A push counts toward the LINE OA monthly message quota; `line_sent_month` is the count sent from the app.

**Takeover** (profiles with `takeover: true`; real estate only). The analysis returns `handoff`
(`none` | `not_in_rules` | `needs_human` | `unclear`), `question` and `topic`. When `handoff` is not `none`
the agent writes no draft and nothing is sent to the customer, the lead is marked `takeover_at`, staff are
alerted (Telegram / LINE, once per message) and a `chat_topics` row is opened as `waiting`. Questions the
agent could draft are logged as `ai_drafted`. `/cron/follow-ups` reminds again when nobody has claimed a
takeover after `takeover_remind_minutes` (default 10; the cron runs every 15 minutes, so 10–25 in practice).

**Training log.** When a person replies, the waiting rows of that lead take the reply as `answer`
(`answered`). An admin approves or rejects; approved answers are given to the agent as reference answers on
later analyses. Each change bumps `rev`; rows whose `rev` is ahead of `sheets_rev` / `lark_rev` are posted as
JSON to the two webhook URLs (`{ source, key, shop, row }`), in parallel, after the change and again on every
cron run until the endpoint answers 2xx. Phone numbers, e-mail addresses and long digit runs are masked in
the copies. Supabase stays the source of truth; the Sheet and Lark are copies. Setup: `docs/training-log-setup.md`.

## Facebook Messenger and the channel menu (v0.9)

Migration `20261223000000_sidecar_messenger.sql` (additive): `leads.line_user_id` may be null and
`leads.channel` (`line` by default) names the channel the customer writes on. A Messenger customer is found
by `channel_identities (messenger, <page-scoped id>)`. `messages.line_message_id` holds Meta's `mid` for
Messenger messages.

| Route | Who | Notes |
|---|---|---|
| `GET /webhook/messenger` | Meta | webhook verification; answers `hub.challenge` when `hub.verify_token` equals the `messenger_verify_token` setting |
| `POST /webhook/messenger` | Meta | signed with `X-Hub-Signature-256` (HMAC-SHA256 of the body, app secret). Stores customer messages and echoes of Page replies; 503 until the Page is connected |
| `GET /api/leads?channel=line｜messenger` | signed in | filters the list; `counts`, `due_count` and `takeover_count` then cover that channel. Every answer carries `channel_counts: { <channel>: { total, takeover } }` |
| `POST /api/leads/:id/messages` | signed in | goes out on the lead's own channel. Messenger: 2,000 characters; Meta refuses a send more than 24 hours after the customer's last message (502 `send_failed` with that reason) |
| `GET｜PUT /api/admin/secrets` | admin | also takes `fb_page_token`, `fb_app_secret` and returns `messenger: { connected, page_name, verify_token, webhook_path }` |

`GET /api/config` returns `channels` (`["line"]` for retail, `["line", "messenger"]` for real estate); the
inbox shows the channel menu only with more than one. An echo (a reply sent from Meta Business Suite) is
stored as an `out` message, ends the takeover and fills the waiting training rows as answered by
"Facebook Page". Secrets: `SIDECAR_FB_PAGE_TOKEN`, `SIDECAR_FB_APP_SECRET` (dashboard or Vault). Setup:
`docs/facebook-messenger-setup.md`.
