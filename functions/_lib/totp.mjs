export function base32Decode(base32) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  let result = [];
  base32 = base32.toUpperCase().replace(/=/g, "");
  for (let i = 0; i < base32.length; i++) {
    const val = alphabet.indexOf(base32[i]);
    if (val === -1) throw new Error("Invalid base32 character");
    bits += val.toString(2).padStart(5, "0");
  }
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    result.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return new Uint8Array(result);
}

export function base32Encode(bytes) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const byte of bytes) {
    bits += byte.toString(2).padStart(8, "0");
  }
  let result = "";
  for (let i = 0; i + 5 <= bits.length; i += 5) {
    result += alphabet[parseInt(bits.slice(i, i + 5), 2)];
  }
  const remainder = bits.length % 5;
  if (remainder > 0) {
    result += alphabet[parseInt(bits.slice(-remainder).padEnd(5, "0"), 2)];
  }
  const padding = (8 - (result.length % 8)) % 8;
  return result + "=".repeat(padding);
}

export async function hmacSha1(key, data) {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"]
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, data));
}

export async function hmacSha256(key, data) {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, data));
}

export async function hmacSha512(key, data) {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"]
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, data));
}

export async function generateTotp(secret, options = {}) {
  const {
    digits = 6,
    period = 30,
    algorithm = "SHA1",
    timestamp = Date.now()
  } = options;

  const key = base32Decode(secret);
  let counter = BigInt(Math.floor(timestamp / 1000 / period));
  const counterBytes = new Uint8Array(8);
  for (let i = 7; i >= 0; i--) {
    counterBytes[i] = Number(counter & 0xffn);
    counter >>= 8n;
  }

  let hmac;
  switch (algorithm) {
    case "SHA256":
      hmac = await hmacSha256(key, counterBytes);
      break;
    case "SHA512":
      hmac = await hmacSha512(key, counterBytes);
      break;
    case "SHA1":
    default:
      hmac = await hmacSha1(key, counterBytes);
      break;
  }

  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const otp = code % Math.pow(10, digits);
  return String(otp).padStart(digits, "0");
}

export function getTotpRemainingSeconds(period = 30, timestamp = Date.now()) {
  return period - Math.floor((timestamp / 1000) % period);
}

export function getTotpProgress(period = 30, timestamp = Date.now()) {
  const elapsed = Math.floor((timestamp / 1000) % period);
  return elapsed / period;
}

export function generateTotpUri(secret, label, issuer, options = {}) {
  const { digits = 6, period = 30, algorithm = "SHA1" } = options;
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm,
    digits: String(digits),
    period: String(period)
  });
  const encodedLabel = encodeURIComponent(`${issuer}:${label}`);
  return `otpauth://totp/${encodedLabel}?${params.toString()}`;
}

export function generateSecret(length = 20) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return base32Encode(bytes).replace(/=/g, "");
}