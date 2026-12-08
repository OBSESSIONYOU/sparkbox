import { fetchSiteMetadata } from "../_lib/metadata.mjs";
import { analyzeImageImportWithOpenAI } from "../_lib/openai.mjs";
import { errorJson, json, mapWithConcurrency, normalizeDescription, requireAdmin } from "../_lib/shared.mjs";

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const ENRICH_CONCURRENCY = 5;
const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

export async function onRequestPost({ request, env }) {
  const adminError = await requireAdmin(request, env, { allowCookie: true });
  if (adminError) {
    return adminError;
  }

  try {
    const contentLength = Number(request.headers.get("content-length") || 0);
    if (contentLength > MAX_IMAGE_BYTES + 80_000) {
      throwHttpError("Image upload is too large. Please use an image under 4MB.", 413);
    }

    const form = await request.formData();
    const image = form.get("image");
    validateImageFile(image);

    const imageBytes = await image.arrayBuffer();
    if (imageBytes.byteLength > MAX_IMAGE_BYTES) {
      throwHttpError("Image upload is too large. Please use an image under 4MB.", 413);
    }

    const result = await analyzeImageImportWithOpenAI(
      env,
      {
        dataUrl: "data:" + image.type + ";base64," + arrayBufferToBase64(imageBytes),
        mimeType: image.type
      },
      readProviderSettings(form)
    );

    const candidates = await enrichCandidates(result.candidates || []);
    if (!candidates.length) {
      throwHttpError("No website links were recognized in this image.", 422);
    }

    return json({
      candidates,
      rejected: result.rejected || []
    });
  } catch (error) {
    return routeError(error);
  }
}

function validateImageFile(image) {
  if (!image || typeof image.arrayBuffer !== "function") {
    throwHttpError("Please upload an image file.", 400);
  }

  if (!ALLOWED_IMAGE_TYPES.has(image.type)) {
    throwHttpError("Image type is not supported. Please upload PNG, JPG, or WebP.", 400);
  }
}

function readProviderSettings(form) {
  return {
    apiKey: normalizeFormText(form.get("providerApiKey")),
    baseUrl: normalizeFormText(form.get("providerBaseUrl")),
    model: normalizeFormText(form.get("providerModel")),
    mode: normalizeFormText(form.get("providerMode"))
  };
}

async function enrichCandidates(candidates) {
  return mapWithConcurrency(candidates.slice(0, 10), ENRICH_CONCURRENCY, (candidate) => enrichCandidate(candidate));
}

async function enrichCandidate(candidate) {
  try {
    const metadata = await fetchSiteMetadata(candidate.url, fetch, { timeoutMs: 3000 });
    return {
      ...candidate,
      imageUrl: metadata.imageUrl || candidate.imageUrl || "",
      faviconUrl: metadata.faviconUrl || candidate.faviconUrl || "",
      description: candidate.description || normalizeDescription(metadata.description)
    };
  } catch (error) {
    return candidate;
  }
}

function normalizeFormText(value) {
  return String(value || "").trim();
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

function throwHttpError(message, status) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function routeError(error) {
  const message = error && error.message ? error.message : "Image import failed.";
  let status = error && error.status ? error.status : 500;

  if (!error?.status && (message.includes("OpenAI") || message.includes("API key"))) {
    status = message.includes("API key") ? 500 : 502;
  }

  return errorJson(message, status);
}
