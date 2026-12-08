import { updateOrganizationBatch } from "../_lib/db.mjs";
import { errorJson, json, readJson, requireAdmin } from "../_lib/shared.mjs";

export async function onRequestPatch({ request, env }) {
  const adminError = await requireAdmin(request, env, { allowCookie: true });
  if (adminError) return adminError;

  try {
    const result = await updateOrganizationBatch(env, await readJson(request));
    return json(result);
  } catch (error) {
    const message = error && error.message ? error.message : "Batch organization failed.";
    const status = error && error.status ? error.status : message.includes("valid JSON") ? 400 : 500;
    return errorJson(message, status);
  }
}
