# MELKMAN Roadmap

## Phase 0 — Foundation
- [x] Independent repository, Worker scaffold, architecture and CI.
- [x] D1 initial schema and automated SQLite schema tests.
- [x] Secure Telegram webhook validation and request limits.
- [x] CI runs 16, 17, and 18 passed.
- [ ] Verify local build/typecheck in a reproducible environment.

## Phase 1 — Data foundation
- [x] Office, user, membership, property, customer, interaction, task, and media-reference schema.
- [x] Composite office-level foreign keys and schema tests.
- [ ] Review indexes and query patterns.
- [ ] Add migration execution only after a dedicated MELKMAN D1 database is verified.

## Phase 2 — Office onboarding and access
- [x] Add Telegram commands for office creation and listing memberships.
- [x] New office creator receives owner membership.
- [ ] Add explicit authorization checks to every office operation.
- [ ] Add invitation and member-management flows.
- [ ] Add audit events for administrative changes.

## Phase 3 — Telegram workflows
- [x] /start and /help.
- [x] /newoffice and /myoffices handlers (require DB binding).
- [x] Webhook secret verification, body limit, and outbound timeout.
- [ ] Configure dedicated D1 binding after account resource review.
- [ ] Add role-aware menus and property/customer workflows.
- [ ] Add private media archive using Telegram file IDs.

## Phase 4 — Matching and listings
- [ ] Explainable property/customer matching.
- [ ] Draft listing text and media selection.
- [ ] Authorized Divar/Kenar integration assessment.
- [ ] Publish/status/message features only where official permissions allow.

## Release gates
- No deployment until exact MELKMAN Cloudflare resources and free-tier impact are reviewed.
- No paid activation or billing changes.
- No changes to unrelated projects or repositories.
- Secrets never enter source control.
- All tenant-sensitive operations require tests.
