-- MELKMAN initial schema (D1 / SQLite)
-- Apply only to a newly created MELKMAN database after free-tier review.
-- Never run this against a database belonging to another project.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS offices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  timezone TEXT NOT NULL DEFAULT 'Asia/Tehran',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  telegram_user_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS office_memberships (
  office_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'agent', 'finance', 'read_only')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('invited', 'active', 'suspended')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (office_id, user_id),
  FOREIGN KEY (office_id) REFERENCES offices(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS properties (
  id TEXT NOT NULL,
  office_id TEXT NOT NULL,
  property_code TEXT NOT NULL,
  deal_type TEXT NOT NULL CHECK (deal_type IN ('sale', 'rent', 'mortgage', 'participation', 'pre_sale')),
  property_type TEXT NOT NULL CHECK (property_type IN ('apartment', 'house', 'land', 'commercial', 'office', 'industrial', 'other')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'reserved', 'sold', 'rented', 'archived')),
  province TEXT,
  city TEXT,
  district TEXT,
  neighborhood TEXT,
  address_ciphertext TEXT,
  area_sqm REAL CHECK (area_sqm IS NULL OR area_sqm > 0),
  building_age_years INTEGER CHECK (building_age_years IS NULL OR building_age_years >= 0),
  floor_number INTEGER,
  total_floors INTEGER CHECK (total_floors IS NULL OR total_floors >= 0),
  bedrooms INTEGER CHECK (bedrooms IS NULL OR bedrooms >= 0),
  price_total_irr INTEGER CHECK (price_total_irr IS NULL OR price_total_irr >= 0),
  mortgage_irr INTEGER CHECK (mortgage_irr IS NULL OR mortgage_irr >= 0),
  rent_monthly_irr INTEGER CHECK (rent_monthly_irr IS NULL OR rent_monthly_irr >= 0),
  features_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(features_json)),
  description TEXT,
  owner_name_ciphertext TEXT,
  owner_phone_ciphertext TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (office_id, id),
  UNIQUE (office_id, property_code),
  FOREIGN KEY (office_id) REFERENCES offices(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS property_media (
  id TEXT NOT NULL,
  office_id TEXT NOT NULL,
  property_id TEXT NOT NULL,
  telegram_file_id TEXT NOT NULL,
  media_kind TEXT NOT NULL DEFAULT 'photo' CHECK (media_kind IN ('photo', 'document', 'video')),
  archive_message_id TEXT,
  position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_at TEXT NOT NULL,
  PRIMARY KEY (office_id, id),
  FOREIGN KEY (office_id, property_id)
    REFERENCES properties(office_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS customers (
  id TEXT NOT NULL,
  office_id TEXT NOT NULL,
  customer_kind TEXT NOT NULL CHECK (customer_kind IN ('buyer', 'seller', 'tenant', 'landlord', 'other')),
  name_ciphertext TEXT NOT NULL,
  phone_ciphertext TEXT,
  phone_lookup_hmac TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'blocked')),
  consent_recorded_at TEXT,
  notes_ciphertext TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (office_id, id),
  FOREIGN KEY (office_id) REFERENCES offices(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS customer_requirements (
  id TEXT NOT NULL,
  office_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  deal_type TEXT NOT NULL CHECK (deal_type IN ('sale', 'rent', 'mortgage', 'participation', 'pre_sale')),
  property_types_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(property_types_json)),
  areas_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(areas_json)),
  area_min_sqm REAL CHECK (area_min_sqm IS NULL OR area_min_sqm > 0),
  area_max_sqm REAL CHECK (area_max_sqm IS NULL OR area_max_sqm > 0),
  budget_min_irr INTEGER CHECK (budget_min_irr IS NULL OR budget_min_irr >= 0),
  budget_max_irr INTEGER CHECK (budget_max_irr IS NULL OR budget_max_irr >= 0),
  bedrooms_min INTEGER CHECK (bedrooms_min IS NULL OR bedrooms_min >= 0),
  move_in_date TEXT,
  notes_ciphertext TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (office_id, id),
  CHECK (area_min_sqm IS NULL OR area_max_sqm IS NULL OR area_min_sqm <= area_max_sqm),
  CHECK (budget_min_irr IS NULL OR budget_max_irr IS NULL OR budget_min_irr <= budget_max_irr),
  FOREIGN KEY (office_id, customer_id)
    REFERENCES customers(office_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS interactions (
  id TEXT NOT NULL,
  office_id TEXT NOT NULL,
  customer_id TEXT,
  property_id TEXT,
  actor_user_id TEXT,
  interaction_type TEXT NOT NULL CHECK (interaction_type IN ('call', 'message', 'viewing', 'offer', 'meeting', 'note', 'status_change')),
  summary TEXT,
  details_ciphertext TEXT,
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (office_id, id),
  FOREIGN KEY (office_id, customer_id)
    REFERENCES customers(office_id, id) ON DELETE SET NULL,
  FOREIGN KEY (office_id, property_id)
    REFERENCES properties(office_id, id) ON DELETE SET NULL,
  FOREIGN KEY (office_id, actor_user_id)
    REFERENCES office_memberships(office_id, user_id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT NOT NULL,
  office_id TEXT NOT NULL,
  assigned_user_id TEXT,
  customer_id TEXT,
  property_id TEXT,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 180),
  details_ciphertext TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'done', 'cancelled')),
  due_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (office_id, id),
  FOREIGN KEY (office_id, assigned_user_id)
    REFERENCES office_memberships(office_id, user_id) ON DELETE SET NULL,
  FOREIGN KEY (office_id, customer_id)
    REFERENCES customers(office_id, id) ON DELETE SET NULL,
  FOREIGN KEY (office_id, property_id)
    REFERENCES properties(office_id, id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT NOT NULL,
  office_id TEXT NOT NULL,
  actor_user_id TEXT,
  event_type TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata_json)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (office_id, id),
  FOREIGN KEY (office_id) REFERENCES offices(id) ON DELETE CASCADE,
  FOREIGN KEY (office_id, actor_user_id)
    REFERENCES office_memberships(office_id, user_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_properties_office_status
  ON properties(office_id, status);
CREATE INDEX IF NOT EXISTS idx_properties_office_deal_type
  ON properties(office_id, deal_type);
CREATE INDEX IF NOT EXISTS idx_properties_office_neighborhood
  ON properties(office_id, neighborhood);
CREATE INDEX IF NOT EXISTS idx_customers_office_status
  ON customers(office_id, status);
CREATE INDEX IF NOT EXISTS idx_customers_phone_lookup
  ON customers(office_id, phone_lookup_hmac);
CREATE INDEX IF NOT EXISTS idx_requirements_customer
  ON customer_requirements(office_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_interactions_customer_time
  ON interactions(office_id, customer_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_office_status_due
  ON tasks(office_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_audit_events_office_time
  ON audit_events(office_id, created_at DESC);
