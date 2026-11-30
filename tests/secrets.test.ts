// Secrets entered by an admin in the app: checked before they are stored.

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createDb, createHarness, emptyAnalysis, resetDb, type Harness, type TestDb } from "./helpers.ts";

let pg: TestDb;
before(async () => { pg = await createDb(); });
after(async () => { await pg.close(); });
beforeEach(async () => { await resetDb(pg); });

const SECRET = "0123456789abcdef0123456789abcdef";

function withStore(h: Harness) {
  const stored: Record<string, string> = {};
  const names = ["SIDECAR_LINE_CHANNEL_SECRET", "SIDECAR_LINE_CHANNEL_ACCESS_TOKEN", "ANTHROPIC_API_KEY"];
  h.deps.missing = [...names];
  const all = [...names, "SIDECAR_TELEGRAM_BOT_TOKEN"];
  h.deps.secrets = {
    status: async () => Object.fromEntries(all.map((n) => [n, !!stored[n]])),
    save: async (values) => { Object.assign(stored, values); h.deps.missing = names.filter((n) => !stored[n]); },
    checkLineToken: async (token) => (token === "good-token" ? "@shoptest" : null),
    checkAnthropicKey: async (key) => key !== "sk-ant-revoked",
    checkTelegramToken: async (token) => (token === "123:good" ? "gltools_bot" : null),
  };
  return stored;
}

describe("admin secrets", () => {
  it("stores checked values and reports what is still missing", async () => {
    const h = createHarness(pg);
    await h.seedStaff();
    const stored = withStore(h);
    const res = await h.api("PUT", "/api/admin/secrets", { line_channel_secret: ` ${SECRET} `, line_channel_access_token: "good-token" });
    assert.equal(res.status, 200);
    assert.equal(res.body.oa_basic_id, "@shoptest");
    assert.deepEqual(res.body.missing, ["ANTHROPIC_API_KEY"]);
    assert.equal(stored.SIDECAR_LINE_CHANNEL_SECRET, SECRET, "trimmed");
    const get = await h.api("GET", "/api/admin/secrets");
    assert.deepEqual(get.body.secrets, {
      SIDECAR_LINE_CHANNEL_SECRET: true, SIDECAR_LINE_CHANNEL_ACCESS_TOKEN: true, ANTHROPIC_API_KEY: false, SIDECAR_TELEGRAM_BOT_TOKEN: false,
    });
    const tg = await h.api("PUT", "/api/admin/secrets", { telegram_bot_token: "123:good" });
    assert.equal(tg.body.telegram_bot, "gltools_bot");
    assert.ok(!JSON.stringify(get.body).includes(SECRET), "values are never returned");
  });

  it("rejects a pasted Channel ID, a key of the wrong kind and a token LINE refuses, storing nothing", async () => {
    const h = createHarness(pg);
    await h.seedStaff();
    const stored = withStore(h);
    for (const body of [
      { line_channel_secret: "2008123456" },
      { anthropic_api_key: "sk-proj-abc" },
      { line_channel_access_token: "bad-token" },
      { anthropic_api_key: "sk-ant-revoked" },
      { telegram_bot_token: "123:bad" },
      { line_channel_secret: "abc def" },
      {},
    ]) {
      const res = await h.api("PUT", "/api/admin/secrets", body);
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    assert.deepEqual(stored, {});
  });

  it("writes the missing cards once a working key is saved", async () => {
    const h = createHarness(pg);
    await h.seedStaff();
    h.deps.brain.analyzeConversation = async () => { throw new Error("invalid x-api-key"); };
    await h.webhook([h.textEvent("U1", "สนใจค่ะ"), h.textEvent("U2", "สวัสดี")]);
    await h.settle();
    withStore(h);
    const before = await pg.query(`select count(*)::int as n from sidecar.leads where ai_summary is null`);
    assert.equal(before.rows[0].n, 2);

    h.deps.brain.analyzeConversation = async () => emptyAnalysis({ summary: "สรุปแล้ว" });
    assert.equal((await h.api("PUT", "/api/admin/secrets", { anthropic_api_key: "sk-ant-good" })).status, 200);
    await h.settle();
    const after = await pg.query(`select count(*)::int as n from sidecar.leads where ai_summary = 'สรุปแล้ว'`);
    assert.equal(after.rows[0].n, 2);
  });

  it("is for admins only", async () => {
    const h = createHarness(pg);
    await h.seedStaff("ต้น", "agent");
    withStore(h);
    assert.equal((await h.api("GET", "/api/admin/secrets")).status, 403);
    assert.equal((await h.api("PUT", "/api/admin/secrets", { anthropic_api_key: "sk-ant-x" })).status, 403);
  });

  it("says so when the server takes secrets from the dashboard only", async () => {
    const h = createHarness(pg);
    await h.seedStaff();
    assert.equal((await h.api("GET", "/api/admin/secrets")).status, 503);
  });
});
