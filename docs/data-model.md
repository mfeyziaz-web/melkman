# Data Model — Phase 1

## Tenant boundary

MELKMAN is multi-office. All office-owned entities use a composite key containing office_id. Child records use composite foreign keys so that a property, customer, task, or interaction from one office cannot be attached to a record from another office.

The application must still authorize every operation against an active office_memberships row; database constraints are a second line of defense, not a replacement for authorization.

## Main entities

- offices: independent real-estate businesses and their timezone.
- users: Telegram identity only; profile data is minimized.
- office_memberships: user-to-office relationship and role.
- properties: property facts, deal type, lifecycle status, and encrypted private address/owner fields.
- property_media: Telegram file IDs and archive message references; no binary media in D1.
- customers: customer category, encrypted name/contact/notes, and consent timestamp.
- customer_requirements: one or more property searches per customer.
- interactions: calls, messages, viewings, offers, and notes.
- tasks: assigned follow-ups and due dates.
- audit_events: traceable changes without copying sensitive values into audit metadata.

## Privacy and encryption

Columns ending in _ciphertext are intended to contain authenticated-encryption output from the application layer. Encryption implementation and key rotation must be completed before storing real customer or owner data. Never put plaintext names, phone numbers, addresses, identity documents, OTPs, or secrets into audit metadata.

phone_lookup_hmac is a keyed digest used only for within-office duplicate lookup; it must be generated with a secret key, not an ordinary unsalted hash. It must not be used as a cross-office identifier.

## Money and units

- All money fields are integer IRR (rials), not toman.
- UI input/output may display toman, but conversion must happen in one tested domain utility.
- Area is square metres.
- Rent and mortgage are separate values; do not silently infer one from the other.

## Lifecycle

A property starts as draft. Only an authorized office member can activate it. Reserved, sold, rented, and archived states must be explicit transitions with an audit event. A customer can have multiple requirement records over time.

## Migration

The first migration is at migrations/0001_init.sql. It is a schema file only; it has not been applied to any Cloudflare database. Create a dedicated MELKMAN D1 database only after confirming the free-tier impact and ensuring no unrelated resource is touched.
