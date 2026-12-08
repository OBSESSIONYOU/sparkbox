import { updateVisibilityBatch } from "../_lib/db.mjs";
import { errorJson, json, readJson, requireAdmin } from "../_lib/shared.mjs";

const VISIBILITIES = new Set(["public", "private"]);

export async function onRequestPatch({ request, env }) {
  const adminError = await requireAdmin(request, env, { allowCookie: true });
  if (adminError) {
    return adminError;
  }

  try {
    const input = await readJson(request);
    if (!VISIBILITIES.has(input.visibility)) {
      return errorJson("Visibility must be public or private.", 400);
    }

    const result = await updateVisibilityBatch(env, input.items, input.visibility);
    return json(result);
  } catch (error) {
    const message = error && error.message ? error.message : "Batch update failed.";
    const status =
      error && error.status
        ? error.status
        : message.includes("valid JSON")
          ? 400
          : 500;
    return errorJson(message, status);
  }
}
