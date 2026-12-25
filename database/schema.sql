PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS link_sessions (
  session_hash TEXT PRIMARY KEY,
  godot_user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_link_sessions_expiry
  ON link_sessions(expires_at);

CREATE TABLE IF NOT EXISTS roblox_challenges (
  challenge_id TEXT PRIMARY KEY,
  session_hash TEXT NOT NULL,
  roblox_user_id TEXT NOT NULL,
  phrase TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  verified_at INTEGER,
  FOREIGN KEY (session_hash) REFERENCES link_sessions(session_hash)
);

CREATE INDEX IF NOT EXISTS idx_roblox_challenges_session
  ON roblox_challenges(session_hash);

CREATE TABLE IF NOT EXISTS discord_oauth_states (
  state_hash TEXT PRIMARY KEY,
  session_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (session_hash) REFERENCES link_sessions(session_hash)
);

CREATE TABLE IF NOT EXISTS linked_accounts (
  godot_user_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('roblox', 'discord')),
  provider_user_id TEXT NOT NULL,
  username TEXT NOT NULL,
  display_name TEXT,
  verified_at INTEGER NOT NULL,
  PRIMARY KEY (godot_user_id, provider),
  UNIQUE (provider, provider_user_id)
);

CREATE INDEX IF NOT EXISTS idx_linked_accounts_provider_user
  ON linked_accounts(provider, provider_user_id);

CREATE TABLE IF NOT EXISTS roblox_oauth_states (
  state_hash TEXT PRIMARY KEY,
  session_hash TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (session_hash) REFERENCES link_sessions(session_hash)
);
