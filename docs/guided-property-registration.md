# Guided property registration (Telegram)

## Goal

Replace the command-and-ID workflow for ordinary users with a Persian, button-led conversation. Keep the existing command interface available for office staff and backward compatibility.

## User journey

1. User taps **ثبت ملک جدید**.
2. Bot lists only offices where the Telegram user has an active membership that can write property records. Office selection uses an inline keyboard callback containing the selected office ID. The callback handler independently reloads the user's writable offices and rejects any office the user cannot access; the ID is not treated as authorization.
3. User selects deal type and property type using inline buttons.
4. Bot asks for neighborhood and area in plain language; validates input and offers «رد کردن» where optional.
5. Bot asks for bedrooms, then the applicable price terms: sale price for sales, mortgage amount for full-mortgage deals, and both deposit (ودیعه) and monthly rent for rent deals. Each amount can be skipped independently. Numeric fields are validated and errors explain the expected format.
6. Bot shows a review summary with «تأیید و ساخت پیش‌نویس», «ویرایش اطلاعات», and «لغو ثبت». The edit menu lets the user jump directly to a selected field; after the value is updated, the remaining dependent steps are re-collected before the review is shown again.
7. After confirmation, the bot creates the property as a draft using the existing property service and generated property code. The generated database IDs remain internal.
8. Bot asks for photos. Photos sent during this step are archived in the private Telegram channel and attached to the just-created property using the existing media service. No IDs or captions are required.
9. User can finish the photo step. Returning from the photo step to edit the property is not yet implemented.

## Session and safety rules

- Session is keyed by Telegram user ID and is scoped to an office membership.
- Only one active registration session per Telegram user; `/start` or «ثبت ملک جدید» resumes the existing session. A separate discard-and-restart choice is not yet implemented.
- Session expires after 24 hours; expired sessions are cleaned up lazily on access.
- Draft data is validated at every step. Never trust callback data as authorization; re-check active office membership before each state transition and before persistence.
- Registration-step callbacks use a random, unguessable session token mapped to server-side state. Office-selection callbacks currently contain an office ID, but every selection is re-authorized against active writable membership. Property IDs are not placed in callback data.
- Confirmation atomically claims the session into a `creating` state before property creation. Concurrent `/start` or stale callbacks do not reset the session while creation is in progress; recovery checks the deterministic property code and only reopens confirmation after a two-minute stale window.
- The final property remains `draft`; publishing is a separate, explicitly authorized operation.
- Photo uploads are accepted only in the `photos` step and are attached to the session's exact office/property. Do not attach photos to whichever property was most recently created globally.
- Preserve existing slash commands while guided flow is introduced.
- Avoid collecting owner identity or phone number in this flow unless a separately reviewed consent and encryption path is implemented.

## Implementation status

- Implemented: Persian guided flow, office access checks, resumable sessions, field-level editing from the review screen, review/confirmation, draft creation, and Telegram photo archiving.
- Implemented: rent deals collect and store deposit and monthly rent as separate values, with separate review lines and skip/back support.
- Implemented: database-backed leased claims before photo archive copy in both the guided registration flow and legacy `/addphoto` command. Concurrent deliveries of the same source message share one active claim; completed records are reused, and failed archive calls release the claim for retry. Expired leases can be reclaimed after a Worker crash, and a worker whose lease has expired cannot finalize even if no replacement has claimed it yet. Unit tests cover concurrent claims, duplicate rejection, release/retry, lease recovery, successful finalization, and stale/expired-token rejection. Telegram does not provide an idempotency key for `sendPhoto`, so a crash after Telegram accepts the copy but before the database records completion can still cause a duplicate on lease recovery; this residual cannot be eliminated by local locking alone.
- Follow-up: broader end-to-end Telegram handler tests and security hardening of the public webhook-registration bootstrap route.

## Implementation plan

1. Add D1 session table migration (0004).
2. Add and test a typed registration state machine and persistence helpers.
3. Extend Telegram update parsing to support callback queries and inline keyboards.
4. Route ordinary text/photo messages through the active session before legacy command fallback.
5. Add broader integration tests for office isolation, expired sessions, invalid transitions, duplicate callbacks, invalid numeric input, and photo attachment; current Telegram handler tests still do not cover the full private-chat flow end-to-end.
6. Run CI. Do not deploy production until the user explicitly approves the production deployment.

## Acceptance criteria

- A first-time user can create a property without typing a slash command or copying an ID.
- All offices shown belong to the user and are actively writable.
- Invalid input never creates a partial property.
- The user can go back, skip optional fields, cancel, or resume.
- Photos sent during the photo step attach to the correct property and are archived privately.
- Existing commands, role checks, audit events, and tenant isolation continue to work.
- No production Worker or D1 changes occur as part of branch development.