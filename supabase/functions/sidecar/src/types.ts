// Shared shapes. Mirrors docs/sidecar-contract.md.

export const VERSION = "0.9.0";

export const STAGES = [
  "new", "interested", "quoted", "awaiting_payment", "paid", "booked", "won", "lost", "spam",
] as const;
export type Stage = (typeof STAGES)[number];

// Stages the agent may move a lead between. Money and closing stages
// (paid, booked, won) are set by staff only.
export const AGENT_STAGES = ["new", "interested", "quoted", "awaiting_payment", "lost", "spam"] as const;
export type AgentStage = (typeof AGENT_STAGES)[number];

export const MEDIA_CATEGORIES = ["slip", "product", "before_after", "document", "other"] as const;
export type MediaCategory = (typeof MEDIA_CATEGORIES)[number];

export const ORDER_STATUSES = ["draft", "awaiting_payment", "paid", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_METHODS = ["transfer", "cod", "installment"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

// Why the agent hands a question to a person instead of drafting a reply.
export const HANDOFF_REASONS = ["not_in_rules", "needs_human", "unclear"] as const;
export type HandoffReason = (typeof HANDOFF_REASONS)[number];

// Where a customer talks to the shop. A deployment lists the ones it uses in its profile.
export const CHANNELS = ["line", "messenger"] as const;
export type Channel = (typeof CHANNELS)[number];

export const TOPIC_STATUSES = ["ai_drafted", "waiting", "answered", "approved", "rejected"] as const;
export type TopicStatus = (typeof TOPIC_STATUSES)[number];

// Identity fields a staff edit locks against the agent.
export const LOCKABLE_FIELDS = ["full_name", "phone", "address", "postcode", "stage"] as const;

// ---- profiles ----

export type ProfileName = "retail" | "real_estate";

// A profile-specific field on the lead card, stored in lead.details.
export interface DetailField {
  key: string; label: string; type: "text" | "select";
  options?: { value: string; label: string }[]; placeholder?: string;
}

// What GET /api/config returns: how this deployment's kind of business names things.
export interface ProfileConfig {
  profile: ProfileName;
  // The AI hands questions it cannot answer to a person, and keeps the training log.
  takeover: boolean;
  // Channels the inbox separates. With one channel the inbox shows no channel menu.
  channels: Channel[];
  stages: { key: Stage; label: string }[];
  detail_fields: DetailField[];
  media_categories: { key: MediaCategory; label: string }[];
  payment_methods: { key: PaymentMethod; label: string }[];
  labels: {
    product: string; products: string; order: string;
    order_empty: string; product_search: string; summary_button: string;
  };
}

export interface Lead {
  id: number; line_user_id: string | null; channel: Channel; chat_id: string | null;
  display_name: string | null; picture_url: string | null;
  full_name: string | null; phone: string | null; address: string | null; postcode: string | null;
  stage: Stage; tags: string[]; interests: string[];
  details: Record<string, string>;
  assignee_id: number | null; assignee_name: string | null;
  ai_summary: string | null; next_action: string | null; suggested_reply: string | null;
  follow_up_at: string | Date | null; locked_fields: string[];
  last_message_at: string | Date | null; last_message_preview: string | null;
  // Set while the AI could not answer and a person has to. Cleared when staff reply from the app.
  takeover_at: string | Date | null; takeover_reason: HandoffReason | null; takeover_question: string | null;
  takeover_by: number | null; takeover_by_name: string | null; takeover_taken_at: string | Date | null;
  created_at: string | Date; updated_at: string | Date;
}

export type LeadLite = Pick<Lead, "id" | "display_name" | "full_name" | "phone" | "picture_url" | "stage" | "last_message_at">;

export interface Note {
  id: number; lead_id: number; body: string; kind: "ai" | "staff" | "system";
  author_name: string | null; pinned: boolean; created_at: string | Date;
}

export interface SlipInfo {
  amount: number | null; paid_at: string | null; bank: string | null; ref: string | null;
  matches_order: boolean | null;
}

export interface Media {
  id: number; lead_id: number; url: string; category: MediaCategory;
  caption: string | null; slip: SlipInfo | null; created_at: string | Date;
}

export interface OrderItem { id: number; product_id: number | null; name: string; qty: number; unit_price: number; }

export interface Order {
  id: number; lead_id: number; status: OrderStatus; items: OrderItem[];
  discount: number; shipping_fee: number; subtotal: number; total: number;
  payment_method: PaymentMethod | null; deposit_amount: number | null; note: string | null;
  created_at: string | Date; updated_at: string | Date;
}

export interface Product { id: number; sku: string | null; name: string; price: number; category: string | null; active: boolean; }

export interface Msg {
  id: number; direction: "in" | "out"; type: "text" | "image" | "sticker" | "other";
  text: string | null; media_id: number | null; sent_at: string | Date;
  channel: string; staff_name: string | null; status: "sent" | "failed";
}

// One question a customer asked, for the training log and the popular-questions report.
export interface Topic {
  id: number; lead_id: number | null; channel: string; topic: string | null; question: string;
  reason: HandoffReason | null; status: TopicStatus;
  answer: string | null; answered_by: string | null; answered_at: string | Date | null;
  approved_by: string | null; approved_at: string | Date | null;
  created_at: string | Date; updated_at: string | Date;
}

// notify_linked / telegram_linked: where this person gets alerts (only on /api/me).
export interface Staff {
  id: number; name: string; role: "admin" | "agent";
  notify_linked?: boolean; telegram_linked?: boolean; username?: string | null;
}

export interface Settings { shop_name: string; payment_instructions: string; }

// ---- brain ----

export interface ConversationInput {
  // Absent means retail. `detail_fields` are the profile's fields the brain may fill.
  profile?: ProfileName;
  detail_fields?: DetailField[];
  shop_name: string;
  products: { name: string; price: number; category: string | null }[];
  lead: {
    display_name: string | null; full_name: string | null; phone: string | null;
    address: string | null; postcode: string | null; stage: Stage;
    interests: string[]; ai_summary: string | null;
    details?: Record<string, string>;
  };
  // True in deployments that use takeover: the brain then also says what was asked
  // and whether a person has to answer.
  handoff?: boolean;
  // Answers an admin approved in the training log. The brain may draft from these.
  approved_answers?: { question: string; answer: string }[];
  // Oldest first. `is_new` marks what arrived since the last analysis.
  messages: { direction: "in" | "out"; type: string; text: string | null; sent_at: string; is_new: boolean }[];
  now: string;
}

export interface Analysis {
  full_name: string | null; phone: string | null; address: string | null; postcode: string | null;
  interests: string[];
  stage: AgentStage;
  summary: string; next_action: string; suggested_reply: string;
  order_items: { name: string; qty: number; unit_price: number | null }[];
  follow_up_hours: number | null;
  // Only in profiles that have detail fields.
  details?: Record<string, string | null>;
  // What the customer last asked, restated without personal data; null when the
  // new messages hold no question (a greeting, thanks, a sticker).
  question?: string | null;
  topic?: string | null;
  // Set when a person has to answer. The draft reply is then left empty.
  handoff?: HandoffReason | null;
}

export interface ImageInput { bytes: Uint8Array; contentType: string; shop_name: string; profile?: ProfileName; }

export interface ImageAnalysis {
  category: MediaCategory; caption: string | null;
  slip: { amount: number | null; paid_at: string | null; bank: string | null; ref: string | null } | null;
}

export interface Brain {
  analyzeConversation(input: ConversationInput): Promise<Analysis>;
  analyzeImage(input: ImageInput): Promise<ImageAnalysis>;
}

// ---- runtime wiring ----

export interface Db { query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>; }

export interface Deps {
  db: Db;
  env: {
    LINE_CHANNEL_SECRET: string;
    LINE_CHANNEL_ACCESS_TOKEN: string;
    SIDECAR_ADMIN_KEY: string;
    LIFF_CHANNEL_ID?: string;
    DEBOUNCE_MS?: string;
    // "retail" (default) or "real_estate".
    PROFILE?: string;
    // Where verified webhook calls are relayed, when another system also needs them.
    FORWARD_WEBHOOK_URL?: string;
    // The staff web app; alerts link to it with ?lead=<id>.
    APP_URL?: string;
  };
  // POSTs JSON to a webhook (the training log's Google Sheets and Lark copies).
  // Absent means the copies are off; Supabase stays the source of truth.
  post?(url: string, body: unknown): Promise<void>;
  line: {
    getProfile(userId: string): Promise<{ displayName: string; pictureUrl?: string } | null>;
    getContent(messageId: string): Promise<{ bytes: Uint8Array; contentType: string }>;
    verifyIdToken(idToken: string): Promise<{ sub: string; name?: string } | null>;
    // Staff alerts. Absent means alerts are off (tests, or a deployment without them).
    push?(to: string, text: string): Promise<void>;
    reply?(replyToken: string, text: string): Promise<void>;
    // The OA's basic id ("@abc1234"), for the link that opens a chat with it.
    basicId?(): Promise<string | null>;
  };
  // The shop's Facebook Page (Messenger). Absent until the Page token and the app secret are set.
  messenger?: {
    // The Meta app's secret; signs every webhook call.
    appSecret: string;
    // Sends a text to a customer (by page-scoped id); returns Meta's message id.
    send(psid: string, text: string): Promise<string | null>;
    getProfile(psid: string): Promise<{ displayName: string; pictureUrl?: string } | null>;
    // Downloads an attachment a customer sent (the URL comes from a signed webhook call).
    getContent(url: string): Promise<{ bytes: Uint8Array; contentType: string }>;
    // The Page's name, for the settings screen.
    pageName?(): Promise<string | null>;
  };
  storage: {
    upload(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
    signedUrl(path: string, expiresSec: number): Promise<string>;
  };
  brain: Brain;
  defer(p: Promise<unknown>): void;
  now(): Date;
  sleep(ms: number): Promise<void>;
  // Relays a verified webhook call unchanged. Set only when FORWARD_WEBHOOK_URL is.
  forward?(rawBody: string, signature: string): Promise<void>;
  // Names of required secrets that are not set. Names only, never values.
  missing?: string[];
  // The shop's Telegram bot, for staff alerts and invites. Absent when no bot token is set.
  telegram?: {
    send(chatId: string, text: string, button?: { text: string; url: string }): Promise<void>;
    username(): Promise<string | null>;
    // The value Telegram sends in X-Telegram-Bot-Api-Secret-Token with each update.
    webhookSecret(): Promise<string>;
  };
  // Secrets an admin enters in the app instead of the Supabase dashboard (kept in
  // Supabase Vault). A dashboard secret of the same name wins.
  secrets?: {
    status(): Promise<Record<string, boolean>>;
    save(values: Record<string, string>): Promise<void>;
    // The OA's basic id when LINE accepts this access token, null when it does not.
    checkLineToken(token: string): Promise<string | null>;
    // False when Anthropic refuses the key.
    checkAnthropicKey(key: string): Promise<boolean>;
    // The bot's username when Telegram accepts this bot token, null when it does not.
    checkTelegramToken(token: string): Promise<string | null>;
    // The Page's name when Meta accepts this Page access token, null when it does not.
    checkPageToken?(token: string): Promise<string | null>;
  };
  log?(message: string, detail?: unknown): void;
}
