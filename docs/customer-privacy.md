# Customer data protection

## Encryption boundary

Customer names, phone numbers, and notes submitted through the Telegram bot are encrypted in the Worker process before they are written to D1. The `/newcustomer` command's `consent=yes` flag is an office operator's attestation that consent was obtained separately; it is not a direct confirmation by the customer and is not independent proof of consent. AES-256-GCM field encryption uses office and field context as authenticated associated data. Phone lookup uses a separate HMAC key. Customer list responses expose only record IDs, customer type, and status; they do not return plaintext personal data.

This does **not** make Telegram an end-to-end encrypted intake channel. Telegram receives the submitted message, and the bot/Worker processes its plaintext in memory. Do not send identity documents, bank details, passwords, or other highly sensitive material through the bot. The current CRM flow is intended for ordinary contact details only.

## Required Worker secret

Customer creation fails closed unless the Worker has a secret named `CUSTOMER_CRYPTO_CONFIG`. It must be added directly in the Cloudflare dashboard as a **Secret** for the dedicated `melkman-api` Worker. Never put its value in Git, an issue, a Telegram message, or this repository.

The secret value is a single-line JSON object with this shape:

```json
{
  "activeKeyId": "active",
  "keys": {
    "active": "<43-character-base64url-encoded-32-byte-AES-key>"
  },
  "phoneLookupKeyBase64Url": "<base64url-encoded-random-key-at-least-32-bytes>"
}
```

Generate the AES key and the phone lookup key independently using a cryptographically secure random generator. Do not reuse the same key for both purposes. Keep an offline, access-controlled backup of the keys: losing an encryption key makes the corresponding customer fields unrecoverable. Do not rotate or replace the active key without a reviewed migration and key-rotation plan.

For key rotation, retain the previous key in `keys` and set `legacyKeyId` to its ID while changing `activeKeyId` to the new key. The parser accepts at most 16 keys. A rotation is not complete until all records encrypted with the old key have been safely re-encrypted and verified.

## Operational safeguards

- Missing or malformed configuration prevents customer creation; no plaintext fallback is permitted.
- The office operator must obtain the customer's consent separately before using `consent=yes`; the bot does not currently collect customer confirmation directly.
- Customer create/status changes and their audit records are written in one D1 batch transaction.
- Audit metadata contains only event details, not customer names, phone numbers, or notes.
- Customer reads and writes are scoped to the selected office and checked against active membership.
- Do not enable customer creation in production until the secret has been added and tested without exposing its value.
