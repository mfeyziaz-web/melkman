-- Enforce one owner per office at the database layer.
-- This migration is scoped to the dedicated MELKMAN D1 database.
CREATE UNIQUE INDEX IF NOT EXISTS idx_office_memberships_single_owner
  ON office_memberships(office_id)
  WHERE role = 'owner';
