ALTER TABLE confirmation_tokens RENAME TO confirmation_tokens_plaintext;

CREATE TABLE confirmation_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  reason TEXT NOT NULL,
  args_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  used_by TEXT
);

DROP TABLE confirmation_tokens_plaintext;

ALTER TABLE audit_log ADD COLUMN amount_cents INTEGER;
