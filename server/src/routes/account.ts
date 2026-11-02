import { Router } from 'express';
import { changePassword, requireAuth, signIn } from '../auth';
import type { Db } from '../db';
import { badRequest, HttpError } from '../errors';

/** Sign-in, the current user, password change and personal preferences. */
export function accountRoutes(db: Db) {
  const open = Router();
  const signedIn = Router();
  signedIn.use(requireAuth(db));

  /**
   * Body: { username, password, remember? }
   * 200 { token, expiresAt, user } · 401 { error, attemptsLeft } · 423 { error, retryIn }
   */
  open.post('/auth/login', async (req, res) => {
    const { username, password, remember } = req.body ?? {};
    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
      throw badRequest('Enter your username and password.');
    }
    const r = await signIn(db, username, password, !!remember);
    if (r.ok) { res.json({ token: r.token, expiresAt: r.expiresAt, user: r.user }); return; }
    if (r.reason === 'locked') throw new HttpError(423, `Too many failed attempts. Try again in ${r.retryIn} seconds.`, { reason: 'locked', retryIn: r.retryIn });
    throw new HttpError(401, 'The username or password is incorrect.', { reason: 'invalid', attemptsLeft: r.attemptsLeft });
  });

  signedIn.get('/auth/me', (req, res) => { res.json({ user: req.user }); });

  /** Sessions are signed tokens: signing out means the app forgets its token. */
  signedIn.post('/auth/logout', (_req, res) => { res.status(204).end(); });

  /** Body: { currentPassword, newPassword }. Ends every other session. */
  signedIn.post('/auth/password', async (req, res) => {
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') throw badRequest('Send currentPassword and newPassword.');
    await changePassword(db, req.user!.id, currentPassword, newPassword);
    res.status(204).end();
  });

  /** All of the user's preferences: { favorites: [...], recent: [...], workspaces: [...], ... } */
  signedIn.get('/me/preferences', async (req, res) => {
    const { rows } = await db.query<{ key: string; value: unknown }>('SELECT key, value FROM user_preference WHERE user_id = $1', [req.user!.id]);
    res.json(Object.fromEntries(rows.map((r) => [r.key, r.value])));
  });

  /** Body: { value }. Keys: letters, digits, dot, dash or underscore. */
  signedIn.put('/me/preferences/:key', async (req, res) => {
    const key = req.params.key;
    if (!/^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/.test(key)) throw badRequest('Preference names use letters, digits, dots, dashes or underscores.');
    if (!req.body || !('value' in req.body)) throw badRequest('Send { "value": ... }.');
    const value = JSON.stringify(req.body.value);
    if (value.length > 64 * 1024) throw badRequest('That preference is too large (64 KB at most).');
    await db.query(
      `INSERT INTO user_preference (user_id, key, value) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [req.user!.id, key, value]);
    res.status(204).end();
  });

  return { open, signedIn };
}
