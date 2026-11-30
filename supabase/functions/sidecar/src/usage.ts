// The AI cost report: tokens and money per day, in baht, for admins.

import type { Deps } from "./types.ts";
import * as repo from "./repo.ts";
import { costUsd, DEFAULT_USD_THB, priceFor, priceList } from "./pricing.ts";

export async function usdThb(deps: Deps): Promise<number> {
  const n = Number(await repo.getSettingValue(deps.db, "usd_thb"));
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_USD_THB;
}

interface DayTotal {
  day: string; calls: number; input_tokens: number; output_tokens: number;
  cache_write_tokens: number; cache_read_tokens: number; total_tokens: number; cost_usd: number; cost_thb: number;
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export async function usageReport(deps: Deps, days = 30) {
  const rate = await usdThb(deps);
  const { day: today, month } = await repo.bangkokToday(deps.db, deps.now());
  const rows = await repo.usageSince(deps.db, deps.now(), days);
  const byDay = new Map<string, DayTotal>();
  const byModel = new Map<string, { model: string; label: string; calls: number; tokens: number; cost_usd: number }>();
  for (const r of rows) {
    const usd = costUsd(r.model, r);
    const tokens = r.input_tokens + r.output_tokens + r.cache_write_tokens + r.cache_read_tokens;
    const d = byDay.get(r.day) ?? {
      day: r.day, calls: 0, input_tokens: 0, output_tokens: 0, cache_write_tokens: 0, cache_read_tokens: 0,
      total_tokens: 0, cost_usd: 0, cost_thb: 0,
    };
    d.calls += r.calls; d.input_tokens += r.input_tokens; d.output_tokens += r.output_tokens;
    d.cache_write_tokens += r.cache_write_tokens; d.cache_read_tokens += r.cache_read_tokens;
    d.total_tokens += tokens; d.cost_usd += usd;
    byDay.set(r.day, d);
    const m = byModel.get(r.model) ?? { model: r.model, label: priceFor(r.model).label, calls: 0, tokens: 0, cost_usd: 0 };
    m.calls += r.calls; m.tokens += tokens; m.cost_usd += usd;
    byModel.set(r.model, m);
  }
  const list = [...byDay.values()].map((d) => ({ ...d, cost_usd: round(d.cost_usd, 4), cost_thb: round(d.cost_usd * rate) }));
  const sum = (xs: DayTotal[]) => xs.reduce((a, d) => ({
    calls: a.calls + d.calls, tokens: a.tokens + d.total_tokens, cost_usd: a.cost_usd + d.cost_usd,
  }), { calls: 0, tokens: 0, cost_usd: 0 });
  const t = sum(list.filter((d) => d.day === today));
  const m = sum(list.filter((d) => d.day.startsWith(month)));
  const all = sum(list);
  // The average of the days that had any use, times 30: a forecast, not a bill.
  const perDay = list.length ? all.cost_usd / list.length : 0;
  return {
    usd_thb: rate,
    today: { day: today, calls: t.calls, tokens: t.tokens, cost_usd: round(t.cost_usd, 4), cost_thb: round(t.cost_usd * rate) },
    month: { month, calls: m.calls, tokens: m.tokens, cost_usd: round(m.cost_usd, 4), cost_thb: round(m.cost_usd * rate) },
    forecast_30d: { cost_usd: round(perDay * 30, 2), cost_thb: round(perDay * 30 * rate), based_on_days: list.length },
    days: list,
    models: [...byModel.values()].map((x) => ({ ...x, cost_usd: round(x.cost_usd, 4), cost_thb: round(x.cost_usd * rate) })),
    prices: priceList(),
  };
}

const n0 = (n: number) => Math.round(n).toLocaleString("en-US");
const baht = (n: number) => "฿" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// The same report as a Telegram message.
export async function usageText(deps: Deps): Promise<string> {
  const r = await usageReport(deps, 7);
  const lines = r.days.map((d) => `${d.day}  ${n0(d.total_tokens)} tokens · ${d.calls} ครั้ง · ${baht(d.cost_thb)}`);
  return [
    "💸 ค่าใช้จ่าย AI (Claude)",
    `วันนี้: ${n0(r.today.tokens)} tokens · ${r.today.calls} ครั้ง · ${baht(r.today.cost_thb)}`,
    `เดือนนี้: ${n0(r.month.tokens)} tokens · ${baht(r.month.cost_thb)}`,
    `คาดการณ์ 30 วัน: ${baht(r.forecast_30d.cost_thb)} (จากค่าเฉลี่ย ${r.forecast_30d.based_on_days} วันที่มีการใช้)`,
    "",
    "7 วันล่าสุด",
    ...(lines.length ? lines : ["ยังไม่มีการใช้"]),
    "",
    `อัตรา $1 = ฿${r.usd_thb} · ราคาตาม Anthropic API`,
  ].join("\n");
}
