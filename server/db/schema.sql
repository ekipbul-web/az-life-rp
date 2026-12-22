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
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  game_state JSONB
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

-- Saved vehicle selection, staged missions, moderation and private messaging.
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS selected_vehicle VARCHAR(16) NOT NULL DEFAULT 'default';
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS mission_step SMALLINT NOT NULL DEFAULT 0 CHECK (mission_step BETWEEN 0 AND 2);
ALTER TABLE players ADD COLUMN IF NOT EXISTS role VARCHAR(64) NOT NULL DEFAULT 'player';
ALTER TABLE players ALTER COLUMN role TYPE VARCHAR(64);
ALTER TABLE players ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ;
ALTER TABLE players ADD COLUMN IF NOT EXISTS admin_note TEXT;
UPDATE players SET role='Senior Administrator' WHERE role='admin';
CREATE TABLE IF NOT EXISTS admin_action_logs (id BIGSERIAL PRIMARY KEY,actor_id BIGINT REFERENCES players(id) ON DELETE SET NULL,target_id BIGINT REFERENCES players(id) ON DELETE SET NULL,action VARCHAR(32) NOT NULL,details JSONB NOT NULL DEFAULT '{}'::jsonb,server_id VARCHAR(8) NOT NULL DEFAULT 'az1',created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE INDEX IF NOT EXISTS admin_action_logs_created_idx ON admin_action_logs(created_at DESC);
ALTER TABLE players ALTER COLUMN role TYPE VARCHAR(64);
ALTER TABLE players ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ;
ALTER TABLE players ADD COLUMN IF NOT EXISTS admin_note TEXT;
UPDATE players SET role='Senior Administrator' WHERE role='admin';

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

ALTER TABLE players ADD COLUMN IF NOT EXISTS muted_until TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS private_messages (
 id BIGSERIAL PRIMARY KEY, sender_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 receiver_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 message VARCHAR(500) NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS private_messages_pair_idx ON private_messages(sender_id,receiver_id,created_at DESC);
CREATE TABLE IF NOT EXISTS player_reports (
 id BIGSERIAL PRIMARY KEY, reporter_id BIGINT REFERENCES players(id) ON DELETE SET NULL,
 reported_id BIGINT REFERENCES players(id) ON DELETE SET NULL, reason VARCHAR(300) NOT NULL,
 status VARCHAR(16) NOT NULL DEFAULT 'open' CHECK(status IN ('open','reviewed','closed')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS player_reports_open_idx ON player_reports(status,created_at DESC);

-- Case-insensitive username guard; trigger is safe to install even if legacy duplicate casing exists.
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

ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS mission_completed_count INTEGER NOT NULL DEFAULT 0 CHECK (mission_completed_count >= 0);
CREATE TABLE IF NOT EXISTS player_achievements (
 player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 achievement_key VARCHAR(40) NOT NULL,
 unlocked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(player_id,achievement_key)
);

ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS game_state JSONB;

 
-- Faction membership and applications (server-authoritative).
CREATE TABLE IF NOT EXISTS faction_members (
  player_id BIGINT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  faction_key VARCHAR(24) NOT NULL CHECK (faction_key IN ('police','ems','mechanic','taxi','courier','news')),
  rank_key VARCHAR(24) NOT NULL DEFAULT 'recruit',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE faction_members DROP CONSTRAINT IF EXISTS faction_members_faction_key_check;
ALTER TABLE faction_members ADD CONSTRAINT faction_members_faction_key_check CHECK (faction_key IN ('police','ems','mechanic','taxi','courier','news'));
CREATE INDEX IF NOT EXISTS faction_members_faction_idx ON faction_members(faction_key);
CREATE TABLE IF NOT EXISTS faction_applications (
  id BIGSERIAL PRIMARY KEY,
  player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  faction_key VARCHAR(24) NOT NULL CHECK (faction_key IN ('police','ems','mechanic','taxi','courier','news')),
  note VARCHAR(240) NOT NULL DEFAULT '',
  status VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by BIGINT REFERENCES players(id) ON DELETE SET NULL
);
ALTER TABLE faction_applications DROP CONSTRAINT IF EXISTS faction_applications_faction_key_check;
ALTER TABLE faction_applications ADD CONSTRAINT faction_applications_faction_key_check CHECK (faction_key IN ('police','ems','mechanic','taxi','courier','news'));

CREATE UNIQUE INDEX IF NOT EXISTS faction_application_one_pending_idx ON faction_applications(player_id) WHERE status='pending';


-- Immutable audit trail for server-authoritative wallet changes.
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

ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS daily_streak SMALLINT NOT NULL DEFAULT 0 CHECK (daily_streak BETWEEN 0 AND 7);
ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS last_daily_claim_at TIMESTAMPTZ;

ALTER TABLE player_profiles ADD COLUMN IF NOT EXISTS has_license BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE player_profiles ALTER COLUMN selected_vehicle SET DEFAULT 'modern';
UPDATE player_profiles SET selected_vehicle='modern' WHERE selected_vehicle='default';


-- Community forum: server-isolated topics and replies.
CREATE TABLE IF NOT EXISTS forum_topics (
 id BIGSERIAL PRIMARY KEY,
 server_id VARCHAR(8) NOT NULL CHECK(server_id IN ('az1','tr1')),
 author_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 author_name VARCHAR(24) NOT NULL,
 category VARCHAR(32) NOT NULL CHECK(category IN ('general','admin-application','leader-application','player-complaint','admin-complaint','technical')),
 title VARCHAR(120) NOT NULL,
 body TEXT NOT NULL CHECK(length(body) BETWEEN 10 AND 5000),
 status VARCHAR(16) NOT NULL DEFAULT 'open' CHECK(status IN ('open','reviewing','answered','closed')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS forum_topics_server_created_idx ON forum_topics(server_id,created_at DESC);
CREATE TABLE IF NOT EXISTS forum_replies (
 id BIGSERIAL PRIMARY KEY,
 topic_id BIGINT NOT NULL REFERENCES forum_topics(id) ON DELETE CASCADE,
 author_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 author_name VARCHAR(24) NOT NULL,
 body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 3000),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS forum_replies_topic_created_idx ON forum_replies(topic_id,created_at ASC);


-- Forum moderation workflow and durable browser sessions.
ALTER TABLE forum_topics DROP CONSTRAINT IF EXISTS forum_topics_status_check;
ALTER TABLE forum_topics ALTER COLUMN status TYPE VARCHAR(32);
UPDATE forum_topics SET status=CASE status WHEN 'open' THEN 'pending_review' WHEN 'reviewing' THEN 'on_consideration' WHEN 'answered' THEN 'approved' WHEN 'closed' THEN 'rejected' ELSE status END;
ALTER TABLE forum_topics ALTER COLUMN status SET DEFAULT 'pending_review';
ALTER TABLE forum_topics ADD CONSTRAINT forum_topics_status_check CHECK(status IN ('pending_review','on_consideration','approved','rejected','important','interesting'));
ALTER TABLE forum_topics ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE forum_topics ADD COLUMN IF NOT EXISTS moderated_by BIGINT REFERENCES players(id) ON DELETE SET NULL;
ALTER TABLE forum_topics ADD COLUMN IF NOT EXISTS moderated_at TIMESTAMPTZ;


-- Community hub phase 1: server-isolated notifications, reactions and official announcements.
CREATE TABLE IF NOT EXISTS forum_notifications (
 id BIGSERIAL PRIMARY KEY,
 server_id VARCHAR(8) NOT NULL CHECK(server_id IN ('az1','tr1')),
 player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 actor_id BIGINT REFERENCES players(id) ON DELETE SET NULL,
 topic_id BIGINT REFERENCES forum_topics(id) ON DELETE CASCADE,
 kind VARCHAR(32) NOT NULL,
 message VARCHAR(240) NOT NULL,
 is_read BOOLEAN NOT NULL DEFAULT FALSE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS forum_notifications_inbox_idx ON forum_notifications(server_id,player_id,is_read,created_at DESC);
CREATE TABLE IF NOT EXISTS forum_reactions (
 id BIGSERIAL PRIMARY KEY,
 server_id VARCHAR(8) NOT NULL CHECK(server_id IN ('az1','tr1')),
 topic_id BIGINT NOT NULL REFERENCES forum_topics(id) ON DELETE CASCADE,
 player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 reaction VARCHAR(24) NOT NULL DEFAULT 'helpful' CHECK(reaction IN ('helpful','like')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 UNIQUE(server_id,topic_id,player_id,reaction)
);
CREATE INDEX IF NOT EXISTS forum_reactions_topic_idx ON forum_reactions(server_id,topic_id,reaction);
CREATE TABLE IF NOT EXISTS forum_announcements (
 id BIGSERIAL PRIMARY KEY,
 server_id VARCHAR(8) NOT NULL CHECK(server_id IN ('az1','tr1')),
 author_id BIGINT REFERENCES players(id) ON DELETE SET NULL,
 author_name VARCHAR(24) NOT NULL,
 title VARCHAR(120) NOT NULL,
 body TEXT NOT NULL CHECK(length(body) BETWEEN 10 AND 3000),
 is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS forum_announcements_server_idx ON forum_announcements(server_id,is_pinned DESC,created_at DESC);


-- Community hub phase 2: structured applications, evidence and staff assignment.
ALTER TABLE forum_topics ADD COLUMN IF NOT EXISTS target_username VARCHAR(24);
ALTER TABLE forum_topics ADD COLUMN IF NOT EXISTS evidence_url TEXT;
ALTER TABLE forum_topics ADD COLUMN IF NOT EXISTS application_type VARCHAR(32);
ALTER TABLE forum_topics ADD COLUMN IF NOT EXISTS assigned_to BIGINT REFERENCES players(id) ON DELETE SET NULL;
ALTER TABLE forum_topics ADD COLUMN IF NOT EXISTS decision_note TEXT;
ALTER TABLE forum_topics ADD COLUMN IF NOT EXISTS decision_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS forum_topics_staff_queue_idx ON forum_topics(server_id,status,category,created_at DESC);


-- Community hub phase 4: events, attendance and profile badges.
CREATE TABLE IF NOT EXISTS forum_events (
 id BIGSERIAL PRIMARY KEY,
 server_id VARCHAR(8) NOT NULL CHECK(server_id IN ('az1','tr1')),
 title VARCHAR(120) NOT NULL,
 description TEXT NOT NULL CHECK(length(description) BETWEEN 10 AND 3000),
 starts_at TIMESTAMPTZ NOT NULL,
 location VARCHAR(120) NOT NULL DEFAULT 'Server',
 created_by BIGINT REFERENCES players(id) ON DELETE SET NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS forum_events_server_date_idx ON forum_events(server_id,starts_at);
CREATE TABLE IF NOT EXISTS forum_event_rsvps (
 event_id BIGINT NOT NULL REFERENCES forum_events(id) ON DELETE CASCADE,
 server_id VARCHAR(8) NOT NULL CHECK(server_id IN ('az1','tr1')),
 player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(event_id,player_id)
);
CREATE TABLE IF NOT EXISTS forum_badges (
 id BIGSERIAL PRIMARY KEY,
 server_id VARCHAR(8) NOT NULL CHECK(server_id IN ('az1','tr1')),
 player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 badge_key VARCHAR(32) NOT NULL CHECK(badge_key IN ('vip','premium','helper','veteran','event_winner','verified')),
 label VARCHAR(48) NOT NULL,
 assigned_by BIGINT REFERENCES players(id) ON DELETE SET NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 UNIQUE(server_id,player_id,badge_key)
);
CREATE INDEX IF NOT EXISTS forum_badges_player_idx ON forum_badges(server_id,player_id);


-- Community hub phase 5: player blocks and formal reports.
CREATE TABLE IF NOT EXISTS forum_user_blocks (
 server_id VARCHAR(8) NOT NULL CHECK(server_id IN ('az1','tr1')),
 blocker_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 blocked_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(server_id,blocker_id,blocked_id),
 CHECK(blocker_id<>blocked_id)
);
CREATE TABLE IF NOT EXISTS forum_reports (
 id BIGSERIAL PRIMARY KEY,
 server_id VARCHAR(8) NOT NULL CHECK(server_id IN ('az1','tr1')),
 reporter_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 reported_player_id BIGINT REFERENCES players(id) ON DELETE SET NULL,
 topic_id BIGINT REFERENCES forum_topics(id) ON DELETE CASCADE,
 reason VARCHAR(1000) NOT NULL,
 evidence_url TEXT,
 status VARCHAR(16) NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_review','resolved','rejected')),
 assigned_to BIGINT REFERENCES players(id) ON DELETE SET NULL,
 resolution_note TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS forum_reports_queue_idx ON forum_reports(server_id,status,created_at DESC);


-- Forum-only sanctions are separate from game bans.
CREATE TABLE IF NOT EXISTS forum_sanctions (
 server_id VARCHAR(8) NOT NULL CHECK(server_id IN ('az1','tr1')),
 player_id BIGINT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 reason VARCHAR(500) NOT NULL,
 created_by BIGINT REFERENCES players(id) ON DELETE SET NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 expires_at TIMESTAMPTZ,
 PRIMARY KEY(server_id,player_id)
);
