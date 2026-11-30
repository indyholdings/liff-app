// The shop's Telegram bot: staff alerts (free, unlike LINE pushes) and team
// invites, so an admin never has to pass tokens around.
//
//   /start lnk_<code>   from the app's "เชื่อม Telegram" button: links this chat to that staff member
//   /start inv_<code>   from an invite: creates the staff member, links the chat, sends their app link
//   /invite <name>      admin: makes a one-time invite link (48 hours)
//   /login              a new app link for yourself (the old one stops working)
//   /team               admin: who is on the team and who gets alerts
//   /usage              admin: Claude tokens and cost per day, in baht
//   /remove <name>      admin: turns a staff member off
//
// Telegram retries an update until it gets a 2xx, so every update is answered 200.

import type { Deps, Staff } from "./types.ts";
import * as repo from "./repo.ts";
import { appUrl } from "./notify.ts";
import { usageText } from "./usage.ts";
import { fail, logError, ok, randomToken, sha256Hex, timingSafeEqual } from "./util.ts";

const INVITE_HOURS = 48;

interface Update {
  message?: { chat?: { id?: number | string; type?: string }; from?: { first_name?: string }; text?: string };
}

export function randomCode(): string {
  return randomToken().slice(3, 15).replace(/[-_]/g, "x");
}

const HELP_STAFF = "คำสั่ง\n/login รับลิงก์เข้าแอปใหม่ (ลิงก์เก่าจะใช้ไม่ได้)";
const HELP_ADMIN = HELP_STAFF + "\n/invite ชื่อ เชิญพนักงานใหม่\n/team ดูทีม\n/usage ค่าใช้จ่าย AI รายวัน\n/remove ชื่อ ปิดบัญชีพนักงาน";

// A fresh token for a staff member, delivered as a link that signs the app in.
async function sendAppLink(deps: Deps, chatId: string, staff: Staff, intro: string): Promise<void> {
  const tg = deps.telegram!;
  const token = randomToken();
  await repo.setTokenHash(deps.db, staff.id, await sha256Hex(token));
  const url = await appUrl(deps, {}, "token=" + token);
  if (!url) {
    await tg.send(chatId, `${intro}\n\nยังไม่ได้ตั้งที่อยู่แอป (app_url) แจ้งแอดมินให้ตั้งก่อน แล้วพิมพ์ /login อีกครั้ง`);
    return;
  }
  await tg.send(
    chatId,
    `${intro}\n\nกดปุ่มด้านล่างเพื่อเปิด Globallink Connect ระบบจะเข้าสู่ระบบให้เอง\nลิงก์นี้เป็นของคุณคนเดียว อย่าส่งต่อ`,
    { text: "เปิดแอป", url },
  );
}

async function handle(deps: Deps, chatId: string, firstName: string, text: string): Promise<void> {
  const tg = deps.telegram!;
  const [command, ...rest] = text.trim().split(/\s+/);
  const arg = rest.join(" ").trim();
  const cmd = command.toLowerCase().replace(/@\w+$/, "");
  const me = await repo.staffByTelegram(deps.db, chatId);

  if (cmd === "/start" && arg.startsWith("lnk_")) {
    const staff = await repo.consumeTelegramCode(deps.db, arg.slice(4), chatId, deps.now());
    if (!staff) return tg.send(chatId, "ลิงก์นี้หมดอายุหรือใช้ไปแล้ว กดปุ่ม \"เชื่อม Telegram\" ในแอปอีกครั้ง");
    return tg.send(chatId, `✅ เชื่อมกับบัญชี ${staff.name} แล้ว\nลูกค้าใหม่ สลิป และนัดติดตาม จะแจ้งในแชทนี้ (ฟรี ไม่ใช้โควตา LINE)`);
  }

  if (cmd === "/start" && arg.startsWith("inv_")) {
    const invite = await repo.takeInvite(deps.db, arg.slice(4), deps.now());
    if (!invite) return tg.send(chatId, "คำเชิญนี้หมดอายุหรือใช้ไปแล้ว ขอคำเชิญใหม่จากแอดมิน");
    if (me) {
      await repo.markInviteStaff(deps.db, invite.code, me.id);
      return sendAppLink(deps, chatId, me, `คุณมีบัญชี ${me.name} อยู่แล้ว`);
    }
    const staff = await repo.createStaff(deps.db, invite.name, invite.role, await sha256Hex(randomToken()));
    await repo.linkTelegram(deps.db, staff.id, chatId);
    await repo.markInviteStaff(deps.db, invite.code, staff.id);
    return sendAppLink(deps, chatId, staff, `👋 ยินดีต้อนรับคุณ${staff.name} สู่ทีม\nการแจ้งเตือนลูกค้าใหม่ สลิป และนัดติดตาม จะเข้าแชทนี้`);
  }

  if (!me) {
    return tg.send(chatId, `สวัสดีคุณ${firstName || ""} แชทนี้ยังไม่ได้ผูกกับบัญชีพนักงาน\nเปิดแอปแล้วกด ตั้งค่า → "เชื่อม Telegram" หรือขอคำเชิญจากแอดมิน`);
  }

  if (cmd === "/login") return sendAppLink(deps, chatId, me, `ลิงก์เข้าแอปใหม่สำหรับ ${me.name}`);

  const isAdmin = me.role === "admin";
  if (cmd === "/invite" && isAdmin) {
    const name = arg.slice(0, 60);
    if (!name) return tg.send(chatId, "พิมพ์ชื่อด้วย เช่น /invite Tim");
    const bot = await tg.username();
    if (!bot) return tg.send(chatId, "ยังอ่านชื่อบอทไม่ได้ ลองใหม่อีกครั้ง");
    const code = randomCode();
    await repo.createInvite(deps.db, code, name, "agent", me.id, new Date(deps.now().getTime() + INVITE_HOURS * 3_600_000));
    await tg.send(chatId, `คำเชิญสำหรับ ${name} (ใช้ได้ครั้งเดียว ภายใน ${INVITE_HOURS} ชั่วโมง)\nส่งลิงก์นี้ให้เขาทางแชทส่วนตัว:`);
    return tg.send(chatId, `https://t.me/${bot}?start=inv_${code}`);
  }
  if (cmd === "/team" && isAdmin) {
    const team = await repo.listTeam(deps.db);
    const lines = team.map((t) => `${t.telegram ? "🔔" : "🔕"} ${t.name}${t.role === "admin" ? " (แอดมิน)" : ""}`);
    return tg.send(chatId, `ทีม ${team.length} คน\n${lines.join("\n")}\n\n🔔 = รับแจ้งเตือนใน Telegram`);
  }
  if (cmd === "/usage" && isAdmin) return tg.send(chatId, await usageText(deps));
  if (cmd === "/remove" && isAdmin) {
    if (!arg) return tg.send(chatId, "พิมพ์ชื่อด้วย เช่น /remove Tim");
    const gone = await repo.deactivateStaffByName(deps.db, arg, me.id);
    return tg.send(chatId, gone ? `ปิดบัญชี ${gone.name} แล้ว token เดิมใช้ไม่ได้อีก` : `ไม่พบพนักงานชื่อ ${arg}`);
  }
  return tg.send(chatId, `สวัสดีคุณ${me.name}\n${isAdmin ? HELP_ADMIN : HELP_STAFF}`);
}

export async function handleTelegram(req: Request, deps: Deps): Promise<Response> {
  const tg = deps.telegram;
  if (!tg) return fail("not_configured", "Telegram bot is not set up");
  const given = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!given || !timingSafeEqual(given, await tg.webhookSecret())) return fail("unauthorized", "Bad secret token");
  let update: Update;
  try {
    update = await req.json();
  } catch {
    return ok();
  }
  const msg = update.message;
  const chatId = msg?.chat?.id;
  // Private chats only: alerts and app links are personal.
  if (!msg || chatId === undefined || msg.chat?.type !== "private" || typeof msg.text !== "string") return ok();
  try {
    await handle(deps, String(chatId), msg.from?.first_name ?? "", msg.text);
  } catch (err) {
    logError(deps, "telegram update failed", err);
  }
  return ok();
}
