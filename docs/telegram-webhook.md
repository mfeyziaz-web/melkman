# Telegram webhook setup and security

This document describes the MELKMAN Worker webhook. It does not configure or deploy a live bot.

## Required Worker secrets

Configure these only on the dedicated MELKMAN Worker after confirming the Worker belongs to this project:

- `TELEGRAM_BOT_TOKEN`: token issued by BotFather.
- `TELEGRAM_WEBHOOK_SECRET`: a separately generated random secret (1–256 characters, using Telegram's supported header-safe characters).
- `TELEGRAM_WEBHOOK_SETUP_SECRET`: a separate high-entropy administrative credential used only to authorize the one-time/manual webhook bootstrap route. Use a different value from the Telegram webhook secret.

Never place either value in source files, commits, screenshots, issue comments, or chat messages.

## Webhook endpoint

The Worker route is:

`POST /telegram/webhook`

Telegram must send the secret in the `X-Telegram-Bot-Api-Secret-Token` header. Requests without the matching secret are rejected. The endpoint accepts JSON only through the request parser and limits the body to 64 KiB.

The guided property registration flow supports private-chat office selection, inline-button choices, a review/confirm step, and photo attachment to the confirmed draft. It retains the legacy text commands. Webhook registration must include both `message` and `callback_query` updates.

Guided registration checks active writable office membership on session creation and on state persistence. It is not enabled in group chats. The legacy command handlers remain available through the existing webhook dispatch.

## Safe webhook registration

After the Worker has been deployed with all three secrets, the bootstrap route requires the `x-melkman-setup-secret` request header. It rejects missing or incorrect credentials before contacting Telegram. The credential must be configured as a Worker secret and as the GitHub Actions repository secret `TELEGRAM_WEBHOOK_SETUP_SECRET` for the manual workflow.

`https://melkman-api.mfeyziaz-c21.workers.dev/telegram/register-webhook`

The manually dispatched GitHub Actions workflow sends the setup credential in the header without printing it. The Worker uses the bot token and Telegram webhook secret internally. It first checks Telegram's current webhook. If the exact MELKMAN URL is already configured, it returns an idempotent success. If a different non-empty webhook URL exists, it refuses to overwrite it. If no webhook exists, it registers only the fixed MELKMAN URL, permits message and callback-query updates, and preserves pending updates.

The route never returns or logs any secret. It is POST-only, requires the separate setup credential, and cannot accept a caller-supplied webhook URL. Its only effect is setting the bot webhook to the fixed MELKMAN endpoint. A successful response confirms Telegram accepted the registration; verify the bot separately by sending it `/start`.

## Operational safeguards

- Telegram API requests have an 8-second timeout.
- Telegram response bodies are not returned to webhook callers.
- The Worker must be deployed and its webhook registered separately; neither action has been performed by this repository change.
- Do not register a webhook until the correct MELKMAN Worker, secrets, and free-tier impact have been verified.
- Never reuse or alter a Worker belonging to another project.


## Webhook registration safety

- The bootstrap endpoint accepts POST only and always uses the fixed MELKMAN webhook URL.
- It refuses to overwrite a different non-empty webhook URL.
- If the intended URL is already configured, it returns immediately without calling Telegram's setWebhook again.
- The bootstrap endpoint is publicly reachable but rejects requests unless the separate setup credential matches. Keep that credential private and rotate it if exposed.
- The setup credential is intentionally not the Telegram webhook secret, so it can be rotated independently without changing Telegram's webhook configuration.
