// Username + password sign-in: issued by the bot or the team console, checked
// with PBKDF2, one session per sign-in, locked after repeated wrong passwords.

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createDb, createHarness, resetDb, type Harness, type TestDb } from "./helpers.ts";
import { hashPassword, newPassword, verifyPassword } from "../supabase/functions/sidecar/src/auth.ts";

let pg: TestDb;
before(async () => { pg = await createDb(); });
after(async () => { await pg.close(); });
beforeEach(async () => {
  await resetDb(pg);
  await pg.query(`insert into sidecar.settings (key, value) values ('app_url', 'https://app.test/staff.html')`);
});

const login = (h: Harness, username: string, password: string) =>
  h.api("POST", "/api/login", { username, password }, { Authorization: "" });

async function linkedAdmin(h: Harness, chat = "1001") {
  await h.seedStaff("Indy");
  const code = await h.api("POST", "/api/staff/telegram-code");
  await h.telegram(chat, "/start " + new URL(code.body.link).searchParams.get("start"));
}

const credentialsIn = (text: string) => ({
  username: text.match(/ชื่อผู้ใช้: (\S+)/)?.[1] ?? "",
  password: text.match(/รหัสผ่าน: (\S+)/)?.[1] ?? "",
});

describe("password hashing", () => {
  it("verifies the right password only, and never stores it in clear", async () => {
    const pw = newPassword();
    assert.match(pw, /^[a-z2-9]{5}-[a-z2-9]{5}$/);
    const stored = await hashPassword(pw);
    assert.match(stored, /^pbkdf2\$100000\$/);
    assert.ok(!stored.includes(pw));
    assert.equal(await verifyPassword(pw, stored), true);
    assert.equal(await verifyPassword(pw + "x", stored), false);
    assert.equal(await verifyPassword(pw, null), false);
  });
});

describe("Telegram bot issues usernames and passwords", () => {
  it("/adduser creates a staff member who can sign in with them", async () => {
    const h = createHarness(pg);
    await linkedAdmin(h);
    await h.telegram("1001", "/adduser Frank");
    const text = h.telegrams[h.telegrams.length - 1].text;
    assert.match(text, /^บัญชี Globallink Connect ของคุณFrank/);
    assert.match(text, /เข้าใช้ที่: https:\/\/app\.test\/staff\.html/);
    const c = credentialsIn(text);
    assert.equal(c.username, "frank");

    const res = await login(h, "Frank", c.password);
    assert.equal(res.status, 200);
    assert.equal(res.body.staff.name, "Frank");
    const me = await h.api("GET", "/api/me", undefined, { Authorization: `Bearer ${res.body.token}` });
    assert.deepEqual([me.body.staff.name, me.body.staff.username, me.body.staff.role], ["Frank", "frank", "agent"]);
  });

  it("takes a chosen username, refuses one that is taken, and makes one for Thai names", async () => {
    const h = createHarness(pg);
    await linkedAdmin(h);
    await h.telegram("1001", "/adduser Frank Lee @frank.gl");
    assert.equal(credentialsIn(h.telegrams[h.telegrams.length - 1].text).username, "frank.gl");
    await h.telegram("1001", "/adduser Fred @frank.gl");
    assert.match(h.telegrams[h.telegrams.length - 1].text, /มีคนใช้แล้ว/);
    await h.telegram("1001", "/adduser Fred @x");
    assert.match(h.telegrams[h.telegrams.length - 1].text, /ใช้ได้เฉพาะ/);
    await h.telegram("1001", "/adduser พี่จันทร์เจ้า");
    assert.match(credentialsIn(h.telegrams[h.telegrams.length - 1].text).username, /^staff\d+$/);
    await h.telegram("1001", "/adduser Frank Lee");
    assert.match(h.telegrams[h.telegrams.length - 1].text, /มีพนักงานชื่อ Frank Lee อยู่แล้ว/);
  });

  it("/invite refuses a name that already has an account, so no duplicates are made", async () => {
    const h = createHarness(pg);
    await linkedAdmin(h);
    await h.telegram("1001", "/adduser Tim");
    await h.telegram("1001", "/invite tim");
    assert.match(h.telegrams[h.telegrams.length - 1].text, /มีพนักงานชื่อ tim อยู่แล้ว/);
    const { rows } = await pg.query(`select count(*)::int as n from sidecar.invites`);
    assert.equal(rows[0].n, 0);
  });

  it("/resetpw gives a new password and signs the person out; the old one stops working", async () => {
    const h = createHarness(pg);
    await linkedAdmin(h);
    await h.telegram("1001", "/adduser Frank");
    const first = credentialsIn(h.telegrams[h.telegrams.length - 1].text);
    const session = (await login(h, "frank", first.password)).body.token;

    await h.telegram("1001", "/resetpw frank");
    const second = credentialsIn(h.telegrams[h.telegrams.length - 1].text);
    assert.equal(second.username, "frank");
    assert.notEqual(second.password, first.password);
    assert.equal((await login(h, "frank", first.password)).status, 401);
    assert.equal((await h.api("GET", "/api/me", undefined, { Authorization: `Bearer ${session}` })).status, 401, "signed out");
    assert.equal((await login(h, "frank", second.password)).status, 200);
  });

  it("/password lets anyone linked reset their own; /adduser and /resetpw are for admins", async () => {
    const h = createHarness(pg);
    await linkedAdmin(h);
    await h.seedStaff("Tim", "agent", "tim-token");
    const code = await h.api("POST", "/api/staff/telegram-code", {}, { Authorization: "Bearer tim-token" });
    await h.telegram("2002", "/start " + new URL(code.body.link).searchParams.get("start"));
    await h.telegram("2002", "/password");
    const mine = h.telegrams[h.telegrams.length - 1];
    assert.equal(mine.chat, "2002");
    assert.equal((await login(h, credentialsIn(mine.text).username, credentialsIn(mine.text).password)).status, 200);

    await h.telegram("2002", "/adduser Someone");
    await h.telegram("2002", "/resetpw Indy");
    assert.ok(!h.telegrams.slice(-2).some((m) => /รหัสผ่าน:/.test(m.text)), "an agent gets help text, not credentials");
  });
});

describe("signing in", () => {
  it("keeps sessions apart: signing in again does not sign out the first device", async () => {
    const h = createHarness(pg);
    await h.seedStaff("Indy");
    const c = (await h.api("POST", "/api/admin/team", { name: "Frank" })).body.credentials;
    const a = (await login(h, c.username, c.password)).body.token;
    const b = (await login(h, c.username, c.password)).body.token;
    assert.notEqual(a, b);
    for (const t of [a, b]) assert.equal((await h.api("GET", "/api/me", undefined, { Authorization: `Bearer ${t}` })).status, 200);
  });

  it("gives the same answer for an unknown name and a wrong password, and locks after five misses", async () => {
    const h = createHarness(pg);
    await h.seedStaff("Indy");
    const c = (await h.api("POST", "/api/admin/team", { name: "Frank" })).body.credentials;
    const unknown = await login(h, "nobody", "whatever");
    const wrong = await login(h, c.username, "wrong-pass");
    assert.equal(unknown.status, 401);
    assert.equal(unknown.body.message, wrong.body.message);
    for (let i = 0; i < 4; i++) await login(h, c.username, "wrong-pass");
    const locked = await login(h, c.username, c.password);
    assert.equal(locked.status, 401);
    assert.match(locked.body.message, /ล็อก/);
    h.clock = new Date(h.clock.getTime() + 16 * 60_000);
    assert.equal((await login(h, c.username, c.password)).status, 200, "unlocked after 15 minutes");
  });

  it("refuses a switched-off account", async () => {
    const h = createHarness(pg);
    await h.seedStaff("Indy");
    const r = (await h.api("POST", "/api/admin/team", { name: "Frank" })).body;
    await h.api("PATCH", `/api/admin/team/${r.member.id}`, { active: false });
    assert.equal((await login(h, r.credentials.username, r.credentials.password)).status, 401);
  });

  it("lets a person change their own password after giving the current one", async () => {
    const h = createHarness(pg);
    await h.seedStaff("Indy");
    const c = (await h.api("POST", "/api/admin/team", { name: "Frank" })).body.credentials;
    const token = (await login(h, c.username, c.password)).body.token;
    const auth = { Authorization: `Bearer ${token}` };
    assert.equal((await h.api("PUT", "/api/me/password", { current: "nope", password: "new-pass-123" }, auth)).status, 400);
    assert.equal((await h.api("PUT", "/api/me/password", { current: c.password, password: "short" }, auth)).status, 400);
    assert.equal((await h.api("PUT", "/api/me/password", { current: c.password, password: "new-pass-123" }, auth)).status, 200);
    assert.equal((await login(h, c.username, "new-pass-123")).status, 200);
  });

  it("issues a new password from the team console", async () => {
    const h = createHarness(pg);
    await h.seedStaff("Indy");
    const r = (await h.api("POST", "/api/admin/team", { name: "Frank" })).body;
    const again = (await h.api("POST", `/api/admin/team/${r.member.id}/password`)).body;
    assert.equal(again.credentials.username, r.credentials.username);
    assert.match(again.text, /รหัสผ่าน: /);
    assert.equal((await login(h, r.credentials.username, again.credentials.password)).status, 200);
    assert.equal((await login(h, r.credentials.username, r.credentials.password)).status, 401);
  });
});
