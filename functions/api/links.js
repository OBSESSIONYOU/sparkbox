import { listLinks, saveLink } from "../_lib/db.mjs";
import {
  errorJson,
  hasAdminToken,
  isAdminRequest,
  json,
  paginatedPayload,
  parsePagination,
  readJson,
  requireAdmin,
  unauthorizedAdminResponse
} from "../_lib/shared.mjs";

export async function onRequestGet({ request, env }) {
  const admin = await isAdminRequest(request, env, { allowCookie: true });
  if (hasAdminToken(request) && !admin) {
    return unauthorizedAdminResponse(request);
  }

  try {
    const pagination = parsePagination(request);
    const links = await listLinks(env, {
      includePrivate: admin,
      pagination
    });
    return json(paginatedPayload("links", links, pagination));
  } catch (error) {
    return routeError(error);
  }
}

export async function onRequestPost({ request, env }) {
  const adminError = await requireAdmin(request, env, { allowCookie: true });
  if (adminError) {
    return adminError;
  }

  try {
    const input = await readJson(request);
    const link = await saveLink(env, input);
    return json({ link }, { status: 201 });
  } catch (error) {
    return routeError(error);
  }
}

function routeError(error) {
  const message = error && error.message ? error.message : "Request failed.";
  const status =
    error && error.status
      ? error.status
      : message.includes("valid URL") ||
          message.includes("http and https") ||
          message.includes("valid JSON")
        ? 400
        : 500;

  return error && error.existingId
    ? json({ error: message, existingId: error.existingId }, { status })
    : errorJson(message, status);
}
