# Guided property registration (Telegram)

## Goal

Replace the command-and-ID workflow for ordinary users with a Persian, button-led conversation. Keep the existing command interface available for office staff and backward compatibility.

## User journey

1. User taps **ثبت ملک جدید**.
2. Bot lists only offices where the Telegram user has an active membership that can write property records. Office selection uses inline keyboard callback data containing an opaque short action token, never a raw office ID.
3. User selects deal type and property type using inline buttons.
4. Bot asks for neighborhood and area in plain language; validates input and offers «رد کردن» where optional.
5. Bot asks for bedrooms, price/rent terms, and description where applicable. Numeric fields are validated and errors explain the expected format.
6. Bot shows a review summary with «تأیید و ثبت», «اصلاح», and «لغو».
7. After confirmation, the bot creates the property as a draft using the existing property service and generated property code. The generated database IDs remain internal.
8. Bot asks for photos. Photos sent during this step are archived in the private Telegram channel and attached to the just-created property using the existing media service. No IDs or captions are required.
9. User can finish or return to the property summary.

## Session and safety rules

- Session is keyed by Telegram user ID and is scoped to an office membership.
- Only one active registration session per Telegram user; starting a new one asks whether to resume or discard the old draft.
- Session expires after 24 hours; expired sessions are cleaned up lazily on access.
- Draft data is validated at every step. Never trust callback data as authorization; re-check active office membership before each state transition and before persistence.
- Callback payloads use short, unguessable tokens mapped to server-side session state. Do not expose office/property UUIDs in Telegram callback data.
- The final property remains `draft`; publishing is a separate, explicitly authorized operation.
- Photo uploads are accepted only in the `photos` step and are attached to the session's exact office/property. Do not attach photos to whichever property was most recently created globally.
- Preserve existing slash commands while guided flow is introduced.
- Avoid collecting owner identity or phone number in this flow unless a separately reviewed consent and encryption path is implemented.

## Implementation plan

1. Add D1 session table migration (0004).
2. Add and test a typed registration state machine and persistence helpers.
3. Extend Telegram update parsing to support callback queries and inline keyboards.
4. Route ordinary text/photo messages through the active session before legacy command fallback.
5. Add integration tests for office isolation, expired sessions, invalid transitions, duplicate callbacks, invalid numeric input, and photo attachment.
6. Run CI. Do not deploy production until the user explicitly approves the production deployment.

## Acceptance criteria

- A first-time user can create a property without typing a slash command or copying an ID.
- All offices shown belong to the user and are actively writable.
- Invalid input never creates a partial property.
- The user can go back, skip optional fields, cancel, or resume.
- Photos sent during the photo step attach to the correct property and are archived privately.
- Existing commands, role checks, audit events, and tenant isolation continue to work.
- No production Worker or D1 changes occur as part of branch development.