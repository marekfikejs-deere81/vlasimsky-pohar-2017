-- Časomíra: živé skóre z jednoho spárovaného zařízení.
ALTER TABLE period ADD COLUMN live boolean NOT NULL DEFAULT false;   -- true = poločas se právě hraje
ALTER TABLE period ADD CHECK (NOT (live AND shootout IS NOT NULL));
CREATE TABLE scorer_link (                                           -- odkaz pro jedno zařízení; platí nejvýš jeden
  id          bigserial PRIMARY KEY,
  token_hash  text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  device_hash text UNIQUE,                                           -- NULL = ještě nespárovaný
  device_name text NOT NULL DEFAULT '',
  paired_at   timestamptz,
  seen_at     timestamptz,
  revoked_at  timestamptz
);
CREATE UNIQUE INDEX scorer_link_one ON scorer_link ((true)) WHERE revoked_at IS NULL;
CREATE TABLE scorer_done (                                           -- zápas ukončený časomírou, dál ho mění jen Admin
  match_id integer PRIMARY KEY REFERENCES block(match_id),
  at       timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE scorer_op (                                             -- už zpracované zápisy: opakované odeslání nic nepřidá
  id uuid PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now()
);
