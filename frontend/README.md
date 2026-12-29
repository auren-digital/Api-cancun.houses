# Cancun Houses frontend

Responsive public booking site built with plain HTML, CSS and browser JavaScript. It reads active properties from the Cancun Houses API and submits booking requests to `POST /bookings`.

Serve this folder as a static site with `index.html` at the document root. Set the API origin in `config.js` and add this site's exact HTTPS origin to the API `FRONTEND_ORIGINS` setting. The site includes no sample inventory or credentials. Until real properties are added through the owner account, it displays an empty catalog state. Booking requests remain pending until an administrator confirms them.
