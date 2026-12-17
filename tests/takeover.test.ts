// v0.8: replying from the staff app, admin takeover when the AI cannot answer,
// and the training log with its Sheets / Lark copies.

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createDb, createHarness, emptyAnalysis, leadRow, resetDb, type Harness, type TestDb } from "./helpers.ts";
import { handle } from "../supabase/functions/sidecar/src/router.ts";
import { redact } from "../supabase/functions/sidecar/src/training.ts";
import { createBrain } from "../supabase/functions/sidecar/src/brain.ts";

let pg: TestDb;
before(async () => { pg = await createDb(); });
after(async () => { await pg.close(); });
beforeEach(async () => { await resetDb(pg); });

// A Globallink-style deployment with one admin who gets Telegram alerts.
async function estate(): Promise<Harness> {
  const h = createHarness(pg);
  h.deps.env.PROFILE = "real_estate";
  await h.seedStaff("ทิม", "admin");
  await pg.query(`update sidecar.staff set telegram_chat_id = '777'`);
  return h;
}

const cantAnswer = (over = {}) => emptyAnalysis({
  suggested_reply: "", question: "ห้องนี้ต่อราคาได้อีกไหม", topic: "ราคาและค่าเช่า", handoff: "needs_human", ...over,
});

async function ask(h: Harness, user: string, text: string) {
  await h.webhook([h.textEvent(user, text)]);
  await h.settle();
  return leadRow(pg, user);
}

const cron = (h: Harness) =>
  handle(new Request("http://localhost/cron/follow-ups", { method: "POST" }), h.deps).then((r) => r.json());

describe("replying from the staff app", () => {
  it("pushes the text to the customer on LINE and keeps it in the conversation with the sender's name", async () => {
    const h = await estate();
    const lead = await ask(h, "U1", "สนใจคอนโดค่ะ");
    h.pushes.length = 0;

    const res = await h.api("POST", `/api/leads/${lead.id}/messages`, { text: "  สวัสดีครับ มีห้องว่างครับ  " });
    assert.equal(res.status, 200);
    assert.deepEqual(h.pushes, [{ to: "U1", text: "สวัสดีครับ มีห้องว่างครับ" }]);
    const last = res.body.messages.at(-1);
    assert.equal(last.direction, "out");
    assert.equal(last.text, "สวัสดีครับ มีห้องว่างครับ");
    assert.equal(last.staff_name, "ทิม");
    assert.equal(last.channel, "line");
    assert.equal(last.status, "sent");
    assert.equal(res.body.lead.suggested_reply, null, "the draft is used up");
    assert.match(res.body.lead.last_message_preview, /^↩ สวัสดีครับ/);
  });

  it("refuses an empty message and needs a staff token", async () => {
    const h = await estate();
    const lead = await ask(h, "U1", "สวัสดี");
    h.pushes.length = 0;
    assert.equal((await h.api("POST", `/api/leads/${lead.id}/messages`, { text: "   " })).status, 400);
    assert.equal((await h.api("POST", `/api/leads/${lead.id}/messages`, { text: "x" }, { Authorization: "Bearer nope" })).status, 401);
    assert.equal(h.pushes.length, 0);
  });

  it("says so when LINE refuses, records the failed send and leaves the takeover open", async () => {
    const h = await estate();
    h.nextAnalysis = cantAnswer();
    const lead = await ask(h, "U1", "ต่อราคาได้ไหมคะ");
    h.deps.line.push = async () => { throw new Error("LINE /v2/bot/message/push: HTTP 429 quota"); };

    const res = await h.api("POST", `/api/leads/${lead.id}/messages`, { text: "ขอเช็กให้ครับ" });
    assert.equal(res.status, 502);
    assert.equal(res.body.error, "send_failed");
    assert.match(res.body.message, /โควตา/);
    const { rows } = await pg.query(`select status, error from sidecar.messages where direction = 'out'`);
    assert.equal(rows[0].status, "failed");
    assert.ok((await leadRow(pg, "U1")).takeover_at, "the customer still has no answer");
  });

  it("does not count a staff reply as a customer message for the next analysis", async () => {
    const h = await estate();
    const lead = await ask(h, "U1", "สวัสดี");
    await h.api("POST", `/api/leads/${lead.id}/messages`, { text: "สวัสดีครับ" });
    await ask(h, "U1", "ขอบคุณค่ะ");
    const seen = h.conversationCalls.at(-1)!.messages.map((m) => `${m.direction}:${m.text}`);
    assert.deepEqual(seen, ["in:สวัสดี", "out:สวัสดีครับ", "in:ขอบคุณค่ะ"]);
  });
});

describe("takeover when the AI cannot answer", () => {
  it("alerts the admin, sends the customer nothing, leaves no draft and puts the chat on top", async () => {
    const h = await estate();
    await ask(h, "U0", "สวัสดี");
    h.telegrams.length = 0;
    h.nextAnalysis = cantAnswer({ suggested_reply: "สักครู่นะคะ" });
    const lead = await ask(h, "U1", "ห้องแรกต่อราคาได้อีกไหมคะ");

    assert.ok(lead.takeover_at);
    assert.equal(lead.takeover_reason, "needs_human");
    assert.equal(lead.suggested_reply, null, "a draft would only get in the admin's way");
    assert.equal(h.replies.length, 0, "the customer is not told to wait");
    assert.equal(h.pushes.length, 0);
    const alerts = h.telegrams.filter((t) => t.text.startsWith("🙋"));
    assert.equal(alerts.length, 1);
    assert.match(alerts[0].text, /ต้องให้คนตัดสินใจ/);
    assert.match(alerts[0].text, /ต่อราคา/);

    const list = await h.api("GET", "/api/leads");
    assert.equal(list.body.takeover_count, 1);
    assert.equal(list.body.leads[0].id, lead.id);
    assert.equal((await h.api("GET", "/api/leads?takeover=1")).body.leads.length, 1);
  });

  it("alerts once per open takeover, even when the customer asks again", async () => {
    const h = await estate();
    h.nextAnalysis = cantAnswer();
    await ask(h, "U1", "ต่อราคาได้ไหม");
    h.nextAnalysis = cantAnswer({ question: "เลื่อนนัดดูห้องได้ไหม", topic: "นัดดูทรัพย์" });
    await ask(h, "U1", "แล้วเลื่อนนัดได้ไหม");
    assert.equal(h.telegrams.filter((t) => t.text.startsWith("🙋")).length, 1);
    const { rows } = await pg.query(`select question, status from sidecar.chat_topics order by id`);
    assert.deepEqual(rows.map((r) => r.status), ["waiting", "waiting"], "both questions are logged");
  });

  it("gives the takeover to the first person who claims it", async () => {
    const h = await estate();
    await h.seedStaff("มายด์", "agent", "mind-token");
    h.nextAnalysis = cantAnswer();
    const lead = await ask(h, "U1", "ต่อราคาได้ไหม");

    const first = await h.api("POST", `/api/leads/${lead.id}/takeover`);
    assert.equal(first.status, 200);
    assert.equal(first.body.lead.takeover_by_name, "ทิม");
    assert.equal(first.body.lead.assignee_name, "ทิม");
    const second = await h.api("POST", `/api/leads/${lead.id}/takeover`, {}, { Authorization: "Bearer mind-token" });
    assert.equal(second.status, 400);
    assert.match(second.body.message, /ทิม/);
  });

  it("closes when the admin replies, and the reply becomes the logged answer", async () => {
    const h = await estate();
    h.nextAnalysis = cantAnswer();
    const lead = await ask(h, "U1", "ต่อราคาได้ไหม");
    await h.api("POST", `/api/leads/${lead.id}/takeover`);
    const res = await h.api("POST", `/api/leads/${lead.id}/messages`, { text: "ขอสอบถามเจ้าของห้องให้ก่อนนะครับ" });

    assert.equal(res.body.lead.takeover_at, null);
    assert.equal(res.body.lead.takeover_by, null);
    const { rows } = await pg.query(`select status, answer, answered_by from sidecar.chat_topics`);
    assert.deepEqual(rows, [{ status: "answered", answer: "ขอสอบถามเจ้าของห้องให้ก่อนนะครับ", answered_by: "ทิม" }]);
    assert.equal((await h.api("POST", `/api/leads/${lead.id}/takeover`)).status, 400, "nothing left to claim");
  });

  it("reminds everyone once when nobody claims it in time", async () => {
    const h = await estate();
    h.nextAnalysis = cantAnswer();
    await ask(h, "U1", "ต่อราคาได้ไหม");
    h.telegrams.length = 0;

    assert.equal((await cron(h)).takeovers.waiting, 0, "not late yet");
    h.clock = new Date(h.clock.getTime() + 11 * 60_000);
    assert.deepEqual((await cron(h)).takeovers, { waiting: 1, reminded: 1 });
    assert.match(h.telegrams[0].text, /^⏳ ยังไม่มีคนรับเรื่อง/);
    assert.equal((await cron(h)).takeovers.waiting, 0, "reminded once");
  });

  it("does not remind about a takeover somebody claimed", async () => {
    const h = await estate();
    h.nextAnalysis = cantAnswer();
    const lead = await ask(h, "U1", "ต่อราคาได้ไหม");
    await h.api("POST", `/api/leads/${lead.id}/takeover`);
    h.clock = new Date(h.clock.getTime() + 60 * 60_000);
    assert.equal((await cron(h)).takeovers.waiting, 0);
  });

  it("stays off for greetings, for spam, and in a retail deployment", async () => {
    const h = await estate();
    h.nextAnalysis = emptyAnalysis({ question: null, topic: null, handoff: null });
    assert.equal((await ask(h, "U1", "สวัสดีค่ะ")).takeover_at, null);
    h.nextAnalysis = cantAnswer({ stage: "spam" });
    assert.equal((await ask(h, "U2", "รับทำเว็บ")).takeover_at, null);
    assert.equal((await pg.query(`select 1 from sidecar.chat_topics`)).rows.length, 0);

    h.deps.env.PROFILE = "retail";
    h.nextAnalysis = cantAnswer();
    await ask(h, "U3", "ลดได้ไหม");
    assert.equal(h.conversationCalls.at(-1)!.handoff, false, "the retail brain is not asked about takeover");
  });

  it("does not open a takeover when the card is re-read with nothing new from the customer", async () => {
    const h = await estate();
    const lead = await ask(h, "U1", "สนใจห้องครับ");
    h.nextAnalysis = cantAnswer();
    await h.api("POST", `/api/leads/${lead.id}/analyze`);
    assert.equal((await leadRow(pg, "U1")).takeover_at, null);
  });
});

describe("training log", () => {
  it("logs a question the AI could draft for, without opening a takeover", async () => {
    const h = await estate();
    h.nextAnalysis = emptyAnalysis({ question: "เลี้ยงสัตว์ได้ไหม", topic: "กฎโครงการ", handoff: null });
    const lead = await ask(h, "U1", "เลี้ยงแมวได้ไหมคะ");
    assert.equal(lead.takeover_at, null);
    const { rows } = await pg.query(`select topic, question, status, reason from sidecar.chat_topics`);
    assert.deepEqual(rows, [{ topic: "กฎโครงการ", question: "เลี้ยงสัตว์ได้ไหม", status: "ai_drafted", reason: null }]);
  });

  it("feeds approved answers, and only those, back to the brain", async () => {
    const h = await estate();
    h.nextAnalysis = cantAnswer({ question: "ต่างชาติทำสัญญาเช่าใช้เอกสารอะไร", topic: "เอกสารทำสัญญา", handoff: "not_in_rules" });
    const lead = await ask(h, "U1", "ต่างชาติเช่าใช้เอกสารอะไรบ้าง");
    await h.api("POST", `/api/leads/${lead.id}/messages`, { text: "ใช้สำเนาพาสปอร์ตและหน้าวีซ่าครับ" });
    await ask(h, "U2", "สวัสดี");
    assert.deepEqual(h.conversationCalls.at(-1)!.approved_answers, [], "an answer nobody approved is not a rule");

    const id = (await pg.query(`select id from sidecar.chat_topics`)).rows[0].id;
    const approved = await h.api("PATCH", `/api/admin/training/${id}`, { status: "approved" });
    assert.equal(approved.body.topic.status, "approved");
    assert.equal(approved.body.topic.approved_by, "ทิม");
    await ask(h, "U3", "สวัสดี");
    assert.deepEqual(h.conversationCalls.at(-1)!.approved_answers, [
      { question: "ต่างชาติทำสัญญาเช่าใช้เอกสารอะไร", answer: "ใช้สำเนาพาสปอร์ตและหน้าวีซ่าครับ" },
    ]);
  });

  it("puts approved answers and the takeover rules in the property prompt", async () => {
    const calls: any[] = [];
    const client = { beta: { messages: { create: async (p: any) => {
      calls.push(p);
      return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ ...cantAnswer(), details: {} }) }] };
    } } } };
    const result = await createBrain(client).analyzeConversation({
      profile: "real_estate", detail_fields: [{ key: "budget", label: "งบ", type: "text" }], handoff: true,
      shop_name: "Globallink", products: [], now: "2026-12-17T00:00:00Z",
      lead: { display_name: null, full_name: null, phone: null, address: null, postcode: null, stage: "new", interests: [], ai_summary: null },
      approved_answers: [{ question: "เลี้ยงสัตว์ได้ไหม", answer: "ได้ครับ ไม่เกิน 2 ตัว" }],
      messages: [{ direction: "in", type: "text", text: "ต่อราคาได้ไหม", sent_at: "2026-12-17T00:00:00Z", is_new: true }],
    });
    assert.equal(result.handoff, "needs_human");
    assert.equal(result.question, "ห้องนี้ต่อราคาได้อีกไหม");
    const system = calls[0].system[0].text;
    assert.match(system, /Q: เลี้ยงสัตว์ได้ไหม\nA: ได้ครับ ไม่เกิน 2 ตัว/);
    assert.match(system, /Never tell the customer to wait/);
    assert.ok(calls[0].output_config.format.schema.required.includes("handoff"));
  });

  it("lets only an admin review, and will not approve a row with no answer", async () => {
    const h = await estate();
    await h.seedStaff("มายด์", "agent", "mind-token");
    h.nextAnalysis = cantAnswer();
    await ask(h, "U1", "ต่อราคาได้ไหม");
    const id = (await pg.query(`select id from sidecar.chat_topics`)).rows[0].id;

    assert.equal((await h.api("GET", "/api/admin/training", undefined, { Authorization: "Bearer mind-token" })).status, 403);
    assert.equal((await h.api("PATCH", `/api/admin/training/${id}`, { status: "approved" })).status, 400);
    const fixed = await h.api("PATCH", `/api/admin/training/${id}`, { status: "approved", answer: "ราคานี้เป็นราคาสุทธิแล้วครับ" });
    assert.equal(fixed.body.topic.answer, "ราคานี้เป็นราคาสุทธิแล้วครับ");
    assert.equal((await h.api("PATCH", `/api/admin/training/${id}`, { status: "rejected" })).body.topic.approved_by, null);
  });

  it("reports the log, popular topics and how many messages went out this month", async () => {
    const h = await estate();
    h.nextAnalysis = emptyAnalysis({ question: "ค่าเช่ารวมค่าส่วนกลางไหม", topic: "ราคาและค่าเช่า", handoff: null });
    const a = await ask(h, "U1", "รวมส่วนกลางยัง");
    h.nextAnalysis = cantAnswer();
    await ask(h, "U2", "ต่อราคาได้ไหม");
    h.nextAnalysis = emptyAnalysis({ question: "เลี้ยงสัตว์ได้ไหม", topic: "กฎโครงการ", handoff: null });
    await ask(h, "U3", "เลี้ยงหมาได้ไหม");
    await h.api("POST", `/api/leads/${a.id}/messages`, { text: "รวมแล้วครับ" });

    const res = await h.api("GET", "/api/admin/training");
    assert.equal(res.body.topics.length, 3);
    assert.deepEqual(res.body.counts, { ai_drafted: 2, waiting: 1 });
    assert.deepEqual(res.body.popular.map((p: any) => [p.topic, p.asked, p.handed_off]), [["ราคาและค่าเช่า", 2, 1], ["กฎโครงการ", 1, 0]]);
    assert.equal(res.body.line_sent_month, 1);
    assert.equal((await h.api("GET", "/api/admin/training?status=waiting")).body.topics.length, 1);
  });
});

describe("training log copies in Google Sheets and Lark", () => {
  async function connected(): Promise<Harness> {
    const h = await estate();
    const res = await h.api("PUT", "/api/admin/training/settings", {
      sheets_url: "https://script.google.com/macros/s/abc/exec", lark_url: "https://open.larksuite.com/base/hook/xyz",
    });
    assert.equal(res.status, 200);
    assert.ok(res.body.settings.sync_key.startsWith("sc_"));
    await h.settle();
    return h;
  }

  it("writes each row to both copies, and again when the admin answers", async () => {
    const h = await connected();
    h.nextAnalysis = cantAnswer();
    const lead = await ask(h, "U1", "ต่อราคาได้ไหม");
    assert.deepEqual(h.posts.map((p) => [new URL(p.url).hostname, p.body.row.status]), [
      ["script.google.com", "waiting"], ["open.larksuite.com", "waiting"],
    ]);
    assert.equal(h.posts[0].body.row.reason_label, "ต้องให้คนตัดสินใจ");

    h.posts.length = 0;
    await h.api("POST", `/api/leads/${lead.id}/messages`, { text: "โทรหาผมที่ 081-234-5678 ได้เลยครับ" });
    await h.settle();
    assert.deepEqual(h.posts.map((p) => p.body.row.status), ["answered", "answered"]);
    assert.equal(h.posts[0].body.row.answer, "โทรหาผมที่ [เบอร์โทร] ได้เลยครับ", "no phone number leaves for a sheet");
    assert.equal(h.posts[0].body.row.answered_by, "ทิม");

    h.posts.length = 0;
    await cron(h);
    assert.equal(h.posts.length, 0, "nothing is sent twice");
  });

  it("keeps a row for the next run when one copy is down, without holding the other back", async () => {
    const h = await connected();
    const post = h.deps.post!;
    h.deps.post = async (url, body) => {
      if (url.includes("larksuite")) throw new Error("HTTP 500");
      await post(url, body);
    };
    h.nextAnalysis = cantAnswer();
    await ask(h, "U1", "ต่อราคาได้ไหม");
    assert.deepEqual(h.posts.map((p) => new URL(p.url).hostname), ["script.google.com"]);

    h.deps.post = post;
    h.posts.length = 0;
    assert.deepEqual((await cron(h)).training, { sent: 1, failed: 0 });
    assert.deepEqual(h.posts.map((p) => new URL(p.url).hostname), ["open.larksuite.com"]);
  });

  it("accepts an approval from the sheet only with the right key", async () => {
    const h = await connected();
    h.nextAnalysis = cantAnswer();
    const lead = await ask(h, "U1", "ต่อราคาได้ไหม");
    await h.api("POST", `/api/leads/${lead.id}/messages`, { text: "ราคานี้สุทธิแล้วครับ" });
    await h.settle();
    const { id } = h.posts[0].body.row;
    const key = h.posts[0].body.key;
    const hook = (body: unknown) =>
      handle(new Request("http://localhost/hooks/training", { method: "POST", body: JSON.stringify(body) }), h.deps);

    assert.equal((await hook({ key: "wrong", id, status: "approved" })).status, 401);
    assert.equal((await hook({ id, status: "approved" })).status, 401);
    const res = await hook({ key, id, status: "approved", answer: "ราคานี้เป็นราคาสุทธิแล้วครับ", by: "คุณอินดี้" });
    assert.equal(res.status, 200);
    const { rows } = await pg.query(`select status, answer, approved_by from sidecar.chat_topics`);
    assert.deepEqual(rows, [{ status: "approved", answer: "ราคานี้เป็นราคาสุทธิแล้วครับ", approved_by: "คุณอินดี้" }]);
  });

  it("takes only https links and a sensible reminder time", async () => {
    const h = await estate();
    assert.equal((await h.api("PUT", "/api/admin/training/settings", { sheets_url: "http://example.com/x" })).status, 400);
    assert.equal((await h.api("PUT", "/api/admin/training/settings", { remind_minutes: 0 })).status, 400);
    const res = await h.api("PUT", "/api/admin/training/settings", { remind_minutes: 5 });
    assert.equal(res.body.settings.remind_minutes, 5);
  });
});

describe("redacting text for the copies", () => {
  it("removes phone numbers, e-mail addresses and long digit runs, and keeps prices", () => {
    assert.equal(redact("โทร 081-234-5678 หรือ +66 81 234 5678"), "โทร [เบอร์โทร] หรือ [เบอร์โทร]");
    assert.equal(redact("ส่งที่ a.b@example.co.th"), "ส่งที่ [อีเมล]");
    assert.equal(redact("บัตร 1103700123456"), "บัตร [ตัวเลข]");
    assert.equal(redact("ค่าเช่า 15,000 บาท มัดจำ 30000"), "ค่าเช่า 15,000 บาท มัดจำ 30000");
    assert.equal(redact(null), null);
  });
});

describe("channel identities", () => {
  it("records the LINE account of a new lead once", async () => {
    const h = await estate();
    const lead = await ask(h, "U1", "สวัสดี");
    await ask(h, "U1", "อีกข้อความ");
    const { rows } = await pg.query(`select lead_id, channel, external_id from sidecar.channel_identities`);
    assert.deepEqual(rows, [{ lead_id: lead.id, channel: "line", external_id: "U1" }]);
  });
});
