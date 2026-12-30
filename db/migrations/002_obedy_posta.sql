-- Obědy na dva dny, pošta a žádosti o změnu počtu osob. Termíny jsou text v pražském čase (YYYY-MM-DDTHH:MM).
CREATE TABLE lunch_setting (
  id         smallint PRIMARY KEY CHECK (id = 1),
  price      integer NOT NULL CHECK (price BETWEEN 1 AND 2000),
  menu_sat   text NOT NULL DEFAULT '',
  menu_sun   text NOT NULL DEFAULT '',
  opens_at   text NOT NULL CHECK (opens_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$'),
  closes_at  text NOT NULL CHECK (closes_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$'),
  summary_to text NOT NULL,
  CHECK (opens_at < closes_at)
);
CREATE TABLE lunch_order (                            -- bez řádku = neobjednáno (nula je platná volba)
  team_id     integer PRIMARY KEY REFERENCES team(id),
  sat_players smallint NOT NULL CHECK (sat_players BETWEEN 0 AND 99),
  sat_staff   smallint NOT NULL CHECK (sat_staff BETWEEN 0 AND 99),
  sun_players smallint NOT NULL CHECK (sun_players BETWEEN 0 AND 99),
  sun_staff   smallint NOT NULL CHECK (sun_staff BETWEEN 0 AND 99),
  email       text NOT NULL DEFAULT '',
  version     integer NOT NULL DEFAULT 1,
  request_id  text,                                   -- dvojklik nebo opakování sítě vrátí tutéž odpověď
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text NOT NULL
);
CREATE TABLE order_link (                             -- týmový odkaz; ukládá se jen otisk kódu
  id         bigserial PRIMARY KEY,
  team_id    integer NOT NULL REFERENCES team(id),
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE TABLE link_fail (ip_hash text NOT NULL, at timestamptz NOT NULL DEFAULT now());
CREATE INDEX link_fail_ip ON link_fail (ip_hash, at);

CREATE TABLE people_request (                         -- žádost týmu o změnu počtu osob
  id           bigserial PRIMARY KEY,
  team_id      integer NOT NULL REFERENCES team(id),
  players      smallint NOT NULL CHECK (players BETWEEN 0 AND 200),
  coaches      smallint NOT NULL CHECK (coaches BETWEEN 0 AND 200),
  parents      smallint NOT NULL CHECK (parents BETWEEN 0 AND 200),
  old          jsonb NOT NULL,
  token_hash   text NOT NULL UNIQUE,
  status       text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'confirmed', 'approved', 'rejected', 'replaced')),
  reason       text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  decided_at   timestamptz
);
CREATE TABLE mail_outbox (
  id              bigserial PRIMARY KEY,
  kind            text NOT NULL,
  dedupe_key      text NOT NULL UNIQUE,
  to_addr         text NOT NULL,
  cc_addr         text,
  subject         text NOT NULL,
  body_text       text NOT NULL,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'unknown')),
  attempts        integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error      text,
  gmail_message_id text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz
);
CREATE INDEX mail_due ON mail_outbox (next_attempt_at) WHERE status = 'pending';
CREATE TABLE oauth_account (
  provider          text PRIMARY KEY CHECK (provider = 'google'),
  account_email     text NOT NULL,
  refresh_token_enc bytea NOT NULL,                   -- šifrovaně
  scope             text NOT NULL,
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE oauth_state (state text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now());

-- Automatické smazání e-mailů po turnaji (30. 6. 2027). Datum je pevně uvnitř, dřív funkce neudělá nic.
CREATE FUNCTION smazat_emaily() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF (now() AT TIME ZONE 'Europe/Prague')::date < DATE '2027-06-30' THEN RETURN; END IF;
  UPDATE lunch_order SET email = '' WHERE email <> '';
  UPDATE stay SET contact_email = '' WHERE contact_email <> '';
  UPDATE mail_outbox SET to_addr = 'smazáno', cc_addr = NULL, body_text = '', last_error = NULL,
    status = CASE WHEN status IN ('pending', 'sending') THEN 'failed' ELSE status END WHERE to_addr <> 'smazáno';
END $$;
REVOKE ALL ON FUNCTION smazat_emaily() FROM PUBLIC;
