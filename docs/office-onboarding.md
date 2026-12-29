# Office onboarding commands

The Telegram webhook supports the following initial office commands:

- `/newoffice Office name`: creates an office and grants the requesting Telegram user the `owner` role.
- `/myoffices`: lists offices where the Telegram user has a membership.
- `/start` and `/help`: show the command guide.

## Database requirement

Both onboarding commands require a D1 binding named `DB`. The binding is intentionally not present in `wrangler.jsonc` yet: no D1 database has been verified as dedicated to MELKMAN, and no Cloudflare resource should be created or modified before that review.

If DB is absent, commands return a clear not-configured response. The bot does not silently create databases or deploy resources.

## Access model

- Telegram sender ID is used as the account identity key; chat ID is only the reply destination.
- A newly created office assigns its creator the `owner` role.
- Membership records are stored in the existing office_memberships table.
- Office listing is scoped by the sender's Telegram identity.
- This is an onboarding foundation, not a complete authorization layer. Every future property, customer, finance, and administrative operation must independently verify active office membership and role before reading or writing office data.

## Safety

No OTP, national ID, password, or bot token is requested or stored by these commands. Office names are limited to 120 characters and database values are passed as bound SQL parameters.
