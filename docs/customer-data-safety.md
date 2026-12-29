# Customer Data Safety Gate

## Encryption implementation

- Customer name, phone, and notes are encrypted independently with AES-256-GCM using Web Crypto.
- Each field receives a fresh 96-bit random nonce and a 128-bit authentication tag.
- The versioned envelope format is `v1.<nonce-base64url>.<ciphertext-and-tag-base64url>`.
- Additional authenticated data binds each envelope to MELKMAN, the customer entity, the office ID, and the field name. Copying ciphertext between offices or fields therefore fails authentication.
- Phone lookup uses HMAC-SHA-256 with a separate key; the digest is stored as 64-character hexadecimal. It is not a plain hash.
- Encryption and HMAC keys are supplied as runtime secrets; they must never be committed or stored in D1.

## Runtime secret format

Before any real customer data is accepted, configure these secrets only on the dedicated MELKMAN Worker:

- `CUSTOMER_DATA_ENCRYPTION_KEY`: base64url-encoded 32 random bytes.
- `CUSTOMER_PHONE_LOOKUP_KEY`: base64url-encoded independent random key of at least 32 bytes.

Do not reuse the same key for encryption and lookup. Do not generate keys in source code or commit them to GitHub. No secrets have been configured by this change and no Worker has been deployed.

## Remaining production gates

- Add key identifiers and a tested key-rotation/migration procedure before storing production data. The current `v1` envelope assumes one active encryption key and does not yet support rotation.
- Add a narrowly scoped Telegram/application adapter that encrypts plaintext in memory and passes only ciphertext plus keyed digest to the customer service.
- Keep decryption out of list/search outputs and logs; add an explicit role-checked detail retrieval path before exposing contact information.
- Record consent only when it has actually been obtained.
- Define retention, export, correction, and deletion procedures.
- Review threat model, backup exposure, and operational recovery before production onboarding.

## Current Telegram scope

Customer service and crypto are repository-level components only. No Telegram command accepts customer name, phone, or notes yet. This is intentional until key rotation, secret configuration, and detail-access controls are complete.
