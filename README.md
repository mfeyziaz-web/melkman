# MELKMAN

**MELKMAN** is a Telegram-first real-estate operations platform for Iranian agencies.

The initial product focuses on property records, customer CRM, matching, follow-up, and office workflows. Any Divar integration will use official, authorized access only.

## Technology

- GitHub for source control and CI
- Cloudflare Workers for the API and webhook runtime
- Cloudflare D1 for structured records (after free-tier validation)
- Telegram Bot API for the user interface and private storage of non-sensitive media

## Development

Requirements: Node.js 22+ and npm.

```bash
npm install
npm run types
npm run check
npm run dev
```

The Wrangler configuration is local-development scaffolding. It does not create or deploy a Cloudflare resource by itself.

## Project documents

- [Customer data protection](docs/customer-privacy.md)

- [Initial architecture](docs/architecture.md)
- [Development roadmap](docs/roadmap.md)

## Cost and safety rules

- Free-tier infrastructure only; no paid activation or billing changes.
- Do not deploy until the exact MELKMAN resources and free-tier impact are reviewed.
- Never modify Cloudflare resources or GitHub repositories belonging to other projects.
- Never commit secrets, OTPs, passwords, or identity documents.
