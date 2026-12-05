-- 001 · Základní schéma – Vlašimský pohár 2017 (turnaj 4. tříd, 27.–28. 3. 2027)
-- Samostatný projekt, žádná vazba na databázi O putovní pohár.
-- Časy bloků jsou v minutách od půlnoci v Europe/Prague.

CREATE TABLE tournament (
  id                 text PRIMARY KEY,
  name               text NOT NULL,
  day_from           date NOT NULL,
  day_to             date NOT NULL,
  time_zone          text NOT NULL DEFAULT 'Europe/Prague',
  revision           bigint NOT NULL DEFAULT 0,
  -- obědy (sobota a neděle)
  lunch_price_player integer NOT NULL CHECK (lunch_price_player >= 0),
  lunch_price_staff  integer NOT NULL CHECK (lunch_price_staff >= 0),
  lunch_menu         text NOT NULL DEFAULT '',
  -- ubytování ve sporthotelu (0 = cenu upřesní pořadatel)
  stay_price_player  integer NOT NULL DEFAULT 0 CHECK (stay_price_player >= 0),
  stay_price_adult   integer NOT NULL DEFAULT 0 CHECK (stay_price_adult >= 0),
  stay_note          text NOT NULL DEFAULT '',
  order_deadline     timestamptz NOT NULL,
  CHECK (day_to >= day_from)
);

CREATE TABLE team (
  id         serial PRIMARY KEY,
  code       text NOT NULL UNIQUE CHECK (code ~ '^[A-Z]{2,4}$'),
  name       text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  line1      text NOT NULL,
  line2      text NOT NULL DEFAULT '',
  color      text NOT NULL DEFAULT '#6b7280' CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  web_logo   text NOT NULL DEFAULT 'loga/web/TBD.png',
  sort       integer NOT NULL DEFAULT 0
);

-- Program: bloky po dnech. Každý s každým na celé ploše → nejvýše jedno utkání v bloku.
CREATE TABLE block (
  id            integer PRIMARY KEY,
  tournament_id text NOT NULL REFERENCES tournament(id),
  day           date NOT NULL,
  start_min     smallint NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
  end_min       smallint NOT NULL CHECK (end_min BETWEEN 1 AND 1440),
  title         text NOT NULL,
  CHECK (end_min > start_min)
);

CREATE TABLE match (
  id        integer PRIMARY KEY,
  block_id  integer NOT NULL UNIQUE REFERENCES block(id),
  home_team integer NOT NULL REFERENCES team(id),
  away_team integer NOT NULL REFERENCES team(id),
  CHECK (home_team <> away_team)
);

-- Potvrzená třetina (každá třetina = samostatný zápas). Žádný řádek = nezadaná.
-- Remíza → nájezdy (3×), pak náhlá smrt; vítěz bere bod navíc (shootout).
CREATE TABLE period (
  match_id     integer NOT NULL REFERENCES match(id) ON DELETE CASCADE,
  no           smallint NOT NULL CHECK (no IN (1,2)),
  home_goals   smallint NOT NULL CHECK (home_goals BETWEEN 0 AND 99),
  away_goals   smallint NOT NULL CHECK (away_goals BETWEEN 0 AND 99),
  shootout     text CHECK (shootout IN ('home','away')),
  confirmed_by text NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, no),
  CHECK (shootout IS NULL OR home_goals = away_goals)
);

CREATE TABLE audit_log (
  id     bigserial PRIMARY KEY,
  at     timestamptz NOT NULL DEFAULT now(),
  actor  text NOT NULL,
  action text NOT NULL,
  before jsonb,
  after  jsonb
);

CREATE TABLE admin_user (
  auth_user_id text PRIMARY KEY,
  email        text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Objednávka týmu: obědy (So, Ne) + ubytování (noc Pá→So, So→Ne). Neexistující řádek = neobjednáno.
-- stay = false → tým o ubytování nemá zájem (počty nocí jsou 0).
CREATE TABLE team_order (
  team_id            integer PRIMARY KEY REFERENCES team(id),
  lunch_sat_players  integer NOT NULL CHECK (lunch_sat_players BETWEEN 0 AND 99),
  lunch_sat_staff    integer NOT NULL CHECK (lunch_sat_staff BETWEEN 0 AND 99),
  lunch_sun_players  integer NOT NULL CHECK (lunch_sun_players BETWEEN 0 AND 99),
  lunch_sun_staff    integer NOT NULL CHECK (lunch_sun_staff BETWEEN 0 AND 99),
  stay               boolean NOT NULL,
  fri_players        integer NOT NULL DEFAULT 0 CHECK (fri_players BETWEEN 0 AND 99),
  fri_adults         integer NOT NULL DEFAULT 0 CHECK (fri_adults BETWEEN 0 AND 99),
  sat_players        integer NOT NULL DEFAULT 0 CHECK (sat_players BETWEEN 0 AND 99),
  sat_adults         integer NOT NULL DEFAULT 0 CHECK (sat_adults BETWEEN 0 AND 99),
  email              text NOT NULL CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  version            integer NOT NULL DEFAULT 1,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  updated_by         text NOT NULL,
  CHECK (stay OR (fri_players + fri_adults + sat_players + sat_adults = 0))
);

CREATE TABLE team_order_history (
  id         bigserial PRIMARY KEY,
  team_id    integer NOT NULL REFERENCES team(id),
  version    integer NOT NULL,
  data       jsonb NOT NULL,
  changed_by text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (team_id, version)
);

-- Odvolatelný týmový odkaz …/objednavka-xxxxxx (ukládá se jen otisk SHA-256).
CREATE TABLE team_access (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id    integer NOT NULL REFERENCES team(id),
  token_hash bytea NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at    timestamptz,
  revoked_at timestamptz
);

CREATE TABLE order_fail (
  ip_hash text NOT NULL,
  at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_fail_ip_at ON order_fail (ip_hash, at);

CREATE TABLE request_key (
  key        text PRIMARY KEY,
  response   jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE mail_outbox (
  id               bigserial PRIMARY KEY,
  kind             text NOT NULL CHECK (kind IN ('order_confirmation','summary','test')),
  dedupe_key       text NOT NULL UNIQUE,
  to_addr          text NOT NULL,
  cc_addr          text,
  subject          text NOT NULL,
  body_text        text NOT NULL,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed','unknown')),
  attempts         integer NOT NULL DEFAULT 0,
  next_attempt_at  timestamptz NOT NULL DEFAULT now(),
  last_error       text,
  gmail_message_id text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz
);
CREATE INDEX mail_outbox_due ON mail_outbox (next_attempt_at) WHERE status = 'pending';

CREATE TABLE oauth_account (
  provider          text PRIMARY KEY CHECK (provider = 'google'),
  account_email     text NOT NULL,
  refresh_token_enc bytea NOT NULL,
  scope             text NOT NULL,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE oauth_state (
  state      text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE parent_tip (
  id      serial PRIMARY KEY,
  title   text NOT NULL,
  body    text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  url     text NOT NULL DEFAULT '',
  web_url text NOT NULL DEFAULT '',
  sort    integer NOT NULL DEFAULT 0
);
