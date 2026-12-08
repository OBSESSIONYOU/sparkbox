const MIN_PBKDF2_ITERATIONS = 310000;
export const ENCRYPTED_BACKUP_FORMAT = "obsession-sparkbox-backup-encrypted.v1";

function getCrypto() {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    throw new Error("当前环境不支持 WebCrypto。");
  }
  return globalThis.crypto;
}

function toBase64(bytes) {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function fromBase64(value) {
  const binary = atob(String(value || ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function deriveKey(password, salt, iterations, usages) {
  const cryptoApi = getCrypto();
  return cryptoApi.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"]
  ).then((material) => cryptoApi.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations,
      hash: "SHA-256"
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    usages
  ));
}

export async function encryptBackupPayload(payload, password) {
  if (typeof password !== "string" || !password) {
    throw new Error("备份口令不能为空。");
  }

  const cryptoApi = getCrypto();
  const salt = cryptoApi.getRandomValues(new Uint8Array(16));
  const iv = cryptoApi.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, MIN_PBKDF2_ITERATIONS, ["encrypt"]);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = await cryptoApi.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);

  return {
    format: ENCRYPTED_BACKUP_FORMAT,
    kdf: {
      name: "PBKDF2",
      salt: toBase64(salt),
      iterations: MIN_PBKDF2_ITERATIONS,
      hash: "SHA-256"
    },
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext))
  };
}

export async function decryptBackupPayload(envelope, password) {
  try {
    if (!envelope || envelope.format !== ENCRYPTED_BACKUP_FORMAT || typeof password !== "string" || !password) {
      throw new Error("invalid backup");
    }
    const kdf = envelope.kdf;
    const iterations = Number(kdf && kdf.iterations);
    const salt = fromBase64(kdf && kdf.salt);
    const iv = fromBase64(envelope.iv);
    const ciphertext = fromBase64(envelope.ciphertext);
    if (
      !kdf ||
      kdf.name !== "PBKDF2" ||
      kdf.hash !== "SHA-256" ||
      !Number.isInteger(iterations) ||
      iterations < MIN_PBKDF2_ITERATIONS ||
      salt.length !== 16 ||
      iv.length !== 12 ||
      ciphertext.length === 0
    ) {
      throw new Error("invalid backup");
    }

    const cryptoApi = getCrypto();
    const key = await deriveKey(password, salt, iterations, ["decrypt"]);
    const plaintext = await cryptoApi.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
    return JSON.parse(new TextDecoder().decode(plaintext));
  } catch (error) {
    throw new Error("口令不正确或文件已损坏");
  }
}
