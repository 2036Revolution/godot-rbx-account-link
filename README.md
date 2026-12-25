# Godot RBX Account Link

A lightweight account-linking service for a Godot multiplayer platform.

## Player access

- Players can join and play immediately as guests.
- Account linking is optional.
- A player becomes a verified account by linking at least one supported identity: Roblox or Discord.
- Players who do not link either identity remain guests.
- Do not block guest access just because a player has not linked an account.

## Verification methods

- **Sign in with Discord:** Discord OAuth2 confirms the Discord identity.
- **Sign in with Roblox:** Roblox OAuth2 with `openid profile` confirms the Roblox user ID and returns the username.
- **Roblox profile phrase:** an alternative for users whose Roblox profile description is publicly readable. The player copies a temporary phrase into the profile About section; the backend checks for the exact phrase.

The two Roblox methods are alternatives. Players can use any one method, or link more than one identity.

## Project layout

- `website/` — static account-linking page, hosted with GitHub Pages.
- `worker/` — Cloudflare Worker API.
- `database/schema.sql` — Cloudflare D1 schema.

## Important status

This repository is an initial implementation scaffold. It is **not deployed** and must not be treated as a production identity provider until the Cloudflare Worker, D1 database, Discord and Roblox OAuth applications, allowed website origin, and Godot server integration are configured and tested.

The website uses a deliberately minimal black-and-white design. It follows the visitor's device light/dark setting and avoids decorative UI.

Never put Discord and Roblox client secrets, the Godot backend secret, Cloudflare API tokens, or database credentials in this repository or in Godot client code.

## Architecture

1. A player joins the game without needing an account link.
2. If they choose to verify, the authenticated Godot game server creates a short-lived link session for that player.
3. The player opens the returned website URL.
4. The player signs in with Discord, signs in with Roblox, or uses the Roblox profile-description phrase as a fallback.
5. The Worker records provider IDs against the Godot user ID attached to the server-created session.
6. The Godot server checks the verified identity when needed. Guests remain able to play.

The Godot client must never call the privileged session-creation endpoint directly. Guest-versus-verified status must be decided by the trusted game backend, not by a value supplied by the client.

## Cloudflare setup

See [worker/README.md](worker/README.md) for Worker and D1 setup, required secrets, and endpoint details.

## Website setup

The website is plain HTML, CSS, and JavaScript. A GitHub Actions workflow publishes the `website/` directory to GitHub Pages whenever website files change. In repository Settings → Pages, select **GitHub Actions** as the build and deployment source. Configure its API base URL in `website/config.js` after deploying the Worker.

Proposed website address: https://2036revolution.github.io/godot-rbx-account-link/

## Security notes

- Link sessions expire after 15 minutes and are stored as SHA-256 hashes; the browser keeps the temporary link token in session storage so it survives the Discord redirect without storing it in D1.
- Roblox profile challenges expire after 10 minutes and are single-use after successful verification.
- Discord and Roblox OAuth use one-time state values; Roblox sign-in also uses PKCE.
- Provider IDs, not usernames, are the stable account identifiers.
- The Worker uses server-side credentials for privileged operations.
- Add rate limiting and abuse monitoring before public launch.
- Unlinking, account recovery, and changing a Godot account's primary identity need explicit product rules before release.

## License

No license has been selected yet. Until one is added, normal copyright restrictions apply.
