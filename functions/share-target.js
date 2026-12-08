const BYPASS_QUERY = "share-error=unsupported";

export function onRequestGet({ request }) {
  return Response.redirect(new URL("/", request.url).toString(), 302);
}

export function onRequestPost({ request }) {
  return Response.redirect(new URL("/?" + BYPASS_QUERY, request.url).toString(), 303);
}
