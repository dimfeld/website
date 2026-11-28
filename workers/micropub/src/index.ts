// Micropub, media and IndieAuth endpoints for imfeld.dev, served at micropub.imfeld.dev.
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { indieauth } from './indieauth.ts';
import { media, micropub } from './micropub.ts';
import type { AppEnv } from './types.ts';

const app = new Hono<AppEnv>();

// Browser-based clients call the API from other origins with a bearer token. No cookies are
// used for these endpoints, so allowing any origin is safe.
let apiCors = cors({
  origin: '*',
  allowHeaders: ['Authorization', 'Content-Type'],
  allowMethods: ['GET', 'POST', 'OPTIONS'],
  exposeHeaders: ['Location'],
});
app.use('/micropub', apiCors);
app.use('/media', apiCors);
app.use('/token', apiCors);
app.use('/token/revoke', apiCors);
// Discovery, and code redemption for identity-only clients (POST /auth). Not /auth/consent.
app.use('/.well-known/oauth-authorization-server', apiCors);
app.use('/auth', apiCors);

app.route('/micropub', micropub);
app.route('/media', media);
app.route('/', indieauth);

app.get('/', (c) =>
  c.text(
    `Micropub endpoint for ${c.env.SITE_URL}: ${new URL('/micropub', c.env.ISSUER_URL)}\n`
  )
);

app.onError((err, c) => {
  console.error(err);
  return c.json(
    { error: 'server_error', error_description: 'Internal error' },
    500
  );
});

export default app;
