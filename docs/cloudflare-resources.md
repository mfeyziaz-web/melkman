# MELKMAN Cloudflare resources

## Dedicated D1 database

- Name: `melkman-db`
- Binding: `DB`
- Jurisdiction: `eu`
- Primary region hint: Western Europe
- Database ID is configured in `wrangler.jsonc`.

This database was created specifically for MELKMAN. It is separate from all pre-existing project databases. The initial schema migration has **not** been applied yet.

## Deployment gate

The Worker has not been deployed or changed in production. Deployment remains blocked until the Telegram bot token and webhook secret are configured as Worker secrets through a secure channel, and the final pre-deployment review is complete. Never commit secret values.

## Cost guard

The database was created within the currently documented Workers Free D1 allowance: up to 10 databases, 5 GB total account storage, 5 million rows read per day, and 100,000 rows written per day. The account had five existing D1 databases before this creation. Exceeding daily free read/write limits causes D1 queries to fail until the daily reset; it does not automatically upgrade the account. No paid plan or billing subscription was activated.
