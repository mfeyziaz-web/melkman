# Divar / Kenar integration boundary

This module contains a provider-neutral Divar adapter and a deliberately isolated Kenar assets API client.

## Official read-only assets endpoints

The current official Kenar SDK documentation lists these endpoints:

- `GET /v1/open-platform/assets/category` — category options (`categories[]`, each with `slug` and `display`).
- `GET /v1/open-platform/assets/city` — city options (`cities[]`, each with `slug` and `display`).
- `GET /v1/open-platform/assets/submit-schema/{category_slug}` — category submission schema, returned in `var_schema`.

The official SDK documents API-key authentication for these endpoints. This repository does not assume the API-key header format or provision credentials. A caller must supply approved headers to `createKenarAssetsClient`; credentials are not persisted by this client.

## Safety rules

- The base URL is fixed to `https://open-api.divar.ir`; redirects are rejected.
- Category slugs must be validated and obtained from the category endpoint. Do not hardcode guessed slugs.
- API responses are validated before use. Malformed payloads fail closed.
- The submit-schema validator currently supports only an explicit subset of the documented JSON Schema shape. Unsupported keywords or field constructs must be implemented and tested before production use.
- Tests use mocked responses. There is no live API call in CI.
- This module only reads assets/schema. It does not publish, edit, delete, or message on Divar.
- No D1 token storage, OAuth flow, Worker secret, production deployment, or migration is part of this foundation.

## Activation prerequisites

Before enabling live requests, verify in the Divar/Kenar developer account:
1. The application has approved API access and the exact authentication method/header.
2. Required permissions and account/business eligibility.
3. Whether access, request volume, publication or other actions incur charges.
4. Any applicable rate limits and data-use terms.

If access or any required action would incur a charge, stop and obtain explicit approval before configuring credentials or enabling it.
