-- Durable deduplication for Telegram webhook updates.
-- Store no message body or customer data in this table.
CREATE TABLE IF NOT EXISTS telegram_update_receipts (
  update_id INTEGER PRIMARY KEY CHECK (update_id >= 0),
  status TEXT NOT NULL CHECK (status IN ('processing', 'completed')),
  lease_token TEXT,
  lease_expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (status = 'processing' AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL) OR
    (status = 'completed' AND lease_token IS NULL AND lease_expires_at IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_telegram_update_receipts_expiry
  ON telegram_update_receipts(status, lease_expires_at);
