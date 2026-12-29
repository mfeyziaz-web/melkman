import {
  createPhoneLookupHmac,
  decryptCustomerFieldWithKeyring,
  encryptCustomerFieldWithKeyring,
  type CustomerEncryptionKeyring
} from "./customer-crypto.ts";

interface RotationActor {
  role: "owner" | "admin" | "agent" | "finance" | "read_only";
  status: "invited" | "active" | "suspended";
}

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
 * Only an active office owner or admin may run key rotation.
 */
export async function rotateCustomerEncryptionBatch(
  db: D1Database,
  officeId: string,
  actorTelegramUserId: number,
  cursor: string | null,
  keyring: CustomerEncryptionKeyring,
  phoneLookupKeyBase64Url: string,
  options: CustomerRotationOptions = {}
): Promise<CustomerRotationResult> {
  if (!officeId || officeId.length > 128 || !Number.isSafeInteger(actorTelegramUserId) || actorTelegramUserId <= 0) {
    throw new Error("Invalid office or actor context");
  }
  const actor = await db.prepare(`SELECT m.role, m.status
    FROM users u JOIN office_memberships m ON m.user_id = u.id
    WHERE u.telegram_user_id = ?1 AND m.office_id = ?2 LIMIT 1`)
    .bind(String(actorTelegramUserId), officeId).first<RotationActor>();
  if (!actor || actor.status !== "active" || (actor.role !== "owner" && actor.role !== "admin")) {
    throw new Error("Only an active office owner or admin may rotate customer encryption keys");
  }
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
        AND COALESCE(notes_ciphertext, '') = COALESCE(?10, '')
        AND COALESCE(phone_lookup_hmac, '') = COALESCE(?11, '')`)
      .bind(nameCiphertext, phoneCiphertext, phoneLookupHmac, notesCiphertext,
        new Date().toISOString(), officeId, row.id, row.name_ciphertext,
        row.phone_ciphertext, row.notes_ciphertext, row.phone_lookup_hmac));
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
