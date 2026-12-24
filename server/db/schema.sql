-- AZ Life RP · konsolidə edilmiş, təkrar işə salına bilən (idempotent) sxem.
-- Server hər açılışda bu faylı icra edir; mövcud bazalar silinmədən yenilənir.

CREATE TABLE IF NOT EXISTS players (
  id BIGSERIAL PRIMARY KEY,
  username VARCHAR(24) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE players ADD COLUMN IF NOT EXISTS role VARCHAR(64) NOT NULL DEFAULT 'player';
ALTER TABLE players ALTER COLUMN role TYPE VARCHAR(64);
ALTER TABLE players ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ;
ALTER TABLE players ADD COLUMN IF NOT EXISTS muted_until TIMESTAMPTZ;
ALTER TABLE players ADD COLUMN IF NOT EXISTS admin_note TEXT;
ALTER TABLE players ADD COLUMN IF NOT EXISTS ban_reason VARCHAR(180);
ALTER TABLE players ADD COLUMN IF NOT EXISTS warn_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN IF NOT EXISTS jailed_until TIMESTAMPTZ;
UPDATE players SET role='Senior Administrator' WHERE role='admin';

CREATE TABLE IF NOT EXISTS chat_messages (
  id BIGSERIAL PRIMARY KEY,
  player_id BIGINT REFERENCES players(id) ON DELETE SET NULL,
  username VARCHAR(24) NOT NULL,
  message VARCHAR(500) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS chat_messages_created_at_idx ON chat_messages(created_at DESC);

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
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  game_state JSONB
);
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS game_state JSONB;
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS fuel SMALLINT NOT NULL DEFAULT 100 CHECK (fuel BETWEEN 0 AND 100);
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS selected_vehicle VARCHAR(16) NOT NULL DEFAULT 'modern';
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS mission_step SMALLINT NOT NULL DEFAULT 0 CHECK (mission_step >= 0);
ALTER TABLE player_profiles ALTER COLUMN mission_step TYPE INTEGER;
ALTER TABLE player_profiles DROP CONSTRAINT IF EXISTS player_profiles_mission_step_check;
ALTER TABLE player_profiles ADD CONSTRAINT player_profiles_mission_step_check CHECK (mission_step >= 0);
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS mission_completed_count INTEGER NOT NULL DEFAULT 0 CHECK (mission_completed_count >= 0);
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS daily_streak SMALLINT NOT NULL DEFAULT 0 CHECK (daily_streak BETWEEN 0 AND 7);
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS last_daily_claim_at TIMESTAMPTZ;
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS has_license BOOLEAN NOT NULL DEFAULT FALSE;
-- Əvvəlki sxemdə çatışmayan sütun: missiya cooldown-u üçün lazım idi.
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS last_task_at TIMESTAMPTZ;
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS last_job_payout_at TIMESTAMPTZ;
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS job_earned_day DATE;
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS job_earned_today INTEGER NOT NULL DEFAULT 0 CHECK (job_earned_today >= 0);
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS owned_vehicles TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE player_profiles ALTER COLUMN selected_vehicle SET DEFAULT 'modern';
UPDATE player_profiles SET selected_vehicle='modern' WHERE selected_vehicle='default';
UPDATE player_profiles SET owned_vehicles=ARRAY[selected_vehicle] WHERE vehicle IS NOT NULL AND cardinality(owned_vehicles)=0;

CREATE TABLE IF NOT EXISTS player_friends (
  requester_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  addressee_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  status VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (requester_id, addressee_id),
  CHECK (requester_id <> addressee_id)
);
CREATE INDEX IF NOT EXISTS player_friends_addressee_idx ON player_friends(addressee_id, status);

CREATE TABLE IF NOT EXISTS admin_action_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_id BIGINT REFERENCES players(id) ON DELETE SET NULL,
  target_id BIGINT REFERENCES players(id) ON DELETE SET NULL,
  action VARCHAR(32) NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  server_id VARCHAR(8) NOT NULL DEFAULT 'az1',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS admin_action_logs_created_idx ON admin_action_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS private_messages (
  id BIGSERIAL PRIMARY KEY,
  sender_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  receiver_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  message VARCHAR(500) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS private_messages_pair_idx ON private_messages(sender_id, receiver_id, created_at DESC);

CREATE TABLE IF NOT EXISTS player_reports (
  id BIGSERIAL PRIMARY KEY,
  reporter_id BIGINT REFERENCES players(id) ON DELETE SET NULL,
  reported_id BIGINT REFERENCES players(id) ON DELETE SET NULL,
  reason VARCHAR(300) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewed','closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS player_reports_open_idx ON player_reports(status, created_at DESC);

CREATE TABLE IF NOT EXISTS player_achievements (
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  achievement_key VARCHAR(40) NOT NULL,
  unlocked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (player_id, achievement_key)
);

-- İstifadəçi adı böyük/kiçik hərfdən asılı olmayaraq unikal olmalıdır.
CREATE INDEX IF NOT EXISTS players_username_lower_lookup_idx ON players (lower(username));
CREATE OR REPLACE FUNCTION prevent_case_insensitive_duplicate_username()
RETURNS trigger AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(lower(NEW.username)));
  IF EXISTS (SELECT 1 FROM players p WHERE lower(p.username)=lower(NEW.username) AND p.id IS DISTINCT FROM NEW.id) THEN
    RAISE EXCEPTION 'Username already exists (case-insensitive)' USING ERRCODE='23505';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS players_username_case_insensitive_guard ON players;
CREATE TRIGGER players_username_case_insensitive_guard
BEFORE INSERT OR UPDATE OF username ON players
FOR EACH ROW EXECUTE FUNCTION prevent_case_insensitive_duplicate_username();

-- Fraksiyalar (server tərəfdən idarə olunur).
CREATE TABLE IF NOT EXISTS faction_members (
  player_id BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  faction_key VARCHAR(24) NOT NULL,
  rank_key VARCHAR(24) NOT NULL DEFAULT 'recruit',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE faction_members ADD COLUMN IF NOT EXISTS on_duty BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE faction_members DROP CONSTRAINT IF EXISTS faction_members_faction_key_check;
ALTER TABLE faction_members ADD CONSTRAINT faction_members_faction_key_check CHECK (faction_key IN ('police','ems','mechanic','taxi','courier','news'));
CREATE INDEX IF NOT EXISTS faction_members_faction_idx ON faction_members(faction_key);

CREATE TABLE IF NOT EXISTS faction_applications (
  id BIGSERIAL PRIMARY KEY,
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  faction_key VARCHAR(24) NOT NULL,
  note VARCHAR(240) NOT NULL DEFAULT '',
  status VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by BIGINT REFERENCES players(id) ON DELETE SET NULL
);
ALTER TABLE faction_applications DROP CONSTRAINT IF EXISTS faction_applications_faction_key_check;
ALTER TABLE faction_applications ADD CONSTRAINT faction_applications_faction_key_check CHECK (faction_key IN ('police','ems','mechanic','taxi','courier','news'));
CREATE UNIQUE INDEX IF NOT EXISTS faction_application_one_pending_idx ON faction_applications(player_id) WHERE status='pending';

-- Pul dəyişikliklərinin dəyişməz audit jurnalı.
CREATE TABLE IF NOT EXISTS economy_transactions (
  id BIGSERIAL PRIMARY KEY,
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  cash_delta INTEGER NOT NULL DEFAULT 0,
  bank_delta INTEGER NOT NULL DEFAULT 0,
  cash_after INTEGER NOT NULL,
  bank_after INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS economy_transactions_player_created_idx ON economy_transactions(player_id, created_at DESC);
CREATE OR REPLACE FUNCTION log_player_economy_change() RETURNS trigger AS $$
BEGIN
  IF NEW.cash IS DISTINCT FROM OLD.cash OR NEW.bank IS DISTINCT FROM OLD.bank THEN
    INSERT INTO economy_transactions(player_id,cash_delta,bank_delta,cash_after,bank_after)
    VALUES(NEW.player_id,NEW.cash-OLD.cash,NEW.bank-OLD.bank,NEW.cash,NEW.bank);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS player_economy_audit ON player_profiles;
CREATE TRIGGER player_economy_audit AFTER UPDATE OF cash,bank ON player_profiles
FOR EACH ROW EXECUTE FUNCTION log_player_economy_change();


CREATE TABLE IF NOT EXISTS player_inventory (
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  item VARCHAR(24) NOT NULL,
  qty INTEGER NOT NULL CHECK (qty >= 0),
  PRIMARY KEY (player_id, item)
);

ALTER TABLE players ADD COLUMN IF NOT EXISTS wanted SMALLINT NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS police_records (
  id BIGSERIAL PRIMARY KEY,
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  officer_id BIGINT REFERENCES players(id) ON DELETE SET NULL,
  kind VARCHAR(16) NOT NULL,
  reason VARCHAR(180) NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Community Forum: hər AZ#1/TR#1 DB-də ayrıca saxlanılır.
CREATE TABLE IF NOT EXISTS forum_topics (
  id BIGSERIAL PRIMARY KEY,
  author_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  category VARCHAR(32) NOT NULL CHECK (category IN ('general','admin-application','leader-application','player-complaint','admin-complaint','technical')),
  title VARCHAR(120) NOT NULL,
  body TEXT NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'open',
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  target_username VARCHAR(24),
  evidence_url TEXT,
  application_type VARCHAR(32),
  decision_note TEXT NOT NULL DEFAULT '',
  assigned_to BIGINT REFERENCES players(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS forum_topics_created_idx ON forum_topics(created_at DESC);
CREATE INDEX IF NOT EXISTS forum_topics_category_idx ON forum_topics(category,created_at DESC);
CREATE TABLE IF NOT EXISTS forum_replies (
  id BIGSERIAL PRIMARY KEY,
  topic_id BIGINT NOT NULL REFERENCES forum_topics(id) ON DELETE CASCADE,
  author_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS forum_replies_topic_idx ON forum_replies(topic_id,created_at);
CREATE TABLE IF NOT EXISTS forum_reactions (
  topic_id BIGINT NOT NULL REFERENCES forum_topics(id) ON DELETE CASCADE,
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  reaction VARCHAR(16) NOT NULL CHECK (reaction IN ('helpful','like')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(topic_id,player_id,reaction)
);
CREATE TABLE IF NOT EXISTS forum_events (
  id BIGSERIAL PRIMARY KEY,
  author_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  title VARCHAR(120) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  starts_at TIMESTAMPTZ NOT NULL,
  location VARCHAR(160) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS forum_event_rsvps (
  event_id BIGINT NOT NULL REFERENCES forum_events(id) ON DELETE CASCADE,
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(event_id,player_id)
);
CREATE TABLE IF NOT EXISTS forum_announcements (
  id BIGSERIAL PRIMARY KEY,
  author_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  title VARCHAR(120) NOT NULL,
  body TEXT NOT NULL,
  is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS forum_reports (
  id BIGSERIAL PRIMARY KEY,
  reporter_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  reported_username VARCHAR(24),
  topic_id BIGINT REFERENCES forum_topics(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  evidence_url TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS forum_notifications (
  id BIGSERIAL PRIMARY KEY,
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  topic_id BIGINT REFERENCES forum_topics(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS forum_messages (
  id BIGSERIAL PRIMARY KEY,
  sender_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  receiver_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  message VARCHAR(500) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS forum_messages_pair_idx ON forum_messages(sender_id,receiver_id,created_at DESC);
CREATE TABLE IF NOT EXISTS forum_blocks (
  blocker_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  blocked_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(blocker_id,blocked_id)
);
CREATE TABLE IF NOT EXISTS forum_sanctions (
  player_id BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  expires_at TIMESTAMPTZ,
  created_by BIGINT REFERENCES players(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS forum_badges (
  id BIGSERIAL PRIMARY KEY,
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  badge_key VARCHAR(40) NOT NULL,
  label VARCHAR(48) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(player_id,badge_key)
);
CREATE TABLE IF NOT EXISTS forum_audit (
  id BIGSERIAL PRIMARY KEY,
  actor_id BIGINT REFERENCES players(id) ON DELETE SET NULL,
  action VARCHAR(80) NOT NULL,
  target VARCHAR(160),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- Compatibility migration for the live per-server forum schema.
ALTER TABLE forum_topics ADD COLUMN IF NOT EXISTS server_id VARCHAR(8);
ALTER TABLE forum_topics ADD COLUMN IF NOT EXISTS author_name VARCHAR(24);
UPDATE forum_topics t SET author_name=p.username FROM players p WHERE t.author_id=p.id AND (t.author_name IS NULL OR t.author_name='');
ALTER TABLE forum_replies ADD COLUMN IF NOT EXISTS author_name VARCHAR(24);
UPDATE forum_replies r SET author_name=p.username FROM players p WHERE r.author_id=p.id AND (r.author_name IS NULL OR r.author_name='');
ALTER TABLE forum_events ADD COLUMN IF NOT EXISTS server_id VARCHAR(8);
ALTER TABLE forum_events ADD COLUMN IF NOT EXISTS created_by BIGINT;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='forum_events' AND column_name='author_id') THEN EXECUTE 'UPDATE forum_events SET created_by=author_id WHERE created_by IS NULL'; END IF; END $$;
ALTER TABLE forum_announcements ADD COLUMN IF NOT EXISTS server_id VARCHAR(8);
ALTER TABLE forum_announcements ADD COLUMN IF NOT EXISTS author_name VARCHAR(24);
UPDATE forum_announcements a SET author_name=p.username FROM players p WHERE a.author_id=p.id AND (a.author_name IS NULL OR a.author_name='');
ALTER TABLE forum_notifications ADD COLUMN IF NOT EXISTS server_id VARCHAR(8);
ALTER TABLE forum_notifications ADD COLUMN IF NOT EXISTS actor_id BIGINT;
ALTER TABLE forum_notifications ADD COLUMN IF NOT EXISTS kind VARCHAR(32) DEFAULT 'reply';
ALTER TABLE forum_reports ADD COLUMN IF NOT EXISTS server_id VARCHAR(8);
ALTER TABLE forum_reports ADD COLUMN IF NOT EXISTS reported_player_id BIGINT;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='forum_reports' AND column_name='reported_username') THEN EXECUTE 'UPDATE forum_reports r SET reported_player_id=p.id FROM players p WHERE lower(r.reported_username)=lower(p.username) AND r.reported_player_id IS NULL'; END IF; END $$;

ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS skills JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS spouse_id BIGINT;
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS debt BIGINT NOT NULL DEFAULT 0 CHECK (debt >= 0);
CREATE TABLE IF NOT EXISTS houses (id INT PRIMARY KEY, owner_id BIGINT NOT NULL, keys BIGINT[] NOT NULL DEFAULT '{}', stash BIGINT NOT NULL DEFAULT 0 CHECK (stash >= 0));
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS last_salary TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS sms (id BIGSERIAL PRIMARY KEY, from_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE, to_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE, body VARCHAR(160) NOT NULL);
CREATE INDEX IF NOT EXISTS sms_to_idx ON sms(to_id, id DESC);
CREATE TABLE IF NOT EXISTS mayor_votes (week INT NOT NULL, voter BIGINT NOT NULL, candidate BIGINT NOT NULL, PRIMARY KEY (week, voter));

CREATE TABLE IF NOT EXISTS player_extra (
  player_id BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  data JSONB NOT NULL DEFAULT '{}'
);
