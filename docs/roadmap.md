# MELKMAN Roadmap

## Phase 0 — Foundation
- [x] Independent repository, Worker scaffold, architecture and CI.
- [x] D1 initial schema and automated SQLite schema tests.
- [x] Secure Telegram webhook validation and request limits.
- [x] CI runs 16–29 passed.

## Phase 1 — Data foundation
- [x] Office, user, membership, property, customer, interaction, task, and media-reference schema.
- [x] Composite office-level foreign keys and schema tests.
- [x] Dedicated MELKMAN D1 database created in EU jurisdiction.
- [x] Initial migration applied to the dedicated database and table/index inventory verified.
- [x] Database constraint for a single owner per office added and covered by schema tests.
- [ ] Review indexes and query patterns under representative workload.\n- [x] Add property service validation and automated tests.

## Phase 2 — Office onboarding and access
- [x] Add Telegram commands for office creation and listing memberships.
- [x] New office creator receives owner membership.
- [x] Invitation and member role-management commands.
- [x] Audit events for office creation, invitations, acceptance, and role changes.
- [x] Add explicit authorization checks to property create/list/status operations, with office-scoped queries.
- [ ] Add invitation expiry and revocation.
- [x] Add unit tests for role policy decisions (read, property write, invitation, role change).

## Phase 3 — Telegram workflows
- [x] /start and /help.
- [x] /newoffice and /myoffices handlers.
- [x] Webhook secret verification, body limit, and outbound timeout.
- [x] Dedicated D1 binding added to Worker configuration.
- [ ] Configure Telegram secrets securely and deploy the Worker.
- [x] Add initial role-aware property workflows (create draft, list, status update).\n- [x] Add tenant-scoped customer service foundations with encrypted-field-only input and access tests.\n- [x] Implement AES-256-GCM field encryption and separate HMAC-SHA-256 phone lookup digest with automated tests.
- [x] Add key-identified encryption envelopes and old-key selection support.
- [ ] Implement controlled key-rotation/migration jobs, verification, and rollback before production customer records.
- [ ] Configure dedicated Worker secrets and complete security review before real customer onboarding.\n- [ ] Add Telegram customer workflows after the encryption release gate passes.\n- [x] Add richer property editing/search.
- [ ] Add private media archive using Telegram file IDs.

## Phase 4 — Matching and listings
- [ ] Explainable property/customer matching.
- [ ] Draft listing text and media selection.
- [ ] Authorized Divar/Kenar integration assessment.
- [ ] Publish/status/message features only where official permissions allow.

## Release gates
- No paid activation or billing changes.
- No changes to unrelated projects or repositories.
- Secrets never enter source control.
- All tenant-sensitive operations require tests.
