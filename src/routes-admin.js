import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { pool, query } from './db.js';
import { config } from './config.js';
import { requireAdmin, requireOwner } from './middleware.js';
import { publicProperty, uuid } from './utils.js';

export const adminRouter = Router();
const loginLimiterSchema = z.object({ email: z.string().email(), password: z.string().min(1).max(200) });
const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'LOGIN_RATE_LIMITED', message: 'Demasiados intentos. Inténtalo nuevamente más tarde.' } }
});

adminRouter.post('/auth/login', adminLoginLimiter, async (req, res, next) => {
  const parsed = loginLimiterSchema.safeParse(req.body);
  if (!parsed.success) return res.status(422).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Correo o contraseña incorrectos.' } });
  try {
    const rows = await query('SELECT id, name, email, password_hash, role, active FROM admins WHERE email = ? LIMIT 1', [parsed.data.email.toLowerCase()]);
    const admin = rows[0];
    if (!admin || !admin.active || !(await bcrypt.compare(parsed.data.password, admin.password_hash))) {
      return res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Correo o contraseña incorrectos.' } });
    }
    const token = jwt.sign({ sub: admin.id, email: admin.email, role: admin.role, name: admin.name }, config.JWT_SECRET, { expiresIn: config.JWT_EXPIRES_IN });
    res.json({ data: { token, expiresIn: config.JWT_EXPIRES_IN, admin: { id: admin.id, name: admin.name, email: admin.email, role: admin.role } } });
  } catch (err) { next(err); }
});

adminRouter.use(requireAdmin);

adminRouter.get('/me', (req, res) => res.json({ data: req.admin }));

adminRouter.get('/bookings', async (req, res, next) => {
  try {
    const status = req.query.status;
    const allowed = ['pending','confirmed','cancelled','rejected','completed'];
    if (status && !allowed.includes(status)) return res.status(400).json({ error: { code: 'INVALID_STATUS', message: 'Estado no válido.' } });
    const params = [];
    let sql = 'SELECT b.*, p.name AS property_name FROM bookings b JOIN properties p ON p.id = b.property_id';
    if (status) { sql += ' WHERE b.status = ?'; params.push(status); }
    sql += ' ORDER BY b.created_at DESC LIMIT 200';
    res.json({ data: await query(sql, params) });
  } catch (err) { next(err); }
});

adminRouter.patch('/bookings/:id/status', async (req, res, next) => {
  const parsed = z.object({ status: z.enum(['confirmed','cancelled','rejected','completed']) }).safeParse(req.body);
  if (!parsed.success) return res.status(422).json({ error: { code: 'INVALID_STATUS', message: 'Estado no válido.' } });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    let booking;
    if (parsed.data.status === 'confirmed') {
      // Lock the property first, matching the public booking-creation lock order.
      // This serializes confirmations against new booking requests for the same property.
      const [candidateRows] = await conn.execute('SELECT property_id FROM bookings WHERE id = ? LIMIT 1', [req.params.id]);
      if (!candidateRows.length) {
        await conn.rollback();
        return res.status(404).json({ error: { code: 'BOOKING_NOT_FOUND', message: 'Reserva no encontrada.' } });
      }
      await conn.execute('SELECT id FROM properties WHERE id = ? FOR UPDATE', [candidateRows[0].property_id]);
      const [rows] = await conn.execute('SELECT * FROM bookings WHERE id = ? FOR UPDATE', [req.params.id]);
      booking = rows[0];
    } else {
      const [rows] = await conn.execute('SELECT * FROM bookings WHERE id = ? FOR UPDATE', [req.params.id]);
      booking = rows[0];
    }
    if (!booking) { await conn.rollback(); return res.status(404).json({ error: { code: 'BOOKING_NOT_FOUND', message: 'Reserva no encontrada.' } }); }
    if (parsed.data.status === 'confirmed') {
      const [conflicts] = await conn.execute(
        "SELECT id FROM bookings WHERE property_id = ? AND id <> ? AND check_in < ? AND check_out > ? AND (status = 'confirmed' OR (status = 'pending' AND hold_expires_at > UTC_TIMESTAMP())) LIMIT 1",
        [booking.property_id, booking.id, booking.check_out, booking.check_in]
      );
      if (conflicts.length) { await conn.rollback(); return res.status(409).json({ error: { code: 'DATES_UNAVAILABLE', message: 'No se puede confirmar: las fechas se solapan con otra reserva.' } }); }
    }
    await conn.execute('UPDATE bookings SET status = ? WHERE id = ?', [parsed.data.status, booking.id]);
    await conn.execute('INSERT INTO audit_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)', [req.admin.sub, 'booking.status.changed', 'booking', booking.id, JSON.stringify({ from: booking.status, to: parsed.data.status })]);
    await conn.commit();
    res.json({ data: { id: booking.id, folio: booking.folio, status: parsed.data.status } });
  } catch (err) { await conn.rollback(); next(err); } finally { conn.release(); }
});

adminRouter.post('/properties', requireOwner, async (req, res, next) => {
  const parsed = z.object({
    slug: z.string().trim().min(2).max(120).regex(/^[a-z0-9-]+$/),
    name: z.string().trim().min(2).max(160),
    description: z.string().max(5000).optional(),
    address: z.string().max(255).optional(),
    maxGuests: z.number().int().min(1).max(30),
    bedrooms: z.number().int().min(0).max(30).default(1),
    bathrooms: z.number().min(0).max(30).default(1),
    basePrice: z.number().min(0).default(0),
    currency: z.string().length(3).default('MXN'),
    imageUrl: z.string().url().optional(),
    amenities: z.array(z.string().max(80)).default([])
  }).safeParse(req.body);
  if (!parsed.success) return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Revisa los datos de la propiedad.', details: parsed.error.flatten() } });
  try {
    const d = parsed.data, id = uuid();
    await query('INSERT INTO properties (id, slug, name, description, address, max_guests, bedrooms, bathrooms, base_price, currency, image_url, amenities) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [id,d.slug,d.name,d.description||null,d.address||null,d.maxGuests,d.bedrooms,d.bathrooms,d.basePrice,d.currency.toUpperCase(),d.imageUrl||null,JSON.stringify(d.amenities)]);
    const rows = await query('SELECT * FROM properties WHERE id = ?', [id]);
    res.status(201).json({ data: publicProperty(rows[0]) });
  } catch (err) { next(err); }
});

adminRouter.patch('/properties/:id', requireOwner, async (req, res, next) => {
  const parsed = z.object({
    name: z.string().trim().min(2).max(160).optional(),
    description: z.string().max(5000).nullable().optional(),
    address: z.string().max(255).nullable().optional(),
    maxGuests: z.number().int().min(1).max(30).optional(),
    bedrooms: z.number().int().min(0).max(30).optional(),
    bathrooms: z.number().min(0).max(30).optional(),
    basePrice: z.number().min(0).optional(),
    imageUrl: z.string().url().nullable().optional(),
    amenities: z.array(z.string().max(80)).optional(),
    active: z.boolean().optional()
  }).strict().safeParse(req.body);
  if (!parsed.success || !Object.keys(parsed.data || {}).length) return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'No hay campos válidos para actualizar.' } });
  try {
    const map = { name:'name', description:'description', address:'address', maxGuests:'max_guests', bedrooms:'bedrooms', bathrooms:'bathrooms', basePrice:'base_price', imageUrl:'image_url', amenities:'amenities', active:'active' };
    const sets = [], vals = [];
    for (const [key,value] of Object.entries(parsed.data)) { sets.push(map[key] + ' = ?'); vals.push(key === 'amenities' ? JSON.stringify(value) : value); }
    vals.push(req.params.id);
    const result = await pool.execute('UPDATE properties SET ' + sets.join(', ') + ' WHERE id = ?', vals);
    if (!result[0].affectedRows) return res.status(404).json({ error: { code: 'PROPERTY_NOT_FOUND', message: 'Alojamiento no encontrado.' } });
    const rows = await query('SELECT * FROM properties WHERE id = ?', [req.params.id]);
    res.json({ data: publicProperty(rows[0]) });
  } catch (err) { next(err); }
});

adminRouter.post('/payments/manual', async (req, res, next) => {
  const parsed = z.object({ bookingId: z.string().uuid(), provider: z.enum(['cash','bank_transfer','other']), amount: z.number().positive(), currency: z.string().length(3).default('MXN'), reference: z.string().max(190).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Datos de pago no válidos.' } });
  try {
    const d=parsed.data, id=uuid();
    const bookings=await query('SELECT id FROM bookings WHERE id = ? LIMIT 1',[d.bookingId]);
    if(!bookings.length) return res.status(404).json({error:{code:'BOOKING_NOT_FOUND',message:'Reserva no encontrada.'}});
    await query("INSERT INTO payment_records (id, booking_id, provider, provider_reference, amount, currency, status) VALUES (?, ?, ?, ?, ?, ?, 'paid')",[id,d.bookingId,d.provider,d.reference||null,d.amount,d.currency.toUpperCase()]);
    res.status(201).json({data:{id,bookingId:d.bookingId,status:'paid',amount:d.amount,currency:d.currency.toUpperCase()}});
  } catch(err){next(err);}
});