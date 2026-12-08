import { listNotes, saveNote } from "../_lib/db.mjs";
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
    const notes = await listNotes(env, {
      includePrivate: admin,
      pagination
    });
    return json(paginatedPayload("notes", notes, pagination));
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
    const note = await saveNote(env, input);
    return json({ note }, { status: 201 });
  } catch (error) {
    return routeError(error);
  }
}

function routeError(error) {
  const message = error && error.message ? error.message : "Request failed.";
  const status =
    error && error.status
      ? error.status
      : message.includes("valid JSON")
        ? 400
        : 500;

  return errorJson(message, status);
}
