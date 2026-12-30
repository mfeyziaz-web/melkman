# Private Telegram media archive setup

MELKMAN stores property photos in a private Telegram channel and stores only the Telegram file ID and archive message ID in D1.

## One-time setup (not performed by CI)

1. Create a **private** Telegram channel dedicated to MELKMAN property photos.
2. Add the existing MELKMAN bot as an administrator with permission to post messages.
3. Keep the channel private. Do not use a public channel or a channel shared with unrelated projects.
4. Configure the channel ID as the Cloudflare Worker secret named `TELEGRAM_ARCHIVE_CHAT_ID`. The existing bot token remains a separate secret named `TELEGRAM_BOT_TOKEN`.
5. Do not put either secret in Git, source files, screenshots, or logs.

No secret, webhook, or Worker deployment is changed by this repository implementation. Configure the secret only after verifying that the target Worker is the dedicated MELKMAN Worker.

## Uploading a property photo

Send a photo directly to the bot with this exact caption:

`/addphoto OFFICE_UUID PROPERTY_UUID`

The bot checks that the sender is an active owner, admin, or agent in that office and that the property belongs to the same office. It then uses Telegram `sendPhoto` with the received photo's file ID to create a copy in the private archive. Unlike `copyMessage`, `sendPhoto` returns the full message object, including the archived photo's file ID and message ID. D1 is updated only after Telegram confirms the upload.

Only non-sensitive property photos are supported in this first release. Do not upload identity documents, personal records, access credentials, or photos containing sensitive personal information. Documents and videos are intentionally not enabled by this command.

If Telegram upload succeeds but the D1 write fails, the bot reports the archive message ID so an administrator can reconcile the orphaned archive message. The bot does not silently claim that the media was attached to the property.

## Viewing archived property photos

Use `/propertyphotos OFFICE_UUID PROPERTY_UUID` to send saved photos back to the requesting Telegram chat. The command checks active office membership and property ownership scope before reading media references. It sends at most ten photos per request; non-photo media references are ignored. One photo uses Telegram `sendPhoto`; multiple photos use `sendMediaGroup`. Archive file IDs are not exposed in the text reply.
