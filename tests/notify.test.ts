// Staff alerts in LINE: linking by code, who gets which alert, and that each
// alert goes out once.

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createDb, createHarness, emptyAnalysis, leadRow, resetDb, STAFF_TOKEN, type Harness, type TestDb } from "./helpers.ts";
import { handle } from "../supabase/functions/sidecar/src/router.ts";

let pg: TestDb;
before(async () => { pg = await createDb(); });
after(async () => { await pg.close(); });
beforeEach(async () => { await resetDb(pg); });

// Asks for a code as the signed-in staff member and sends it from `lineUserId`.
async function link(h: Harness, lineUserId: string, token = STAFF_TOKEN): Promise<string> {
  // LINE alerts are opt-in (they use the OA's message quota); these tests are about them.
  await h.pg.query(`insert into sidecar.settings (key, value) values ('line_alerts', 'on') on conflict (key) do nothing`);
  const res = await h.api("POST", "/api/staff/notify-code", {}, { Authorization: `Bearer ${token}` });
  assert.equal(res.status, 200);
  await h.webhook([h.textEvent(lineUserId, res.body.message)]);
  await h.settle();
  return res.body.code;
}

const cron = (h: Harness) =>
  handle(new Request("http://localhost/cron/follow-ups", { method: "POST" }), h.deps).then((r) => r.json())
    // The same run also reports takeover reminders and training-log copies (tests/takeover.test.ts).
    .then(({ takeovers: _t, training: _s, ...followUps }) => followUps);

describe("linking a staff member's LINE", () => {
  it("gives a 6-digit code with a link that opens the OA chat with the message typed in", async () => {
    const h = createHarness(pg);
    await h.seedStaff();
    const res = await h.api("POST", "/api/staff/notify-code");
    assert.match(res.body.code, /^\d{6}$/);
    assert.equal(res.body.message, "เชื่อม " + res.body.code);
    assert.equal(res.body.oa_basic_id, "@shoptest");
    assert.equal(res.body.oa_link, "https://line.me/R/oaMessage/%40shoptest/?" + encodeURIComponent(res.body.message));
    assert.equal(new Date(res.body.expires_at).getTime() - h.clock.getTime(), 15 * 60_000);
  });

  it("links on the code, replies in LINE, and does not make the staff member a lead", async () => {
    const h = createHarness(pg);
    await h.seedStaff("ริต้า");
    await link(h, "Ustaff1");
    assert.equal((await h.api("GET", "/api/me")).body.staff.notify_linked, true);
    assert.equal(h.replies.length, 1);
    assert.match(h.replies[0].text, /ริต้า/);
    assert.equal(await leadRow(pg, "Ustaff1"), undefined);
    const { rows } = await pg.query(`select notify_code from sidecar.staff`);
    assert.equal(rows[0].notify_code, null, "a code works once");
  });

  it("treats a wrong, used or expired code as an ordinary customer message", async () => {
    const h = createHarness(pg);
    await h.seedStaff();
    await h.webhook([h.textEvent("Ucust", "เชื่อม 000000")]);
    await h.settle();
    assert.ok(await leadRow(pg, "Ucust"), "unknown code: stored as a lead");

    const res = await h.api("POST", "/api/staff/notify-code");
    h.clock = new Date(h.clock.getTime() + 16 * 60_000);
    await h.webhook([h.textEvent("Ulate", res.body.message)]);
    await h.settle();
    assert.ok(await leadRow(pg, "Ulate"), "expired code: stored as a lead");
    assert.equal((await h.api("GET", "/api/me")).body.staff.notify_linked, false);
  });

  it("turns alerts off, and sends a test alert only when linked", async () => {
    const h = createHarness(pg);
    await h.seedStaff("ริต้า");
    assert.equal((await h.api("POST", "/api/staff/notify-test")).status, 400);
    await link(h, "Ustaff1");
    assert.equal((await h.api("POST", "/api/staff/notify-test")).status, 200);
    assert.deepEqual(h.pushes.map((p) => p.to), ["Ustaff1"]);
    assert.equal((await h.api("DELETE", "/api/staff/notify")).status, 200);
    assert.equal((await h.api("GET", "/api/me")).body.staff.notify_linked, false);
  });

  it("moves a LINE account to whoever links it last", async () => {
    const h = createHarness(pg);
    await h.seedStaff("ริต้า");
    await h.seedStaff("บอส", "agent", "token-2");
    await link(h, "Ushared");
    await link(h, "Ushared", "token-2");
    const { rows } = await pg.query(`select name from sidecar.staff where notify_user_id = 'Ushared'`);
    assert.deepEqual(rows.map((r) => r.name), ["บอส"]);
  });
});

describe("alerts", () => {
  it("announces a new customer once, after the first card is written", async () => {
    const h = createHarness(pg);
    await pg.query(`insert into sidecar.settings (key, value) values ('app_url', 'https://app.test/staff.html')`);
    await h.seedStaff();
    await link(h, "Ustaff1");
    h.nextAnalysis = emptyAnalysis({ full_name: "สมหญิง ใจดี", summary: "สนใจ iPhone 13", next_action: "ส่งราคา" });
    await h.webhook([h.textEvent("U1", "สนใจ iPhone 13")]);
    await h.settle();
    assert.equal(h.pushes.length, 1);
    const lead = await leadRow(pg, "U1");
    assert.equal(h.pushes[0].text, `🆕 ลูกค้าใหม่ · สมหญิง ใจดี\nสนใจ iPhone 13\n👉 ส่งราคา\nhttps://app.test/staff.html?lead=${lead.id}`);

    await h.webhook([h.textEvent("U1", "สีดำมีไหม")]);
    await h.settle();
    assert.equal(h.pushes.length, 1, "the second message does not alert again");
  });

  it("does not announce spam", async () => {
    const h = createHarness(pg);
    await h.seedStaff();
    await link(h, "Ustaff1");
    h.nextAnalysis = emptyAnalysis({ stage: "spam", summary: "โฆษณา" });
    await h.webhook([h.textEvent("U1", "รับทำยอดไลก์")]);
    await h.settle();
    assert.equal(h.pushes.length, 0);
  });

  it("sends a lead's alerts to its assignee only, when the assignee has alerts on", async () => {
    const h = createHarness(pg);
    await h.seedStaff("ริต้า");
    const bossId = await h.seedStaff("บอส", "agent", "token-2");
    await link(h, "Urita");
    await link(h, "Uboss", "token-2");
    await h.webhook([h.textEvent("U1", "สวัสดี")]);
    await h.settle();
    assert.deepEqual(h.pushes.map((p) => p.to).sort(), ["Uboss", "Urita"], "unassigned: everyone with alerts");

    h.pushes.length = 0;
    const lead = await leadRow(pg, "U1");
    await h.api("PATCH", "/api/leads/" + lead.id, { assignee_id: bossId });
    h.nextImage = { category: "slip", caption: null, slip: { amount: 1500, paid_at: null, bank: null, ref: null } };
    await h.webhook([h.imageEvent("U1")]);
    await h.settle();
    assert.deepEqual(h.pushes.map((p) => p.to), ["Uboss"]);
    assert.match(h.pushes[0].text, /^💰 สลิป ยอด 1,500 บาท/);
  });

  it("sends nothing when nobody has alerts on", async () => {
    const h = createHarness(pg);
    await h.seedStaff();
    await h.webhook([h.textEvent("U1", "สวัสดี")]);
    await h.settle();
    assert.equal(h.pushes.length, 0);
  });

  it("announces each due follow-up once, and skips closed leads", async () => {
    const h = createHarness(pg);
    await h.seedStaff();
    await link(h, "Ustaff1");
    h.nextAnalysis = emptyAnalysis({ follow_up_hours: 2, next_action: "ทวงสลิป", stage: "spam", summary: "x" });
    await h.webhook([h.textEvent("U1", "ขอคิดก่อน")]);
    await h.settle();
    const lead = await leadRow(pg, "U1");
    await h.api("PATCH", "/api/leads/" + lead.id, { stage: "awaiting_payment" });
    h.pushes.length = 0;

    assert.deepEqual(await cron(h), { ok: true, due: 0, sent: 0 }, "not due yet");
    h.clock = new Date(h.clock.getTime() + 3 * 3_600_000);
    assert.deepEqual(await cron(h), { ok: true, due: 1, sent: 1 });
    assert.match(h.pushes[0].text, /^⏰ ถึงเวลาติดตาม/);
    assert.match(h.pushes[0].text, /👉 ทวงสลิป/);
    assert.deepEqual(await cron(h), { ok: true, due: 0, sent: 0 }, "announced once");

    // A new follow-up time is announced again; a closed lead is not.
    await h.api("PATCH", "/api/leads/" + lead.id, { follow_up_at: new Date(h.clock.getTime() - 60_000).toISOString() });
    assert.equal((await cron(h)).sent, 1);
    await h.api("PATCH", "/api/leads/" + lead.id, { stage: "won", follow_up_at: new Date(h.clock.getTime() - 30_000).toISOString() });
    assert.equal((await cron(h)).due, 0);
  });
});
