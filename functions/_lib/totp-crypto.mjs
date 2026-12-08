const ENVELOPE_PREFIX = "enc:v1:";
const HKDF_SALT = new TextEncoder().encode("sparkbox-totp-v1");
const HKDF_INFO = new TextEncoder().encode("totp-secret-aes-256-gcm");
const derivedKeyCache = new Map();

function toBase64Url(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value) {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function getKeyMaterial(env) {
  return String(env?.TOTP_ENCRYPTION_KEY || "").trim();
}

function getDerivedAesKey(secretMaterial) {
  if (!derivedKeyCache.has(secretMaterial)) {
    const promise = crypto.subtle
      .importKey("raw", new TextEncoder().encode(secretMaterial), "HKDF", false, ["deriveKey"])
      .then((baseKey) =>
        crypto.subtle.deriveKey(
          { name: "HKDF", hash: "SHA-256", salt: HKDF_SALT, info: HKDF_INFO },
          baseKey,
          { name: "AES-GCM", length: 256 },
          false,
          ["encrypt", "decrypt"]
        )
      )
      .catch((error) => {
        derivedKeyCache.delete(secretMaterial);
        throw error;
      });
    if (derivedKeyCache.size >= 8) {
      derivedKeyCache.delete(derivedKeyCache.keys().next().value);
    }
    derivedKeyCache.set(secretMaterial, promise);
  }
  return derivedKeyCache.get(secretMaterial);
}

function buildAdditionalData(id) {
  return new TextEncoder().encode("totp:" + String(id || ""));
}

export function isEncryptedTotpSecret(value) {
  return typeof value === "string" && value.startsWith(ENVELOPE_PREFIX);
}

export async function sealTotpSecret(env, id, plainSecret) {
  const secretMaterial = getKeyMaterial(env);
  if (!secretMaterial) {
    return plainSecret;
  }
  const key = await getDerivedAesKey(secretMaterial);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: buildAdditionalData(id) },
    key,
    new TextEncoder().encode(plainSecret)
  );
  return ENVELOPE_PREFIX + toBase64Url(iv) + ":" + toBase64Url(ciphertext);
}

export async function openTotpSecret(env, id, storedValue) {
  const raw = String(storedValue || "");
  if (!isEncryptedTotpSecret(raw)) {
    return raw;
  }
  const secretMaterial = getKeyMaterial(env);
  if (!secretMaterial) {
    const error = new Error("TOTP encryption key is required to decrypt stored secrets.");
    error.status = 500;
    throw error;
  }
  const rest = raw.slice(ENVELOPE_PREFIX.length);
  const separator = rest.indexOf(":");
  if (separator <= 0 || separator >= rest.length - 1) {
    const error = new Error("Failed to decrypt TOTP secret.");
    error.status = 500;
    throw error;
  }
  try {
    const iv = fromBase64Url(rest.slice(0, separator));
    const ciphertext = fromBase64Url(rest.slice(separator + 1));
    if (iv.byteLength !== 12 || ciphertext.byteLength < 17) {
      throw new Error("invalid envelope");
    }
    const key = await getDerivedAesKey(secretMaterial);
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: buildAdditionalData(id) },
      key,
      ciphertext
    );
    return new TextDecoder().decode(plaintext);
  } catch {
    const error = new Error("Failed to decrypt TOTP secret.");
    error.status = 500;
    throw error;
  }
}
