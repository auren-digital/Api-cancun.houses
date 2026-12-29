# Cancun Houses API

API independiente de reservas para Cancun Houses. Mantiene su propia base de datos y no depende de AUREN Booking Engine ni de otros proyectos.

## Requisitos

- Node.js 20 o superior y npm.
- MySQL 8 o MariaDB compatible con InnoDB, claves foráneas y columnas JSON.
- Cuenta de base de datos limitada a `cancun_houses`.

## Instalación local

```sh
npm install
cp .env.example .env
```

Crea la base y una cuenta dedicada en MySQL (cambia la contraseña por una segura):

```sql
CREATE DATABASE cancun_houses CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'cancun_houses_user'@'localhost' IDENTIFIED BY 'CAMBIAR_POR_UN_SECRETO';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, INDEX, ALTER ON cancun_houses.* TO 'cancun_houses_user'@'localhost';
```

Importa el esquema inicial y configura `.env` con los datos de conexión:

```sh
mysql -u cancun_houses_user -p cancun_houses < database/schema.sql
```

Genera un secreto JWT aleatorio de al menos 32 caracteres y completa las variables de `.env`. Crea el primer administrador propietario desde un entorno seguro:

```sh
ADMIN_NAME='Nombre' ADMIN_EMAIL='admin@example.com' ADMIN_PASSWORD='una-frase-segura-de-12-o-mas-caracteres' npm run admin:create
npm start
```

El proceso de crear administrador inserta un usuario `owner`; no imprime ni guarda la contraseña en el repositorio.

## Variables de entorno

| Variable | Uso |
| --- | --- |
| `NODE_ENV` | `development` o `production`. |
| `PORT` | Puerto HTTP (default `3000`). |
| `API_BASE_PATH` | Prefijo de rutas (default `/api/v1`). |
| `TRUST_PROXY_HOPS` | Saltos de proxy confiables; `1` en Hostinger detrás de su proxy, `0` por defecto. |
| `FRONTEND_ORIGINS` | Orígenes CORS exactos separados por coma. |
| `JWT_SECRET` | Secreto aleatorio de 32+ caracteres. |
| `JWT_EXPIRES_IN` | Duración JWT, por ejemplo `8h`. |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Conexión MySQL/MariaDB. |
| `DB_CONNECTION_LIMIT` | Tamaño máximo del pool (default `10`). |
| `PENDING_HOLD_MINUTES` | Duración del bloqueo de una solicitud pendiente (default `20`). |
| `PUBLIC_RATE_LIMIT_WINDOW_MS`, `PUBLIC_RATE_LIMIT_MAX` | Ventana y máximo de solicitudes por IP (default `900000` y `100`). |

No añadas `.env`, tokens, claves privadas ni credenciales de base de datos a GitHub.

## Endpoints públicos

Prefijo por defecto: `/api/v1`.

- `GET /health`: comprueba la conexión con MySQL y responde `503` si no está disponible.
- `GET /properties`: propiedades activas.
- `GET /properties/:slug`: propiedad activa por slug.
- `GET /availability?propertyId=<uuid>&checkIn=YYYY-MM-DD&checkOut=YYYY-MM-DD`: disponibilidad; la salida es exclusiva.
- `POST /bookings`: crea una solicitud pendiente y bloquea fechas durante el plazo configurado.

Ejemplo de solicitud:

```json
{
  "propertyId": "00000000-0000-4000-8000-000000000001",
  "guestName": "Nombre del huésped",
  "guestEmail": "guest@example.com",
  "guestPhone": "+52 998 000 0000",
  "guests": 2,
  "checkIn": "2027-01-10",
  "checkOut": "2027-01-14",
  "message": "Detalles de llegada"
}
```

La respuesta de creación contiene `id`, `folio`, `status: pending` y `holdExpiresInMinutes`. No significa que la reserva esté confirmada.

## Endpoints administrativos

Todas las rutas salvo login usan `Authorization: Bearer <token>`.

- `POST /admin/auth/login`: `{ "email": "...", "password": "..." }`. Limita intentos por IP.
- `GET /admin/me`: devuelve el rol actual desde la base de datos; administradores inactivos pierden acceso inmediatamente.
- `GET /admin/bookings`: listado paginado. Acepta `status`, `propertyId`, `checkInFrom`, `checkInTo`, `page` y `limit` (1–100). Conserva `data` como arreglo y agrega `pagination`.
- `PATCH /admin/bookings/:id/status`: `{ "status": "confirmed|cancelled|rejected|completed" }`.
- `POST /admin/properties` y `PATCH /admin/properties/:id`: solo `owner`.
- `POST /admin/payments/manual`: registra efectivo, transferencia u otro pago manual.

El rol `manager` puede consultar y gestionar reservas y anotar pagos; no puede crear ni editar propiedades. Las operaciones de cambio de estado y pagos manuales quedan en `audit_logs`.

Ejemplo de listado:

```sh
curl 'http://localhost:3000/api/v1/admin/bookings?status=pending&page=1&limit=25' \
  -H 'Authorization: Bearer TOKEN'
```

## Reservas y disponibilidad

- Se permite que una entrada coincida con la salida exclusiva de otra reserva.
- Solicitudes activas pendientes y reservas confirmadas bloquean fechas; solicitudes pendientes vencidas no.
- La creación serializa por fila de propiedad y verifica conflictos dentro de la transacción.
- La confirmación vuelve a verificar disponibilidad bajo el mismo bloqueo de propiedad y solo confirma solicitudes pendientes no vencidas.
- El esquema incluye una restricción `check_out > check_in`. Las consultas usan parámetros enlazados.

## Errores

Los errores siguen `{ "error": { "code": "...", "message": "..." } }`. Los códigos comunes son `VALIDATION_ERROR`, `INVALID_DATES`, `DATES_UNAVAILABLE`, `GUEST_LIMIT`, `AUTH_REQUIRED`, `INVALID_TOKEN`, `OWNER_REQUIRED`, `BOOKING_NOT_FOUND`, `HOLD_EXPIRED`, `INVALID_BOOKING_TRANSITION`, `INVALID_FILTERS`, `CORS_DENIED` e `INTERNAL_ERROR`. Los errores internos no exponen consultas ni credenciales.

## Pagos y notificaciones futuras

Solo se guardan pagos manuales. La estructura de `payment_records` contempla proveedores, referencia externa, importe, moneda y estados. La integración posterior con Mercado Pago o Stripe debe usar checkout alojado, webhooks con firma verificada, comprobación server-to-server, idempotencia por referencia de proveedor y conciliación con reserva. Nunca se guardan números completos de tarjeta ni CVV. No hay cuentas conectadas ni cobros activos.

La app todavía no envía correo. Las futuras notificaciones (solicitud recibida, confirmación, cancelación y pago recibido) deben salir de eventos persistidos y usar un proveedor configurado por entorno; no se agregan credenciales SMTP al repositorio.

## Pruebas

```sh
npm install
npm test
```

Las pruebas unitarias no necesitan MySQL. Para ejecutar las pruebas de integración/concurrencia, prepara una base desechable separada, nunca una base de producción, y define `RUN_DB_TESTS=1`, `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` y `DB_PASSWORD`. La suite limpia únicamente las tablas del nombre de base configurado; usa un nombre explícito como `cancun_houses_test`. GitHub Actions levanta un servicio MySQL dedicado y lo configura automáticamente.

## Despliegue en Hostinger

1. Configura una aplicación Node.js con Node 20+ y el comando `npm start`.
2. Configura todas las variables de `.env.example` en el panel de entorno de Hostinger; usa un usuario MySQL dedicado y credenciales privadas.
3. Ejecuta el esquema inicial una sola vez en la base nueva. Para una base existente sigue el procedimiento aditivo en [`database/migrations/README.md`](database/migrations/README.md); no ejecutes el bootstrap sobre datos existentes sin revisar el destino.
4. Crea el primer owner con `npm run admin:create` en un entorno controlado.
5. Configura `FRONTEND_ORIGINS` con los dominios HTTPS exactos, revisa backups y abre `/api/v1/health`.

Este repositorio no ejecuta despliegues ni necesita créditos de Hostinger para desarrollar y probar. Mantén TLS, secretos del panel, backups verificados y acceso de red a MySQL restringido.
