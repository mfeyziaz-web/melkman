# MELKMAN Roadmap

## Phase 0 — Foundation
- [x] Confirm independent repository.
- [x] Confirm GitHub connection and repository write access.
- [x] Add TypeScript/Cloudflare Worker scaffold.
- [x] Document architecture and safety boundaries.
- [x] Add automated D1 schema tests and GitHub Actions CI workflow.
- [ ] Execute CI and resolve any failures (latest schema constraint fix committed; rerun pending).
- [ ] Verify local build/typecheck in a reproducible environment.

## Phase 1 — Data foundation
- [x] Define office, user, role, property, customer, interaction, task, and media-reference entities.
- [x] Draft D1 migration with composite office-level foreign keys.
- [ ] Add seed fixtures and schema tests.
- [ ] Review indexes and query patterns.

## Phase 2 — Core CRM
- [ ] Office/user onboarding and authorization.
- [ ] Property CRUD and status lifecycle.
- [ ] Customer needs and contact history.
- [ ] Search and filters.
- [ ] Audit trail.

## Phase 3 — Telegram workflows
- [ ] Secure webhook verification.
- [ ] Role-aware menus and commands.
- [ ] Property/customer registration flows.
- [ ] Notifications and follow-up reminders.
- [ ] Private media archive using Telegram file IDs.

## Phase 4 — Matching and listings
- [ ] Explainable property/customer matching.
- [ ] Draft listing text and media selection.
- [ ] Authorized Divar/Kenar integration assessment.
- [ ] Publish/status/message features only where official permissions allow.

## Release gates
- No deployment until the exact MELKMAN Cloudflare resources and free-tier impact are reviewed.
- No paid activation or billing changes.
- No changes to unrelated projects or repositories.
- Secrets never enter source control.
- All tenant-sensitive operations require tests.
