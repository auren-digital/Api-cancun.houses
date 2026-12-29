# Cancun Houses API

Independent Node.js API and booking backend for **Cancun Houses**. This service is separate from AUREN Booking Engine: its database, credentials, endpoints and booking rules are owned by this project.

## Stack
- Node.js 20+
- Express 4, Zod validation, Helmet, CORS and rate limiting
- MySQL 8 / MariaDB (InnoDB)
- JWT admin sessions and bcrypt password hashes

## Local setup
1. Create a MySQL database and user.
2. Run `database/schema.sql` with that database user (or a privileged setup user).
3. Copy `.env.example` to `.env`, fill in database credentials and a random JWT secret of at least 32 characters.
4. Run `npm install`.
5. Create the first owner account by setting `ADMIN_NAME`, `ADMIN_EMAIL` and `ADMIN_PASSWORD` in the shell, then run `npm run admin:create`.
6. Start with `npm start`.

## Public endpoints
- `GET /api/v1/health`
- `GET /api/v1/properties`
- `GET /api/v1/properties/:slug`
- `GET /api/v1/availability?propertyId=UUID&checkIn=YYYY-MM-DD&checkOut=YYYY-MM-DD`
- `POST /api/v1/bookings`

Example booking body:
```json
{
  "propertyId": "property-uuid",
  "guestName": "Guest Name",
  "guestEmail": "guest@example.com",
  "guestPhone": "+52...",
  "guests": 2,
  "checkIn": "2027-01-10",
  "checkOut": "2027-01-14",
  "message": "Arrival details"
}
```

## Admin endpoints
- `POST /api/v1/admin/auth/login`
- `GET /api/v1/admin/me`
- `GET /api/v1/admin/bookings?status=pending`
- `PATCH /api/v1/admin/bookings/:id/status`
- `POST /api/v1/admin/properties` (owner)
- `PATCH /api/v1/admin/properties/:id` (owner)
- `POST /api/v1/admin/payments/manual`

Admin endpoints except login require `Authorization: Bearer <token>`. Owner-only endpoints require role `owner`.

## Booking rules
- Check-out is exclusive: a guest may check in on the day another guest checks out.
- A pending booking holds dates for `PENDING_HOLD_MINUTES` minutes.
- Confirmed bookings block overlapping dates.
- Availability is checked again inside a MySQL transaction while locking the property row to reduce race conditions.
- A request is not a confirmed reservation until an administrator confirms it.

## Payments and security
Payment records currently support manual cash/bank transfer/other entries only. Stripe and Mercado Pago are not connected yet. The next payment phase must use provider-hosted checkout, signed server-side webhooks, idempotency and provider transaction IDs. Never collect or store card numbers or CVV in this API.
- Set `FRONTEND_ORIGINS` to exact production frontend origins.
- Use HTTPS, a strong JWT secret and database credentials stored in the hosting environment.
- Do not commit `.env` or real credentials.
- Back up the database and restrict database network access.

## Hosting
Designed for a Node.js application host such as Hostinger Node.js App. Set the environment variables from `.env.example`, deploy the repository, install dependencies and use `npm start`. Run the schema once and create the owner user once before opening the admin dashboard.

## Current scope / not yet implemented
Email notifications, automated nightly pricing, calendar sync, cancellation policy automation, Stripe/Mercado Pago checkout and webhook handlers, file uploads, audit UI and integration tests against a live MySQL server are follow-up work. No API URL or live deployment is claimed until hosting and database credentials are configured and a health check passes.