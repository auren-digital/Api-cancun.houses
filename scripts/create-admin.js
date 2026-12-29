import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';

const { ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD, DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD } = process.env;
if (!ADMIN_NAME || !ADMIN_EMAIL || !ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) {
  console.error('Set ADMIN_NAME, ADMIN_EMAIL and ADMIN_PASSWORD (at least 12 characters) in the environment.');
  process.exit(1);
}
const db = await mysql.createConnection({host:DB_HOST,port:Number(DB_PORT||3306),database:DB_NAME,user:DB_USER,password:DB_PASSWORD});
try {
  const hash = await bcrypt.hash(ADMIN_PASSWORD, 12);
  await db.execute('INSERT INTO admins (id,name,email,password_hash,role) VALUES (?,?,?,?,?)', [randomUUID(),ADMIN_NAME,ADMIN_EMAIL.toLowerCase(),hash,'owner']);
  console.log('Owner admin created:', ADMIN_EMAIL.toLowerCase());
} finally { await db.end(); }