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
- [ ] Review indexes and query patterns under representative workload.

## Phase 2 — Office onboarding and access
- [x] Add Telegram commands for office creation and listing memberships.
- [x] New office creator receives owner membership.
- [x] Invitation and member role-management commands.
- [x] Audit events for office creation, invitations, acceptance, and role changes.
- [ ] Add explicit authorization checks to every future office data operation.
- [ ] Add invitation expiry and revocation.
- [x] Add unit tests for role policy decisions (read, property write, invitation, role change).

## Phase 3 — Telegram workflows
- [x] /start and /help.
- [x] /newoffice and /myoffices handlers.
- [x] Webhook secret verification, body limit, and outbound timeout.
- [x] Dedicated D1 binding added to Worker configuration.
- [ ] Configure Telegram secrets securely and deploy the Worker.
- [ ] Add role-aware menus and property/customer workflows.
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
