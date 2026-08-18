import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { pool } from './db';

export const publicUser = (row: any) => ({
  id: row.id,
  username: row.username,
  displayName: row.display_name,
  avatar: row.avatar || undefined,
  // Kept for compatibility with the existing front end; never contains the real hash.
  passwordHash: '',
  pinCode: row.pin_hash ? undefined : undefined,
  autoLockMinutes: row.auto_lock_minutes,
  privacyMode: row.privacy_mode,
  lastLoginTime: row.last_login_time ? new Date(row.last_login_time).toISOString() : new Date().toISOString(),
  monthlyBudget: row.monthly_budget == null ? undefined : Number(row.monthly_budget),
});

export async function createSession(userId: string) {
  const id = crypto.randomUUID();
  await pool.query(`DELETE FROM sessions WHERE expires_at < NOW()`);
  await pool.query(`INSERT INTO sessions(id,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '30 days')`, [id,userId]);
  return id;
}

export async function getSessionUser(sessionId?: string) {
  if (!sessionId) return null;
  const r = await pool.query(`
    SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.id=$1 AND s.expires_at>NOW()
  `,[sessionId]);
  return r.rows[0] || null;
}

export async function destroySession(sessionId?: string) {
  if (sessionId) await pool.query(`DELETE FROM sessions WHERE id=$1`, [sessionId]);
}

export async function hashSecret(secret: string) {
  return bcrypt.hash(secret, 12);
}

export async function verifySecret(secret: string, hash: string) {
  return bcrypt.compare(secret, hash);
}
