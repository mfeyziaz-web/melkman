import sqlite3
import unittest
from pathlib import Path


MIGRATIONS = sorted((Path(__file__).parents[1] / "migrations").glob("*.sql"))


class SchemaTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.execute("PRAGMA foreign_keys = ON")
        for migration in MIGRATIONS:
            self.db.executescript(migration.read_text(encoding="utf-8"))
        self.db.executemany(
            "INSERT INTO offices (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)",
            [
                ("office-a", "Office A", "2026-12-30T00:00:00Z", "2026-12-30T00:00:00Z"),
                ("office-b", "Office B", "2026-12-30T00:00:00Z", "2026-12-30T00:00:00Z"),
            ],
        )
        self.db.executemany(
            "INSERT INTO users (id, telegram_user_id, created_at, updated_at) VALUES (?, ?, ?, ?)",
            [
                ("user-a", "tg-100", "2026-12-30T00:00:00Z", "2026-12-30T00:00:00Z"),
                ("user-b", "tg-200", "2026-12-30T00:00:00Z", "2026-12-30T00:00:00Z"),
            ],
        )
        self.db.execute(
            "INSERT INTO office_memberships (office_id, user_id, role, created_at) VALUES (?, ?, ?, ?)",
            ("office-a", "user-a", "owner", "2026-12-30T00:00:00Z"),
        )

    def tearDown(self):
        self.db.close()

    def insert_property(self, office_id, property_id, code):
        self.db.execute(
            """INSERT INTO properties
               (id, office_id, property_code, deal_type, property_type, created_at, updated_at)
               VALUES (?, ?, ?, 'sale', 'apartment', ?, ?)""",
            (property_id, office_id, code, "2026-12-30T00:00:00Z", "2026-12-30T00:00:00Z"),
        )

    def test_same_property_code_is_allowed_in_different_offices(self):
        self.insert_property("office-a", "property-a", "A-001")
        self.insert_property("office-b", "property-b", "A-001")

    def test_duplicate_property_code_is_rejected_within_office(self):
        self.insert_property("office-a", "property-a", "A-001")
        with self.assertRaises(sqlite3.IntegrityError):
            self.insert_property("office-a", "property-b", "A-001")

    def test_requirement_cannot_reference_another_offices_customer(self):
        self.db.execute(
            """INSERT INTO customers
               (id, office_id, customer_kind, name_ciphertext, created_at, updated_at)
               VALUES ('customer-a', 'office-a', 'buyer', 'ciphertext', 'now', 'now')"""
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO customer_requirements
                   (id, office_id, customer_id, deal_type, created_at, updated_at)
                   VALUES ('req-x', 'office-b', 'customer-a', 'sale', 'now', 'now')"""
            )

    def test_invalid_membership_role_is_rejected(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO office_memberships
                   (office_id, user_id, role, created_at)
                   VALUES ('office-b', 'user-a', 'superadmin', 'now')"""
            )

    def test_membership_cannot_be_referenced_across_offices(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO audit_events
                   (id, office_id, actor_user_id, event_type, entity_type, entity_id, created_at)
                   VALUES ('audit-x', 'office-b', 'user-a', 'test', 'test', 'x', 'now')"""
            )

    def test_only_one_owner_is_allowed_per_office(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO office_memberships
                   (office_id, user_id, role, created_at)
                   VALUES ('office-a', 'user-b', 'owner', 'now')"""
            )

    def test_different_offices_can_have_different_owners(self):
        self.db.execute(
            """INSERT INTO office_memberships
               (office_id, user_id, role, created_at)
               VALUES ('office-b', 'user-b', 'owner', 'now')"""
        )

    def test_invalid_deal_type_is_rejected(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO properties
                   (id, office_id, property_code, deal_type, property_type, created_at, updated_at)
                   VALUES ('bad', 'office-a', 'A-002', 'unknown', 'apartment', 'now', 'now')"""
            )

    def test_sensitive_child_records_restrict_parent_deletion(self):
        self.insert_property("office-a", "property-a", "A-001")
        self.db.execute(
            """INSERT INTO property_media
               (id, office_id, property_id, telegram_file_id, created_at)
               VALUES ('media-a', 'office-a', 'property-a', 'file-ref', 'now')"""
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "DELETE FROM properties WHERE office_id = 'office-a' AND id = 'property-a'"
            )


    def test_duplicate_source_telegram_message_is_rejected_for_same_property(self):
        self.insert_property("office-a", "property-a", "A-001")
        values = ("media-a", "office-a", "property-a", "file-a", "photo", "900", 0, "now", "tg-100", 42)
        self.db.execute("""INSERT INTO property_media
            (id, office_id, property_id, telegram_file_id, media_kind, archive_message_id, position, created_at, source_chat_id, source_message_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""", values)
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("""INSERT INTO property_media
                (id, office_id, property_id, telegram_file_id, media_kind, archive_message_id, position, created_at, source_chat_id, source_message_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                ("media-b", "office-a", "property-a", "file-b", "photo", "901", 1, "now", "tg-100", 42))

    def test_same_telegram_message_can_be_used_for_different_properties(self):
        self.insert_property("office-a", "property-a", "A-001")
        self.insert_property("office-a", "property-b", "A-002")
        for media_id, property_id in (("media-a", "property-a"), ("media-b", "property-b")):
            self.db.execute("""INSERT INTO property_media
                (id, office_id, property_id, telegram_file_id, media_kind, archive_message_id, position, created_at, source_chat_id, source_message_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (media_id, "office-a", property_id, "file-" + media_id, "photo", "900", 0, "now", "tg-100", 42))

    def test_source_message_idempotency_index_exists(self):
        indexes = {row[1] for row in self.db.execute("PRAGMA index_list('property_media')")}
        self.assertIn("idx_property_media_source_message", indexes)
    def test_media_listing_index_covers_office_property_order(self):
        indexes = {row[1] for row in self.db.execute("PRAGMA index_list('property_media')")}
        self.assertIn("idx_property_media_office_property_position_created", indexes)

    def test_active_property_matching_index_exists(self):
        indexes = {row[1] for row in self.db.execute("PRAGMA index_list('properties')")}
        self.assertIn("idx_properties_office_status_deal_updated", indexes)

    def test_media_listing_query_uses_composite_index(self):
        plan = self.db.execute(
            """EXPLAIN QUERY PLAN
               SELECT id, property_id, telegram_file_id, media_kind, archive_message_id, position, created_at
               FROM property_media
               WHERE office_id = ? AND property_id = ?
               ORDER BY position ASC, created_at ASC""",
            ("office-a", "property-a"),
        ).fetchall()
        self.assertTrue(any("idx_property_media_office_property_position_created" in str(row) for row in plan), plan)

    def test_active_property_matching_query_uses_composite_index(self):
        plan = self.db.execute(
            """EXPLAIN QUERY PLAN
               SELECT id, property_code, deal_type, property_type, area_sqm,
                      neighborhood, bedrooms, price_total_irr, mortgage_irr, rent_monthly_irr
               FROM properties
               WHERE office_id = ? AND status = 'active' AND deal_type = ?
               ORDER BY updated_at DESC LIMIT 200""",
            ("office-a", "sale"),
        ).fetchall()
        self.assertTrue(any("idx_properties_office_status_deal_updated" in str(row) for row in plan), plan)


    def test_telegram_media_ingest_claim_is_unique_per_source_message_and_property(self):
        self.insert_property("office-a", "property-a", "A-001")
        values = ("office-a", "property-a", "tg-100", 42, "pending", "lease-a",
                  "2099-01-01T00:00:00Z", "now", "now")
        self.db.execute("""INSERT INTO telegram_media_ingest
            (office_id, property_id, source_chat_id, source_message_id, status,
             lease_token, lease_expires_at, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""", values)
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("""INSERT INTO telegram_media_ingest
                (office_id, property_id, source_chat_id, source_message_id, status,
                 lease_token, lease_expires_at, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                ("office-a", "property-a", "tg-100", 42, "pending", "lease-b",
                 "2099-01-01T00:00:00Z", "now", "now"))

    def test_telegram_media_ingest_requires_valid_pending_or_completed_state(self):
        self.insert_property("office-a", "property-a", "A-001")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("""INSERT INTO telegram_media_ingest
                (office_id, property_id, source_chat_id, source_message_id, status,
                 created_at, updated_at)
                VALUES ('office-a', 'property-a', 'tg-100', 42, 'pending', 'now', 'now')""")

    def test_telegram_media_ingest_rejects_cross_office_property(self):
        self.insert_property("office-b", "property-b", "B-001")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("""INSERT INTO telegram_media_ingest
                (office_id, property_id, source_chat_id, source_message_id, status,
                 lease_token, lease_expires_at, created_at, updated_at)
                VALUES ('office-a', 'property-b', 'tg-100', 42, 'pending',
                        'lease-a', '2099-01-01T00:00:00Z', 'now', 'now')""")

    def test_guided_registration_session_accepts_creating_state(self):
        self.db.execute(
            """INSERT INTO property_registration_sessions
               (telegram_user_id, office_id, callback_token, step, draft_json, created_at, updated_at, expires_at)
               VALUES ('tg-100', 'office-a', 'creating-token', 'creating', '{}', 'now', 'now', '2099-01-01')"""
        )

    def test_guided_registration_session_requires_existing_office(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO property_registration_sessions
                   (telegram_user_id, office_id, callback_token, step, draft_json, created_at, updated_at, expires_at)
                   VALUES ('tg-100', 'missing-office', 'token-a', 'deal_type', '{}', 'now', 'now', '2099-01-01')"""
            )

    def test_guided_registration_session_rejects_invalid_step(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO property_registration_sessions
                   (telegram_user_id, office_id, callback_token, step, draft_json, created_at, updated_at, expires_at)
                   VALUES ('tg-100', 'office-a', 'token-a', 'unknown', '{}', 'now', 'now', '2099-01-01')"""
            )

    def test_guided_registration_session_property_must_belong_to_same_office(self):
        self.insert_property("office-b", "property-b", "B-001")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO property_registration_sessions
                   (telegram_user_id, office_id, callback_token, property_id, step, draft_json, created_at, updated_at, expires_at)
                   VALUES ('tg-100', 'office-a', 'token-a', 'property-b', 'photos', '{}', 'now', 'now', '2099-01-01')"""
            )

    def test_guided_registration_callback_token_is_unique(self):
        self.db.execute(
            """INSERT INTO property_registration_sessions
               (telegram_user_id, office_id, callback_token, step, draft_json, created_at, updated_at, expires_at)
               VALUES ('tg-100', 'office-a', 'same-token', 'deal_type', '{}', 'now', 'now', '2099-01-01')"""
        )
        self.db.execute(
            """INSERT INTO property_registration_sessions
               (telegram_user_id, office_id, callback_token, step, draft_json, created_at, updated_at, expires_at)
               VALUES ('tg-200', 'office-b', 'different-token', 'deal_type', '{}', 'now', 'now', '2099-01-01')"""
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO property_registration_sessions
                   (telegram_user_id, office_id, callback_token, step, draft_json, created_at, updated_at, expires_at)
                   VALUES ('tg-300', 'office-b', 'same-token', 'deal_type', '{}', 'now', 'now', '2099-01-01')"""
            )


if __name__ == "__main__":
    unittest.main()
