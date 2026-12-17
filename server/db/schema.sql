CREATE TABLE IF NOT EXISTS players (
  id BIGSERIAL PRIMARY KEY,
  username VARCHAR(24) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS chat_messages (
  id BIGSERIAL PRIMARY KEY,
  player_id BIGINT REFERENCES players(id) ON DELETE SET NULL,
  username VARCHAR(24) NOT NULL,
  message VARCHAR(500) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS chat_messages_created_at_idx ON chat_messages(created_at DESC);

-- Persistent AZ Life RP 2.0 character and economy data.
CREATE TABLE IF NOT EXISTS player_profiles (
  player_id BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  cash INTEGER NOT NULL DEFAULT 1250 CHECK (cash >= 0),
  bank INTEGER NOT NULL DEFAULT 0 CHECK (bank >= 0),
  job VARCHAR(32) NOT NULL DEFAULT 'İşsiz',
  task_progress SMALLINT NOT NULL DEFAULT 0 CHECK (task_progress BETWEEN 0 AND 2),
  home VARCHAR(48),
  vehicle VARCHAR(48),
  fuel SMALLINT NOT NULL DEFAULT 100 CHECK (fuel BETWEEN 0 AND 100),
  hair VARCHAR(24) NOT NULL DEFAULT 'Qara',
  outfit VARCHAR(24) NOT NULL DEFAULT 'Şəhər geyimi',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


CREATE TABLE IF NOT EXISTS player_friends (
  requester_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  addressee_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  status VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (requester_id, addressee_id),
  CHECK (requester_id <> addressee_id)
);
CREATE INDEX IF NOT EXISTS player_friends_addressee_idx ON player_friends(addressee_id, status);

ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS fuel SMALLINT NOT NULL DEFAULT 100 CHECK (fuel BETWEEN 0 AND 100);
