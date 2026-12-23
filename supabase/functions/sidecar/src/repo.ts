// All SQL lives here. Queries use $n parameters and run unchanged on postgres.js
// (edge function) and PGlite (tests, dev server).
//
// Three conventions keep the two drivers in step:
//   - arrays and jsonb go in as JSON text ($n::text::jsonb), so no driver-specific
//     array or json encoding is involved;
//   - arrays come out as to_jsonb(col), numerics as ::float8, so JSON gets plain
//     arrays and numbers;
//   - ids are int4, counts are cast to int.

import type {
  Channel, Db, Lead, LeadLite, Media, MediaCategory, Msg, Note, Order, OrderItem, OrderStatus,
  PaymentMethod, Product, Settings, SlipInfo, Staff, Stage, Topic, TopicStatus,
} from "./types.ts";
import { STAGES } from "./types.ts";
import { round2 } from "./util.ts";

const LEAD_COLS = `
  l.id, l.line_user_id, l.channel, l.chat_id, l.display_name, l.picture_url,
  l.full_name, l.phone, l.address, l.postcode, l.stage,
  to_jsonb(l.tags) as tags, to_jsonb(l.interests) as interests, l.details,
  l.assignee_id, s.name as assignee_name,
  l.ai_summary, l.next_action, l.suggested_reply, l.follow_up_at,
  to_jsonb(l.locked_fields) as locked_fields,
  l.last_message_at, l.last_message_preview,
  l.takeover_at, l.takeover_reason, l.takeover_question, l.takeover_by, ts.name as takeover_by_name, l.takeover_taken_at,
  l.created_at, l.updated_at`;
const LEAD_FROM = `from sidecar.leads l left join sidecar.staff s on s.id = l.assignee_id
  left join sidecar.staff ts on ts.id = l.takeover_by`;
const LITE_COLS = `l.id, l.display_name, l.full_name, l.phone, l.picture_url, l.stage, l.last_message_at`;
const TEXT_ARRAY = (n: number) => `array(select jsonb_array_elements_text($${n}::text::jsonb))`;

async function one<T>(db: Db, sql: string, params: unknown[] = []): Promise<T | null> {
  const { rows } = await db.query(sql, params);
  return (rows[0] as T) ?? null;
}

async function many<T>(db: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  const { rows } = await db.query(sql, params);
  return rows as T[];
}

// ---- staff ----

const ME_COLS = `id, name, role, username, notify_user_id is not null as notify_linked, telegram_chat_id is not null as telegram_linked`;

export function staffByTokenHash(db: Db, hash: string) {
  // The staff member's own token (a sign-in link), or a session opened with a password.
  return one<Staff>(
    db,
    `select ${ME_COLS} from sidecar.staff
      where active and (token_hash = $1 or id = (select staff_id from sidecar.sessions where token_hash = $1))`,
    [hash],
  );
}

export function staffByLineUser(db: Db, lineUserId: string) {
  return one<Staff>(db, `select ${ME_COLS} from sidecar.staff where line_user_id = $1 and active`, [lineUserId]);
}

export function staffById(db: Db, id: number) {
  return one<Staff>(db, `select id, name, role from sidecar.staff where id = $1 and active`, [id]);
}

export function listStaff(db: Db) {
  return many<Staff>(db, `select id, name, role from sidecar.staff where active order by name, id`);
}

export function createStaff(db: Db, name: string, role: string, tokenHash: string) {
  return one<Staff>(
    db,
    `insert into sidecar.staff (name, role, token_hash) values ($1, $2, $3) returning id, name, role`,
    [name, role, tokenHash],
  ) as Promise<Staff>;
}

export async function bindStaffLine(db: Db, staffId: number, lineUserId: string): Promise<Staff> {
  await db.query(`update sidecar.staff set line_user_id = null where line_user_id = $1 and id <> $2`, [lineUserId, staffId]);
  return await one<Staff>(
    db, `update sidecar.staff set line_user_id = $2 where id = $1 returning id, name, role`, [staffId, lineUserId],
  ) as Staff;
}

// ---- leads ----

export function leadById(db: Db, id: number) {
  return one<Lead>(db, `select ${LEAD_COLS} ${LEAD_FROM} where l.id = $1`, [id]);
}

export async function leadByChat(db: Db, chatId: string): Promise<Lead | null> {
  return (await one<Lead>(db, `select ${LEAD_COLS} ${LEAD_FROM} where l.line_user_id = $1`, [chatId])) ??
    (await one<Lead>(db, `select ${LEAD_COLS} ${LEAD_FROM} where l.chat_id = $1 order by l.id limit 1`, [chatId]));
}

export function leadsByDisplayName(db: Db, name: string) {
  return many<LeadLite>(
    db,
    `select ${LITE_COLS} from sidecar.leads l where lower(l.display_name) = lower($1)
     order by l.last_message_at desc nulls last, l.id desc limit 10`,
    [name],
  );
}

export function leadsWithPhone(db: Db, phone: string, exceptId: number) {
  return many<LeadLite>(
    db,
    `select ${LITE_COLS} from sidecar.leads l where l.phone = $1 and l.id <> $2
     order by l.last_message_at desc nulls last, l.id desc limit 10`,
    [phone, exceptId],
  );
}

export interface LeadFilter { stage?: Stage; q?: string; due?: boolean; takeover?: boolean; channel?: Channel; limit: number; offset: number; now: Date; }

export async function listLeads(db: Db, f: LeadFilter) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.stage) { params.push(f.stage); where.push(`l.stage = $${params.length}`); }
  if (f.q) {
    params.push(`%${f.q.replace(/[\\%_]/g, (c) => "\\" + c)}%`);
    const n = params.length;
    where.push(`(l.display_name ilike $${n} or l.full_name ilike $${n} or l.phone ilike $${n})`);
  }
  if (f.due) { params.push(f.now.toISOString()); where.push(`l.follow_up_at <= $${params.length}::timestamptz`); }
  if (f.takeover) where.push(`l.takeover_at is not null`);
  if (f.channel) { params.push(f.channel); where.push(`l.channel = $${params.length}`); }
  // The tab counts follow the channel menu, so "LINE" shows LINE's own numbers.
  const scope = f.channel ? ` and channel = $1` : "";
  const scoped = f.channel ? [f.channel] : [];
  params.push(f.limit, f.offset);
  const leads = await many<Lead>(
    db,
    `select ${LEAD_COLS} ${LEAD_FROM} ${where.length ? "where " + where.join(" and ") : ""}
     order by (l.takeover_at is not null and l.takeover_by is null) desc, l.last_message_at desc nulls last, l.id desc
     limit $${params.length - 1} offset $${params.length}`,
    params,
  );
  const counts = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<Stage, number>;
  for (const row of await many<{ stage: Stage; n: number }>(
    db, `select stage, count(*)::int as n from sidecar.leads where true${scope} group by stage`, scoped,
  )) counts[row.stage] = row.n;
  const due = await one<{ n: number }>(
    db, `select count(*)::int as n from sidecar.leads where follow_up_at <= $${scoped.length + 1}::timestamptz${scope}`,
    [...scoped, f.now.toISOString()],
  );
  const waiting = await one<{ n: number }>(
    db, `select count(*)::int as n from sidecar.leads where takeover_at is not null${scope}`, scoped,
  );
  // Per channel: how many customers, and how many of them wait for a person.
  const channel_counts: Record<string, { total: number; takeover: number }> = {};
  for (const row of await many<{ channel: string; total: number; takeover: number }>(
    db,
    `select channel, count(*)::int as total, count(*) filter (where takeover_at is not null)::int as takeover
       from sidecar.leads group by channel`,
  )) channel_counts[row.channel] = { total: row.total, takeover: row.takeover };
  return { leads, counts, due_count: due?.n ?? 0, takeover_count: waiting?.n ?? 0, channel_counts };
}

// Creates the lead on first contact. `inserted` tells the caller to fetch the LINE profile.
export function upsertLeadByLineUser(db: Db, lineUserId: string, oaId: string | null) {
  return one<{ id: number; display_name: string | null; inserted: boolean }>(
    db,
    `insert into sidecar.leads (line_user_id, oa_id) values ($1, $2)
     on conflict (line_user_id) do update set oa_id = coalesce(excluded.oa_id, sidecar.leads.oa_id)
     returning id, display_name, (xmax = 0) as inserted`,
    [lineUserId, oaId],
  ) as Promise<{ id: number; display_name: string | null; inserted: boolean }>;
}

// The lead behind an id on another channel (a Messenger page-scoped id), created
// on first contact. Two first messages at once end up on the same lead.
export async function upsertLeadByIdentity(db: Db, channel: Channel, externalId: string, oaId: string | null) {
  const find = () => one<{ id: number; display_name: string | null }>(
    db,
    `select l.id, l.display_name from sidecar.channel_identities c join sidecar.leads l on l.id = c.lead_id
      where c.channel = $1 and c.external_id = $2`,
    [channel, externalId],
  );
  const known = await find();
  if (known) return { ...known, inserted: false };
  const lead = (await one<{ id: number }>(
    db, `insert into sidecar.leads (channel, oa_id) values ($1, $2) returning id`, [channel, oaId],
  ))!;
  const claimed = await one<{ id: number }>(
    db,
    `insert into sidecar.channel_identities (lead_id, channel, external_id) values ($1, $2, $3)
     on conflict (channel, external_id) do nothing returning id`,
    [lead.id, channel, externalId],
  );
  if (claimed) return { id: lead.id, display_name: null, inserted: true };
  // Another call created this customer a moment earlier: drop the spare card.
  await db.query(`delete from sidecar.leads where id = $1`, [lead.id]);
  return { ...(await find())!, inserted: false };
}

export async function identityOf(db: Db, leadId: number, channel: Channel): Promise<string | null> {
  const row = await one<{ external_id: string }>(
    db, `select external_id from sidecar.channel_identities where lead_id = $1 and channel = $2 order by id limit 1`,
    [leadId, channel],
  );
  return row?.external_id ?? null;
}

const TEXT_COLUMNS = new Set([
  "display_name", "picture_url", "full_name", "phone", "address", "postcode", "stage",
  "chat_id", "ai_summary", "next_action", "suggested_reply", "last_message_preview",
  "takeover_reason", "takeover_question",
]);
const ARRAY_COLUMNS = new Set(["tags", "interests", "locked_fields"]);
const TIME_COLUMNS = new Set(["follow_up_at", "last_message_at", "processing_at", "takeover_at", "takeover_taken_at", "takeover_reminded_at"]);
const JSON_COLUMNS = new Set(["details"]);

// Partial update. Keys outside the whitelists are ignored.
export async function updateLead(db: Db, id: number, patch: Record<string, unknown>, now: Date): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [id];
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (TEXT_COLUMNS.has(key)) { params.push(value); sets.push(`${key} = $${params.length}`); }
    else if (ARRAY_COLUMNS.has(key)) { params.push(JSON.stringify(value ?? [])); sets.push(`${key} = ${TEXT_ARRAY(params.length)}`); }
    else if (TIME_COLUMNS.has(key)) { params.push(value); sets.push(`${key} = $${params.length}::timestamptz`); }
    else if (JSON_COLUMNS.has(key)) { params.push(JSON.stringify(value ?? {})); sets.push(`${key} = $${params.length}::text::jsonb`); }
    else if (key === "assignee_id" || key === "takeover_by") { params.push(value); sets.push(`${key} = $${params.length}`); }
  }
  if (!sets.length) return;
  params.push(now.toISOString());
  sets.push(`updated_at = $${params.length}::timestamptz`);
  await db.query(`update sidecar.leads set ${sets.join(", ")} where id = $1`, params);
}

export async function linkChat(db: Db, leadId: number, chatId: string, now: Date): Promise<void> {
  await db.query(`update sidecar.leads set chat_id = null where chat_id = $1 and id <> $2`, [chatId, leadId]);
  await updateLead(db, leadId, { chat_id: chatId }, now);
}

// Leads from the last three days that have messages but no card yet, newest first.
export async function leadsWithoutCard(db: Db, now: Date, limit: number): Promise<number[]> {
  const rows = await many<{ id: number }>(
    db,
    `select l.id from sidecar.leads l
      where l.ai_summary is null and l.stage <> 'spam'
        and l.last_message_at > $1::timestamptz - interval '3 days'
        and exists (select 1 from sidecar.messages m where m.lead_id = l.id)
      order by l.last_message_at desc limit $2`,
    [now.toISOString(), limit],
  );
  return rows.map((r) => r.id);
}

// Takes the analysis slot for a lead. A slot older than two minutes is treated as abandoned.
export async function claimLead(db: Db, leadId: number, now: Date): Promise<boolean> {
  const stale = new Date(now.getTime() - 120_000).toISOString();
  const row = await one(
    db,
    `update sidecar.leads set processing_at = $2::timestamptz
     where id = $1 and (processing_at is null or processing_at < $3::timestamptz) returning id`,
    [leadId, now.toISOString(), stale],
  );
  return row !== null;
}

export async function releaseLead(db: Db, leadId: number): Promise<void> {
  await db.query(`update sidecar.leads set processing_at = null where id = $1`, [leadId]);
}

// ---- webhook events and messages ----

// True the first time an event id is seen, false on a LINE redelivery.
export async function recordWebhookEvent(db: Db, eventId: string): Promise<boolean> {
  const row = await one(
    db,
    `insert into sidecar.webhook_events (webhook_event_id) values ($1)
     on conflict (webhook_event_id) do nothing returning webhook_event_id`,
    [eventId],
  );
  return row !== null;
}

export async function forgetWebhookEvent(db: Db, eventId: string): Promise<void> {
  await db.query(`delete from sidecar.webhook_events where webhook_event_id = $1`, [eventId]);
}

export interface NewMessage {
  lead_id: number; line_message_id: string | null; direction: "in" | "out";
  type: Msg["type"]; text: string | null; sent_at: Date;
  channel?: string; staff_id?: number | null; staff_name?: string | null;
  status?: "sent" | "failed"; error?: string | null;
}

// Returns null when the LINE message id is already stored.
export async function insertMessage(db: Db, m: NewMessage): Promise<number | null> {
  const row = await one<{ id: number }>(
    db,
    `insert into sidecar.messages (lead_id, line_message_id, direction, type, text, sent_at, channel, staff_id, staff_name, status, error)
     values ($1, $2, $3, $4, $5, $6::timestamptz, $7, $8, $9, $10, $11)
     on conflict (line_message_id) do nothing returning id`,
    [m.lead_id, m.line_message_id, m.direction, m.type, m.text, m.sent_at.toISOString(),
      m.channel ?? "line", m.staff_id ?? null, m.staff_name ?? null, m.status ?? "sent", m.error ?? null],
  );
  return row?.id ?? null;
}

export async function nameSender(db: Db, externalId: string, staffId: number, staffName: string): Promise<void> {
  await db.query(
    `update sidecar.messages set staff_id = $2, staff_name = $3 where line_message_id = $1 and direction = 'out'`,
    [externalId, staffId, staffName],
  );
}

export async function setMessageMedia(db: Db, messageId: number, mediaId: number): Promise<void> {
  await db.query(`update sidecar.messages set media_id = $2 where id = $1`, [messageId, mediaId]);
}

export async function latestInboundMessageId(db: Db, leadId: number): Promise<number | null> {
  const row = await one<{ id: number | null }>(
    db, `select max(id)::int as id from sidecar.messages where lead_id = $1 and direction = 'in'`, [leadId],
  );
  return row?.id ?? null;
}

export interface MsgForBrain extends Msg { analysed: boolean; media_category: string | null; media_caption: string | null; }

// Last `limit` messages, oldest first.
export async function recentMessages(db: Db, leadId: number, limit = 30): Promise<MsgForBrain[]> {
  const rows = await many<MsgForBrain>(
    db,
    `select m.id, m.direction, m.type, m.text, m.media_id, m.sent_at, m.analysed,
            m.channel, m.staff_name, m.status,
            md.category as media_category, md.caption as media_caption
     from sidecar.messages m left join sidecar.media md on md.id = m.media_id
     where m.lead_id = $1 order by m.id desc limit $2`,
    [leadId, limit],
  );
  return rows.reverse();
}

export async function markAnalysed(db: Db, leadId: number, upToMessageId: number): Promise<void> {
  await db.query(
    `update sidecar.messages set analysed = true where lead_id = $1 and id <= $2 and not analysed`,
    [leadId, upToMessageId],
  );
}

// Remembers which channel account belongs to which card. Safe to call again.
export async function addIdentity(db: Db, leadId: number, channel: string, externalId: string): Promise<void> {
  await db.query(
    `insert into sidecar.channel_identities (lead_id, channel, external_id) values ($1, $2, $3)
     on conflict (channel, external_id) do nothing`,
    [leadId, channel, externalId],
  );
}

// ---- takeover ----

// First staff member to claim an open takeover owns it. False when someone else already has.
export async function claimTakeover(db: Db, leadId: number, staffId: number, now: Date): Promise<boolean> {
  const row = await one(
    db,
    `update sidecar.leads set takeover_by = $2, takeover_taken_at = $3::timestamptz,
            assignee_id = coalesce(assignee_id, $2), updated_at = $3::timestamptz
      where id = $1 and takeover_at is not null and (takeover_by is null or takeover_by = $2) returning id`,
    [leadId, staffId, now.toISOString()],
  );
  return row !== null;
}

export async function clearTakeover(db: Db, leadId: number, now: Date): Promise<void> {
  await db.query(
    `update sidecar.leads set takeover_at = null, takeover_reason = null, takeover_question = null,
            takeover_by = null, takeover_taken_at = null, takeover_reminded_at = null, updated_at = $2::timestamptz
      where id = $1 and takeover_at is not null`,
    [leadId, now.toISOString()],
  );
}

export interface WaitingTakeover {
  id: number; display_name: string | null; full_name: string | null; takeover_question: string | null;
}

// Takeovers nobody claimed within `minutes`. Each is returned once.
export function claimTakeoverReminders(db: Db, now: Date, minutes: number, limit = 20) {
  return many<WaitingTakeover>(
    db,
    `update sidecar.leads set takeover_reminded_at = $1::timestamptz
      where id in (
        select id from sidecar.leads
         where takeover_at is not null and takeover_by is null and takeover_reminded_at is null
           and takeover_at <= $1::timestamptz - ($2::int * interval '1 minute')
         order by takeover_at limit $3)
      returning id, display_name, full_name, takeover_question`,
    [now.toISOString(), minutes, limit],
  );
}

// ---- training log (what customers ask) ----

const TOPIC_COLS = `id, lead_id, channel, topic, question, reason, status, answer, answered_by, answered_at,
  approved_by, approved_at, created_at, updated_at, rev`;

export interface NewTopic {
  lead_id: number; message_id: number; channel: string; topic: string | null; question: string;
  reason: string | null; status: TopicStatus;
}

// One row per customer message that held a question. Null when that message already has one.
export function insertTopic(db: Db, t: NewTopic, now: Date) {
  return one<Topic>(
    db,
    `insert into sidecar.chat_topics (lead_id, message_id, channel, topic, question, reason, status, created_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $8::timestamptz)
     on conflict (lead_id, message_id) do nothing returning ${TOPIC_COLS}`,
    [t.lead_id, t.message_id, t.channel, t.topic, t.question, t.reason, t.status, now.toISOString()],
  );
}

// The admin's real reply becomes the answer of every question of this lead that was waiting for one.
export function answerWaitingTopics(db: Db, leadId: number, answer: string, by: string, now: Date) {
  return many<Topic>(
    db,
    `update sidecar.chat_topics set answer = $2, answered_by = $3, answered_at = $4::timestamptz,
            status = 'answered', updated_at = $4::timestamptz, rev = rev + 1
      where lead_id = $1 and status = 'waiting' returning ${TOPIC_COLS}`,
    [leadId, answer, by, now.toISOString()],
  );
}

export function topicById(db: Db, id: number) {
  return one<Topic>(db, `select ${TOPIC_COLS} from sidecar.chat_topics where id = $1`, [id]);
}

export function listTopics(db: Db, opts: { status?: TopicStatus; limit: number; offset: number }) {
  const params: unknown[] = [opts.limit, opts.offset];
  let where = "";
  if (opts.status) { params.push(opts.status); where = `where status = $3`; }
  return many<Topic>(
    db, `select ${TOPIC_COLS} from sidecar.chat_topics ${where} order by id desc limit $1 offset $2`, params,
  );
}

export async function topicCounts(db: Db): Promise<Record<string, number>> {
  const rows = await many<{ status: string; n: number }>(
    db, `select status, count(*)::int as n from sidecar.chat_topics group by status`,
  );
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}

export function reviewTopic(
  db: Db, id: number, patch: { status?: TopicStatus; answer?: string | null; topic?: string | null }, by: string, now: Date,
) {
  const sets: string[] = [`updated_at = $2::timestamptz`, `rev = rev + 1`];
  const params: unknown[] = [id, now.toISOString()];
  if (patch.answer !== undefined) { params.push(patch.answer); sets.push(`answer = $${params.length}`); }
  if (patch.topic !== undefined) { params.push(patch.topic); sets.push(`topic = $${params.length}`); }
  if (patch.status !== undefined) {
    params.push(patch.status); sets.push(`status = $${params.length}`);
    if (patch.status === "approved") {
      params.push(by);
      sets.push(`approved_by = $${params.length}`, `approved_at = $2::timestamptz`);
    } else {
      sets.push(`approved_by = null`, `approved_at = null`);
    }
  }
  return one<Topic>(db, `update sidecar.chat_topics set ${sets.join(", ")} where id = $1 returning ${TOPIC_COLS}`, params);
}

// Approved answers, newest first: the rules the AI may draft from.
export function approvedAnswers(db: Db, limit = 80) {
  return many<{ question: string; answer: string }>(
    db,
    `select question, answer from sidecar.chat_topics
      where status = 'approved' and answer is not null order by approved_at desc nulls last, id desc limit $1`,
    [limit],
  );
}

export interface PopularTopic { topic: string; asked: number; example: string; handed_off: number; approved: number; }

export function popularTopics(db: Db, now: Date, days: number, limit = 20) {
  return many<PopularTopic>(
    db,
    `select coalesce(nullif(topic, ''), 'อื่น ๆ') as topic, count(*)::int as asked,
            (array_agg(question order by id desc))[1] as example,
            count(*) filter (where reason is not null)::int as handed_off,
            count(*) filter (where status = 'approved')::int as approved
       from sidecar.chat_topics
      where created_at > $1::timestamptz - ($2::int * interval '1 day')
      group by 1 order by asked desc, topic limit $3`,
    [now.toISOString(), days, limit],
  );
}

export type SyncTarget = "sheets" | "lark";

// Rows a copy has not received in their current state. `target` is a fixed word, never user input.
export function topicsToSync(db: Db, target: SyncTarget, limit = 25) {
  const col = target === "sheets" ? "sheets_rev" : "lark_rev";
  return many<Topic & { rev: number }>(
    db, `select ${TOPIC_COLS} from sidecar.chat_topics where ${col} < rev order by id limit $1`, [limit],
  );
}

// `rev` is the one that was sent: a change made meanwhile keeps the row due.
export async function markTopicSynced(db: Db, target: SyncTarget, id: number, rev: number): Promise<void> {
  const col = target === "sheets" ? "sheets_rev" : "lark_rev";
  await db.query(`update sidecar.chat_topics set ${col} = $2, sync_error = null where id = $1`, [id, rev]);
}

export async function markTopicSyncError(db: Db, id: number, error: string): Promise<void> {
  await db.query(`update sidecar.chat_topics set sync_error = $2 where id = $1`, [id, error.slice(0, 300)]);
}

export async function putSettingValue(db: Db, key: string, value: string): Promise<void> {
  await db.query(
    `insert into sidecar.settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value`,
    [key, value],
  );
}

// Messages staff sent from the app in the current Bangkok month (each counts toward the OA's quota).
export async function sentThisMonth(db: Db, now: Date): Promise<number> {
  const row = await one<{ n: number }>(
    db,
    `select count(*)::int as n from sidecar.messages
      where direction = 'out' and status = 'sent' and channel = 'line'
        and sent_at >= date_trunc('month', $1::timestamptz at time zone 'Asia/Bangkok') at time zone 'Asia/Bangkok'`,
    [now.toISOString()],
  );
  return row?.n ?? 0;
}

// ---- notes ----

const NOTE_COLS = `id, lead_id, body, kind, author_name, pinned, created_at`;

export function listNotes(db: Db, leadId: number) {
  return many<Note>(
    db, `select ${NOTE_COLS} from sidecar.notes where lead_id = $1 order by pinned desc, id desc limit 200`, [leadId],
  );
}

export function addNote(db: Db, leadId: number, body: string, kind: Note["kind"], authorName: string | null, pinned = false) {
  return one<Note>(
    db,
    `insert into sidecar.notes (lead_id, body, kind, author_name, pinned) values ($1, $2, $3, $4, $5)
     returning ${NOTE_COLS}`,
    [leadId, body, kind, authorName, pinned],
  ) as Promise<Note>;
}

// Only staff notes can be deleted: agent and system notes are the record of what
// happened on the lead. An agent removes their own notes; an admin any staff note.
export async function deleteNote(db: Db, id: number, by: { name: string; isAdmin: boolean }): Promise<boolean> {
  return (await one(
    db,
    `delete from sidecar.notes
      where id = $1 and kind = 'staff' and ($2::boolean or author_name = $3)
      returning id`,
    [id, by.isAdmin, by.name],
  )) !== null;
}

// ---- media ----

export interface MediaRow {
  id: number; lead_id: number; storage_path: string; category: MediaCategory;
  caption: string | null; slip: SlipInfo | null; created_at: Date | string;
}
const MEDIA_COLS = `id, lead_id, storage_path, category, caption, slip, created_at`;

export function listMedia(db: Db, leadId: number) {
  return many<MediaRow>(
    db, `select ${MEDIA_COLS} from sidecar.media where lead_id = $1 order by id desc limit 200`, [leadId],
  );
}

export function mediaById(db: Db, id: number) {
  return one<MediaRow>(db, `select ${MEDIA_COLS} from sidecar.media where id = $1`, [id]);
}

export function insertMedia(db: Db, leadId: number, storagePath: string, contentType: string) {
  return one<MediaRow>(
    db,
    `insert into sidecar.media (lead_id, storage_path, content_type) values ($1, $2, $3) returning ${MEDIA_COLS}`,
    [leadId, storagePath, contentType],
  ) as Promise<MediaRow>;
}

export function updateMedia(
  db: Db, id: number,
  patch: { category?: MediaCategory; caption?: string | null; slip?: SlipInfo | null },
) {
  const sets: string[] = [];
  const params: unknown[] = [id];
  if (patch.category !== undefined) { params.push(patch.category); sets.push(`category = $${params.length}`); }
  if (patch.caption !== undefined) { params.push(patch.caption); sets.push(`caption = $${params.length}`); }
  if (patch.slip !== undefined) {
    params.push(patch.slip === null ? null : JSON.stringify(patch.slip));
    sets.push(`slip = $${params.length}::text::jsonb`);
  }
  if (!sets.length) return mediaById(db, id);
  return one<MediaRow>(db, `update sidecar.media set ${sets.join(", ")} where id = $1 returning ${MEDIA_COLS}`, params);
}

export async function toMedia(row: MediaRow, signedUrl: (path: string, expiresSec: number) => Promise<string>): Promise<Media> {
  return {
    id: row.id, lead_id: row.lead_id, url: await signedUrl(row.storage_path, 3600),
    category: row.category, caption: row.caption, slip: row.slip, created_at: row.created_at,
  };
}

// ---- products and settings ----

const PRODUCT_COLS = `id, sku, name, price::float8 as price, category, active`;

export function listProducts(db: Db, opts: { q?: string; includeInactive?: boolean } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (!opts.includeInactive) where.push(`active`);
  if (opts.q) {
    params.push(`%${opts.q.replace(/[\\%_]/g, (c) => "\\" + c)}%`);
    where.push(`(name ilike $1 or sku ilike $1 or category ilike $1)`);
  }
  return many<Product>(
    db,
    `select ${PRODUCT_COLS} from sidecar.products ${where.length ? "where " + where.join(" and ") : ""}
     order by lower(name), id limit 300`,
    params,
  );
}

export function createProduct(db: Db, p: { sku: string | null; name: string; price: number; category: string | null }) {
  return one<Product>(
    db,
    `insert into sidecar.products (sku, name, price, category) values ($1, $2, $3, $4) returning ${PRODUCT_COLS}`,
    [p.sku, p.name, p.price, p.category],
  ) as Promise<Product>;
}

export function updateProduct(
  db: Db, id: number,
  patch: { name?: string; price?: number; category?: string | null; active?: boolean; sku?: string | null },
) {
  const sets: string[] = [];
  const params: unknown[] = [id];
  for (const key of ["name", "price", "category", "active", "sku"] as const) {
    if (patch[key] === undefined) continue;
    params.push(patch[key]);
    sets.push(`${key} = $${params.length}`);
  }
  if (!sets.length) return one<Product>(db, `select ${PRODUCT_COLS} from sidecar.products where id = $1`, [id]);
  return one<Product>(db, `update sidecar.products set ${sets.join(", ")} where id = $1 returning ${PRODUCT_COLS}`, params);
}

export async function getSettings(db: Db): Promise<Settings> {
  const rows = await many<{ key: string; value: string }>(db, `select key, value from sidecar.settings`);
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return { shop_name: map.shop_name ?? "", payment_instructions: map.payment_instructions ?? "" };
}

export async function getSettingValue(db: Db, key: string): Promise<string | null> {
  const row = await one<{ value: string }>(db, `select value from sidecar.settings where key = $1`, [key]);
  return row?.value?.trim() || null;
}

export async function putSettings(db: Db, patch: Partial<Settings>): Promise<Settings> {
  for (const key of ["shop_name", "payment_instructions"] as const) {
    if (typeof patch[key] !== "string") continue;
    await db.query(
      `insert into sidecar.settings (key, value) values ($1, $2)
       on conflict (key) do update set value = excluded.value`,
      [key, patch[key]],
    );
  }
  return getSettings(db);
}

// ---- orders ----

interface OrderRow {
  id: number; lead_id: number; status: OrderStatus; discount: number; shipping_fee: number;
  payment_method: PaymentMethod | null; deposit_amount: number | null; note: string | null;
  staff_edited: boolean; created_at: Date | string; updated_at: Date | string;
}
const ORDER_COLS = `id, lead_id, status, discount::float8 as discount, shipping_fee::float8 as shipping_fee,
  payment_method, deposit_amount::float8 as deposit_amount, note, staff_edited, created_at, updated_at`;

export type OrderWithFlag = Order & { staff_edited: boolean };

async function hydrateOrder(db: Db, row: OrderRow | null): Promise<OrderWithFlag | null> {
  if (!row) return null;
  const items = await many<OrderItem>(
    db,
    `select id, product_id, name, qty, unit_price::float8 as unit_price
     from sidecar.order_items where order_id = $1 order by id`,
    [row.id],
  );
  const subtotal = round2(items.reduce((sum, it) => sum + it.qty * it.unit_price, 0));
  return {
    id: row.id, lead_id: row.lead_id, status: row.status, items,
    discount: row.discount, shipping_fee: row.shipping_fee,
    subtotal, total: round2(subtotal - row.discount + row.shipping_fee),
    payment_method: row.payment_method, deposit_amount: row.deposit_amount, note: row.note,
    created_at: row.created_at, updated_at: row.updated_at, staff_edited: row.staff_edited,
  };
}

export async function orderById(db: Db, id: number) {
  return hydrateOrder(db, await one<OrderRow>(db, `select ${ORDER_COLS} from sidecar.orders where id = $1`, [id]));
}

// The order still being worked on: draft or awaiting payment.
export async function openOrder(db: Db, leadId: number) {
  return hydrateOrder(db, await one<OrderRow>(
    db,
    `select ${ORDER_COLS} from sidecar.orders
     where lead_id = $1 and status in ('draft', 'awaiting_payment') order by id desc limit 1`,
    [leadId],
  ));
}

// What the card shows: the open order, else the latest one.
export async function currentOrder(db: Db, leadId: number) {
  return (await openOrder(db, leadId)) ??
    hydrateOrder(db, await one<OrderRow>(
      db, `select ${ORDER_COLS} from sidecar.orders where lead_id = $1 order by id desc limit 1`, [leadId],
    ));
}

export interface OrderInput {
  items: { product_id: number | null; name: string; qty: number; unit_price: number }[];
  discount: number; shipping_fee: number; payment_method: PaymentMethod | null;
  deposit_amount: number | null; note: string | null;
}

// Writes the lead's open order, creating a draft when there is none.
export async function saveOpenOrder(
  db: Db, leadId: number, input: OrderInput, staffEdited: boolean, now: Date,
): Promise<OrderWithFlag> {
  const existing = await openOrder(db, leadId);
  let orderId: number;
  if (existing) {
    orderId = existing.id;
    await db.query(
      `update sidecar.orders set discount = $2, shipping_fee = $3, payment_method = $4, deposit_amount = $5,
         note = $6, staff_edited = staff_edited or $7, updated_at = $8::timestamptz where id = $1`,
      [orderId, input.discount, input.shipping_fee, input.payment_method, input.deposit_amount,
        input.note, staffEdited, now.toISOString()],
    );
    await db.query(`delete from sidecar.order_items where order_id = $1`, [orderId]);
  } else {
    const row = await one<{ id: number }>(
      db,
      `insert into sidecar.orders (lead_id, discount, shipping_fee, payment_method, deposit_amount, note, staff_edited)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [leadId, input.discount, input.shipping_fee, input.payment_method, input.deposit_amount, input.note, staffEdited],
    );
    orderId = row!.id;
  }
  for (const it of input.items) {
    await db.query(
      `insert into sidecar.order_items (order_id, product_id, name, qty, unit_price) values ($1, $2, $3, $4, $5)`,
      [orderId, it.product_id, it.name, it.qty, it.unit_price],
    );
  }
  return (await orderById(db, orderId))!;
}

export async function setOrderStatus(db: Db, orderId: number, status: OrderStatus, now: Date) {
  await db.query(
    `update sidecar.orders set status = $2, staff_edited = true, updated_at = $3::timestamptz where id = $1`,
    [orderId, status, now.toISOString()],
  );
  return orderById(db, orderId);
}

// ---- staff alerts ----

export async function setNotifyCode(db: Db, staffId: number, code: string, expiresAt: Date): Promise<void> {
  await db.query(
    `update sidecar.staff set notify_code = $2, notify_code_expires_at = $3::timestamptz where id = $1`,
    [staffId, code, expiresAt.toISOString()],
  );
}

// Links the LINE user who sent a valid, unexpired code to the staff member who
// asked for it. The code works once. A LINE account alerts one staff member only.
export async function consumeNotifyCode(db: Db, code: string, lineUserId: string, now: Date): Promise<Staff | null> {
  const staff = await one<Staff>(
    db,
    `select id, name, role from sidecar.staff
      where notify_code = $1 and notify_code_expires_at > $2::timestamptz and active`,
    [code, now.toISOString()],
  );
  if (!staff) return null;
  await db.query(`update sidecar.staff set notify_user_id = null where notify_user_id = $1 and id <> $2`, [lineUserId, staff.id]);
  await db.query(
    `update sidecar.staff set notify_user_id = $2, notify_code = null, notify_code_expires_at = null where id = $1`,
    [staff.id, lineUserId],
  );
  return staff;
}

export async function clearNotify(db: Db, staffId: number): Promise<void> {
  await db.query(
    `update sidecar.staff set notify_user_id = null, notify_code = null, notify_code_expires_at = null where id = $1`,
    [staffId],
  );
}

export function staffByTokenHashOrId(db: Db, staffId: number) {
  return one<{ telegram_chat_id: string | null; notify_user_id: string | null }>(
    db, `select telegram_chat_id, notify_user_id from sidecar.staff where id = $1 and active`, [staffId],
  );
}

export async function staffNotifyId(db: Db, staffId: number): Promise<string | null> {
  const row = await one<{ notify_user_id: string | null }>(
    db, `select notify_user_id from sidecar.staff where id = $1 and active`, [staffId],
  );
  return row?.notify_user_id ?? null;
}

export interface Recipient { telegram: string | null; line: string | null; }

// Who hears about a lead: its assignee when they have alerts on, otherwise
// everyone who does. LINE counts only when `line` is true (LINE alerts use the
// OA's message quota, so they are off unless the shop turns them on).
export async function notifyRecipients(db: Db, assigneeId: number | null, line: boolean): Promise<Recipient[]> {
  const rows = await many<{ id: number; telegram_chat_id: string | null; notify_user_id: string | null }>(
    db,
    `select id, telegram_chat_id, notify_user_id from sidecar.staff
      where active and (telegram_chat_id is not null or ($1::boolean and notify_user_id is not null))
      order by id`,
    [line],
  );
  const to = (r: typeof rows[number]): Recipient => ({
    telegram: r.telegram_chat_id, line: r.telegram_chat_id ? null : (line ? r.notify_user_id : null),
  });
  const own = assigneeId ? rows.find((r) => r.id === assigneeId) : undefined;
  return (own ? [own] : rows).map(to);
}

// ---- Telegram ----

export async function setTelegramCode(db: Db, staffId: number, code: string, expiresAt: Date): Promise<void> {
  await db.query(
    `update sidecar.staff set telegram_code = $2, telegram_code_expires_at = $3::timestamptz where id = $1`,
    [staffId, code, expiresAt.toISOString()],
  );
}

export async function linkTelegram(db: Db, staffId: number, chatId: string): Promise<void> {
  await db.query(`update sidecar.staff set telegram_chat_id = null where telegram_chat_id = $1 and id <> $2`, [chatId, staffId]);
  await db.query(
    `update sidecar.staff set telegram_chat_id = $2, telegram_code = null, telegram_code_expires_at = null where id = $1`,
    [staffId, chatId],
  );
}

export async function consumeTelegramCode(db: Db, code: string, chatId: string, now: Date): Promise<Staff | null> {
  const staff = await one<Staff>(
    db,
    `select id, name, role from sidecar.staff
      where telegram_code = $1 and telegram_code_expires_at > $2::timestamptz and active`,
    [code, now.toISOString()],
  );
  if (staff) await linkTelegram(db, staff.id, chatId);
  return staff;
}

export function staffByTelegram(db: Db, chatId: string) {
  return one<Staff>(db, `select id, name, role from sidecar.staff where telegram_chat_id = $1 and active`, [chatId]);
}

export async function clearTelegram(db: Db, staffId: number): Promise<void> {
  await db.query(
    `update sidecar.staff set telegram_chat_id = null, telegram_code = null, telegram_code_expires_at = null where id = $1`,
    [staffId],
  );
}

export async function createInvite(db: Db, code: string, name: string, role: string, createdBy: number, expiresAt: Date): Promise<void> {
  await db.query(
    `insert into sidecar.invites (code, name, role, created_by, expires_at) values ($1, $2, $3, $4, $5::timestamptz)`,
    [code, name, role, createdBy, expiresAt.toISOString()],
  );
}

// Marks an unused, unexpired invite used and returns it. Works once.
export function takeInvite(db: Db, code: string, now: Date) {
  return one<{ code: string; name: string; role: string }>(
    db,
    `update sidecar.invites set used_at = $2::timestamptz
      where code = $1 and used_at is null and expires_at > $2::timestamptz
      returning code, name, role`,
    [code, now.toISOString()],
  );
}

export async function markInviteStaff(db: Db, code: string, staffId: number): Promise<void> {
  await db.query(`update sidecar.invites set staff_id = $2 where code = $1`, [code, staffId]);
}

export async function setTokenHash(db: Db, staffId: number, hash: string): Promise<void> {
  await db.query(`update sidecar.staff set token_hash = $2 where id = $1`, [staffId, hash]);
}

export function listTeam(db: Db) {
  return many<{ id: number; name: string; role: string; telegram: boolean }>(
    db,
    `select id, name, role, telegram_chat_id is not null as telegram from sidecar.staff where active order by id`,
  );
}

// Turns a staff member off by exact name (never the caller). Their token stops working.
export function deactivateStaffByName(db: Db, name: string, exceptId: number) {
  return one<{ id: number; name: string }>(
    db,
    `update sidecar.staff set active = false, telegram_chat_id = null, notify_user_id = null
      where id = (select id from sidecar.staff where active and lower(name) = lower($1) and id <> $2 order by id limit 1)
      returning id, name`,
    [name, exceptId],
  );
}

// True the first time a key is seen.
export async function claimNotification(db: Db, key: string): Promise<boolean> {
  const row = await one(
    db, `insert into sidecar.notifications (key) values ($1) on conflict (key) do nothing returning key`, [key],
  );
  return row !== null;
}

export interface DueLead {
  id: number; display_name: string | null; full_name: string | null; assignee_id: number | null;
  next_action: string | null; follow_up_at: string | Date;
}

// Claims the follow-ups that are due and not yet announced, so two runs never
// announce the same one. Closed leads are skipped.
export function claimDueFollowUps(db: Db, now: Date, limit = 50) {
  return many<DueLead>(
    db,
    `update sidecar.leads set follow_up_notified_at = follow_up_at
      where id in (
        select id from sidecar.leads
         where follow_up_at <= $1::timestamptz
           and follow_up_notified_at is distinct from follow_up_at
           and stage not in ('won', 'lost', 'spam')
         order by follow_up_at limit $2)
      returning id, display_name, full_name, assignee_id, next_action, follow_up_at`,
    [now.toISOString(), limit],
  );
}

// ---- AI cost ----

// Adds one call's tokens to its Bangkok day.
export async function recordUsage(
  db: Db, at: Date,
  u: { model: string; kind: string; input: number; output: number; cacheWrite: number; cacheRead: number },
): Promise<void> {
  await db.query(
    `insert into sidecar.ai_usage (day, model, kind, calls, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens)
     values (($1::timestamptz at time zone 'Asia/Bangkok')::date, $2, $3, 1, $4, $5, $6, $7)
     on conflict (day, model, kind) do update set
       calls = sidecar.ai_usage.calls + 1,
       input_tokens = sidecar.ai_usage.input_tokens + excluded.input_tokens,
       output_tokens = sidecar.ai_usage.output_tokens + excluded.output_tokens,
       cache_write_tokens = sidecar.ai_usage.cache_write_tokens + excluded.cache_write_tokens,
       cache_read_tokens = sidecar.ai_usage.cache_read_tokens + excluded.cache_read_tokens`,
    [at.toISOString(), u.model, u.kind, u.input, u.output, u.cacheWrite, u.cacheRead],
  );
}

export interface UsageRow {
  day: string; model: string; kind: string; calls: number;
  input_tokens: number; output_tokens: number; cache_write_tokens: number; cache_read_tokens: number;
}

// The last `days` Bangkok days, today included, newest first.
export function usageSince(db: Db, now: Date, days: number) {
  return many<UsageRow>(
    db,
    `select to_char(day, 'YYYY-MM-DD') as day, model, kind, calls,
            input_tokens::float8 as input_tokens, output_tokens::float8 as output_tokens,
            cache_write_tokens::float8 as cache_write_tokens, cache_read_tokens::float8 as cache_read_tokens
       from sidecar.ai_usage
      where day > ($1::timestamptz at time zone 'Asia/Bangkok')::date - $2::int
      order by day desc, model, kind`,
    [now.toISOString(), days],
  );
}

export function bangkokToday(db: Db, now: Date) {
  return one<{ day: string; month: string }>(
    db,
    `select to_char(($1::timestamptz at time zone 'Asia/Bangkok')::date, 'YYYY-MM-DD') as day,
            to_char(($1::timestamptz at time zone 'Asia/Bangkok')::date, 'YYYY-MM') as month`,
    [now.toISOString()],
  ) as Promise<{ day: string; month: string }>;
}

// ---- team admin ----

export interface TeamMember {
  id: number; name: string; role: "admin" | "agent"; active: boolean;
  username: string | null; has_password: boolean;
  telegram: boolean; line: boolean; created_at: string | Date;
}

const TEAM_COLS = `id, name, role, active, username, password_hash is not null as has_password,
  telegram_chat_id is not null as telegram, notify_user_id is not null as line, created_at`;

export function teamMembers(db: Db) {
  return many<TeamMember>(db, `select ${TEAM_COLS} from sidecar.staff order by active desc, role, lower(name), id`);
}

export function teamMember(db: Db, id: number) {
  return one<TeamMember>(db, `select ${TEAM_COLS} from sidecar.staff where id = $1`, [id]);
}

// A switched-off account keeps its history (notes, assignments) but cannot sign in or get alerts.
export async function updateTeamMember(db: Db, id: number, patch: { role?: string; active?: boolean; name?: string }): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [id];
  const add = (column: string, value: unknown) => { params.push(value); sets.push(column + " = $" + params.length); };
  if (patch.name !== undefined) add("name", patch.name);
  if (patch.role !== undefined) add("role", patch.role);
  if (patch.active !== undefined) {
    add("active", patch.active);
    if (!patch.active) sets.push("telegram_chat_id = null", "notify_user_id = null", "telegram_code = null");
  }
  if (sets.length) await db.query("update sidecar.staff set " + sets.join(", ") + " where id = $1", params);
}

export async function countActiveAdmins(db: Db): Promise<number> {
  const row = await one<{ n: number }>(db, `select count(*)::int as n from sidecar.staff where active and role = 'admin'`);
  return row?.n ?? 0;
}

// ---- username + password ----

export async function usernameOwner(db: Db, username: string): Promise<number | null> {
  const row = await one<{ id: number }>(db, `select id from sidecar.staff where lower(username) = lower($1)`, [username]);
  return row?.id ?? null;
}

export async function staffUsername(db: Db, staffId: number): Promise<string | null> {
  const row = await one<{ username: string | null }>(db, `select username from sidecar.staff where id = $1`, [staffId]);
  return row?.username ?? null;
}

// A new password signs the person out of every password session.
export async function setCredentials(db: Db, staffId: number, username: string, passwordHash: string): Promise<void> {
  await db.query(
    `update sidecar.staff set username = $2, password_hash = $3, failed_logins = 0, locked_until = null where id = $1`,
    [staffId, username, passwordHash],
  );
  await db.query(`delete from sidecar.sessions where staff_id = $1`, [staffId]);
}

export async function setPasswordHash(db: Db, staffId: number, passwordHash: string): Promise<void> {
  await db.query(`update sidecar.staff set password_hash = $2 where id = $1`, [staffId, passwordHash]);
}

export function passwordHashOf(db: Db, staffId: number) {
  return one<{ password_hash: string | null }>(db, `select password_hash from sidecar.staff where id = $1`, [staffId]);
}

export function loginRecord(db: Db, username: string) {
  return one<{
    id: number; name: string; role: "admin" | "agent"; active: boolean;
    password_hash: string | null; locked_until: string | Date | null;
  }>(
    db,
    `select id, name, role, active, password_hash, locked_until from sidecar.staff where lower(username) = lower($1)`,
    [username],
  );
}

// The nth wrong password in a row locks the account for a while and starts the count again.
export async function loginFailed(db: Db, staffId: number, now: Date, lockAfter: number, lockMinutes: number): Promise<void> {
  await db.query(
    `update sidecar.staff set
       locked_until = case when failed_logins + 1 >= $2 then $3::timestamptz + make_interval(mins => $4) else locked_until end,
       failed_logins = case when failed_logins + 1 >= $2 then 0 else failed_logins + 1 end
     where id = $1`,
    [staffId, lockAfter, now.toISOString(), lockMinutes],
  );
}

export async function loginSucceeded(db: Db, staffId: number): Promise<void> {
  await db.query(`update sidecar.staff set failed_logins = 0, locked_until = null where id = $1`, [staffId]);
}

export async function createSession(db: Db, staffId: number, tokenHash: string): Promise<void> {
  await db.query(`insert into sidecar.sessions (token_hash, staff_id) values ($1, $2)`, [tokenHash, staffId]);
}

export async function deleteSession(db: Db, tokenHash: string): Promise<void> {
  await db.query(`delete from sidecar.sessions where token_hash = $1`, [tokenHash]);
}

// An active staff member by exact name, any letter case (for bot commands).
export function activeStaffByName(db: Db, name: string) {
  return one<{ id: number; name: string; role: "admin" | "agent" }>(
    db, `select id, name, role from sidecar.staff where active and lower(name) = lower($1) order by id limit 1`, [name],
  );
}
