import { createEncryptedCustomerFields } from "./customer-crypto.ts";
import { parseCustomerCryptoConfig } from "./customer-key-config.ts";
import { createCustomer, type CustomerKind } from "./customer-service.ts";

export interface PlaintextCustomerInput {
  customerKind: CustomerKind;
  name: string;
  phone?: string | null;
  notes?: string | null;
  consentRecordedAt?: string | null;
}

/**
 * The application entry point for creating customers from plaintext form data.
 * Plaintext is encrypted in memory before the persistence service is called.
 * Configuration failures fail closed; plaintext and key material are never logged.
 */
export async function createCustomerFromPlaintext(
  db: D1Database,
  officeId: string,
  telegramUserId: number,
  input: PlaintextCustomerInput,
  rawCryptoConfig: string
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  let config;
  let encrypted;
  try {
    config = parseCustomerCryptoConfig(rawCryptoConfig);
    encrypted = await createEncryptedCustomerFields({
      name: input.name,
      phone: input.phone,
      notes: input.notes
    }, officeId, {
      encryptionKeyBase64Url: config.keyring.keys[config.keyring.activeKeyId]!,
      phoneLookupKeyBase64Url: config.phoneLookupKeyBase64Url
    });
  } catch {
    return { ok: false, message: "تنظیمات رمزنگاری یا اطلاعات مشتری معتبر نیست؛ ثبت انجام نشد." };
  }
  return createCustomer(db, officeId, telegramUserId, {
    customerKind: input.customerKind,
    ...encrypted,
    consentRecordedAt: input.consentRecordedAt ?? null
  });
}
