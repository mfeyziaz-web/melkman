# Customer Data Safety Gate

## Encryption implementation

- Customer name, phone, and notes are encrypted independently with AES-256-GCM using Web Crypto.
- Each field receives a fresh 96-bit random nonce and a 128-bit authentication tag.
- Legacy envelope format: `v1.<nonce-base64url>.<ciphertext-and-tag-base64url>`.
- Key-identified envelope format: `v2.<key-id>.<nonce-base64url>.<ciphertext-and-tag-base64url>`.
- Additional authenticated data binds each ciphertext to MELKMAN, the customer entity, the office ID, and the field name. Copying ciphertext between offices or fields therefore fails authentication.
- Phone lookup uses HMAC-SHA-256 with a separate key; the digest is stored as 64-character hexadecimal. It is not a plain hash.
- Encryption and HMAC keys must be supplied as runtime secrets; never commit them or store them in D1.

## Keyring requirements

- The encryption keyring contains an `activeKeyId` and a map of retained key IDs to base64url-encoded 32-byte AES keys.
- An optional `legacyKeyId` identifies the key used by legacy `v1` envelopes, which do not carry a key ID.
- The phone lookup HMAC key is independent from every encryption key and must be at least 32 random bytes.
- Keep old encryption keys available until all records are migrated and independently verified. Do not remove an old key merely because a new key is active.
- No Worker-secret parser, secret values, or production keyring have been configured yet.

## Rotation implementation status

- A bounded, office-scoped batch rotation service is implemented.
- The service checks that the caller is an active owner or admin of the same office before reading customer rows.
- Updates use optimistic concurrency guards for ciphertext and phone lookup digest fields; a batch is rejected if a row changed concurrently.
- The service re-encrypts name, phone, and notes and recalculates the phone HMAC using the supplied new lookup key.
- This is not yet a complete production rotation workflow: persistent progress state, independent post-migration verification, resumability across failures, and tested rollback/recovery are still pending.

## Production release gates

Before any real customer data is accepted:

- Add and review a Worker-secret keyring parser; configure secrets only on the dedicated MELKMAN Worker.
- Add a narrowly scoped application adapter that encrypts plaintext in memory and passes only ciphertext plus keyed digest to the customer service.
- Add an explicit role-checked detail retrieval/decryption path. Keep decryption out of list/search outputs and logs.
- Complete rotation progress tracking, verification, rollback, and recovery procedures.
- Record consent only when it has actually been obtained.
- Define retention, export, correction, and deletion procedures.
- Review threat model, backup exposure, and operational recovery.

## Current Telegram scope

Customer service, crypto, and the bounded rotation service are repository-level components only. No Telegram command accepts customer name, phone, or notes yet. No Worker has been deployed for this workflow and no production customer data has been stored. This remains blocked until all release gates above are completed and reviewed.
