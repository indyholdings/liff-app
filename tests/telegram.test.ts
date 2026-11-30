// The shop's Telegram bot: linking staff, invites, app links, team admin and
// alerts that cost no LINE quota.

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createDb, createHarness, emptyAnalysis, leadRow, resetDb, STAFF_TOKEN, type Harness, type TestDb } from "./helpers.ts";
import { sha256Hex } from "../supabase/functions/sidecar/src/util.ts";

let pg: TestDb;
before(async () => { pg = await createDb(); });
after(async () => { await pg.close(); });
beforeEach(async () => {
  await resetDb(pg);
  await pg.query(`insert into sidecar.settings (key, value) values ('app_url', 'https://app.test/staff.html')`);
});

const last = (h: Harness) => h.telegrams[h.telegrams.length - 1];

// Links the signed-in staff member (or the one with `token`) to Telegram chat `chat`.
async function linkTelegram(h: Harness, chat: string, token = STAFF_TOKEN) {
  const res = await h.api("POST", "/api/staff/telegram-code", {}, { Authorization: `Bearer ${token}` });
  assert.equal(res.status, 200);
  const start = new URL(res.body.link).searchParams.get("start")!;
  await h.telegram(chat, "/start " + start);
}

describe("telegram bot", () => {
  it("links a staff member from the app with one tap", async () => {
    const h = createHarness(pg);
    await h.seedStaff("Indy");
    const res = await h.api("POST", "/api/staff/telegram-code");
    assert.match(res.body.link, /^https:\/\/t\.me\/gltools_bot\?start=lnk_[A-Za-z0-9]+$/);
    await linkTelegram(h, "1001");
    assert.match(last(h).text, /เชื่อมกับบัญชี Indy แล้ว/);
    assert.equal((await h.api("GET", "/api/me")).body.staff.telegram_linked, true);
    assert.equal((await h.api("POST", "/api/staff/notify-test")).body.via, "telegram");
  });

  it("refuses updates without the webhook secret and ignores group chats", async () => {
    const h = createHarness(pg);
    await h.seedStaff();
    assert.equal((await h.telegram("1001", "/team", { secret: "wrong" })).status, 401);
    assert.equal((await h.telegram("-5001", "/team", { chatType: "group" })).status, 200);
    assert.equal(h.telegrams.length, 0);
  });

  it("invites a new staff member: the admin never sees their token", async () => {
    const h = createHarness(pg);
    await h.seedStaff("Indy");
    await linkTelegram(h, "1001");
    await h.telegram("1001", "/invite Tim");
    const link = last(h).text;
    assert.match(link, /^https:\/\/t\.me\/gltools_bot\?start=inv_/);
    assert.ok(!h.telegrams.some((m) => /sc_/.test(m.text) || /token=/.test(m.button?.url ?? "")), "no token in the admin's chat");

    await h.telegram("2002", "/start " + new URL(link).searchParams.get("start"));
    const welcome = last(h);
    assert.equal(welcome.chat, "2002");
    assert.match(welcome.text, /ยินดีต้อนรับคุณTim/);
    const token = new URL(welcome.button!.url).hash.replace("#token=", "");
    const me = await h.api("GET", "/api/me", undefined, { Authorization: `Bearer ${token}` });
    assert.deepEqual([me.body.staff.name, me.body.staff.role, me.body.staff.telegram_linked], ["Tim", "agent", true]);

    await h.telegram("3003", "/start " + new URL(link).searchParams.get("start"));
    assert.match(last(h).text, /หมดอายุหรือใช้ไปแล้ว/, "an invite works once");
  });

  it("gives a new app link on /login and the old token stops working", async () => {
    const h = createHarness(pg);
    await h.seedStaff("Indy");
    await linkTelegram(h, "1001");
    await h.telegram("1001", "/login");
    const token = new URL(last(h).button!.url).hash.replace("#token=", "");
    assert.equal((await h.api("GET", "/api/me")).status, 401, "old token");
    assert.equal((await h.api("GET", "/api/me", undefined, { Authorization: `Bearer ${token}` })).status, 200);
  });

  it("keeps /invite, /team and /remove for admins, and /remove turns the account off", async () => {
    const h = createHarness(pg);
    await h.seedStaff("Indy");
    await h.seedStaff("Tim", "agent", "tim-token");
    await linkTelegram(h, "1001");
    await linkTelegram(h, "2002", "tim-token");
    await h.telegram("2002", "/invite Someone");
    assert.doesNotMatch(last(h).text, /t\.me/, "an agent cannot invite");
    await h.telegram("1001", "/team");
    assert.match(last(h).text, /🔔 Indy \(แอดมิน\)\n🔔 Tim/);
    await h.telegram("1001", "/remove tim");
    assert.match(last(h).text, /ปิดบัญชี Tim แล้ว/);
    assert.equal((await h.api("GET", "/api/me", undefined, { Authorization: "Bearer tim-token" })).status, 401);
    await h.telegram("1001", "/remove Indy");
    assert.match(last(h).text, /ไม่พบ/, "an admin cannot remove themselves");
  });

  it("sends alerts to Telegram with a button to the lead, and never uses LINE unless turned on", async () => {
    const h = createHarness(pg);
    await h.seedStaff("Indy");
    await linkTelegram(h, "1001");
    // Also linked on LINE: still no LINE push, because LINE alerts are off by default.
    const code = await h.api("POST", "/api/staff/notify-code");
    await h.webhook([h.textEvent("Ustaff", code.body.message)]);
    await h.settle();
    h.telegrams.length = 0;

    h.nextAnalysis = emptyAnalysis({ summary: "สนใจเช่าคอนโด", next_action: "ส่งห้อง" });
    await h.webhook([h.textEvent("U1", "หาคอนโด")]);
    await h.settle();
    const lead = await leadRow(pg, "U1");
    assert.equal(h.pushes.length, 0, "no LINE quota used");
    assert.equal(h.telegrams.length, 1);
    assert.match(h.telegrams[0].text, /^🆕 ลูกค้าใหม่/);
    assert.deepEqual(h.telegrams[0].button, { text: "เปิดการ์ดลูกค้า", url: `https://app.test/staff.html?lead=${lead.id}` });
  });

  it("uses LINE only for staff without Telegram, and only when the shop turns LINE alerts on", async () => {
    const h = createHarness(pg);
    await h.seedStaff("Indy");
    await h.seedStaff("Tim", "agent", "tim-token");
    await linkTelegram(h, "1001");
    const code = await h.api("POST", "/api/staff/notify-code", {}, { Authorization: "Bearer tim-token" });
    await h.webhook([h.textEvent("Utim", code.body.message)]);
    await h.settle();
    await pg.query(`insert into sidecar.settings (key, value) values ('line_alerts', 'on')`);
    await h.webhook([h.textEvent("U1", "สวัสดี")]);
    await h.settle();
    assert.deepEqual(h.pushes.map((p) => p.to), ["Utim"]);
    assert.equal(h.telegrams.filter((m) => m.text.startsWith("🆕")).length, 1);
    assert.ok(await sha256Hex("x"));
  });
});
