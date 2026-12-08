import { errorJson, json, readJson, requireAdmin } from "../../_lib/shared.mjs";
import {
  listTotpSecrets,
  getTotpSecret,
  saveTotpSecret,
  updateTotpSecret,
  deleteTotpSecret
} from "../../_lib/db.mjs";

export async function onRequestGet({ request, env }) {
  const authError = await requireAdmin(request, env, { allowCookie: true });
  if (authError) return authError;

  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (id) {
      const secret = await getTotpSecret(env, id);
      if (!secret) {
        return errorJson("TOTP secret not found.", 404);
      }
      return json(secret);
    }
    const secrets = await listTotpSecrets(env);
    return json({ secrets });
  } catch (error) {
    const status = error && error.status ? error.status : 500;
    return errorJson(error && error.message ? error.message : "Failed to fetch TOTP secrets.", status);
  }
}

export async function onRequestPost({ request, env }) {
  const authError = await requireAdmin(request, env, { allowCookie: true });
  if (authError) return authError;

  try {
    const input = await readJson(request);
    const secret = await saveTotpSecret(env, input);
    return json(secret, { status: 201 });
  } catch (error) {
    const status = error && error.status ? error.status : 400;
    return errorJson(error && error.message ? error.message : "Failed to save TOTP secret.", status);
  }
}

export async function onRequestPut({ request, env }) {
  const authError = await requireAdmin(request, env, { allowCookie: true });
  if (authError) return authError;

  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (!id) {
      return errorJson("TOTP secret ID is required.", 400);
    }
    const input = await readJson(request);
    const secret = await updateTotpSecret(env, id, input);
    if (!secret) {
      return errorJson("TOTP secret not found.", 404);
    }
    return json(secret);
  } catch (error) {
    const status = error && error.status ? error.status : 400;
    return errorJson(error && error.message ? error.message : "Failed to update TOTP secret.", status);
  }
}

export async function onRequestDelete({ request, env }) {
  const authError = await requireAdmin(request, env, { allowCookie: true });
  if (authError) return authError;

  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (!id) {
      return errorJson("TOTP secret ID is required.", 400);
    }
    const changes = await deleteTotpSecret(env, id);
    if (!changes) {
      return errorJson("TOTP secret not found.", 404);
    }
    return json({ success: true });
  } catch (error) {
    const status = error && error.status ? error.status : 500;
    return errorJson(error && error.message ? error.message : "Failed to delete TOTP secret.", status);
  }
}