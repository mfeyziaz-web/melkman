-- Add indexes for office-scoped property media listing and active property matching.
-- This migration is additive and safe to apply after 0001 and 0002.
CREATE INDEX IF NOT EXISTS idx_property_media_office_property_position_created
  ON property_media(office_id, property_id, position ASC, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_properties_office_status_deal_updated
  ON properties(office_id, status, deal_type, updated_at DESC);
