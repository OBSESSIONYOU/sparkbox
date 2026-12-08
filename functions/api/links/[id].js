import { deleteLink, updateLink } from "../../_lib/db.mjs";
import { errorJson, json, readJson, requireAdmin } from "../../_lib/shared.mjs";

export async function onRequestPut({ request, env, params }) {
  const adminError = await requireAdmin(request, env, { allowCookie: true });
  if (adminError) {
    return adminError;
  }

  try {
    const id = params && params.id ? String(params.id) : "";
    if (!id) {
      return errorJson("Missing link id.", 400);
    }

    const input = await readJson(request);
    const link = await updateLink(env, id, input);
    if (!link) {
      return errorJson("Link not found.", 404);
    }

    return json({ link });
  } catch (error) {
    return routeError(error, "Update failed.");
  }
}

export async function onRequestDelete({ request, env, params }) {
  const adminError = await requireAdmin(request, env, { allowCookie: true });
  if (adminError) {
    return adminError;
  }

  try {
    const id = params && params.id ? String(params.id) : "";
    if (!id) {
      return errorJson("Missing link id.", 400);
    }

    const changes = await deleteLink(env, id);
    return json({ deleted: changes > 0 });
  } catch (error) {
    return routeError(error, "Delete failed.");
  }
}

function routeError(error, fallback) {
  const message = error && error.message ? error.message : fallback;
  const status =
    error && error.status
      ? error.status
      : message.includes("valid URL") ||
          message.includes("http and https") ||
          message.includes("valid JSON")
        ? 400
        : 500;

  return errorJson(message, status);
}
