# Customer Data Safety Gate

## Current implementation boundary

The customer service stores only opaque encrypted payloads in columns ending in `_ciphertext`. It does not accept a plaintext customer name or phone number. The Telegram command layer must not collect or store real customer personal data until the application encryption adapter is implemented and reviewed.

## Required before real customer onboarding

- Implement authenticated encryption (AES-GCM or an equivalent reviewed construction) with a versioned envelope format.
- Keep encryption keys only in Cloudflare Worker Secrets; never commit them to GitHub or place them in D1.
- Add key rotation/version handling and tests for tampering, wrong keys, and malformed envelopes.
- Generate `phone_lookup_hmac` with a separate secret key; never use an ordinary unsalted hash.
- Record consent only when the customer has actually provided it.
- Restrict customer detail access by office membership and role; avoid exposing ciphertext or contact data in list output and audit metadata.
- Define retention, export, correction, and deletion procedures before production use.

## Current Telegram scope

The initial customer service functions are repository-level building blocks only. They are not yet exposed as Telegram commands. This is intentional: no plaintext fallback or unencrypted customer capture is permitted.
