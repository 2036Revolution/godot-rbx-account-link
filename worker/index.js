import { makeQuestion, whoSigned, makeBadge, publicBadgeKey, cleanName } from "./player.js";
import { ensureTables } from "./tables.js";

const WORDS = [
  "amber", "birch", "cobalt", "comet", "copper", "dawn", "delta", "ember",
  "fern", "flint", "frost", "harbor", "indigo", "juniper", "lantern", "maple",
  "marble", "meadow", "meteor", "moss", "nectar", "ocean", "onyx", "orbit",
  "pebble", "pepper", "quartz", "raven", "ripple", "silver", "spruce", "willow",
  "acorn", "breeze", "canyon", "cedar", "coral", "crystal", "daisy", "drift",
  "echo", "elm", "feather", "glacier", "grove", "honey", "island", "ivory",
  "lagoon", "lemon", "lotus", "lunar", "meadowlark", "midnight", "mosaic", "opal",
  "panda", "parchment", "pine", "planet", "rainbow", "saffron", "thistle", "velvet"
];

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers }
  });

const now = () => Math.floor(Date.now() / 1000);

function randomHex(bytes = 24) {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return [...data].map((value) => value.toString(16).padStart(2, "0")).join("");
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = env.WEBSITE_ORIGIN;
  const headers = { "Vary": "Origin" };
  if (origin && allowed && origin === allowed) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type";
  }
  return headers;
}

function withCors(response, request, env) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(corsHeaders(request, env))) headers.set(key, value);
  return new Response(response.body, { status: response.status, headers });
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

async function getSession(env, token) {
  if (typeof token !== "string" || token.length < 32 || token.length > 256) return null;
  const hash = await sha256(token);
  const row = await env.DB.prepare(
    "SELECT session_hash, godot_user_id, expires_at, consumed_at FROM link_sessions WHERE session_hash = ?"
  ).bind(hash).first();
  if (!row || row.expires_at < now() || row.consumed_at) return null;
  return row;
}

/** The same Roblox or Discord account may move to a new Godot player (new computer, lost key). The newest proof wins. */
async function saveAccount(env, godotUserId, provider, id, username, displayName) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM linked_accounts WHERE provider = ? AND provider_user_id = ? AND godot_user_id <> ?").bind(provider, id, godotUserId),
    env.DB.prepare(
      "INSERT INTO linked_accounts (godot_user_id, provider, provider_user_id, username, display_name, verified_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(godot_user_id, provider) DO UPDATE SET provider_user_id = excluded.provider_user_id, username = excluded.username, display_name = excluded.display_name, verified_at = excluded.verified_at"
    ).bind(godotUserId, provider, id, username, displayName, now())
  ]);
}

/** true when this address did this too often in the last 10 minutes */
async function tooOften(request, env, what, most) {
  const slot = Math.floor(now() / 600);
  const who = await sha256(`${slot}|${what}|${request.headers.get("CF-Connecting-IP") || "?"}`);
  const row = await env.DB.prepare(
    "INSERT INTO rate_limits (who, count, expires_at) VALUES (?, 1, ?) ON CONFLICT(who) DO UPDATE SET count = count + 1 RETURNING count"
  ).bind(who, (slot + 1) * 600).first();
  return row.count > most;
}

const slowDown = () => json({ error: "Too many tries. Wait 10 minutes." }, 429);

function makePhrase() {
  const chosen = [];
  for (let i = 0; i < 8; i++) {
    const index = crypto.getRandomValues(new Uint32Array(1))[0] % WORDS.length;
    chosen.push(WORDS[index]);
  }
  return chosen.join("-");
}

async function newSession(env, godotUserId, playerName) {
  const base = (env.WEBSITE_URL || "").replace(/\/$/, "");
  if (!base) return json({ error: "WEBSITE_URL is not configured" }, 500);
  const token = randomHex(32);
  const sessionHash = await sha256(token);
  const created = now();
  const expires = created + 15 * 60;
  const code = sessionHash.slice(0, 6).toUpperCase();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO link_sessions (session_hash, godot_user_id, created_at, expires_at) VALUES (?, ?, ?, ?)").bind(sessionHash, godotUserId, created, expires),
    env.DB.prepare("INSERT INTO session_details (session_hash, player_name) VALUES (?, ?)").bind(sessionHash, playerName)
  ]);
  // The token is behind a #, so it does not end up in the logs of the website's host
  return json({ url: `${base}/#session=${token}`, code, expiresAt: expires });
}

async function createLinkSession(request, env) {
  if (!env.GODOT_BACKEND_SECRET ||
      request.headers.get("Authorization") !== `Bearer ${env.GODOT_BACKEND_SECRET}`) {
    return json({ error: "Unauthorized" }, 401);
  }

  const body = await readJson(request);
  const godotUserId = typeof body?.godotUserId === "string" ? body.godotUserId.trim() : "";
  if (!godotUserId || godotUserId.length > 128) return json({ error: "Invalid godotUserId" }, 400);

  return newSession(env, godotUserId, cleanName(body.playerName));
}

async function createRobloxChallenge(body, env) {
  const session = await getSession(env, body?.session);
  if (!session) return json({ error: "Link session is invalid or expired" }, 401);

  let userId = String(body?.robloxUserId ?? "").trim();
  const username = String(body?.robloxUsername ?? "").trim().replace(/^@/, "");
  if (!userId && /^[A-Za-z0-9_]{3,20}$/.test(username)) {
    try {
      const response = await fetch("https://users.roblox.com/v1/usernames/users", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json", "User-Agent": "GodotRBXAccountLink/0.1" },
        body: JSON.stringify({ usernames: [username], excludeBannedUsers: true })
      });
      if (!response.ok) return json({ error: "Roblox username lookup failed; try again later" }, 502);
      userId = String((await response.json()).data?.[0]?.id ?? "");
    } catch {
      return json({ error: "Could not reach Roblox; try again later" }, 502);
    }
    if (!userId) return json({ error: "There is no Roblox account with that username" }, 404);
  }
  if (!/^\d{1,20}$/.test(userId)) return json({ error: "Enter a Roblox username or user ID" }, 400);

  const phrase = makePhrase();
  const challengeId = randomHex(16);
  const created = now();
  await env.DB.prepare(
    "INSERT INTO roblox_challenges (challenge_id, session_hash, roblox_user_id, phrase, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(challengeId, session.session_hash, userId, phrase, created, created + 600).run();

  return json({ challengeId, phrase, expiresAt: created + 600 });
}

async function verifyRoblox(body, env) {
  const session = await getSession(env, body?.session);
  if (!session) return json({ error: "Link session is invalid or expired" }, 401);
  if (await env.DB.prepare("SELECT 1 FROM roblox_challenges WHERE session_hash = ? AND verified_at IS NOT NULL").bind(session.session_hash).first()) {
    return json({ error: "This link was already used for a Roblox account. Open a new one from the game." }, 409);
  }

  const challenge = await env.DB.prepare(
    "SELECT challenge_id, session_hash, roblox_user_id, phrase, expires_at, verified_at FROM roblox_challenges WHERE challenge_id = ? AND session_hash = ?"
  ).bind(String(body?.challengeId || ""), session.session_hash).first();

  if (!challenge || challenge.expires_at < now() || challenge.verified_at) {
    return json({ error: "Challenge is invalid, expired, or already used" }, 400);
  }

  let profile;
  try {
    const response = await fetch(`https://users.roblox.com/v1/users/${encodeURIComponent(challenge.roblox_user_id)}`, {
      headers: { "Accept": "application/json", "User-Agent": "GodotRBXAccountLink/0.1" }
    });
    if (!response.ok) return json({ error: "Roblox profile lookup failed; try again later" }, 502);
    profile = await response.json();
  } catch {
    return json({ error: "Could not reach Roblox; try again later" }, 502);
  }

  if (String(profile.id) !== challenge.roblox_user_id) return json({ error: "Roblox returned a different profile than the requested user ID" }, 502);

  const description = typeof profile.description === "string" ? profile.description : "";
  if (!description.includes(challenge.phrase)) {
    return json({ verified: false, error: "The exact verification phrase was not found in that Roblox profile description." }, 200);
  }

  const verifiedAt = now();
  await saveAccount(env, session.godot_user_id, "roblox", challenge.roblox_user_id, profile.name || challenge.roblox_user_id, profile.displayName || profile.name || null);
  await env.DB.prepare("UPDATE roblox_challenges SET verified_at = ? WHERE challenge_id = ?")
    .bind(verifiedAt, challenge.challenge_id).run();

  return json({
    verified: true,
    account: { id: challenge.roblox_user_id, username: profile.name, displayName: profile.displayName }
  });
}


async function startDiscord(request, env, url) {
  if (!env.DISCORD_CLIENT_ID || !env.DISCORD_REDIRECT_URI) {
    return json({ error: "Discord OAuth is not configured" }, 503);
  }
  const token = url.searchParams.get("session");
  const session = await getSession(env, token);
  if (!session) return json({ error: "Link session is invalid or expired" }, 401);

  const state = randomHex(24);
  const stateHash = await sha256(state);
  const created = now();
  await env.DB.prepare(
    "INSERT INTO discord_oauth_states (state_hash, session_hash, created_at, expires_at) VALUES (?, ?, ?, ?)"
  ).bind(stateHash, session.session_hash, created, created + 600).run();

  const authorize = new URL("https://discord.com/oauth2/authorize");
  authorize.searchParams.set("client_id", env.DISCORD_CLIENT_ID);
  authorize.searchParams.set("redirect_uri", env.DISCORD_REDIRECT_URI);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("scope", "identify");
  authorize.searchParams.set("state", state);
  return Response.redirect(authorize.toString(), 302);
}

async function discordCallback(url, env) {
  const base = (env.WEBSITE_URL || "").replace(/\/$/, "");
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state || !base || !env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET || !env.DISCORD_REDIRECT_URI) {
    return Response.redirect(`${base}/?error=discord_config_or_callback`, 302);
  }

  const stateHash = await sha256(state);
  const stateRow = await env.DB.prepare(
    "SELECT session_hash, expires_at FROM discord_oauth_states WHERE state_hash = ?"
  ).bind(stateHash).first();

  await env.DB.prepare("DELETE FROM discord_oauth_states WHERE state_hash = ?").bind(stateHash).run();
  if (!stateRow || stateRow.expires_at < now()) {
    return Response.redirect(`${base}/?error=discord_state_expired`, 302);
  }

  const session = await env.DB.prepare(
    "SELECT godot_user_id, expires_at, consumed_at FROM link_sessions WHERE session_hash = ?"
  ).bind(stateRow.session_hash).first();
  if (!session || session.expires_at < now() || session.consumed_at) {
    return Response.redirect(`${base}/?error=link_session_expired`, 302);
  }

  const form = new URLSearchParams({
    client_id: env.DISCORD_CLIENT_ID,
    client_secret: env.DISCORD_CLIENT_SECRET,
    grant_type: "authorization_code",
    code,
    redirect_uri: env.DISCORD_REDIRECT_URI
  });

  const tokenResponse = await fetch("https://discord.com/api/v10/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form
  });
  if (!tokenResponse.ok) return Response.redirect(`${base}/?error=discord_token_exchange`, 302);
  const tokenData = await tokenResponse.json();

  const userResponse = await fetch("https://discord.com/api/v10/users/@me", {
    headers: { Authorization: `Bearer ${tokenData.access_token}` }
  });
  if (!userResponse.ok) return Response.redirect(`${base}/?error=discord_identity_lookup`, 302);
  const user = await userResponse.json();

  await saveAccount(env, session.godot_user_id, "discord", user.id, user.username, user.global_name || user.username);

  return Response.redirect(`${base}/?discord=linked`, 302);
}

async function lookupAccounts(request, env) {
  if (!env.GODOT_BACKEND_SECRET ||
      request.headers.get("Authorization") !== `Bearer ${env.GODOT_BACKEND_SECRET}`) {
    return json({ error: "Unauthorized" }, 401);
  }

  const body = await readJson(request);
  const godotUserId = typeof body?.godotUserId === "string" ? body.godotUserId.trim() : "";
  if (!godotUserId || godotUserId.length > 128) {
    return json({ error: "Invalid godotUserId" }, 400);
  }

  const result = await env.DB.prepare(
    "SELECT provider, provider_user_id, username, display_name, verified_at FROM linked_accounts WHERE godot_user_id = ? ORDER BY provider"
  ).bind(godotUserId).all();

  return json({ godotUserId, accounts: result.results || [] });
}

async function linkStatus(url, env) {
  const session = await getSession(env, url.searchParams.get("session"));
  if (!session) return json({ error: "Link session is invalid or expired" }, 401);

  const result = await env.DB.prepare(
    "SELECT provider, provider_user_id, username, display_name, verified_at FROM linked_accounts WHERE godot_user_id = ? ORDER BY provider"
  ).bind(session.godot_user_id).all();

  const details = await env.DB.prepare("SELECT player_name FROM session_details WHERE session_hash = ?").bind(session.session_hash).first();
  return json({
    accounts: result.results || [],
    player: { name: details?.player_name || "", id: session.godot_user_id.slice(0, 8), code: session.session_hash.slice(0, 6).toUpperCase() }
  });
}

async function playerRoute(request, env, url) {
  if (await tooOften(request, env, "player", 60)) return slowDown();
  const action = url.pathname.slice("/api/player/".length);
  if (action === "question") return json(await makeQuestion(env, now(), randomHex));
  if (!["link", "badge", "unlink"].includes(action)) return json({ error: "Not found" }, 404);

  const player = await whoSigned(env, url.host, action, await readJson(request), now());
  if (!player) return json({ error: "The player key could not be checked" }, 401);
  if (action === "link") return newSession(env, player.id, player.name);
  if (action === "unlink") {
    await env.DB.prepare("DELETE FROM linked_accounts WHERE godot_user_id = ?").bind(player.id).run();
    return json({ unlinked: true });
  }
  return json(await makeBadge(env, player.id, now()));
}

/** Once a day: throw away what is over. */
async function cleanUp(env) {
  const t = now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM player_questions WHERE expires_at < ?").bind(t),
    env.DB.prepare("DELETE FROM rate_limits WHERE expires_at < ?").bind(t),
    env.DB.prepare("DELETE FROM discord_oauth_states WHERE session_hash IN (SELECT session_hash FROM link_sessions WHERE expires_at < ?)").bind(t),
    env.DB.prepare("DELETE FROM roblox_challenges WHERE session_hash IN (SELECT session_hash FROM link_sessions WHERE expires_at < ?)").bind(t),
    env.DB.prepare("DELETE FROM session_details WHERE session_hash IN (SELECT session_hash FROM link_sessions WHERE expires_at < ?)").bind(t),
    env.DB.prepare("DELETE FROM link_sessions WHERE expires_at < ?").bind(t)
  ]);
}

export default {
  async scheduled(_event, env) {
    await ensureTables(env);
    await cleanUp(env);
  },


  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return withCors(new Response(null, { status: 204 }), request, env);
    }

    let response;
    try {
      if (url.pathname.startsWith("/api/") && url.pathname !== "/api/health") await ensureTables(env);
      if (request.method === "GET" && url.pathname === "/api/health") {
        response = json({ ok: true, service: "godot-rbx-account-link" });
      } else if (request.method === "POST" && url.pathname === "/api/link-sessions") {
        response = await createLinkSession(request, env);
      } else if (request.method === "POST" && url.pathname === "/api/accounts/lookup") {
        response = await lookupAccounts(request, env);
      } else if (request.method === "POST" && url.pathname.startsWith("/api/player/")) {
        response = await playerRoute(request, env, url);
      } else if (request.method === "GET" && url.pathname === "/api/badge-key") {
        response = new Response(await publicBadgeKey(env), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
      } else if (request.method === "POST" && url.pathname === "/api/roblox/challenge") {
        response = await tooOften(request, env, "challenge", 20) ? slowDown() : await createRobloxChallenge(await readJson(request), env);
      } else if (request.method === "POST" && url.pathname === "/api/roblox/verify") {
        response = await tooOften(request, env, "verify", 30) ? slowDown() : await verifyRoblox(await readJson(request), env);
      } else if (request.method === "GET" && url.pathname === "/api/discord/start") {
        response = await startDiscord(request, env, url);
      } else if (request.method === "GET" && url.pathname === "/api/discord/callback") {
        response = await discordCallback(url, env);
      } else if (request.method === "GET" && url.pathname === "/api/link/status") {
        response = await linkStatus(url, env);
      } else {
        response = json({ error: "Not found" }, 404);
      }
    } catch (error) {
      console.error("Account-link API error:", error);
      response = json({ error: "Internal server error" }, 500);
    }

    return withCors(response, request, env);
  }
};
