import {
  clearAdminSessionCookie,
  createAdminSession,
  getSessionCookie,
  verifyAdminSession
} from "../../_lib/admin-session.mjs";
import { errorJson, json, readJson } from "../../_lib/shared.mjs";
import { getAdminLockMessage, verifyRateLimitedAdminToken } from "../../_lib/admin-rate-limit.mjs";

export async function onRequestGet({ request, env }) {
  const cookieValue = getSessionCookie(request);
  const session = await verifyAdminSession(cookieValue, env);
  const response = json({
    authenticated: Boolean(session),
    expiresAt: session ? new Date(session.expiresAt).toISOString() : null
  });
  if (cookieValue && !session) {
    response.headers.append("Set-Cookie", clearAdminSessionCookie());
  }
  return response;
}

export async function onRequestPost({ request, env }) {
  if (!env.ADMIN_TOKEN) {
    return errorJson("Admin token is not configured.", 500);
  }
  try {
    const input = await readJson(request);
    const providedToken = String(input.token || "");
    const result = await verifyRateLimitedAdminToken(request, env, providedToken);
    if (result.lockedUntil) {
      return errorJson(getAdminLockMessage(result.lockedUntil), 429);
    }
    if (!result.authenticated) {
      return errorJson("Admin token is missing or invalid.", 401);
    }
    const session = await createAdminSession(env.ADMIN_TOKEN, env, Boolean(input.rememberDevice));
    const response = json({
      authenticated: true,
      expiresAt: new Date(session.expiresAt).toISOString()
    });
    response.headers.append("Set-Cookie", session.header);
    return response;
  } catch (error) {
    const status = error && error.status ? error.status : 400;
    return errorJson(error && error.message ? error.message : "Invalid session request.", status);
  }
}

export async function onRequestDelete() {
  const response = json({ authenticated: false });
  response.headers.append("Set-Cookie", clearAdminSessionCookie());
  return response;
}
