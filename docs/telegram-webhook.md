# Telegram webhook setup and security

This document describes the MELKMAN Worker webhook. It does not configure or deploy a live bot.

## Required Worker secrets

Configure these only on the dedicated MELKMAN Worker after confirming the Worker belongs to this project:

- `TELEGRAM_BOT_TOKEN`: token issued by BotFather.
- `TELEGRAM_WEBHOOK_SECRET`: a separately generated random secret (1–256 characters, using Telegram's supported header-safe characters).

Never place either value in source files, commits, screenshots, issue comments, or chat messages.

## Webhook endpoint

The Worker route is:

`POST /telegram/webhook`

Telegram must send the secret in the `X-Telegram-Bot-Api-Secret-Token` header. Requests without the matching secret are rejected. The endpoint accepts JSON only through the request parser and limits the body to 64 KiB.

The current starter bot handles text commands:

- `/start`
- `/help`

Other message types and updates without a supported text message are acknowledged and ignored. This is not yet a production CRM workflow and does not authenticate office membership or roles.

## Operational safeguards

- Telegram API requests have an 8-second timeout.
- Telegram response bodies are not returned to webhook callers.
- The Worker must be deployed and its webhook registered separately; neither action has been performed by this repository change.
- Do not register a webhook until the correct MELKMAN Worker, secrets, and free-tier impact have been verified.
- Never reuse or alter a Worker belonging to another project.
