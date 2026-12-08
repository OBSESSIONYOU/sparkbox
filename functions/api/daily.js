import { getDailyData } from "../_lib/daily.mjs";
import { errorJson, hasAdminToken, isAdminRequest, json, requireAdmin } from "../_lib/shared.mjs";

export async function onRequestGet({ request, env }) {
  try {
    const url = request ? new URL(request.url) : new URL("https://local.test/api/daily");
    const force = url.searchParams.has("refresh");
    if (force) {
      const adminError = await requireAdmin(request, env, { allowCookie: true });
      if (adminError) {
        return adminError;
      }
    }
    const topic = url.searchParams.get("topic") || "";
    const isAdmin = await isAdminRequest(request, env, { allowCookie: true });
    const responseInit =
      force || hasAdminToken(request)
        ? undefined
        : {
            headers: {
              "Cache-Control": "public, max-age=300, stale-while-revalidate=600"
            }
          };
    return json(await getDailyData(env, { force, topic, allowGenerate: force || isAdmin }), responseInit);
  } catch (error) {
    return errorJson(error && error.message ? error.message : "Daily radar is unavailable.", 500);
  }
}
