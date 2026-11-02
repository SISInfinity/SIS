import bcrypt from 'bcryptjs';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from './config';
import type { Db } from './db';
import { HttpError } from './errors';
import type { RoleKey } from '../../src/app/core/permission-rules';

/** The signed-in user as the app sees it. */
export interface AppUser {
  id: string; username: string; name: string; firstName: string; initials: string;
  role: string; roleKey: RoleKey; legalEntity: string;
}

declare global {
  namespace Express { interface Request { user?: AppUser } }
}

interface UserRow {
  id: string; username: string; name: string; first_name: string; initials: string; role: RoleKey; role_label: string;
  legal_entity: string; password_hash: string; is_active: boolean; failed_attempts: number; locked_until: Date | null; password_changed_at: Date | null;
}

export const toAppUser = (u: UserRow): AppUser => ({
  id: u.id, username: u.username, name: u.name, firstName: u.first_name, initials: u.initials, role: u.role_label, roleKey: u.role, legalEntity: u.legal_entity,
});

/** Compared against when the username doesn't exist, so timing doesn't reveal which usernames are real. */
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

export type SignInResult =
  | { ok: true; token: string; expiresAt: string; user: AppUser }
  | { ok: false; reason: 'invalid'; attemptsLeft: number }
  | { ok: false; reason: 'locked'; retryIn: number };

export async function signIn(db: Db, username: string, password: string, remember: boolean): Promise<SignInResult> {
  const { rows } = await db.query<UserRow>('SELECT * FROM app_user WHERE lower(username) = lower($1)', [username.trim()]);
  const u = rows[0];
  const now = Date.now();
  if (u?.locked_until && u.locked_until.getTime() > now) {
    return { ok: false, reason: 'locked', retryIn: Math.ceil((u.locked_until.getTime() - now) / 1000) };
  }
  const match = await bcrypt.compare(password, u?.password_hash ?? DUMMY_HASH);
  if (!u || !match || !u.is_active) {
    if (!u) {
      await audit(db, null, 'sign_in_failed', { detail: { username: username.slice(0, 64) } });
      return { ok: false, reason: 'invalid', attemptsLeft: config.maxFailedSignIns - 1 };
    }
    const failed = u.failed_attempts + 1;
    if (failed >= config.maxFailedSignIns) {
      await db.query(`UPDATE app_user SET failed_attempts = 0, locked_until = now() + make_interval(secs => $2) WHERE id = $1`, [u.id, config.lockSeconds]);
      await audit(db, u.id, 'sign_in_locked', {});
      return { ok: false, reason: 'locked', retryIn: config.lockSeconds };
    }
    await db.query('UPDATE app_user SET failed_attempts = $2 WHERE id = $1', [u.id, failed]);
    await audit(db, u.id, 'sign_in_failed', {});
    return { ok: false, reason: 'invalid', attemptsLeft: config.maxFailedSignIns - failed };
  }
  await db.query('UPDATE app_user SET failed_attempts = 0, locked_until = NULL, last_sign_in_at = now() WHERE id = $1', [u.id]);
  await audit(db, u.id, 'sign_in', {});
  const seconds = remember ? config.rememberDays * 86400 : config.sessionHours * 3600;
  const token = jwt.sign({ sub: u.id, role: u.role }, config.jwtSecret, { expiresIn: seconds });
  return { ok: true, token, expiresAt: new Date(now + seconds * 1000).toISOString(), user: toAppUser(u) };
}

/** Requires a valid `Authorization: Bearer <token>` and loads the user on `req.user`. */
export function requireAuth(db: Db) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) throw new HttpError(401, 'Sign in to continue.');
    let payload: jwt.JwtPayload;
    try { payload = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload; }
    catch { throw new HttpError(401, 'Your session has ended. Sign in again.'); }
    const { rows } = await db.query<UserRow>('SELECT * FROM app_user WHERE id = $1', [payload.sub]);
    const u = rows[0];
    // A password change ends every session issued before it.
    const issued = (payload.iat ?? 0) * 1000;
    if (!u || !u.is_active || (u.password_changed_at && u.password_changed_at.getTime() > issued + 999)) {
      throw new HttpError(401, 'Your session has ended. Sign in again.');
    }
    req.user = toAppUser(u);
    next();
  };
}

export async function changePassword(db: Db, userId: string, current: string, next: string) {
  const { rows } = await db.query<UserRow>('SELECT * FROM app_user WHERE id = $1', [userId]);
  if (!rows[0] || !(await bcrypt.compare(current, rows[0].password_hash))) throw new HttpError(400, 'The current password is incorrect.');
  if (next.length < 8) throw new HttpError(400, 'Use at least 8 characters for the new password.');
  if (next === current) throw new HttpError(400, 'Choose a password different from the current one.');
  const hash = await bcrypt.hash(next, 10);
  await db.query('UPDATE app_user SET password_hash = $2, password_changed_at = now(), updated_at = now() WHERE id = $1', [userId, hash]);
  await audit(db, userId, 'password_changed', {});
}

export async function audit(
  db: { query: Db['query'] }, userId: string | null, action: string,
  at: { moduleId?: string; pageId?: string; recordId?: string; detail?: unknown },
) {
  await db.query('INSERT INTO audit_log (user_id, action, module_id, page_id, record_id, detail) VALUES ($1, $2, $3, $4, $5, $6)',
    [userId, action, at.moduleId ?? null, at.pageId ?? null, at.recordId ?? null, at.detail === undefined ? null : JSON.stringify(at.detail)]);
}
