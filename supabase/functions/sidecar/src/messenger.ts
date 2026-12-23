// Facebook Messenger webhook for the shop's Page. Same job as the LINE webhook:
// verify the call, store what was said, answer 200 at once, think in the background.
//
// Besides customer messages Meta also sends "echoes": replies that left the Page,
// whether from this app or from Meta Business Suite. An echo that this app did not
// send itself is a person's real answer, so it closes a takeover and fills the
// training log like a reply from the app does.

import type { Deps, Msg } from "./types.ts";
import * as repo from "./repo.ts";
import { analyseAfterDebounce, processImage } from "./agent.ts";
import { closeWithReply } from "./training.ts";
import { fail, hmacSha256Hex, logError, ok, timingSafeEqual } from "./util.ts";

export const VERIFY_SETTING = "messenger_verify_token";

interface Attachment { type?: string; payload?: { url?: string; sticker_id?: number } }
interface MessagingEvent {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: { mid?: string; text?: string; is_echo?: boolean; attachments?: Attachment[] };
}

export async function verifyMetaSignature(appSecret: string, rawBody: string, header: string | null): Promise<boolean> {
  if (!appSecret || !header || !header.startsWith("sha256=")) return false;
  return timingSafeEqual(await hmacSha256Hex(appSecret, rawBody), header.slice(7).toLowerCase());
}

// Meta calls this once, when the webhook URL is entered in the app dashboard.
export async function handleMessengerVerify(url: URL, deps: Deps): Promise<Response> {
  const expected = await repo.getSettingValue(deps.db, VERIFY_SETTING);
  const given = url.searchParams.get("hub.verify_token") ?? "";
  if (url.searchParams.get("hub.mode") !== "subscribe" || !expected || !timingSafeEqual(given, expected)) {
    return fail("forbidden", "Verify token does not match");
  }
  return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200, headers: { "Content-Type": "text/plain" } });
}

function preview(type: Msg["type"], text: string | null): string {
  if (type === "image") return "[รูปภาพ]";
  if (type === "sticker") return "[สติกเกอร์]";
  if (type === "other") return "[ข้อความประเภทอื่น]";
  return (text ?? "").replace(/\s+/g, " ").slice(0, 80);
}

async function fillProfile(deps: Deps, leadId: number, psid: string): Promise<void> {
  try {
    const profile = await deps.messenger?.getProfile(psid);
    if (!profile) return;
    await repo.updateLead(deps.db, leadId, {
      display_name: profile.displayName ?? null, picture_url: profile.pictureUrl ?? null,
    }, deps.now());
  } catch (err) {
    logError(deps, `lead ${leadId}: Messenger profile fetch failed`, err);
  }
}

// One stored message per text and per attachment. Meta gives one id per message,
// so attachments after the first part get a numbered id.
function parts(message: NonNullable<MessagingEvent["message"]>) {
  const out: { id: string; type: Msg["type"]; text: string | null; url: string | null }[] = [];
  const mid = message.mid!;
  const next = () => (out.length ? `${mid}#${out.length + 1}` : mid);
  if (typeof message.text === "string" && message.text) {
    out.push({ id: next(), type: "text", text: message.text.slice(0, 5000), url: null });
  }
  for (const a of message.attachments ?? []) {
    const sticker = a.type === "image" && a.payload?.sticker_id != null;
    const type: Msg["type"] = sticker ? "sticker" : a.type === "image" ? "image" : "other";
    out.push({ id: next(), type, text: null, url: type === "image" ? a.payload?.url ?? null : null });
  }
  return out;
}

async function handleEvent(deps: Deps, event: MessagingEvent): Promise<void> {
  const message = event.message;
  if (!message?.mid) return; // deliveries, reads, postbacks
  const echo = message.is_echo === true;
  const psid = echo ? event.recipient?.id : event.sender?.id;
  const pageId = echo ? event.sender?.id : event.recipient?.id;
  if (!psid) return;

  const lead = await repo.upsertLeadByIdentity(deps.db, "messenger", psid, pageId ?? null);
  if (lead.inserted || !lead.display_name) deps.defer(fillProfile(deps, lead.id, psid));
  const sentAt = typeof event.timestamp === "number" ? new Date(event.timestamp) : deps.now();

  let latest: { id: number; type: Msg["type"]; text: string | null } | null = null;
  const images: { messageId: number; key: string; url: string }[] = [];
  for (const part of parts(message)) {
    const id = await repo.insertMessage(deps.db, {
      lead_id: lead.id, line_message_id: part.id, direction: echo ? "out" : "in", type: part.type,
      text: part.text, sent_at: sentAt, channel: "messenger",
    });
    if (id === null) continue; // already stored (a redelivery, or the echo of a reply sent from the app)
    latest = { id, type: part.type, text: part.text };
    if (!echo && part.type === "image" && part.url) images.push({ messageId: id, key: part.id, url: part.url });
  }
  if (!latest) return;

  if (echo) {
    // Answered outside the app (Meta Business Suite, the Pages app).
    const text = message.text?.trim();
    await repo.updateLead(deps.db, lead.id, {
      last_message_at: sentAt.toISOString(), last_message_preview: ("↩ " + preview(latest.type, latest.text)).slice(0, 80),
    }, deps.now());
    if (text) await closeWithReply(deps, lead.id, text, "Facebook Page", deps.now());
    return;
  }

  await repo.updateLead(deps.db, lead.id, {
    last_message_at: sentAt.toISOString(), last_message_preview: preview(latest.type, latest.text),
  }, deps.now());

  const getContent = deps.messenger?.getContent;
  const last = latest.id;
  if (images.length && getContent) {
    deps.defer(
      Promise.all(images.map((img) => processImage(deps, lead.id, img.messageId, img.key, () => getContent(img.url))))
        .then(() => analyseAfterDebounce(deps, lead.id, last)),
    );
  } else {
    deps.defer(analyseAfterDebounce(deps, lead.id, last));
  }
}

export async function handleMessengerWebhook(req: Request, deps: Deps): Promise<Response> {
  const messenger = deps.messenger;
  if (!messenger) return fail("not_configured", "Facebook Page is not connected");
  const rawBody = await req.text();
  if (!(await verifyMetaSignature(messenger.appSecret, rawBody, req.headers.get("x-hub-signature-256")))) {
    return fail("unauthorized", "Invalid Meta signature");
  }
  let payload: { object?: string; entry?: { messaging?: MessagingEvent[] }[] };
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return fail("bad_request", "Body is not JSON");
  }
  if (payload.object !== "page") return ok(); // Instagram and others are not handled yet
  let failed = false;
  for (const entry of payload.entry ?? []) {
    for (const event of entry.messaging ?? []) {
      try {
        await handleEvent(deps, event);
      } catch (err) {
        failed = true;
        logError(deps, "messenger event failed", err);
      }
    }
  }
  // A non-2xx answer makes Meta redeliver; messages already stored are skipped by id.
  return failed ? fail("internal", "Some events could not be stored") : ok();
}
