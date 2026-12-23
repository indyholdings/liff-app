// v0.9: Facebook Messenger as a second channel, and the inbox split by channel.

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createDb, createHarness, emptyAnalysis, leadRow, resetDb, type Harness, type TestDb } from "./helpers.ts";
import { handle } from "../supabase/functions/sidecar/src/router.ts";

let pg: TestDb;
before(async () => { pg = await createDb(); });
after(async () => { await pg.close(); });
beforeEach(async () => { await resetDb(pg); });

const APP_SECRET = "0123456789abcdef0123456789abcdef";
const PAGE = "PAGE1";

interface Fb { sent: { psid: string; text: string }[]; fail: Error | null; fetched: string[]; nextId: string }

// A Globallink-style deployment with a connected Facebook Page.
async function estate(): Promise<{ h: Harness; fb: Fb }> {
  const h = createHarness(pg);
  h.deps.env.PROFILE = "real_estate";
  await h.seedStaff("ทิม", "admin");
  await pg.query(`update sidecar.staff set telegram_chat_id = '777'`);
  const fb: Fb = { sent: [], fail: null, fetched: [], nextId: "m_out_1" };
  h.deps.messenger = {
    appSecret: APP_SECRET,
    send: async (psid, text) => {
      if (fb.fail) throw fb.fail;
      fb.sent.push({ psid, text });
      return fb.nextId;
    },
    getProfile: async (psid) => (psid === "PSID1" ? { displayName: "Mint FB", pictureUrl: "https://scontent.fbcdn.net/p.jpg" } : null),
    getContent: async (url) => { fb.fetched.push(url); return h.content; },
    pageName: async () => "Globallink Estate",
  };
  return { h, fb };
}

function post(h: Harness, body: unknown, opts: { secret?: string; signature?: string | null } = {}) {
  const raw = JSON.stringify(body);
  const sig = opts.signature !== undefined
    ? opts.signature
    : "sha256=" + createHmac("sha256", opts.secret ?? APP_SECRET).update(raw).digest("hex");
  return handle(new Request("http://localhost/webhook/messenger", {
    method: "POST", body: raw, headers: { "Content-Type": "application/json", ...(sig ? { "X-Hub-Signature-256": sig } : {}) },
  }), h.deps);
}

let seq = 0;
const inbound = (psid: string, message: Record<string, unknown>) => ({
  object: "page",
  entry: [{ id: PAGE, messaging: [{ sender: { id: psid }, recipient: { id: PAGE }, timestamp: Date.parse("2026-11-23T09:59:00Z"), message: { mid: `m_in_${++seq}`, ...message } }] }],
});
const echo = (psid: string, mid: string, text: string) => ({
  object: "page",
  entry: [{ id: PAGE, messaging: [{ sender: { id: PAGE }, recipient: { id: psid }, timestamp: Date.parse("2026-11-23T10:05:00Z"), message: { mid, text, is_echo: true } }] }],
});

async function say(h: Harness, psid: string, text: string) {
  const res = await post(h, inbound(psid, { text }));
  assert.equal(res.status, 200);
  await h.settle();
  const { rows } = await pg.query(
    `select l.* from sidecar.leads l join sidecar.channel_identities c on c.lead_id = l.id
      where c.channel = 'messenger' and c.external_id = $1`, [psid]);
  return rows[0];
}

describe("Messenger webhook", () => {
  it("answers Meta's verification call only with the right verify token", async () => {
    const { h } = await estate();
    h.deps.secrets = {
      status: async () => ({}), save: async () => {},
      checkLineToken: async () => null, checkAnthropicKey: async () => true, checkTelegramToken: async () => null,
    };
    const info = await h.api("GET", "/api/admin/secrets");
    assert.equal(info.status, 200);
    const token = info.body.messenger.verify_token;
    assert.ok(token.length > 20);
    assert.equal(info.body.messenger.connected, true);
    assert.equal(info.body.messenger.page_name, "Globallink Estate");

    const call = (t: string) => handle(new Request(
      `http://localhost/webhook/messenger?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(t)}&hub.challenge=4242`), h.deps);
    const good = await call(token);
    assert.equal(good.status, 200);
    assert.equal(await good.text(), "4242");
    assert.equal((await call("guess")).status, 403);
    const again = await h.api("GET", "/api/admin/secrets");
    assert.equal(again.body.messenger.verify_token, token, "the token stays the same between visits");
  });

  it("refuses calls that are not signed with the app secret", async () => {
    const { h } = await estate();
    assert.equal((await post(h, inbound("PSID1", { text: "hi" }), { secret: "wrong" })).status, 401);
    assert.equal((await post(h, inbound("PSID1", { text: "hi" }), { signature: null })).status, 401);
    const { rows } = await pg.query(`select count(*)::int as n from sidecar.leads`);
    assert.equal(rows[0].n, 0);
  });

  it("is off until the Page is connected", async () => {
    const { h } = await estate();
    h.deps.messenger = undefined;
    assert.equal((await post(h, inbound("PSID1", { text: "hi" }))).status, 503);
  });

  it("creates a Messenger lead with the customer's name, stores the message and analyses it", async () => {
    const { h } = await estate();
    h.nextAnalysis = emptyAnalysis({ summary: "ถามหาคอนโด", suggested_reply: "สวัสดีครับ" });
    const lead = await say(h, "PSID1", "สนใจคอนโดค่ะ");
    assert.equal(lead.channel, "messenger");
    assert.equal(lead.line_user_id, null);
    assert.equal(lead.display_name, "Mint FB");
    assert.equal(lead.oa_id, PAGE);
    assert.equal(lead.last_message_preview, "สนใจคอนโดค่ะ");
    assert.equal(lead.ai_summary, "ถามหาคอนโด");
    const { rows } = await pg.query(`select direction, type, text, channel from sidecar.messages where lead_id = $1`, [lead.id]);
    assert.deepEqual(rows, [{ direction: "in", type: "text", text: "สนใจคอนโดค่ะ", channel: "messenger" }]);
  });

  it("keeps one lead per customer and skips a redelivered message", async () => {
    const { h } = await estate();
    const body = inbound("PSID2", { text: "หนึ่ง" });
    await post(h, body);
    await post(h, body);
    await post(h, inbound("PSID2", { text: "สอง" }));
    await h.settle();
    const leads = await pg.query(`select id from sidecar.leads`);
    assert.equal(leads.rows.length, 1);
    const messages = await pg.query(`select text from sidecar.messages order by id`);
    assert.deepEqual(messages.rows.map((r: any) => r.text), ["หนึ่ง", "สอง"]);
  });

  it("stores a photo through Meta's attachment link and a sticker as a sticker", async () => {
    const { h, fb } = await estate();
    await post(h, inbound("PSID1", { attachments: [
      { type: "image", payload: { url: "https://scontent.xx.fbcdn.net/v/photo.jpg" } },
      { type: "image", payload: { url: "https://scontent.xx.fbcdn.net/v/sticker.png", sticker_id: 369239263222822 } },
    ] }));
    await h.settle();
    const { rows } = await pg.query(`select type, media_id from sidecar.messages order by id`);
    assert.deepEqual(rows.map((r: any) => r.type), ["image", "sticker"]);
    assert.ok(rows[0].media_id, "the photo is in the album");
    assert.deepEqual(fb.fetched, ["https://scontent.xx.fbcdn.net/v/photo.jpg"]);
    assert.equal(h.uploads.size, 1);
  });

  it("ignores events of other products", async () => {
    const { h } = await estate();
    const res = await post(h, { object: "instagram", entry: [{ messaging: [{ sender: { id: "IG1" }, recipient: { id: "X" }, message: { mid: "ig1", text: "hi" } }] }] });
    assert.equal(res.status, 200);
    const { rows } = await pg.query(`select count(*)::int as n from sidecar.leads`);
    assert.equal(rows[0].n, 0);
  });
});

describe("replying to a Messenger customer from the staff app", () => {
  it("sends through the Page, not LINE, and keeps the message with the sender's name", async () => {
    const { h, fb } = await estate();
    const lead = await say(h, "PSID1", "สนใจคอนโดค่ะ");
    h.pushes.length = 0;
    const res = await h.api("POST", `/api/leads/${lead.id}/messages`, { text: "สวัสดีครับ มีห้องว่างครับ" });
    assert.equal(res.status, 200);
    assert.deepEqual(fb.sent, [{ psid: "PSID1", text: "สวัสดีครับ มีห้องว่างครับ" }]);
    assert.deepEqual(h.pushes, [], "nothing goes to LINE");
    const last = res.body.messages.at(-1);
    assert.equal(last.direction, "out");
    assert.equal(last.channel, "messenger");
    assert.equal(last.staff_name, "ทิม");
    assert.equal(res.body.lead.channel, "messenger");

    // Meta then echoes the same message back: it is not stored twice.
    await post(h, echo("PSID1", "m_out_1", "สวัสดีครับ มีห้องว่างครับ"));
    const { rows } = await pg.query(`select count(*)::int as n from sidecar.messages where lead_id = $1 and direction = 'out'`, [lead.id]);
    assert.equal(rows[0].n, 1);
  });

  it("explains the 24-hour rule when Meta refuses, and keeps the failed message", async () => {
    const { h, fb } = await estate();
    const lead = await say(h, "PSID1", "สวัสดี");
    fb.fail = new Error("Graph HTTP 400 (#10) subcode 2018278: This message is sent outside of allowed window.");
    const res = await h.api("POST", `/api/leads/${lead.id}/messages`, { text: "ยังสนใจอยู่ไหมครับ" });
    assert.equal(res.status, 502);
    assert.equal(res.body.error, "send_failed");
    assert.match(res.body.message, /24 ชั่วโมง/);
    const { rows } = await pg.query(`select status, error from sidecar.messages where lead_id = $1 and direction = 'out'`, [lead.id]);
    assert.equal(rows[0].status, "failed");
    assert.match(rows[0].error, /2018278/);
  });

  it("says the Page is not connected when it is not", async () => {
    const { h } = await estate();
    const lead = await say(h, "PSID1", "สวัสดี");
    h.deps.messenger = undefined;
    const res = await h.api("POST", `/api/leads/${lead.id}/messages`, { text: "ครับ" });
    assert.equal(res.status, 503);
    assert.match(res.body.message, /Facebook Page/);
  });

  it("a LINE customer is still answered on LINE", async () => {
    const { h, fb } = await estate();
    await h.webhook([h.textEvent("U1", "สวัสดี")]);
    await h.settle();
    const lead = await leadRow(pg, "U1");
    assert.equal(lead.channel, "line");
    h.pushes.length = 0;
    const res = await h.api("POST", `/api/leads/${lead.id}/messages`, { text: "ครับ" });
    assert.equal(res.status, 200);
    assert.deepEqual(h.pushes, [{ to: "U1", text: "ครับ" }]);
    assert.deepEqual(fb.sent, []);
  });
});

describe("a reply made on Facebook itself", () => {
  it("shows in the conversation, closes the takeover and fills the training log", async () => {
    const { h } = await estate();
    h.nextAnalysis = emptyAnalysis({ suggested_reply: "", question: "ต่อราคาได้ไหม", topic: "ราคาและค่าเช่า", handoff: "needs_human" });
    const lead = await say(h, "PSID1", "ต่อราคาได้ไหมคะ");
    assert.ok(lead.takeover_at, "waiting for a person");
    assert.ok(h.telegrams.length >= 1, "staff were alerted");

    await post(h, echo("PSID1", "m_page_9", "ขอสอบถามเจ้าของห้องก่อนนะครับ"));
    await h.settle();
    const after = (await pg.query(`select * from sidecar.leads where id = $1`, [lead.id])).rows[0];
    assert.equal(after.takeover_at, null);
    assert.match(after.last_message_preview, /^↩ ขอสอบถาม/);
    const out = await pg.query(`select text, channel, staff_name from sidecar.messages where lead_id = $1 and direction = 'out'`, [lead.id]);
    assert.deepEqual(out.rows, [{ text: "ขอสอบถามเจ้าของห้องก่อนนะครับ", channel: "messenger", staff_name: null }]);
    const topic = (await pg.query(`select status, answer, answered_by, channel from sidecar.chat_topics where lead_id = $1`, [lead.id])).rows[0];
    assert.equal(topic.status, "answered");
    assert.equal(topic.answer, "ขอสอบถามเจ้าของห้องก่อนนะครับ");
    assert.equal(topic.answered_by, "Facebook Page");
  });
});

describe("the inbox by channel", () => {
  it("filters leads and counts by channel", async () => {
    const { h } = await estate();
    await h.webhook([h.textEvent("U1", "ไลน์หนึ่ง")]);
    await h.webhook([h.textEvent("U2", "ไลน์สอง")]);
    await say(h, "PSID1", "เฟซหนึ่ง");
    await h.settle();

    const all = await h.api("GET", "/api/leads");
    assert.equal(all.body.leads.length, 3);
    assert.deepEqual(all.body.channel_counts, { line: { total: 2, takeover: 0 }, messenger: { total: 1, takeover: 0 } });

    const fb = await h.api("GET", "/api/leads?channel=messenger");
    assert.deepEqual(fb.body.leads.map((l: any) => l.channel), ["messenger"]);
    assert.equal(Object.values(fb.body.counts).reduce((s: number, n: any) => s + n, 0), 1, "stage counts follow the channel");

    const line = await h.api("GET", "/api/leads?channel=line");
    assert.equal(line.body.leads.length, 2);
    assert.equal((await h.api("GET", "/api/leads?channel=fax")).status, 400);
  });

  it("the profile lists its channels: both for real estate, LINE only for retail", async () => {
    const { h } = await estate();
    assert.deepEqual((await h.api("GET", "/api/config")).body.config.channels, ["line", "messenger"]);
    h.deps.env.PROFILE = "retail";
    assert.deepEqual((await h.api("GET", "/api/config")).body.config.channels, ["line"]);
  });
});

describe("connecting the Page in the app", () => {
  it("checks the Page token and the app secret before saving", async () => {
    const { h } = await estate();
    const saved: Record<string, string> = {};
    h.deps.secrets = {
      status: async () => ({}), save: async (v) => { Object.assign(saved, v); },
      checkLineToken: async () => null, checkAnthropicKey: async () => true, checkTelegramToken: async () => null,
      checkPageToken: async (t) => (t === "EAAgoodtoken" ? "Globallink Estate" : null),
    };
    const badSecret = await h.api("PUT", "/api/admin/secrets", { fb_app_secret: "not-a-secret" });
    assert.equal(badSecret.status, 400);
    const badToken = await h.api("PUT", "/api/admin/secrets", { fb_page_token: "EAAusertoken" });
    assert.equal(badToken.status, 400);
    assert.match(badToken.body.message, /Page access token/);
    assert.deepEqual(saved, {});

    const good = await h.api("PUT", "/api/admin/secrets", { fb_page_token: "EAAgoodtoken", fb_app_secret: APP_SECRET });
    assert.equal(good.status, 200);
    assert.deepEqual(saved, { SIDECAR_FB_PAGE_TOKEN: "EAAgoodtoken", SIDECAR_FB_APP_SECRET: APP_SECRET });
    assert.equal(good.body.messenger.page_name, "Globallink Estate");
  });
});
