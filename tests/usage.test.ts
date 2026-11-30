// AI cost tracking: tokens from each response, totals per Bangkok day, baht.

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createDb, createHarness, resetDb, STAFF_TOKEN, type TestDb } from "./helpers.ts";
import { createBrain, type Usage } from "../supabase/functions/sidecar/src/brain.ts";
import { recordUsage } from "../supabase/functions/sidecar/src/repo.ts";
import { costUsd } from "../supabase/functions/sidecar/src/pricing.ts";

let pg: TestDb;
before(async () => { pg = await createDb(); });
after(async () => { await pg.close(); });
beforeEach(async () => { await resetDb(pg); });

const answer = JSON.stringify({
  full_name: null, phone: null, address: null, postcode: null, interests: [], stage: "new",
  summary: "s", next_action: "n", suggested_reply: "r", order_items: [], follow_up_hours: null,
});
const input = { shop_name: "x", products: [], lead: { display_name: null, full_name: null, phone: null, address: null, postcode: null, stage: "new" as const, interests: [], ai_summary: null }, messages: [], now: "2026-11-30T00:00:00Z" };

describe("usage from responses", () => {
  it("reports the tokens of each call, and every model that ran when a fallback answered", async () => {
    const seen: Usage[] = [];
    const reply = (usage: unknown, model = "claude-haiku-5-5") => ({
      beta: { messages: { create: async () => ({ model, stop_reason: "end_turn", content: [{ type: "text", text: answer }], usage }) } },
    });
    await createBrain(reply({ input_tokens: 1200, output_tokens: 300, cache_creation_input_tokens: 0, cache_read_input_tokens: 2000 }),
      { model: "claude-haiku-5-5", onUsage: (u) => seen.push(u) }).analyzeConversation(input);
    assert.deepEqual(seen[0], { model: "claude-haiku-5-5", kind: "conversation", input: 1200, output: 300, cacheWrite: 0, cacheRead: 2000 });

    seen.length = 0;
    await createBrain(reply({
      input_tokens: 900, output_tokens: 200,
      iterations: [
        { type: "message", model: "claude-opus-5-5", input_tokens: 1000, output_tokens: 10 },
        { type: "fallback_message", model: "claude-opus-4-8", input_tokens: 900, output_tokens: 200 },
      ],
    }, "claude-opus-4-8"), { model: "claude-opus-5-5", onUsage: (u) => seen.push(u) }).analyzeConversation(input);
    assert.deepEqual(seen.map((u) => [u.model, u.input, u.output]), [["claude-opus-5-5", 1000, 10], ["claude-opus-4-8", 900, 200]]);
  });

  it("prices tokens per model", () => {
    assert.equal(costUsd("claude-haiku-5-5", { input_tokens: 1_000_000, output_tokens: 1_000_000, cache_write_tokens: 0, cache_read_tokens: 1_000_000 }), 0.61);
    assert.equal(costUsd("claude-opus-5-5", { input_tokens: 1_000_000, output_tokens: 0, cache_write_tokens: 0, cache_read_tokens: 0 }), 4);
    assert.equal(costUsd("some-new-model", { input_tokens: 1_000_000, output_tokens: 0, cache_write_tokens: 0, cache_read_tokens: 0 }), 4, "unknown: priced as Opus");
  });
});

describe("cost report", () => {
  it("adds calls up per Bangkok day and shows baht at the shop's rate, for admins only", async () => {
    const h = createHarness(pg);
    await h.seedStaff("Indy");
    await h.seedStaff("Tim", "agent", "tim-token");
    // 23:30 UTC on 29 Nov is 06:30 on 30 Nov in Bangkok.
    const call = { model: "claude-haiku-5-5", kind: "conversation", input: 500_000, output: 100_000, cacheWrite: 0, cacheRead: 0 };
    await recordUsage(h.deps.db, new Date("2026-11-29T23:30:00Z"), call);
    await recordUsage(h.deps.db, new Date("2026-11-30T05:00:00Z"), call);
    await recordUsage(h.deps.db, new Date("2026-11-28T05:00:00Z"), call);
    h.clock = new Date("2026-11-30T08:00:00Z");

    assert.equal((await h.api("GET", "/api/admin/usage", undefined, { Authorization: "Bearer tim-token" })).status, 403);
    const r = (await h.api("GET", "/api/admin/usage")).body.usage;
    assert.equal(r.usd_thb, 33);
    assert.deepEqual(r.days.map((d: any) => [d.day, d.calls, d.total_tokens]), [["2026-11-30", 2, 1_200_000], ["2026-11-28", 1, 600_000]]);
    // Each call: 0.5M x $0.10 + 0.1M x $0.50 = $0.10.
    assert.deepEqual(r.today, { day: "2026-11-30", calls: 2, tokens: 1_200_000, cost_usd: 0.2, cost_thb: 6.6 });
    assert.equal(r.month.cost_thb, 9.9);
    assert.deepEqual(r.forecast_30d, { cost_usd: 4.5, cost_thb: 148.5, based_on_days: 2 });

    const rate = await h.api("PUT", "/api/admin/usage-rate", { usd_thb: 35 });
    assert.equal(rate.body.usage.today.cost_thb, 7);
    assert.equal((await h.api("PUT", "/api/admin/usage-rate", { usd_thb: "abc" })).status, 400);
  });

  it("answers /usage in the bot for admins", async () => {
    const h = createHarness(pg);
    await h.seedStaff("Indy");
    const code = await h.api("POST", "/api/staff/telegram-code");
    await h.telegram("1001", "/start " + new URL(code.body.link).searchParams.get("start"));
    await recordUsage(h.deps.db, h.clock, { model: "claude-haiku-5-5", kind: "conversation", input: 1000, output: 200, cacheWrite: 0, cacheRead: 0 });
    await h.telegram("1001", "/usage");
    const text = h.telegrams[h.telegrams.length - 1].text;
    assert.match(text, /^💸 ค่าใช้จ่าย AI/);
    assert.match(text, /วันนี้: 1,200 tokens · 1 ครั้ง · ฿0\.01/);
    assert.ok(STAFF_TOKEN);
  });
});
