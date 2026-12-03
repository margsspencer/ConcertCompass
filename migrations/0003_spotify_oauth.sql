-- One row per in-progress "Link Spotify" sign-in. Single use, expires after 10 minutes.
-- The PKCE verifier never leaves the server; no Spotify tokens are ever stored.
CREATE TABLE oauth_states (
  state TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  verifier TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  return_to TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
