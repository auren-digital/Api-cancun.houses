import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';

const enabled = process.env.RUN_DB_TESTS === '1';
test('HTTP API and booking concurrency (isolated MySQL database)', { skip: !enabled }, async () => {
  const dbName = process.env.DB_NAME || '';
  assert.match(dbName, /_test$/, 'RUN_DB_TESTS requires a database name ending in _test');
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET ||= 'integration-test-secret-with-more-than-32-chars';
  process.env.DB_HOST ||= '127.0.0.1';
  process.env.DB_PORT ||= '3306';
  process.env.DB_USER ||= 'root';
  process.env.DB_PASSWORD ||= '';

  const connection = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER,
    password: process.env.DB_PASSWORD, database: dbName, multipleStatements: true
  });
  const schema = (await readFile(new URL('../database/schema.sql', import.meta.url), 'utf8'))
    .replace(/^CREATE DATABASE[^;]+;\s*USE cancun_houses;\s*/i, '');
  for (const statement of schema.split(';').map(value => value.trim()).filter(Boolean)) await connection.query(statement);
  await connection.query('SET FOREIGN_KEY_CHECKS = 0');
  for (const table of ['audit_logs', 'payment_records', 'bookings', 'properties', 'admins']) await connection.query(`TRUNCATE TABLE ${table}`);
  await connection.query('SET FOREIGN_KEY_CHECKS = 1');

  const { app } = await import('../src/app.js');
  const { pool } = await import('../src/db.js');
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const request = (path, options = {}) => fetch(base + path, {
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers || {}) }
  });
  try {
    const invalid = await request('/bookings', { method: 'POST', body: JSON.stringify({ checkIn: '2027-02-30' }) });
    assert.equal(invalid.status, 422);
    const badAvailability = await request('/availability?propertyId=bad&checkIn=2027-02-30&checkOut=2027-02-31');
    assert.equal(badAvailability.status, 400);

    const propertyId = randomUUID();
    await connection.execute("INSERT INTO properties (id,slug,name,max_guests) VALUES (?, 'integration-home', 'Integration home', 4)", [propertyId]);
    const bookingBody = { propertyId, guestName: 'Test Guest', guestEmail: 'guest@example.com', guests: 2, checkIn: '2031-04-10', checkOut: '2031-04-14' };
    const first = await request('/bookings', { method: 'POST', body: JSON.stringify(bookingBody) });
    assert.equal(first.status, 201);
    const firstBooking = (await first.json()).data;

    const adjacent = await request('/availability?propertyId=' + propertyId + '&checkIn=2031-04-14&checkOut=2031-04-17');
    assert.equal((await adjacent.json()).data.available, true);
    const concurrentBody = { ...bookingBody, checkIn: '2031-05-10', checkOut: '2031-05-14' };
    const simultaneous = await Promise.all([
      request('/bookings', { method: 'POST', body: JSON.stringify(concurrentBody) }),
      request('/bookings', { method: 'POST', body: JSON.stringify(concurrentBody) })
    ]);
    assert.deepEqual(simultaneous.map(response => response.status).sort(), [201, 409]);

    const ownerId = randomUUID(), managerId = randomUUID();
    const hash = await bcrypt.hash('integration-password-strong', 4);
    await connection.execute('INSERT INTO admins (id,name,email,password_hash,role) VALUES (?, ?, ?, ?, ?), (?, ?, ?, ?, ?)', [
      ownerId, 'Test Owner', 'owner@example.test', hash, 'owner', managerId, 'Test Manager', 'manager@example.test', hash, 'manager'
    ]);
    const login = async email => {
      const response = await request('/admin/auth/login', { method: 'POST', body: JSON.stringify({ email, password: 'integration-password-strong' }) });
      assert.equal(response.status, 200);
      return (await response.json()).data.token;
    };
    const managerToken = await login('manager@example.test');
    const ownerToken = await login('owner@example.test');
    const managerEdit = await request('/admin/properties/' + propertyId, {
      method: 'PATCH', headers: { authorization: 'Bearer ' + managerToken }, body: JSON.stringify({ active: false })
    });
    assert.equal(managerEdit.status, 403);

    const ownerList = await request('/admin/bookings?page=1&limit=1&status=pending', { headers: { authorization: 'Bearer ' + ownerToken } });
    assert.equal(ownerList.status, 200);
    const listJson = await ownerList.json();
    assert.equal(listJson.data.length, 1);
    assert.equal(listJson.pagination.page, 1);
    assert.ok(listJson.pagination.total >= 2);

    const conflictId = randomUUID();
    await connection.execute(
      "INSERT INTO bookings (id,folio,property_id,guest_name,guest_email,guests,check_in,check_out,status,currency,hold_expires_at) VALUES (?, ?, ?, 'Conflict Guest', 'conflict@example.test', 1, '2031-04-12', '2031-04-15', 'pending', 'MXN', DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 MINUTE))",
      [conflictId, 'CH-' + randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase(), propertyId]
    );
    const blockedConfirm = await request('/admin/bookings/' + firstBooking.id + '/status', {
      method: 'PATCH', headers: { authorization: 'Bearer ' + ownerToken }, body: JSON.stringify({ status: 'confirmed' })
    });
    assert.equal(blockedConfirm.status, 409);
    assert.equal((await blockedConfirm.json()).error.code, 'DATES_UNAVAILABLE');
    await connection.execute("UPDATE bookings SET status = 'rejected' WHERE id = ?", [conflictId]);
    const confirm = await request('/admin/bookings/' + firstBooking.id + '/status', {
      method: 'PATCH', headers: { authorization: 'Bearer ' + ownerToken }, body: JSON.stringify({ status: 'confirmed' })
    });
    assert.equal(confirm.status, 200);
    const conflict = await request('/bookings', { method: 'POST', body: JSON.stringify(bookingBody) });
    assert.equal(conflict.status, 409);

    const [pendingRows] = await connection.execute("SELECT id FROM bookings WHERE status = 'pending' AND id <> ? LIMIT 1", [firstBooking.id]);
    await connection.execute('UPDATE bookings SET hold_expires_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MINUTE) WHERE id = ?', [pendingRows[0].id]);
    const expiredConfirm = await request('/admin/bookings/' + pendingRows[0].id + '/status', {
      method: 'PATCH', headers: { authorization: 'Bearer ' + ownerToken }, body: JSON.stringify({ status: 'confirmed' })
    });
    assert.equal(expiredConfirm.status, 409);
    assert.equal((await expiredConfirm.json()).error.code, 'HOLD_EXPIRED');

    const audit = await connection.execute("SELECT COUNT(*) AS count FROM audit_logs WHERE action = 'booking.status.changed'");
    assert.equal(Number(audit[0][0].count), 1);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await pool.end();
    await connection.end();
  }
});
