// Username + password sign-in. WebCrypto only, so it runs in Deno and Node alike.

import type { Deps, Staff } from "./types.ts";
import * as repo from "./repo.ts";
import { fromBase64, toBase64 } from "./util.ts";

const ITERATIONS = 100_000;
const encoder = new TextEncoder();

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

// "pbkdf2$<iterations>$<salt b64>$<hash b64>"
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITERATIONS}$${toBase64(salt)}$${toBase64(await pbkdf2(password, salt, ITERATIONS))}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const [scheme, iter, salt, hash] = (stored ?? "").split("$");
  if (scheme !== "pbkdf2" || !iter || !salt || !hash) return false;
  const got = await pbkdf2(password, fromBase64(salt), Number(iter));
  const want = fromBase64(hash);
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ want[i];
  return diff === 0;
}

// Easy to read aloud and type on a phone: no 0/o, 1/l/i.
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
export function newPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  const chars = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join("");
  return `${chars.slice(0, 5)}-${chars.slice(5)}`;
}

export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;

export function cleanUsername(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const u = raw.trim().toLowerCase();
  return USERNAME_RE.test(u) ? u : null;
}

// A free username for a staff member: the one asked for, or one made from their
// name (letters and digits only; Thai names fall back to "staff<id>").
export async function pickUsername(deps: Deps, staff: { id: number; name: string }, wanted?: string | null): Promise<string> {
  if (wanted) {
    const taken = await repo.usernameOwner(deps.db, wanted);
    if (taken !== null && taken !== staff.id) throw new Error(`ชื่อผู้ใช้ ${wanted} มีคนใช้แล้ว`);
    return wanted;
  }
  const fromName = staff.name.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 24);
  const base = fromName.length >= 3 ? fromName : `staff${String(staff.id).padStart(2, "0")}`;
  for (let n = 0; n < 50; n++) {
    const candidate = n ? `${base}${n + 1}` : base;
    const owner = await repo.usernameOwner(deps.db, candidate);
    if (owner === null || owner === staff.id) return candidate;
  }
  return `staff${staff.id}`;
}

export interface Credentials { username: string; password: string; login_url: string | null; }

// Sets a fresh password (keeping or creating the username) and signs the person
// out everywhere. The password is returned once and never stored in clear.
export async function issueCredentials(
  deps: Deps, staff: { id: number; name: string }, loginUrl: string | null, wanted?: string | null,
): Promise<Credentials> {
  const current = await repo.staffUsername(deps.db, staff.id);
  const username = wanted ? await pickUsername(deps, staff, wanted) : current ?? await pickUsername(deps, staff);
  const password = newPassword();
  await repo.setCredentials(deps.db, staff.id, username, await hashPassword(password));
  return { username, password, login_url: loginUrl };
}

export function credentialsText(name: string, c: Credentials): string {
  return [
    `บัญชี Globallink Connect ของคุณ${name}`,
    `ชื่อผู้ใช้: ${c.username}`,
    `รหัสผ่าน: ${c.password}`,
    c.login_url ? `เข้าใช้ที่: ${c.login_url}` : "",
    "",
    "เปลี่ยนรหัสผ่านเองได้ในแอป: ตั้งค่า → บัญชี",
  ].filter((l, i, all) => l || all[i - 1]).join("\n");
}

const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;

export type LoginResult = { ok: true; staff: Staff; token: string } | { ok: false; reason: "bad" | "locked"; until?: string };

export async function login(deps: Deps, usernameRaw: unknown, password: unknown, newToken: () => string, hash: (t: string) => Promise<string>): Promise<LoginResult> {
  const username = cleanUsername(usernameRaw);
  if (!username || typeof password !== "string" || !password) return { ok: false, reason: "bad" };
  const row = await repo.loginRecord(deps.db, username);
  // Spend the same time on unknown names, so they cannot be told apart by timing.
  if (!row || !row.active || !row.password_hash) {
    await verifyPassword(password, `pbkdf2$${ITERATIONS}$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=`);
    return { ok: false, reason: "bad" };
  }
  const now = deps.now();
  if (row.locked_until && new Date(row.locked_until).getTime() > now.getTime()) {
    return { ok: false, reason: "locked", until: new Date(row.locked_until).toISOString() };
  }
  if (!(await verifyPassword(password, row.password_hash))) {
    await repo.loginFailed(deps.db, row.id, now, LOCK_AFTER, LOCK_MINUTES);
    return { ok: false, reason: "bad" };
  }
  await repo.loginSucceeded(deps.db, row.id);
  const token = newToken();
  await repo.createSession(deps.db, row.id, await hash(token));
  return { ok: true, staff: { id: row.id, name: row.name, role: row.role }, token };
}
