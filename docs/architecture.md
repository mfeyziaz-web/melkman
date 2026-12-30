# MELKMAN — Initial Architecture

## Product direction

MELKMAN is a Telegram-first operating system for Iranian real-estate agencies. The first release prioritizes property records, customer CRM, matching, follow-up, and office workflows. Divar integration is an optional adapter and must use authorized official access.

## Fixed infrastructure constraints

- GitHub: source control, reviews, CI, and release history.
- Cloudflare Workers: API and webhook runtime.
- Cloudflare D1: structured operational data, after the schema and free-tier limits are validated.
- Telegram Bot API: primary user interface and private archive for non-sensitive large files and property media.
- Telegram file IDs are references, not a substitute for application metadata.
- No paid service, billing activation, or deployment is allowed without explicit approval.
- Never alter Cloudflare resources belonging to other projects.

## Logical components

1. Telegram adapter — commands, callbacks, identity mapping, and outbound notifications.
2. Application API — authorization, validation, office isolation, and use cases.
3. Property domain — property records, status, media references, and listing drafts.
4. CRM domain — customer profiles, needs, interactions, and follow-up tasks.
5. Matching engine — explainable property/customer fit scoring.
6. Listing adapter — authorized publishing and message capabilities only when official access is granted.
7. Admin and audit — roles, activity history, configuration, and operational review.

## Initial deployment shape

Telegram Bot API → Cloudflare Worker (melkman-api) → D1 (structured records)  
                                             ↘ private Telegram archive (media)

No Cloudflare resource is created by committing this scaffold. Bindings and deployment are deferred until the account's free-tier constraints and resource isolation are checked.

## Data isolation

Every business record must carry an office_id. All reads and writes must be scoped by the authenticated user's office membership. Cross-office access must be denied by default and covered by tests.

## Storage policy

- D1: IDs, property/customer fields, statuses, permissions, audit events, Telegram file IDs.
- Telegram private archive: property photos and large non-sensitive attachments.
- Do not store national ID images, passwords, OTPs, payment credentials, or other sensitive identity documents in Telegram archive.
- Do not store bot tokens or API credentials in Git; use Cloudflare secrets only after an approved deployment.

## Delivery sequence

1. Repository scaffold and architecture baseline.
2. Domain model and D1 schema.
3. Authentication, office membership, and roles.
4. Telegram bot command/webhook adapter.
5. Property and customer workflows.
6. Matching and follow-up automation.
7. Media archive workflow.
8. Authorized listing integrations and production hardening.


## Production deployment gate

- Production deployment is manual only through the GitHub Actions workflow `.github/workflows/deploy.yml`.
- The operator must type `DEPLOY` when manually starting the workflow. Pushes and pull requests never deploy production.
- Before running it, add a narrowly scoped Cloudflare API token as the GitHub Actions repository secret `CLOUDFLARE_API_TOKEN`. Do not paste the token into chat or commit it.
- The workflow runs the full test suite and a Wrangler dry run before deployment.
- The workflow targets only the Worker named `melkman-api` in this repository's `wrangler.jsonc` and binds the already-existing dedicated `melkman-db` D1 database. It does not create, migrate, or modify other projects' resources.
- Telegram secrets (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, and `TELEGRAM_ARCHIVE_CHAT_ID`) must be configured separately on the dedicated Worker before enabling the Telegram webhook. Never store them in GitHub workflow YAML or source code.
- No deployment is triggered by adding this workflow. The first production deployment remains an explicit manual action.
