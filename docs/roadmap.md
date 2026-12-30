# MELKMAN Roadmap

## Phase 0 — Foundation
- [x] Independent repository, Worker scaffold, architecture and CI.
- [x] D1 initial schema and automated SQLite schema tests.
- [x] Secure Telegram webhook validation and request limits.
- [x] CI baseline and automated regression workflow.

## Phase 1 — Data foundation
- [x] Office, user, membership, property, customer, interaction, task, and media-reference schema.
- [x] Composite office-level foreign keys and schema tests.
- [x] Dedicated MELKMAN D1 database created in EU jurisdiction.
- [x] Initial migration applied to the dedicated database and table/index inventory verified.
- [x] Database constraint for a single owner per office added and covered by schema tests.
- [x] Add property/media composite indexes; migration 0003 applied and verified in the dedicated D1 database.
- [x] Add automated query-plan tests for the new indexes.
- [ ] Review indexes and query patterns under representative real-world workload.
- [x] Add property service validation and automated tests.

## Phase 2 — Office onboarding and access
- [x] Add Telegram commands for office creation and listing memberships.
- [x] New office creator receives owner membership.
- [x] Invitation and member role-management commands.
- [x] Audit events for office creation, invitations, acceptance, and role changes.
- [x] Add explicit authorization checks to property create/list/status operations, with office-scoped queries.
- [ ] Add invitation expiry and revocation.
- [x] Add unit tests for role policy decisions (read, property write, invitation, role change).

## Phase 3 — Telegram workflows and customer data
- [x] /start and /help.
- [x] /newoffice and /myoffices handlers.
- [x] Webhook secret verification, body limit, and outbound timeout.
- [x] Dedicated D1 binding added to Worker configuration.
- [ ] Configure Telegram secrets securely and deploy the Worker.
- [x] Add initial role-aware property workflows (create draft, list, status update).
- [x] Add richer property editing/search.
- [x] Add tenant-scoped customer service foundations with encrypted-field-only input and access tests.
- [x] Implement AES-256-GCM field encryption and separate HMAC-SHA-256 phone lookup digest with automated tests.
- [x] Add key-identified encryption envelopes and old-key selection support.
- [x] Add bounded customer encryption batch rotation with office scoping, optimistic concurrency guards, and owner/admin authorization.
- [ ] Add rotation progress state, post-migration verification, and tested rollback/recovery procedure.
- [ ] Add Worker-secret keyring parser and configure dedicated secrets securely.
- [ ] Add role-checked customer detail/decryption path; never expose PII in list/search outputs or logs.
- [ ] Complete consent, retention, export, correction, and deletion procedures.
- [ ] Add Telegram customer workflows only after all customer-data release gates pass.
- [x] Add office-scoped property media reference service and automated access tests.
- [x] Implement Telegram private-channel photo copy flow and persist returned file IDs only after archive confirmation.
- [x] Add office-scoped Telegram command to view saved property photos with access tests.
- [ ] Configure the private archive channel ID as a Worker secret and verify an end-to-end upload after deployment.

## Phase 4 — Matching and listings
- [x] Customer requirement capture and validation (office-scoped service, structured filters, and Telegram commands).
- [x] Add explainable property/customer matching with office-scoped queries, weighted criteria, and Telegram results.
- [ ] Calibrate match weights with real agency feedback before using scores for business decisions.
- [x] Generate Persian listing-text drafts from recorded property fields with office membership checks; media selection remains pending.
- [ ] Authorized Divar/Kenar integration assessment.
- [ ] Publish/status/message features only where official permissions allow.

## Release gates
- No paid activation or billing changes.
- No changes to unrelated projects or repositories.
- Secrets never enter source control.
- All tenant-sensitive operations require tests.
- No production customer data or deployment until encryption, access, recovery, and consent gates pass.
