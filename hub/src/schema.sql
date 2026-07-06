CREATE TABLE IF NOT EXISTS machines (
  id                 TEXT PRIMARY KEY,
  name               TEXT UNIQUE NOT NULL,
  os                 TEXT NOT NULL,
  age_pubkey         TEXT NOT NULL,
  machine_token_hash TEXT NOT NULL,
  last_seen          TIMESTAMPTZ,
  status             TEXT NOT NULL DEFAULT 'online',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS managed_items (
  id                   TEXT PRIMARY KEY,
  tool                 TEXT NOT NULL,
  item_key             TEXT NOT NULL,
  target_path_template TEXT NOT NULL,
  kind                 TEXT NOT NULL,
  format               TEXT NOT NULL,
  scope                TEXT NOT NULL,
  content              TEXT NOT NULL,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (item_key, scope)
);

CREATE TABLE IF NOT EXISTS secrets (
  name       TEXT PRIMARY KEY,
  ciphertext TEXT NOT NULL,
  recipients TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id        BIGSERIAL PRIMARY KEY,
  actor     TEXT,
  action    TEXT NOT NULL,
  target    TEXT,
  at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
