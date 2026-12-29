# CareConnect fictional demo

Use the reviewed `supabase-migration` branch for both services. The mobile client is outside this deployment. Do not collect real personal, medical, card or banking information.

## Deployment

1. Publish the reviewed branch to the connected GitHub repository. Reserve a stable Vercel production origin for the web project. Use origins without paths or trailing slashes.
2. Create the Render service using `render.yaml`. It runs Node 24 in `backend`, installs with `npm ci --omit=dev`, starts with `npm start`, and checks `/health/db`. Render supplies the port. The server listens on all interfaces.
3. In Render, supply `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY` and `FRONTEND_URL`. The blueprint generates the server-only `JWT_SECRET`. For manual setup generate at least 32 random bytes. Set `NODE_ENV=production`. The database connection uses the included public Supabase CA certificate. Keep the storage bucket `careconnect-uploads` private.
4. In Vercel, select `web` as root, Node 24, `npm ci`, `npm run build` and output `build`. Set only `REACT_APP_API_URL` for CareConnect, using the actual Render HTTPS origin. Rebuild after changing it. The SPA fallback is in `web/vercel.json`. Configure Render's `FRONTEND_URL` to match the final Vercel origin exactly. Preview origins are excluded.
5. Check the deployed health endpoint, refresh a nested page, sign in as each role and verify private documents, community audio and Socket.IO from the final origin. A request to the admin API without a token should return 401. Use one API instance for the in-memory rate limits and Socket.IO delivery.

## Verification and maintenance

Run `npm ci && npm test` inside `backend`. Tests use in-memory PostgreSQL and Storage substitutes with loopback HTTP and Socket.IO. Inside `web`, provide the API origin and run `npm ci && CI=true npm run build`. The example environment files contain placeholders only. Keep credentials, backups, recovery keys, SQL exports and documents out of Git and build artifacts.

The Supabase credentials migration has already been applied. Do not import the old SQL dump over this database. For a separate legacy copy, verify an encrypted snapshot first. Run `npm run migrate:passwords` from `backend` for a count. The explicit `npm run migrate:passwords -- --apply` command locks account rows, verifies new hashes and updates the password columns transactionally. Recognized hashes are skipped. Neither startup nor deployment applies migrations.

For missing media, use only verified originals. Restore matching filenames locally under `backend/images` or `backend/uploads` and run `node migrate-storage.js` from `backend` with server credentials. Uploads use the existing folder prefix and disallow replacement. Check private access through the API. Signed URLs expire in 60 seconds and must never be persisted in the database.

The login endpoint is `POST /auth/login`. Send credentials only in the JSON body over HTTPS. The browser keeps an expiring bearer token in session storage. Legacy clients that rely on password query strings or URL-based identity require their own authentication update.
