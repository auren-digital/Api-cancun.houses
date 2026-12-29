import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { query } from './db.js';

export async function requireAdmin(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return res.status(401).json({ error: { code: 'AUTH_REQUIRED', message: 'Se requiere iniciar sesión.' } });
  let claims;
  try { claims = jwt.verify(token, config.JWT_SECRET); }
  catch { return res.status(401).json({ error: { code: 'INVALID_TOKEN', message: 'La sesión no es válida o expiró.' } }); }
  try {
    const rows = await query('SELECT id, name, email, role FROM admins WHERE id = ? AND active = 1 LIMIT 1', [claims.sub]);
    if (!rows.length) return res.status(401).json({ error: { code: 'INVALID_TOKEN', message: 'La sesión no es válida o expiró.' } });
    req.admin = { sub: rows[0].id, name: rows[0].name, email: rows[0].email, role: rows[0].role };
    return next();
  } catch (err) { return next(err); }
}
export function requireOwner(req, res, next) {
  if (req.admin?.role !== 'owner') return res.status(403).json({ error: { code: 'OWNER_REQUIRED', message: 'Se requiere perfil propietario.' } });
  next();
}