-- Turnaj 4. tříd, ročník 2017. Časy = den + minuty od půlnoci v Europe/Prague (nikdy pevný posun od UTC).

CREATE TABLE tournament (
  id           smallint PRIMARY KEY CHECK (id = 1),
  revision     bigint NOT NULL DEFAULT 0,            -- zvyšuje se s každou veřejnou změnou
  manual_order integer[],                            -- NULL = pořadí se počítá
  stays_sample boolean NOT NULL DEFAULT true         -- ubytování jsou ukázkové údaje
);

CREATE TABLE team (
  id     integer PRIMARY KEY,
  code   text NOT NULL UNIQUE CHECK (code ~ '^[A-Z]{3}$'),
  short  text NOT NULL,
  name   text NOT NULL,
  line1  text NOT NULL,
  line2  text NOT NULL DEFAULT ''
);

CREATE TABLE team_logo (                             -- vyměněné logo; bez řádku platí logo z repozitáře
  team_id integer NOT NULL REFERENCES team(id),
  variant text NOT NULL CHECK (variant IN ('web', 'stadium')),
  version integer NOT NULL DEFAULT 1,
  mime    text NOT NULL CHECK (mime IN ('image/png', 'image/webp', 'image/svg+xml')),
  bytes   bytea NOT NULL CHECK (octet_length(bytes) <= 1048576),
  PRIMARY KEY (team_id, variant)
);

CREATE TABLE block (
  id        integer PRIMARY KEY,
  day       date NOT NULL,
  start_min smallint NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
  end_min   smallint NOT NULL CHECK (end_min BETWEEN 1 AND 1440),
  kind      text NOT NULL,
  title     text NOT NULL,
  match_id  integer UNIQUE,
  home_team integer REFERENCES team(id),
  away_team integer REFERENCES team(id),
  CHECK (end_min > start_min),
  CHECK ((match_id IS NULL AND home_team IS NULL AND away_team IS NULL)
      OR (match_id IS NOT NULL AND home_team IS NOT NULL AND away_team IS NOT NULL AND home_team <> away_team))
);

-- Zapsaná třetina. Žádný řádek = nezapsaná (není to 0:0).
CREATE TABLE period (
  match_id   integer NOT NULL REFERENCES block(match_id),
  no         smallint NOT NULL CHECK (no IN (1, 2)),
  home_goals smallint NOT NULL CHECK (home_goals BETWEEN 0 AND 99),
  away_goals smallint NOT NULL CHECK (away_goals BETWEEN 0 AND 99),
  shootout   text CHECK (shootout IN ('home', 'away')),
  PRIMARY KEY (match_id, no),
  CHECK (shootout IS NULL OR home_goals = away_goals)
);

CREATE TABLE lot (
  team_id  integer PRIMARY KEY REFERENCES team(id),
  position smallint NOT NULL UNIQUE CHECK (position >= 1)
);

CREATE TABLE lunch_window (
  id        integer PRIMARY KEY,
  day       date NOT NULL,
  start_min smallint NOT NULL,
  end_min   smallint NOT NULL,
  teams     integer[] NOT NULL,
  CHECK (end_min > start_min)
);

-- Každý posun programu i s předchozím stavem, aby šel vrátit.
CREATE TABLE schedule_change (
  id        bigserial PRIMARY KEY,
  at        timestamptz NOT NULL DEFAULT now(),
  actor     text NOT NULL,
  label     text NOT NULL,
  before    jsonb NOT NULL,
  after     jsonb NOT NULL,
  undo_day  date NOT NULL,                           -- vrátit jde, dokud další blok neskončí
  undo_min  smallint NOT NULL,
  undone_at timestamptz
);

CREATE TABLE stay (
  team_id          integer PRIMARY KEY REFERENCES team(id),
  name             text NOT NULL DEFAULT '',
  address          text NOT NULL DEFAULT '',
  map              text NOT NULL DEFAULT '',
  web              text NOT NULL DEFAULT '',
  players          smallint CHECK (players BETWEEN 0 AND 200),
  coaches          smallint CHECK (coaches BETWEEN 0 AND 200),
  parents          smallint CHECK (parents BETWEEN 0 AND 200),
  supervisor_name  text NOT NULL DEFAULT '',
  supervisor_phone text NOT NULL DEFAULT '',
  supervisor_email text NOT NULL DEFAULT '',
  supervisor_public boolean NOT NULL DEFAULT false,  -- na web jen se souhlasem supervizora
  contact_email    text NOT NULL DEFAULT ''          -- jen pro Admin a poštu, nikdy na web
);

CREATE TABLE tip (
  id      serial PRIMARY KEY,
  title   text NOT NULL,
  address text NOT NULL DEFAULT '',
  map     text NOT NULL DEFAULT '',
  web     text NOT NULL DEFAULT '',
  sort    integer NOT NULL DEFAULT 0
);

CREATE TABLE audit_log (
  id     bigserial PRIMARY KEY,
  at     timestamptz NOT NULL DEFAULT now(),
  actor  text NOT NULL,
  action text NOT NULL,
  before jsonb,
  after  jsonb
);

-- Správci. Plní se jen jednorázovým krokem vlastníka databáze, aplikace sem zapisovat nesmí.
CREATE TABLE admin_user (
  auth_user_id text PRIMARY KEY,
  email        text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
