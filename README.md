# Godot RBX Account Link

A lightweight account-linking service for a Godot multiplayer platform.

## Player access

- Players can join and play immediately as guests.
- Account linking is optional.
- Linking Roblox or Discord adds a verified external identity to the player's Godot account; it does not create a password.
- Players who do not link either identity can continue as guests.
- Do not block guest access just because a player has not linked an account.

## Group ranks

- Ranks come from the group **Countryballs Aurora** (10608653), out of `live/ranks.txt` in the repository `countryballs-aurora-archive`. A GitHub Action there keeps it in sync with Roblox. The worker needs no Roblox key.
- The highest role counts, except: Suspended (10) and the "Non-... player" roles (3 to 8) always win.
- A list older than 3 days gives no staff ranks (49 and up).
- Roblox never gives rank 255 in the game. That one belongs to the owner's key file.
- Players who are not linked are Guests. On public servers guests can not build. They can in single-player and on servers players host themselves. The game server checks this.

## Verification methods

- **Sign in with Discord:** Discord OAuth2 confirms the Discord identity.
- **Roblox profile phrase:** an alternative for users whose Roblox profile description is publicly readable. The player copies a temporary phrase into the profile About section; the backend checks for the exact phrase.

Discord linking and Roblox profile-description verification are independent. Players can link either or both.

## Project layout

- `website/` — static account-linking page, hosted with GitHub Pages.
- `worker/` — Cloudflare Worker API.
- `database/schema.sql` — Cloudflare D1 schema.

## Important status

The Cloudflare Worker API is deployed and connected to its dedicated D1 database. The website configuration points to that Worker. This is still an initial implementation and must not be treated as a production identity provider until the required Worker secrets/variables, Discord OAuth application, allowed website origin, GitHub Pages deployment, and Godot server integration are configured and tested.

The website uses a deliberately minimal black-and-white design. It follows the visitor's device light/dark setting and avoids decorative UI.

Never put Discord and Roblox client secrets, the Godot backend secret, Cloudflare API tokens, or database credentials in this repository or in Godot client code.

## Architecture

1. A player joins the game without needing an account link.
2. If they choose to verify, the authenticated Godot game server creates a short-lived link session for that player.
3. The player opens the returned website URL.
4. The player links Discord with OAuth2 or verifies Roblox ownership by adding a temporary phrase to their public profile description.
5. The Worker records provider IDs against the Godot user ID attached to the server-created session.
6. When the game needs verification, its trusted server calls `POST /api/accounts/lookup` and checks the returned provider identities. Guests remain able to play.

There are no player passwords. The game's trusted backend is responsible for creating/persisting Godot user IDs, authenticating active game connections, and issuing any device/session credentials. A device ID alone is not proof of ownership. The Worker backend secret is only for server-to-server calls and must never be included in a public game client.

The Godot client must never call the privileged session-creation endpoint directly. Guest-versus-verified status must be decided by the trusted game backend, not by a value supplied by the client.

## Cloudflare setup

See [worker/README.md](worker/README.md) for Worker and D1 setup, required secrets, and endpoint details.

## Website setup

The website is plain HTML, CSS, and JavaScript. A GitHub Actions workflow publishes the `website/` directory to GitHub Pages whenever website files change. In repository Settings → Pages, select **GitHub Actions** as the build and deployment source. Configure its API base URL in `website/config.js` after deploying the Worker.

Proposed website address: https://2036revolution.github.io/godot-rbx-account-link/

## Security notes

- Link sessions expire after 15 minutes and are stored as SHA-256 hashes; the browser keeps the temporary link token in session storage so it survives the Discord redirect without storing it in D1.
- Only link from your own game: whoever sends somebody a link would get that person's rank. The page shows the player name and a code to compare.
- Roblox profile challenges expire after 10 minutes and are single-use after successful verification.
- Discord OAuth uses one-time state values.
- Provider IDs, not usernames, are the stable account identifiers.
- The Worker uses server-side credentials for privileged operations.
- Unlinking, account recovery, and changing a Godot account's primary identity need explicit product rules before release.

## License

No license has been selected yet. Until one is added, normal copyright restrictions apply.
