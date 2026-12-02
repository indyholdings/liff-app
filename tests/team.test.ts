// The admin team console: add people, hand them a sign-in link, change roles,
// switch accounts off, and never lock the shop out of its last admin.

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createDb, createHarness, resetDb, type TestDb } from "./helpers.ts";

let pg: TestDb;
before(async () => { pg = await createDb(); });
after(async () => { await pg.close(); });
beforeEach(async () => {
  await resetDb(pg);
  await pg.query(`insert into sidecar.settings (key, value) values ('app_url', 'https://app.test/staff.html')`);
});

const tokenOf = (link: string) => new URL(link).hash.replace("#token=", "");

describe("team console", () => {
  it("adds a staff member with a sign-in link and a Telegram link for alerts", async () => {
    const h = createHarness(pg);
    await h.seedStaff("Indy");
    const res = await h.api("POST", "/api/admin/team", { name: " Frank ", role: "agent" });
    assert.equal(res.status, 200);
    assert.deepEqual([res.body.member.name, res.body.member.role, res.body.member.active], ["Frank", "agent", true]);
    assert.match(res.body.app_link, /^https:\/\/app\.test\/staff\.html#token=sc_/);
    assert.match(res.body.telegram_link, /^https:\/\/t\.me\/gltools_bot\?start=lnk_/);

    const me = await h.api("GET", "/api/me", undefined, { Authorization: `Bearer ${tokenOf(res.body.app_link)}` });
    assert.equal(me.body.staff.name, "Frank");

    // The Telegram link works for 48 hours, not just 15 minutes.
    h.clock = new Date(h.clock.getTime() + 47 * 3_600_000);
    await h.telegram("4004", "/start " + new URL(res.body.telegram_link).searchParams.get("start"));
    assert.match(h.telegrams[h.telegrams.length - 1].text, /เชื่อมกับบัญชี Frank แล้ว/);

    const team = (await h.api("GET", "/api/admin/team")).body.team;
    assert.deepEqual(team.map((m: any) => [m.name, m.role, m.telegram]), [["Indy", "admin", false], ["Frank", "agent", true]]);
  });

  it("re-issues a sign-in link, which turns the old one off", async () => {
    const h = createHarness(pg);
    await h.seedStaff("Indy");
    const added = (await h.api("POST", "/api/admin/team", { name: "Frank" })).body;
    const again = (await h.api("POST", `/api/admin/team/${added.member.id}/links`)).body;
    assert.equal((await h.api("GET", "/api/me", undefined, { Authorization: `Bearer ${tokenOf(added.app_link)}` })).status, 401);
    assert.equal((await h.api("GET", "/api/me", undefined, { Authorization: `Bearer ${tokenOf(again.app_link)}` })).status, 200);
  });

  it("changes roles and switches accounts off and on", async () => {
    const h = createHarness(pg);
    await h.seedStaff("Indy");
    const frank = (await h.api("POST", "/api/admin/team", { name: "Frank" })).body;
    const id = frank.member.id;
    assert.equal((await h.api("PATCH", `/api/admin/team/${id}`, { role: "admin" })).body.member.role, "admin");
    assert.equal((await h.api("PATCH", `/api/admin/team/${id}`, { active: false })).body.member.active, false);
    assert.equal((await h.api("GET", "/api/me", undefined, { Authorization: `Bearer ${tokenOf(frank.app_link)}` })).status, 401);
    assert.equal((await h.api("POST", `/api/admin/team/${id}/links`)).status, 400, "no link for a switched-off account");
    assert.equal((await h.api("PATCH", `/api/admin/team/${id}`, { active: true })).body.member.active, true);
  });

  it("never removes the caller's own admin rights or the last admin", async () => {
    const h = createHarness(pg);
    const indy = await h.seedStaff("Indy");
    assert.equal((await h.api("PATCH", `/api/admin/team/${indy}`, { active: false })).status, 400);
    assert.equal((await h.api("PATCH", `/api/admin/team/${indy}`, { role: "agent" })).status, 400);
    assert.equal((await h.api("POST", "/api/admin/team", { name: "" })).status, 400);
    assert.equal((await h.api("POST", "/api/admin/team", { name: "X", role: "owner" })).status, 400);
  });

  it("is for admins only", async () => {
    const h = createHarness(pg);
    await h.seedStaff("Indy");
    await h.seedStaff("Tim", "agent", "tim-token");
    const asTim = { Authorization: "Bearer tim-token" };
    assert.equal((await h.api("GET", "/api/admin/team", undefined, asTim)).status, 403);
    assert.equal((await h.api("POST", "/api/admin/team", { name: "Frank" }, asTim)).status, 403);
  });
});
