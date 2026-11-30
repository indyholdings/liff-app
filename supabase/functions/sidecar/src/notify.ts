// Staff alerts in their own LINE: a new customer, a slip to check, a follow-up
// that is due. Sent with the Messaging API push call, so each alert counts
// toward the OA's monthly message quota (one per person alerted).
//
// Alerts never block or fail the work that triggers them: errors are logged.

import type { Deps } from "./types.ts";
import * as repo from "./repo.ts";
import { logError } from "./util.ts";

export function leadLabel(l: { full_name?: string | null; display_name?: string | null }): string {
  return l.full_name || l.display_name || "ลูกค้า (ไม่มีชื่อ)";
}

// The staff web app: the SIDECAR_APP_URL secret, or the `app_url` row in
// sidecar.settings, so it can be set without redeploying.
async function appLink(deps: Deps, leadId: number): Promise<string> {
  const base = deps.env.APP_URL || await repo.getSettingValue(deps.db, "app_url");
  if (!base) return "";
  try {
    const url = new URL(base);
    if (url.protocol !== "https:") return "";
    url.searchParams.set("lead", String(leadId));
    return "\n" + url.toString();
  } catch {
    return "";
  }
}

export interface Alert {
  // Sent once per key. Omit for alerts that should always go out (a test).
  key?: string;
  leadId?: number;
  assigneeId: number | null;
  text: string;
}

// Returns how many people were alerted.
export async function notifyStaff(deps: Deps, alert: Alert): Promise<number> {
  const push = deps.line.push;
  if (!push) return 0;
  try {
    const to = await repo.notifyRecipients(deps.db, alert.assigneeId);
    if (!to.length) return 0;
    if (alert.key && !(await repo.claimNotification(deps.db, alert.key))) return 0;
    const text = (alert.text + (alert.leadId ? await appLink(deps, alert.leadId) : "")).slice(0, 4900);
    let sent = 0;
    for (const id of to) {
      try {
        await push(id, text);
        sent++;
      } catch (err) {
        logError(deps, "alert push failed", err);
      }
    }
    return sent;
  } catch (err) {
    logError(deps, "alert failed", err);
    return 0;
  }
}

export function newLeadText(name: string, summary: string, next: string | null): string {
  return [`🆕 ลูกค้าใหม่ · ${name}`, summary, next ? `👉 ${next}` : ""].filter(Boolean).join("\n");
}

export function slipText(name: string, amountText: string, verdict: string): string {
  return `💰 สลิป ${amountText} · ${name}\n${verdict}\nตรวจยอดเข้าบัญชีแล้วกดยืนยันใน Sidecar`;
}

export function dueText(name: string, next: string | null): string {
  return `⏰ ถึงเวลาติดตาม · ${name}\n👉 ${next || "ทักลูกค้าอีกครั้ง"}`;
}

// Announces every follow-up that has come due since the last run. Safe to call
// as often as you like: each follow-up time is announced once.
export async function notifyDueFollowUps(deps: Deps): Promise<{ due: number; sent: number }> {
  if (!deps.line.push) return { due: 0, sent: 0 };
  const due = await repo.claimDueFollowUps(deps.db, deps.now());
  let sent = 0;
  for (const lead of due) {
    sent += await notifyStaff(deps, {
      leadId: lead.id, assigneeId: lead.assignee_id, text: dueText(leadLabel(lead), lead.next_action),
    });
  }
  return { due: due.length, sent };
}
