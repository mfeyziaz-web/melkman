# MELKMAN Cloudflare resources

## Dedicated D1 database

- Name: `melkman-db`
- Binding: `DB`
- Database ID: `c323dec6-8b6e-4b59-87a5-c48065d3796a`
- Jurisdiction: `eu`
- Primary region hint: Western Europe
- Configured in `wrangler.jsonc`.

The database was created specifically for MELKMAN. It is separate from all pre-existing project databases. The initial schema migration `0001_init.sql` has been applied successfully and verified. The database currently contains the initial office, membership, property, customer, task, interaction, media-reference, audit and index structures. No customer data has been inserted.

## Deployment gate

The Worker has not been deployed or changed in production. Deployment remains deferred until the Telegram bot token and webhook secret are configured as Worker secrets through a secure channel, followed by a final pre-deployment review. Never commit secret values.

## Cost guard

The database was created within the currently documented Workers Free D1 allowance: up to 10 databases, 5 GB total account storage, 5 million rows read per day, and 100,000 rows written per day. The account had five existing D1 databases before this creation. Exceeding daily free read/write limits causes D1 queries to fail until the daily reset; it does not automatically upgrade the account. No paid plan or billing subscription was activated.
