-- Reserve Telegram source messages before copying them to the private archive.
-- A short lease prevents concurrent webhook deliveries from copying the same photo.
CREATE TABLE IF NOT EXISTS telegram_media_ingest (
  office_id TEXT NOT NULL,
  property_id TEXT NOT NULL,
  source_chat_id TEXT NOT NULL,
  source_message_id INTEGER NOT NULL CHECK (source_message_id > 0),
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed')),
  lease_token TEXT,
  lease_expires_at TEXT,
  telegram_file_id TEXT,
  archive_message_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (office_id, property_id, source_chat_id, source_message_id),
  FOREIGN KEY (office_id, property_id) REFERENCES properties(office_id, id) ON DELETE CASCADE,
  CHECK (
    (status = 'pending' AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL) OR
    (status = 'completed' AND lease_token IS NULL AND lease_expires_at IS NULL
      AND telegram_file_id IS NOT NULL AND archive_message_id IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_telegram_media_ingest_expiry
  ON telegram_media_ingest(status, lease_expires_at);
