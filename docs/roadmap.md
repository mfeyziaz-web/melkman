# MELKMAN Roadmap

## Phase 0 — Foundation
- [x] Confirm independent repository.
- [x] Confirm GitHub connection and repository write access.
- [x] Add TypeScript/Cloudflare Worker scaffold.
- [x] Document architecture and safety boundaries.
- [x] Add automated D1 schema tests and GitHub Actions CI workflow.
- [x] Execute CI and resolve schema constraint failures (latest run passed).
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

## Phase 3 — Telegram workflows\n\nCurrent implementation: webhook endpoint validates Telegram's secret-token header and supports starter /start and /help replies. Bot token and webhook secret must be configured as Worker secrets before live use; no deployment or secret setup has been performed.
- [x] Implement Telegram webhook secret verification and safe request validation.
- [ ] Role-aware menus and commands (starter /start and /help commands implemented; role checks pending).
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
