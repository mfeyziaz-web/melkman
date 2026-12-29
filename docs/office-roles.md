# Office roles and membership commands

## Roles
- `owner`: sole office owner; may invite any non-owner role and change active members' roles.
- `admin`: may invite only `agent` and `read_only`.
- `agent`: operational role; no member-management commands.
- `finance`: finance role; no member-management commands in this phase.
- `read_only`: read-only role; no member-management commands.

## Telegram commands
- `/myoffices` lists memberships and office IDs.
- `/invite OFFICE_UUID TELEGRAM_USER_ID ROLE` creates a pending invitation. Owner may invite admin, agent, finance, or read_only. Admin may invite agent or read_only.
- `/accept OFFICE_UUID` activates an invitation for the Telegram account issuing the command.
- `/setrole OFFICE_UUID TELEGRAM_USER_ID ROLE` lets the active owner change an active non-owner member's role. Ownership transfer is intentionally unsupported.

Every invitation and role change is recorded in `audit_events`. The inviter's active membership is checked before invitation; role changes require the active owner. The database's office-scoped keys constrain membership and audit references to the same office.

## Remaining security work
These commands establish initial role controls only. Before adding property/customer/finance operations, implement and test authorization at each data operation, add invitation expiry/revocation, and add explicit owner-transfer workflow if needed. No role should be treated as permission to access another office.
