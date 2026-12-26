// New tables since the first version. They are made by the worker itself, so nobody has to run SQL by hand.
const TABLES = [
  "CREATE TABLE IF NOT EXISTS session_details ( session_hash TEXT PRIMARY KEY, player_name TEXT NOT NULL )",
  "CREATE TABLE IF NOT EXISTS player_questions ( nonce_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL )",
  "CREATE TABLE IF NOT EXISTS badge_keys ( id INTEGER PRIMARY KEY CHECK (id = 1), private_key TEXT NOT NULL, public_key TEXT NOT NULL )",
  "CREATE TABLE IF NOT EXISTS group_answers ( roblox_user_id TEXT PRIMARY KEY, answer TEXT NOT NULL, updated_at INTEGER NOT NULL )",
  "CREATE TABLE IF NOT EXISTS rate_limits ( who TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL )"
];

const done = new WeakSet();

export async function ensureTables(env) {
  if (done.has(env.DB)) return;
  await env.DB.batch(TABLES.map((sql) => env.DB.prepare(sql)));
  done.add(env.DB);
}
