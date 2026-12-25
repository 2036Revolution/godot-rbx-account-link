# Cloudflare Worker

The API is in `index.js`. Bind a Cloudflare D1 database named `DB` and apply `../database/schema.sql`.

## Required Worker secrets / variables

Set these in the Cloudflare Worker settings, never in GitHub:

- `GODOT_BACKEND_SECRET` — long random secret shared only by the trusted Godot game server and Worker.
- `DISCORD_CLIENT_ID` — Discord OAuth application client ID.
- `ROBLOX_CLIENT_ID` — Roblox OAuth application client ID.
- `ROBLOX_CLIENT_SECRET` — Roblox OAuth application secret (secret, not public).
- `ROBLOX_REDIRECT_URI` — exact callback URL, e.g. `https://YOUR-WORKER.workers.dev/api/roblox/callback`.
- `DISCORD_CLIENT_SECRET` — Discord OAuth application secret (secret, not public).
- `DISCORD_REDIRECT_URI` — exact callback URL, e.g. `https://YOUR-WORKER.workers.dev/api/discord/callback`.
- `WEBSITE_ORIGIN` — exact origin of the hosted website, e.g. `https://2036revolution.github.io`.
- `WEBSITE_URL` — full account page URL, e.g. `https://2036revolution.github.io/godot-rbx-account-link/`.

Bind the D1 database as `DB`.

## Routes

- `POST /api/link-sessions` — trusted game server only; requires `Authorization: Bearer GODOT_BACKEND_SECRET`; body: `{"godotUserId":"..." }`. Returns a one-time website URL and expires after 15 minutes.
- `GET /api/roblox/start?session=...` — starts Roblox OAuth2 sign-in using `openid profile` and PKCE.
- `GET /api/roblox/callback` — exchanges the Roblox authorization code, retrieves the user ID and username, and records the identity.
- `POST /api/roblox/challenge` — body: `{"session":"...","robloxUserId":"..." }`. Returns a phrase to put in the claimed profile description.
- `POST /api/roblox/verify` — body: `{"session":"...","challengeId":"..." }`. Checks the public Roblox profile description and records the verified Roblox ID.
- `GET /api/discord/start?session=...` — begins Discord OAuth2.
- `GET /api/discord/callback` — validates OAuth state, fetches the Discord identity, and records it.
- `GET /api/link/status?session=...` — returns linked provider identities for the active session.
- `GET /api/health` — health check.

## Deployment checklist

1. Create a Cloudflare Worker.
2. Upload/deploy `index.js` as the Worker entry point.
3. Create a D1 database and execute `../database/schema.sql`.
4. Bind the database as `DB`.
5. Set the required variables and secrets above.
6. Create a Discord application and add the exact `DISCORD_REDIRECT_URI` to its OAuth2 redirect URLs. The only requested scope is `identify`.
7. Set the website's API base URL in `website/config.js`.
8. Set the website origin and URL Worker variables to match the actual GitHub Pages URL.
9. Test with a non-production Godot account before using real player accounts.

## Godot server integration

Only a trusted server process may call `POST /api/link-sessions`. Do not embed `GODOT_BACKEND_SECRET` in a Godot client export. The game server should authenticate the player first, then send that server-verified Godot user ID to the Worker.

A public game client must not be able to request a session for an arbitrary Godot user ID.

## Limitations before public launch

- The Roblox check relies on the public Roblox user profile endpoint and may be rate-limited or temporarily unavailable.
- The phrase is temporary proof of profile control, not a permanent Roblox authentication token.
- Add request rate limits, monitoring, and a reviewed unlink/recovery policy before launch.
- This starter does not yet implement a full Godot account login system; it assumes your game/platform already has an authenticated Godot user ID.
