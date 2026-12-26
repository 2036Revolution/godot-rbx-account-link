# Cloudflare Worker

The API entry point is `index.js`. It uses the modern ES module Worker format.

## D1 database

The Worker expects a Cloudflare D1 database binding named `DB`.

- Database: `godot-rbx-account-link-db`
- Binding: `DB`
- Schema: `../database/schema.sql`

The repository's `wrangler.toml` records the Worker and D1 binding so future deployments use the same configuration.

## Required Worker secrets / variables

Set these in the Cloudflare Worker settings, never in GitHub:

- `GODOT_BACKEND_SECRET` — long random secret shared only by the trusted Godot game server and Worker.
- `DISCORD_CLIENT_ID` — Discord OAuth application client ID.
- `DISCORD_CLIENT_SECRET` — Discord OAuth application secret (secret, not public).
- `DISCORD_REDIRECT_URI` — exact callback URL, e.g. `https://YOUR-WORKER.workers.dev/api/discord/callback`.
- `WEBSITE_ORIGIN` — exact origin of the hosted website, e.g. `https://2036revolution.github.io`.
- `WEBSITE_URL` — full account page URL, e.g. `https://2036revolution.github.io/godot-rbx-account-link/`.

## Routes

- `POST /api/link-sessions` — trusted game server only; requires `Authorization: Bearer GODOT_BACKEND_SECRET`; body: `{"godotUserId":"..." }`. The ID must already belong to a player authenticated by your game server. Returns a one-time website URL and expires after 15 minutes.
- `POST /api/roblox/challenge` — body: `{"session":"...","robloxUsername":"..." }` or `robloxUserId`. Returns a phrase to put in the claimed profile description.
- `POST /api/roblox/verify` — body: `{"session":"...","challengeId":"..." }`. Checks the public Roblox profile description and records the verified Roblox ID.
- `GET /api/discord/start?session=...` — begins Discord OAuth2.
- `GET /api/discord/callback` — validates OAuth state, fetches the Discord identity, and records it.
- `GET /api/link/status?session=...` — returns linked provider identities for the active session.
- `POST /api/accounts/lookup` — trusted game server only; requires `Authorization: Bearer GODOT_BACKEND_SECRET`; body: `{"godotUserId":"..." }`. Returns the verified provider identities attached to that Godot user ID. The server must authenticate the player and determine their Godot user ID before calling this route.
- `GET /api/health` — health check.

## Routes for the game (no secret needed)

Private servers are hosted by players, so the game must not contain `GODOT_BACKEND_SECRET`. These routes use the player's own key (`me.key`) instead. The player ID is the first 40 letters of the SHA-256 of the public key in PEM form, without the last line break.

1. `POST /api/player/question` returns `{"nonce", "expiresAt"}`. Works once, for 2 minutes.
2. Sign the text `mqwc-link|<worker host>|<action>|<nonce>|<name>` with RSA, PKCS#1 v1.5, SHA-256. `name` is the player name (letters, numbers, `_`) or empty.
3. `POST /api/player/<action>` with `{"key": public key PEM, "nonce", "signature": base64, "name"}`:
   - `link` returns `{"url", "code"}`. Open the url in the browser and show the code in the game.
   - `badge` returns `{"badge", "signature"}`, valid for one hour.
   - `unlink` removes the linked accounts.
4. `GET /api/badge-key` returns the public key for checking badges.

A game server accepts a badge only if the signature over the badge text (as received) is right, `for` is `mqwc`, `expires` is in the future, and `player` is the ID that just logged in with its key. The badge is base64 of JSON: `linked, robloxId, robloxName, discordId, group, rank, role, roles, listFrom, issued, expires`.

New tables and the badge key are made by the worker itself. Optional variable: `GROUP_RANKS_URL`.

Deploy this worker **before** the new website: the page needs the new answers. Test with `npm test`.

## Deployment checklist

1. Deploy this directory using the included `wrangler.toml`.
2. Create the D1 database and execute `../database/schema.sql`.
3. Confirm the D1 binding is named `DB`.
4. Set the required variables and secrets above.
5. Set the website's API base URL in `website/config.js`.
6. Set the website origin and URL Worker variables to match the actual GitHub Pages URL.
7. Test with a non-production Godot account before using real player accounts.

## Godot server integration

Only a trusted server process may call `POST /api/link-sessions` or `POST /api/accounts/lookup`. Do not embed `GODOT_BACKEND_SECRET` in a Godot client export. The game server must authenticate the player's current game connection first, then use the server-owned Godot user ID when calling the Worker.

There are no player passwords. The backend secret is strictly server-to-server authentication; it is never given to players. A device-stored session credential may be used by the game later, but it must be validated by the trusted game server and treated as a secret. A client-generated ID by itself is not proof of identity.

A public game client must not be able to request a link session or look up another player's account by supplying an arbitrary Godot user ID.

## Limitations before public launch

- The Roblox check relies on the public Roblox user profile endpoint and may be rate-limited or temporarily unavailable.
- Roblox profile phrase verification is temporary proof of control over a publicly readable profile description, not a permanent Roblox authentication token.
- The generated phrase contains eight randomly selected words and expires after 10 minutes.
- A Roblox account can belong to one player. Linking it again from another computer moves it there.
- This starter does not yet implement device registration, passwordless session issuance, or game-server player authentication. Those must be implemented in the Godot game's trusted backend; the Worker only stores and returns linked identities for a server-authenticated Godot user ID.
