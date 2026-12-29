import { Router } from 'express';
import { z } from 'zod';
import { pool, query } from './db.js';
import { config } from './config.js';
import { makeFolio, publicProperty, uuid, isValidDate } from './utils.js';

export const publicRouter = Router();

publicRouter.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    return res.json({ ok: true, service: 'cancun-houses-api', version: '1.0.0', database: 'connected', timestamp: new Date().toISOString() });
  } catch (err) {
    console.error('Health check database error:', err.code || err.message);
    return res.status(503).json({ ok: false, service: 'cancun-houses-api', database: 'unavailable', timestamp: new Date().toISOString() });
  }
});

publicRouter.get('/properties', async (_req, res, next) => {
  try {
    const rows = await query('SELECT * FROM properties WHERE active = 1 ORDER BY created_at ASC');
    res.json({ data: rows.map(publicProperty) });
  } catch (err) { next(err); }
});

publicRouter.get('/properties/:slug', async (req, res, next) => {
  try {
    const rows = await query('SELECT * FROM properties WHERE slug = ? AND active = 1 LIMIT 1', [req.params.slug]);
    if (!rows.length) return res.status(404).json({ error: { code: 'PROPERTY_NOT_FOUND', message: 'Alojamiento no encontrado.' } });
    res.json({ data: publicProperty(rows[0]) });
  } catch (err) { next(err); }
});

publicRouter.get('/availability', async (req, res, next) => {
  try {
    const { propertyId, checkIn, checkOut } = req.query;
    if (!propertyId || !isValidDate(checkIn) || !isValidDate(checkOut) || checkOut <= checkIn) {
      return res.status(400).json({ error: { code: 'INVALID_DATES', message: 'Indica propiedad, entrada y salida válidas; la salida debe ser posterior.' } });
    }
    const properties = await query('SELECT id FROM properties WHERE id = ? AND active = 1 LIMIT 1', [propertyId]);
    if (!properties.length) return res.status(404).json({ error: { code: 'PROPERTY_NOT_FOUND', message: 'Alojamiento no encontrado.' } });
    const conflicts = await query(
      "SELECT id FROM bookings WHERE property_id = ? AND check_in < ? AND check_out > ? AND (status = 'confirmed' OR (status = 'pending' AND hold_expires_at > UTC_TIMESTAMP())) LIMIT 1",
      [propertyId, checkOut, checkIn]
    );
    res.json({ data: { available: conflicts.length === 0, propertyId, checkIn, checkOut } });
  } catch (err) { next(err); }
});

const bookingSchema = z.object({
  propertyId: z.string().uuid(),
  guestName: z.string().trim().min(2).max(160),
  guestEmail: z.string().trim().email().max(190),
  guestPhone: z.string().trim().max(40).optional().or(z.literal('')),
  guests: z.number().int().min(1).max(30),
  checkIn: z.string().refine(isValidDate, 'Fecha inválida'),
  checkOut: z.string().refine(isValidDate, 'Fecha inválida'),
  message: z.string().trim().max(2000).optional().or(z.literal(''))
}).refine(v => v.checkOut > v.checkIn, { path: ['checkOut'], message: 'La salida debe ser posterior a la entrada.' });

publicRouter.post('/bookings', async (req, res, next) => {
  const parsed = bookingSchema.safeParse(req.body);
  if (!parsed.success) return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Revisa los datos enviados.', details: parsed.error.flatten() } });
  const data = parsed.data;
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [properties] = await conn.execute('SELECT * FROM properties WHERE id = ? AND active = 1 FOR UPDATE', [data.propertyId]);
    const property = properties[0];
    if (!property) {
      await conn.rollback();
      return res.status(404).json({ error: { code: 'PROPERTY_NOT_FOUND', message: 'Alojamiento no encontrado.' } });
    }
    if (data.guests > property.max_guests) {
      await conn.rollback();
      return res.status(422).json({ error: { code: 'GUEST_LIMIT', message: 'El número de huéspedes supera la capacidad del alojamiento.' } });
    }
    const [conflicts] = await conn.execute(
      "SELECT id FROM bookings WHERE property_id = ? AND check_in < ? AND check_out > ? AND (status = 'confirmed' OR (status = 'pending' AND hold_expires_at > UTC_TIMESTAMP())) LIMIT 1",
      [data.propertyId, data.checkOut, data.checkIn]
    );
    if (conflicts.length) {
      await conn.rollback();
      return res.status(409).json({ error: { code: 'DATES_UNAVAILABLE', message: 'Las fechas ya no están disponibles. Elige otras fechas.' } });
    }
    const id = uuid();
    const folio = makeFolio();
    await conn.execute(
      "INSERT INTO bookings (id, folio, property_id, guest_name, guest_email, guest_phone, guests, check_in, check_out, status, currency, guest_message, source, hold_expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, 'website', DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE))",
      [id, folio, data.propertyId, data.guestName, data.guestEmail.toLowerCase(), data.guestPhone || null, data.guests, data.checkIn, data.checkOut, property.currency, data.message || null, config.PENDING_HOLD_MINUTES]
    );
    await conn.commit();
    res.status(201).json({ data: { id, folio, status: 'pending', holdExpiresInMinutes: config.PENDING_HOLD_MINUTES, message: 'Solicitud recibida. El equipo debe confirmar la reserva.' } });
  } catch (err) {
    if (conn) await conn.rollback();
    next(err);
  } finally { conn?.release(); }
});