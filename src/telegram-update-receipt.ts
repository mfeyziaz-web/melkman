const LEASE_MS = 5 * 60_000;

export type TelegramUpdateClaim =
  | { status: "claimed"; leaseToken: string }
  | { status: "completed" }
  | { status: "busy" };

/** Claims one Telegram update. No message content or personal data is persisted. */
export async function claimTelegramUpdate(
  db: D1Database,
  updateId: number,
  now = new Date()
): Promise<TelegramUpdateClaim> {
  if (!Number.isSafeInteger(updateId) || updateId < 0) throw new Error("Invalid Telegram update ID");
  const timestamp = now.toISOString();
  const completedRetentionCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  // Keep the deduplication table bounded without deleting active processing leases.
  await db.prepare(`DELETE FROM telegram_update_receipts
    WHERE status = 'completed' AND updated_at < ?1`)
    .bind(completedRetentionCutoff).run();
  const leaseToken = crypto.randomUUID();
  const leaseExpiresAt = new Date(now.getTime() + LEASE_MS).toISOString();
  const result = await db.prepare(`INSERT INTO telegram_update_receipts
      (update_id, status, lease_token, lease_expires_at, created_at, updated_at)
    VALUES (?1, 'processing', ?2, ?3, ?4, ?4)
    ON CONFLICT(update_id) DO UPDATE SET
      status = 'processing', lease_token = excluded.lease_token,
      lease_expires_at = excluded.lease_expires_at, updated_at = excluded.updated_at
    WHERE telegram_update_receipts.status = 'processing'
      AND telegram_update_receipts.lease_expires_at <= ?4`)
    .bind(updateId, leaseToken, leaseExpiresAt, timestamp).run();
  if (result.meta.changes === 1) return { status: "claimed", leaseToken };
  const existing = await db.prepare(`SELECT status FROM telegram_update_receipts WHERE update_id = ?1`)
    .bind(updateId).first<{ status: "processing" | "completed" }>();
  if (existing?.status === "completed") return { status: "completed" };
  return { status: "busy" };
}

/** Marks a claimed update complete before attempting Telegram reply delivery. */
export async function completeTelegramUpdate(
  db: D1Database,
  updateId: number,
  leaseToken: string,
  now = new Date()
): Promise<boolean> {
  const result = await db.prepare(`UPDATE telegram_update_receipts
    SET status = 'completed', lease_token = NULL, lease_expires_at = NULL, updated_at = ?1
    WHERE update_id = ?2 AND status = 'processing' AND lease_token = ?3`)
    .bind(now.toISOString(), updateId, leaseToken).run();
  return result.meta.changes === 1;
}

/** Releases only a claim still owned by this request, allowing Telegram to retry. */
export async function releaseTelegramUpdate(
  db: D1Database,
  updateId: number,
  leaseToken: string
): Promise<void> {
  await db.prepare(`DELETE FROM telegram_update_receipts
    WHERE update_id = ?1 AND status = 'processing' AND lease_token = ?2`)
    .bind(updateId, leaseToken).run();
}
