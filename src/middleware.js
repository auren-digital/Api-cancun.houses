import jwt from 'jsonwebtoken';
import { config } from './config.js';

export function requireAdmin(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return res.status(401).json({ error: { code: 'AUTH_REQUIRED', message: 'Se requiere iniciar sesión.' } });
  try {
    req.admin = jwt.verify(token, config.JWT_SECRET);
    return next();
  } catch {
    return res.status(401).json({ error: { code: 'INVALID_TOKEN', message: 'La sesión no es válida o expiró.' } });
  }
}
export function requireOwner(req, res, next) {
  if (req.admin?.role !== 'owner') return res.status(403).json({ error: { code: 'OWNER_REQUIRED', message: 'Se requiere perfil propietario.' } });
  next();
}