// The whole app: handle(request, deps) -> response.

import type { Deps } from "./types.ts";
import { VERSION } from "./types.ts";
import { handleApi } from "./api.ts";
import { handleWebhook } from "./webhook.ts";
import { getProfile } from "./profiles.ts";
import { notifyDueFollowUps, remindWaitingTakeovers } from "./notify.ts";
import { syncTopics } from "./training.ts";
import { handleTrainingHook } from "./api.ts";
import { handleTelegram } from "./telegram.ts";
import { handleMessengerVerify, handleMessengerWebhook } from "./messenger.ts";
import { fail, HttpError, logError, ok, preflight } from "./util.ts";

// The same routes work behind https://<ref>.supabase.co/functions/v1/sidecar and at the server root.
export function routePath(pathname: string): string {
  let path = pathname.replace(/^\/functions\/v1(?=\/|$)/, "").replace(/^\/sidecar(?=\/|$)/, "");
  if (path.length > 1) path = path.replace(/\/+$/, "");
  return path || "/";
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  try {
    if (req.method === "OPTIONS") return preflight();
    const url = new URL(req.url);
    const path = routePath(url.pathname);

    if (path === "/health" && req.method === "GET") {
      const missing = deps.missing ?? [];
      return ok({ version: VERSION, configured: missing.length === 0, missing, profile: getProfile(deps.env.PROFILE).profile });
    }
    if (path === "/webhook" && req.method === "POST") return await handleWebhook(req, deps);
    if (path === "/webhook/messenger" && req.method === "GET") return await handleMessengerVerify(url, deps);
    if (path === "/webhook/messenger" && req.method === "POST") return await handleMessengerWebhook(req, deps);
    if (path === "/telegram" && req.method === "POST") return await handleTelegram(req, deps);
    // Called by a schedule (pg_cron). Needs no key: it only announces follow-ups
    // that are due and not yet announced, so extra calls send nothing new.
    // The same run reminds about takeovers nobody claimed and retries training-log copies.
    if (path === "/cron/follow-ups" && req.method === "POST") {
      const followUps = await notifyDueFollowUps(deps);
      const takeovers = await remindWaitingTakeovers(deps);
      const training = await syncTopics(deps);
      return ok({ ...followUps, takeovers, training });
    }
    if (path === "/hooks/training" && req.method === "POST") return await handleTrainingHook(req, deps);
    if (path === "/api" || path.startsWith("/api/")) return await handleApi(req, url, path, deps);
    return fail("not_found", "No such route");
  } catch (err) {
    if (err instanceof HttpError) return fail(err.code, err.message);
    logError(deps, "request failed", err);
    return fail("internal", "Something went wrong");
  }
}
