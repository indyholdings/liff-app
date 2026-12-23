// The AI training log: what customers ask, what the AI could not answer, and how
// the admin really answered. Supabase holds the rows; Google Sheets and Lark Base
// each get a copy through a webhook, written in the same step and retried from
// here until both have it.

import type { Deps, HandoffReason, Topic, TopicStatus } from "./types.ts";
import * as repo from "./repo.ts";
import { isoOrNull, logError } from "./util.ts";

export const REASON_LABELS: Record<HandoffReason, string> = {
  not_in_rules: "ไม่อยู่ในเงื่อนไข",
  needs_human: "ต้องให้คนตัดสินใจ",
  unclear: "อ่านแล้วไม่แน่ใจ",
};

export const STATUS_LABELS: Record<TopicStatus, string> = {
  ai_drafted: "AI ร่างคำตอบได้",
  waiting: "รอ Takeover",
  answered: "รออนุมัติ",
  approved: "อนุมัติแล้ว",
  rejected: "ไม่ใช้",
};

// Takes phone numbers, e-mail addresses and long digit runs (ID cards, accounts)
// out of text before it leaves for a spreadsheet. Names are the model's job: the
// question is restated without them, and this is the net under that.
export function redact(text: string | null): string | null {
  if (!text) return text;
  return text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[อีเมล]")
    .replace(/(?<!\d)(?:\+66|0)[\d\s-]{7,12}\d(?!\d)/g, "[เบอร์โทร]")
    .replace(/\d{9,}/g, "[ตัวเลข]");
}

export const SYNC_SETTINGS = { sheets: "training_sheets_url", lark: "training_lark_url" } as const;

export function httpsUrl(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function payload(topic: Topic, key: string | null, shop: string) {
  return {
    source: "sidecar", key, shop,
    row: {
      id: topic.id,
      created_at: isoOrNull(topic.created_at),
      channel: topic.channel,
      topic: topic.topic,
      question: redact(topic.question),
      reason: topic.reason,
      reason_label: topic.reason ? REASON_LABELS[topic.reason] : "",
      status: topic.status,
      status_label: STATUS_LABELS[topic.status],
      answer: redact(topic.answer),
      answered_by: topic.answered_by,
      answered_at: isoOrNull(topic.answered_at),
      approved_by: topic.approved_by,
      approved_at: isoOrNull(topic.approved_at),
    },
  };
}

// A person answered the customer (from the app, or on the channel itself): the
// takeover is over and the answer goes to the training rows that were waiting.
export async function closeWithReply(deps: Deps, leadId: number, text: string, by: string, now: Date): Promise<void> {
  await repo.clearTakeover(deps.db, leadId, now);
  const answered = await repo.answerWaitingTopics(deps.db, leadId, text, by, now);
  if (answered.length) deps.defer(syncTopics(deps));
}

// Sends every row a copy has not seen in its current state. A copy that fails
// keeps its rows for the next run; the other copy is not held back by it.
export async function syncTopics(deps: Deps): Promise<{ sent: number; failed: number }> {
  const post = deps.post;
  const result = { sent: 0, failed: 0 };
  if (!post) return result;
  try {
    const [key, settings] = await Promise.all([
      repo.getSettingValue(deps.db, "training_sync_key"), repo.getSettings(deps.db),
    ]);
    for (const target of ["sheets", "lark"] as const) {
      const url = httpsUrl(await repo.getSettingValue(deps.db, SYNC_SETTINGS[target]));
      if (!url) continue;
      for (const topic of await repo.topicsToSync(deps.db, target)) {
        try {
          await post(url, payload(topic, key, settings.shop_name));
          await repo.markTopicSynced(deps.db, target, topic.id, topic.rev);
          result.sent++;
        } catch (err) {
          result.failed++;
          await repo.markTopicSyncError(deps.db, topic.id, `${target}: ${err instanceof Error ? err.message : String(err)}`);
          logError(deps, `training log: ${target} copy of row ${topic.id} failed`, err);
          break; // the copy is down; try again on the next run
        }
      }
    }
  } catch (err) {
    logError(deps, "training log sync failed", err);
  }
  return result;
}
