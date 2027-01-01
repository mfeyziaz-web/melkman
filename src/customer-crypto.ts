const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const VERSION = "v1";
const AES_KEY_BYTES = 32;
const MIN_HMAC_KEY_BYTES = 32;

export interface CustomerEncryptionKeys {
  encryptionKeyBase64Url: string;
  phoneLookupKeyBase64Url: string;
}

export interface EncryptedCustomerFields {
  nameCiphertext: string;
  phoneCiphertext: string | null;
  phoneLookupHmac: string | null;
  notesCiphertext: string | null;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function decodeBase64Url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("Invalid key encoding");
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - value.length % 4) % 4);
  const binary = atob(base64);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function encodeBase64Url(value: Uint8Array): string {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * Checks the persisted envelope structure without decrypting customer data.
 * Supports legacy v1 and key-identified v2 AES-GCM envelopes.
 */
export function isValidCustomerCiphertextEnvelope(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 1 || value.length > 12000) return false;
  const parts = value.split(".");
  let noncePart: string;
  let ciphertextPart: string;
  if (parts.length === 3 && parts[0] === "v1") {
    [, noncePart, ciphertextPart] = parts;
  } else if (parts.length === 4 && parts[0] === "v2" &&
      /^[A-Za-z0-9_-]{1,32}$/.test(parts[1] ?? "")) {
    [, , noncePart, ciphertextPart] = parts;
  } else {
    return false;
  }
  if (!noncePart || !ciphertextPart ||
      !/^[A-Za-z0-9_-]+$/.test(noncePart) ||
      !/^[A-Za-z0-9_-]+$/.test(ciphertextPart) ||
      noncePart.length % 4 === 1 || ciphertextPart.length % 4 === 1) return false;
  try {
    const nonce = decodeBase64Url(noncePart);
    const ciphertext = decodeBase64Url(ciphertextPart);
    return nonce.byteLength === 12 &&
      ciphertext.byteLength >= 16 &&
      encodeBase64Url(nonce) === noncePart &&
      encodeBase64Url(ciphertext) === ciphertextPart;
  } catch {
    return false;
  }
}

async function importAesKey(encoded: string): Promise<CryptoKey> {
  const raw = decodeBase64Url(encoded);
  if (raw.byteLength !== AES_KEY_BYTES) throw new Error("AES-256 key must be 32 bytes");
  return crypto.subtle.importKey("raw", toArrayBuffer(raw), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function importHmacKey(encoded: string): Promise<CryptoKey> {
  const raw = decodeBase64Url(encoded);
  if (raw.byteLength < MIN_HMAC_KEY_BYTES) throw new Error("HMAC key must be at least 32 bytes");
  return crypto.subtle.importKey("raw", toArrayBuffer(raw), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

function additionalData(officeId: string, field: "name" | "phone" | "notes"): ArrayBuffer {
  if (!officeId || officeId.length > 128) throw new Error("Invalid office context");
  return toArrayBuffer(encoder.encode(`MELKMAN|customer|v1|${officeId}|${field}`));
}

export async function encryptCustomerField(
  plaintext: string,
  officeId: string,
  field: "name" | "phone" | "notes",
  encryptionKeyBase64Url: string
): Promise<string> {
  if (typeof plaintext !== "string" || plaintext.length === 0 || plaintext.length > 8000) {
    throw new Error("Invalid customer field length");
  }
  const key = await importAesKey(encryptionKeyBase64Url);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: additionalData(officeId, field), tagLength: 128 },
    key,
    toArrayBuffer(encoder.encode(plaintext))
  );
  return `${VERSION}.${encodeBase64Url(iv)}.${encodeBase64Url(new Uint8Array(ciphertext))}`;
}

export async function decryptCustomerField(
  envelope: string,
  officeId: string,
  field: "name" | "phone" | "notes",
  encryptionKeyBase64Url: string
): Promise<string> {
  if (typeof envelope !== "string" || envelope.length > 12000) throw new Error("Invalid encrypted envelope");
  const parts = envelope.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION) throw new Error("Unsupported encrypted envelope");
  const iv = decodeBase64Url(parts[1]!);
  const ciphertext = decodeBase64Url(parts[2]!);
  if (iv.byteLength !== 12 || ciphertext.byteLength < 16) throw new Error("Malformed encrypted envelope");
  const key = await importAesKey(encryptionKeyBase64Url);
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: additionalData(officeId, field) as unknown as ArrayBuffer, tagLength: 128 },
    key,
    toArrayBuffer(ciphertext)
  );
  return decoder.decode(plaintext);
}

export async function createEncryptedCustomerFields(
  input: { name: string; phone?: string | null; notes?: string | null },
  officeId: string,
  keys: CustomerEncryptionKeys
): Promise<EncryptedCustomerFields> {
  const [nameCiphertext, phoneCiphertext, notesCiphertext, phoneLookupHmac] = await Promise.all([
    encryptCustomerField(input.name, officeId, "name", keys.encryptionKeyBase64Url),
    input.phone ? encryptCustomerField(input.phone, officeId, "phone", keys.encryptionKeyBase64Url) : Promise.resolve(null),
    input.notes ? encryptCustomerField(input.notes, officeId, "notes", keys.encryptionKeyBase64Url) : Promise.resolve(null),
    input.phone ? createPhoneLookupHmac(input.phone, keys.phoneLookupKeyBase64Url) : Promise.resolve(null)
  ]);
  return { nameCiphertext, phoneCiphertext, notesCiphertext, phoneLookupHmac };
}

export async function createPhoneLookupHmac(phone: string, phoneLookupKeyBase64Url: string): Promise<string> {
  const normalized = phone.replace(/[\s()-]/g, "");
  if (!/^\+?[0-9]{7,15}$/.test(normalized)) throw new Error("Invalid phone number");
  const key = await importHmacKey(phoneLookupKeyBase64Url);
  const signature = await crypto.subtle.sign("HMAC", key, toArrayBuffer(encoder.encode(normalized)));
  return Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, "0")).join("");
}

export interface CustomerEncryptionKeyring {
  activeKeyId: string;
  keys: Record<string, string>;
  legacyKeyId?: string;
}

function validateKeyId(keyId: string): void {
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(keyId)) throw new Error("Invalid encryption key ID");
}

export async function encryptCustomerFieldWithKeyring(
  plaintext: string,
  officeId: string,
  field: "name" | "phone" | "notes",
  keyring: CustomerEncryptionKeyring
): Promise<string> {
  validateKeyId(keyring.activeKeyId);
  const encodedKey = keyring.keys[keyring.activeKeyId];
  if (!encodedKey) throw new Error("Active encryption key is unavailable");
  const legacyEnvelope = await encryptCustomerField(plaintext, officeId, field, encodedKey);
  const [, nonce, ciphertext] = legacyEnvelope.split(".");
  return `v2.${keyring.activeKeyId}.${nonce}.${ciphertext}`;
}

export async function decryptCustomerFieldWithKeyring(
  envelope: string,
  officeId: string,
  field: "name" | "phone" | "notes",
  keyring: CustomerEncryptionKeyring
): Promise<string> {
  if (typeof envelope !== "string" || envelope.length > 12000) throw new Error("Invalid encrypted envelope");
  const parts = envelope.split(".");
  if (parts.length === 3 && parts[0] === "v1") {
    const legacyKeyId = keyring.legacyKeyId ?? keyring.activeKeyId;
    const legacyKey = keyring.keys[legacyKeyId];
    if (!legacyKey) throw new Error("Legacy encryption key is unavailable");
    return decryptCustomerField(envelope, officeId, field, legacyKey);
  }
  if (parts.length !== 4 || parts[0] !== "v2") throw new Error("Unsupported encrypted envelope");
  const keyId = parts[1]!;
  validateKeyId(keyId);
  const encodedKey = keyring.keys[keyId];
  if (!encodedKey) throw new Error("Encryption key version is unavailable");
  return decryptCustomerField(`v1.${parts[2]}.${parts[3]}`, officeId, field, encodedKey);
}
