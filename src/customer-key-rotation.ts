import {
  createPhoneLookupHmac,
  decryptCustomerFieldWithKeyring,
  encryptCustomerFieldWithKeyring,
  type CustomerEncryptionKeyring
} from "./customer-crypto.js";

interface RotationRow {
  id: string;
  name_ciphertext: string;
  phone_ciphertext: string | null;
  phone_lookup_hmac: string | null;
  notes_ciphertext: string | null;
}

export interface CustomerRotationResult {
  processed: number;
  nextCursor: string | null;
  done: boolean;
}

export interface CustomerRotationOptions {
  batchSize?: number;
}

/**
 * Re-encrypts one bounded page of customer fields for a single office.
 * Keep old keys in the keyring until every page has been verified.
 * Callers must authorize the operator before invoking this service.
 */
export async function rotateCustomerEncryptionBatch(
  db: D1Database,
  officeId: string,
  cursor: string | null,
  keyring: CustomerEncryptionKeyring,
  phoneLookupKeyBase64Url: string,
  options: CustomerRotationOptions = {}
): Promise<CustomerRotationResult> {
  if (!officeId || officeId.length > 128) throw new Error("Invalid office context");
  const batchSize = Math.min(100, Math.max(1, Math.trunc(options.batchSize ?? 25)));
  const rows = await db.prepare(`SELECT id, name_ciphertext, phone_ciphertext,
      phone_lookup_hmac, notes_ciphertext
    FROM customers
    WHERE office_id = ?1 AND (?2 IS NULL OR id > ?2)
    ORDER BY id ASC LIMIT ?3`)
    .bind(officeId, cursor, batchSize).all<RotationRow>();

  const statements = [];
  for (const row of rows.results) {
    const name = await decryptCustomerFieldWithKeyring(row.name_ciphertext, officeId, "name", keyring);
    const nameCiphertext = await encryptCustomerFieldWithKeyring(name, officeId, "name", keyring);
    let phoneCiphertext: string | null = null;
    let phoneLookupHmac: string | null = null;
    if (row.phone_ciphertext) {
      const phone = await decryptCustomerFieldWithKeyring(row.phone_ciphertext, officeId, "phone", keyring);
      phoneCiphertext = await encryptCustomerFieldWithKeyring(phone, officeId, "phone", keyring);
      phoneLookupHmac = await createPhoneLookupHmac(phone, phoneLookupKeyBase64Url);
    }
    let notesCiphertext: string | null = null;
    if (row.notes_ciphertext) {
      const notes = await decryptCustomerFieldWithKeyring(row.notes_ciphertext, officeId, "notes", keyring);
      notesCiphertext = await encryptCustomerFieldWithKeyring(notes, officeId, "notes", keyring);
    }
    statements.push(db.prepare(`UPDATE customers
      SET name_ciphertext = ?1, phone_ciphertext = ?2, phone_lookup_hmac = ?3,
          notes_ciphertext = ?4, updated_at = ?5
      WHERE office_id = ?6 AND id = ?7 AND name_ciphertext = ?8
        AND COALESCE(phone_ciphertext, '') = COALESCE(?9, '')
        AND COALESCE(notes_ciphertext, '') = COALESCE(?10, '')`)
      .bind(nameCiphertext, phoneCiphertext, phoneLookupHmac, notesCiphertext,
        new Date().toISOString(), officeId, row.id, row.name_ciphertext,
        row.phone_ciphertext, row.notes_ciphertext));
  }

  if (statements.length) {
    const results = await db.batch(statements);
    if (results.some(result => result.meta.changes !== 1)) {
      throw new Error("Customer data changed during key rotation; retry this page");
    }
  }
  const lastId = rows.results.length ? rows.results[rows.results.length - 1]!.id : null;
  return {
    processed: rows.results.length,
    nextCursor: lastId,
    done: rows.results.length < batchSize
  };
}
