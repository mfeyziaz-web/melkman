-- Prevent duplicate property-media records when Telegram retries the same source message.
ALTER TABLE property_media ADD COLUMN source_chat_id TEXT;
ALTER TABLE property_media ADD COLUMN source_message_id INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS idx_property_media_source_message
  ON property_media (office_id, property_id, source_chat_id, source_message_id)
  WHERE source_chat_id IS NOT NULL AND source_message_id IS NOT NULL;
