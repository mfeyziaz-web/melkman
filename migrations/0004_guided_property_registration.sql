-- Guided property registration drafts. Apply only to the dedicated MELKMAN D1 database.
-- A single active draft per Telegram user prevents ambiguous photo attachment.
CREATE TABLE IF NOT EXISTS property_registration_sessions (
  telegram_user_id TEXT PRIMARY KEY,
  office_id TEXT NOT NULL,
  callback_token TEXT NOT NULL UNIQUE,
  property_id TEXT,
  step NOT NULL CHECK (step IN (
    'deal_type', 'property_type', 'neighborhood', 'area_sqm',
    'bedrooms', 'price', 'rent_monthly', 'description', 'review', 'creating', 'photos'
  )),
  draft_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(draft_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY (office_id) REFERENCES offices(id) ON DELETE CASCADE,
  FOREIGN KEY (office_id, property_id) REFERENCES properties(office_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_property_registration_sessions_expiry
  ON property_registration_sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_property_registration_sessions_office
  ON property_registration_sessions(office_id, updated_at);
