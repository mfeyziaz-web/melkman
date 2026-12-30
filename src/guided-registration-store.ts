import type { GuidedSession } from "./guided-property-registration.ts";

export interface WritableOffice { id: string; name: string; }
export interface StoredGuidedSession extends GuidedSession { callbackToken: string; propertyId?: string; }
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

function newCallbackToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
}

export async function listWritableRegistrationOffices(
  db: D1Database, telegramUserId: number
): Promise<WritableOffice[]> {
  const result = await db.prepare(`SELECT o.id, o.name
    FROM users u
    JOIN office_memberships m ON m.user_id = u.id
    JOIN offices o ON o.id = m.office_id
    WHERE u.telegram_user_id = ?1 AND m.status = 'active'
      AND m.role IN ('owner', 'admin', 'agent')
    ORDER BY o.name COLLATE NOCASE`)
    .bind(String(telegramUserId)).all<WritableOffice>();
  return result.results;
}

export async function createGuidedSession(
  db: D1Database, telegramUserId: number, officeId: string, session: GuidedSession
): Promise<StoredGuidedSession | null> {
  const membership = await db.prepare(`SELECT 1 AS allowed
    FROM users u JOIN office_memberships m ON m.user_id = u.id
    WHERE u.telegram_user_id = ?1 AND m.office_id = ?2
      AND m.status = 'active' AND m.role IN ('owner', 'admin', 'agent')
    LIMIT 1`).bind(String(telegramUserId), officeId).first<{ allowed: number }>();
  if (!membership) return null;
  const callbackToken = newCallbackToken();
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  const stored: StoredGuidedSession = { ...session, officeId, expiresAt, callbackToken };
  await db.prepare(`INSERT INTO property_registration_sessions
      (telegram_user_id, office_id, callback_token, property_id, step, draft_json, created_at, updated_at, expires_at)
    VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?6, ?7)
    ON CONFLICT(telegram_user_id) DO UPDATE SET
      office_id = excluded.office_id, callback_token = excluded.callback_token,
      property_id = NULL, step = excluded.step, draft_json = excluded.draft_json,
      created_at = excluded.created_at, updated_at = excluded.updated_at, expires_at = excluded.expires_at`)
    .bind(String(telegramUserId), officeId, callbackToken, session.step,
      JSON.stringify(session.draft), now, expiresAt).run();
  return stored;
}

export async function loadGuidedSession(
  db: D1Database, telegramUserId: number, callbackToken?: string
): Promise<StoredGuidedSession | null> {
  const row = await db.prepare(`SELECT s.office_id, s.callback_token, s.property_id, s.step,
      s.draft_json, s.expires_at
    FROM property_registration_sessions s
    JOIN users u ON u.telegram_user_id = s.telegram_user_id
    JOIN office_memberships m ON m.office_id = s.office_id AND m.user_id = u.id
    WHERE s.telegram_user_id = ?1 AND s.expires_at > ?2
      AND m.status = 'active' AND m.role IN ('owner', 'admin', 'agent')
      AND (?3 IS NULL OR s.callback_token = ?3)
    LIMIT 1`).bind(String(telegramUserId), new Date().toISOString(), callbackToken ?? null)
    .first<{ office_id: string; callback_token: string; property_id: string | null; step: StoredGuidedSession["step"]; draft_json: string; expires_at: string }>();
  if (!row) return null;
  let draft: StoredGuidedSession["draft"];
  try { draft = JSON.parse(row.draft_json); } catch { return null; }
  if (typeof draft !== "object" || draft === null || Array.isArray(draft)) return null;
  return { officeId: row.office_id, callbackToken: row.callback_token, propertyId: row.property_id ?? undefined,
    step: row.step, draft, expiresAt: row.expires_at };
}

export async function saveGuidedSession(
  db: D1Database, telegramUserId: number, session: StoredGuidedSession
): Promise<boolean> {
  const now = new Date().toISOString();
  const result = await db.prepare(`UPDATE property_registration_sessions
    SET step = ?1, draft_json = ?2, updated_at = ?3
    WHERE telegram_user_id = ?4 AND office_id = ?5 AND callback_token = ?6 AND expires_at > ?3
      AND EXISTS (
        SELECT 1 FROM users u JOIN office_memberships m ON m.user_id = u.id
        WHERE u.telegram_user_id = ?4 AND m.office_id = ?5
          AND m.status = 'active' AND m.role IN ('owner', 'admin', 'agent')
      )`)
    .bind(session.step, JSON.stringify(session.draft), now, String(telegramUserId),
      session.officeId, session.callbackToken).run();
  return result.meta.changes === 1;
}

export async function deleteGuidedSession(
  db: D1Database, telegramUserId: number, callbackToken?: string
): Promise<boolean> {
  const result = await db.prepare(`DELETE FROM property_registration_sessions
    WHERE telegram_user_id = ?1 AND (?2 IS NULL OR callback_token = ?2)`)
    .bind(String(telegramUserId), callbackToken ?? null).run();
  return result.meta.changes === 1;
}
