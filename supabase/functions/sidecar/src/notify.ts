// Staff alerts: a new customer, a slip to check, a follow-up that is due.
// They go to each person's Telegram chat with the shop's bot, which costs
// nothing. LINE push alerts count toward the OA's monthly message quota, so
// they are sent only when the `line_alerts` setting is "on", and only to staff
// without Telegram.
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
export async function appUrl(deps: Deps, params: Record<string, string> = {}, hash = ""): Promise<string | null> {
  const base = deps.env.APP_URL || await repo.getSettingValue(deps.db, "app_url");
  if (!base) return null;
  try {
    const url = new URL(base);
    if (url.protocol !== "https:" && url.hostname !== "localhost") return null;
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    if (hash) url.hash = hash;
    return url.toString();
  } catch {
    return null;
  }
}

export async function lineAlertsOn(deps: Deps): Promise<boolean> {
  return (await repo.getSettingValue(deps.db, "line_alerts")) === "on";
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
  const telegram = deps.telegram;
  if (!push && !telegram) return 0;
  try {
    const line = !!push && await lineAlertsOn(deps);
    const to = (await repo.notifyRecipients(deps.db, alert.assigneeId, line))
      .filter((r) => (r.telegram && telegram) || (r.line && push));
    if (!to.length) return 0;
    if (alert.key && !(await repo.claimNotification(deps.db, alert.key))) return 0;
    const link = alert.leadId ? await appUrl(deps, { lead: String(alert.leadId) }) : null;
    const text = alert.text.slice(0, 3900);
    let sent = 0;
    for (const r of to) {
      try {
        if (r.telegram && telegram) await telegram.send(r.telegram, text, link ? { text: "เปิดการ์ดลูกค้า", url: link } : undefined);
        else if (r.line && push) await push(r.line, link ? `${text}\n${link}` : text);
        sent++;
      } catch (err) {
        logError(deps, "alert send failed", err);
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
  if (!deps.line.push && !deps.telegram) return { due: 0, sent: 0 };
  const due = await repo.claimDueFollowUps(deps.db, deps.now());
  let sent = 0;
  for (const lead of due) {
    sent += await notifyStaff(deps, {
      leadId: lead.id, assigneeId: lead.assignee_id, text: dueText(leadLabel(lead), lead.next_action),
    });
  }
  return { due: due.length, sent };
}
