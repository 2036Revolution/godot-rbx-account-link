// What the game itself may do, without any secret in the game. The player's own key file (me.key) signs a random
// question from this worker. The player ID is made from that key, so nobody can ask for somebody else's ID.
import { lookUpGroup, effective } from "./group.js";

const BADGE_TIME = 3600;
const RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const text = new TextEncoder();
const toB64 = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)));
const fromB64 = (value) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha = async (value) => hex(await crypto.subtle.digest("SHA-256", text.encode(value)));

function pem(der, what) {
  return `-----BEGIN ${what}-----\n${toB64(der).match(/.{1,64}/g).join("\n")}\n-----END ${what}-----`;
}

/** Same ID as online.gd: the first 40 letters of the SHA-256 of the public key. */
export async function readKey(value) {
  if (typeof value !== "string" || value.length > 1000) return null;
  const m = /^\s*-----BEGIN PUBLIC KEY-----([A-Za-z0-9+/=\s]+)-----END PUBLIC KEY-----\s*$/.exec(value);
  if (!m) return null;
  try {
    const key = await crypto.subtle.importKey("spki", fromB64(m[1].replace(/\s/g, "")), RSA, true, ["verify"]);
    if (key.algorithm.modulusLength < 2048) return null;
    const id = (await sha(pem(await crypto.subtle.exportKey("spki", key), "PUBLIC KEY"))).slice(0, 40);
    return { key, id };
  } catch {
    return null;
  }
}

export const cleanName = (value) => (typeof value === "string" && /^[A-Za-z0-9_]{3,20}$/.test(value) ? value : "");

/** The words the player signs. Address and action are in it, so an answer is useless anywhere else. */
export const signedWords = (host, action, nonce, name) => `mqwc-link|${host}|${action}|${nonce}|${name}`;

export async function makeQuestion(env, now, randomHex) {
  const nonce = randomHex(32);
  await env.DB.prepare("INSERT INTO player_questions (nonce_hash, expires_at) VALUES (?, ?)").bind(await sha(nonce), now + 120).run();
  return { nonce, expiresAt: now + 120 };
}

/** The player behind this request, or null. Every question works once. */
export async function whoSigned(env, host, action, body, now) {
  if (typeof body?.nonce !== "string" || typeof body?.signature !== "string" || body.nonce.length > 128 || body.signature.length > 1500) return null;
  const used = await env.DB.prepare("DELETE FROM player_questions WHERE nonce_hash = ? AND expires_at >= ? RETURNING nonce_hash")
    .bind(await sha(body.nonce), now).first();
  if (!used) return null;
  const player = await readKey(body.key);
  if (!player) return null;
  const name = cleanName(body.name);
  let good = false;
  try {
    good = await crypto.subtle.verify(RSA, player.key, fromB64(body.signature), text.encode(signedWords(host, action, body.nonce, name)));
  } catch { /* not base64 */ }
  return good ? { id: player.id, name } : null;
}

// The badge key is made here, once, and never leaves the database
async function badgeKey(env) {
  const get = () => env.DB.prepare("SELECT private_key, public_key FROM badge_keys WHERE id = 1").first();
  let row = await get();
  if (!row) {
    const pair = await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"]);
    await env.DB.prepare("INSERT INTO badge_keys (id, private_key, public_key) VALUES (1, ?, ?) ON CONFLICT(id) DO NOTHING")
      .bind(toB64(await crypto.subtle.exportKey("pkcs8", pair.privateKey)), pem(await crypto.subtle.exportKey("spki", pair.publicKey), "PUBLIC KEY")).run();
    row = await get();               // somebody else may have been first
  }
  return row;
}

export async function publicBadgeKey(env) {
  return (await badgeKey(env)).public_key + "\n";
}

export async function makeBadge(env, playerId, now) {
  const accounts = (await env.DB.prepare("SELECT provider, provider_user_id, username FROM linked_accounts WHERE godot_user_id = ?").bind(playerId).all()).results || [];
  const roblox = accounts.find((a) => a.provider === "roblox");
  const found = roblox ? await lookUpGroup(env, roblox.provider_user_id, now) : null;
  const badge = {
    for: "mqwc", player: playerId, issued: now, expires: now + BADGE_TIME,
    linked: Boolean(roblox),
    robloxId: roblox?.provider_user_id ?? "", robloxName: roblox?.username ?? "",
    discordId: accounts.find((a) => a.provider === "discord")?.provider_user_id ?? "",
    group: found?.group ?? "", listFrom: found?.updated ?? 0,
    ...effective(found, now),
    roles: (found?.roles ?? []).map((r) => [r.rank, r.name])
  };
  const data = toB64(text.encode(JSON.stringify(badge)));
  const key = await crypto.subtle.importKey("pkcs8", fromB64((await badgeKey(env)).private_key), RSA, false, ["sign"]);
  return { badge: data, signature: toB64(await crypto.subtle.sign(RSA, key, text.encode(data))) };
}
