import type { CustomerEncryptionKeyring } from "./customer-crypto.ts";

export interface CustomerCryptoConfig {
  keyring: CustomerEncryptionKeyring;
  phoneLookupKeyBase64Url: string;
}

const KEY_ID = /^[A-Za-z0-9_-]{1,32}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

function decodedLength(value: unknown): number {
  if (typeof value !== "string" || !BASE64URL.test(value) || value.length % 4 === 1) {
    throw new Error("Invalid customer crypto key encoding");
  }
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - value.length % 4) % 4);
  try {
    return atob(normalized).length;
  } catch {
    throw new Error("Invalid customer crypto key encoding");
  }
}

/**
 * Parses the secret JSON supplied by the deployment environment.
 * Expected shape: { activeKeyId, legacyKeyId?, keys: { [id]: AES-256 base64url },
 * phoneLookupKeyBase64Url }. Never logs or returns plaintext customer data.
 */
export function parseCustomerCryptoConfig(raw: string): CustomerCryptoConfig {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 16_384) {
    throw new Error("Customer crypto configuration is missing or too large");
  }
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error("Customer crypto configuration is not valid JSON"); }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Customer crypto configuration must be an object");
  }
  const input = value as Record<string, unknown>;
  const allowed = new Set(["activeKeyId", "legacyKeyId", "keys", "phoneLookupKeyBase64Url"]);
  if (Object.keys(input).some(key => !allowed.has(key))) {
    throw new Error("Customer crypto configuration contains unsupported fields");
  }
  if (typeof input.activeKeyId !== "string" || !KEY_ID.test(input.activeKeyId)) {
    throw new Error("Invalid active customer encryption key ID");
  }
  if (input.legacyKeyId !== undefined &&
      (typeof input.legacyKeyId !== "string" || !KEY_ID.test(input.legacyKeyId))) {
    throw new Error("Invalid legacy customer encryption key ID");
  }
  if (typeof input.keys !== "object" || input.keys === null || Array.isArray(input.keys)) {
    throw new Error("Customer encryption keys are missing");
  }
  const suppliedKeys = input.keys as Record<string, unknown>;
  const keyIds = Object.keys(suppliedKeys);
  if (keyIds.length < 1 || keyIds.length > 16) throw new Error("Invalid number of customer encryption keys");
  const keys: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const id of keyIds) {
    const encoded = suppliedKeys[id];
    if (!KEY_ID.test(id) || typeof encoded !== "string" || decodedLength(encoded) !== 32) {
      throw new Error("Each customer encryption key must be a valid 32-byte AES key");
    }
    keys[id] = encoded;
  }
  if (!Object.hasOwn(keys, input.activeKeyId)) throw new Error("Active customer encryption key is unavailable");
  if (input.legacyKeyId !== undefined && !Object.hasOwn(keys, input.legacyKeyId)) {
    throw new Error("Legacy customer encryption key is unavailable");
  }
  if (typeof input.phoneLookupKeyBase64Url !== "string" ||
      decodedLength(input.phoneLookupKeyBase64Url) < 32) {
    throw new Error("Customer phone lookup key must be at least 32 bytes");
  }
  return {
    keyring: {
      activeKeyId: input.activeKeyId,
      ...(input.legacyKeyId === undefined ? {} : { legacyKeyId: input.legacyKeyId }),
      keys
    },
    phoneLookupKeyBase64Url: input.phoneLookupKeyBase64Url
  };
}
