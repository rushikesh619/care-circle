import type { Express } from 'express';
import { fileURLToPath } from 'node:url';

const contract = fileURLToPath(new URL('../../contracts/openapi.json', import.meta.url));
const assets = new URL('../tooling/node_modules/swagger-ui-dist/', import.meta.url);
const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>CareCircle API — synthetic development</title>
  <link rel="stylesheet" href="/api-docs/swagger-ui.css">
</head>
<body>
  <header>
    <h1>CareCircle API</h1>
    <p>Synthetic development only. The contract includes planned endpoints.
       Try it out can modify your synthetic data. Never enter real patient information.</p>
  </header>
  <div id="swagger-ui"></div>
  <script src="/api-docs/swagger-ui-bundle.js"></script>
  <script src="/api-docs/swagger-init.js"></script>
</body>
</html>`;
const initializer = `window.addEventListener('load', () => {
  SwaggerUIBundle({
    url: '/api-docs/openapi.json',
    dom_id: '#swagger-ui',
    deepLinking: true,
    persistAuthorization: false,
    validatorUrl: null,
    presets: [SwaggerUIBundle.presets.apis]
  });
});`;

// Only mounted on explicit opt-in; the application itself remains loopback-only.
export function mountSwagger(app: Express, enabled = process.env.SWAGGER_ENABLED === 'true') {
  if (!enabled || process.env.NODE_ENV === 'production') return;
  app.use('/api-docs', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data:; connect-src 'self'; font-src 'self' data:; " +
        "base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    );
    next();
  });
  app.get('/api-docs', (_req, res) => {
    res.type('html').send(html);
  });
  app.get('/api-docs/openapi.json', (_req, res) => {
    res.sendFile(contract);
  });
  app.get('/api-docs/swagger-init.js', (_req, res) => {
    res.type('application/javascript').send(initializer);
  });
  for (const name of ['swagger-ui.css', 'swagger-ui-bundle.js']) {
    app.get('/api-docs/' + name, (_req, res) => {
      res.sendFile(fileURLToPath(new URL(name, assets)), (error) => {
        if (error && !res.headersSent) {
          res.status(503).type('text').send('Install development tooling: npm run setup:dev');
        }
      });
    });
  }
}
