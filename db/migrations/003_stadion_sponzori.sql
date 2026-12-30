-- Stadionová obrazovka, sponzoři, přenosy, vlastní PDF propozic a návštěvnost bez osobních údajů.
ALTER TABLE tournament ADD COLUMN stadium jsonb NOT NULL DEFAULT '{"before":{"qr":20,"sponsors":8},"ice":{"qr":15,"cross":15,"table":12,"sponsors":8}}';
ALTER TABLE tournament ADD COLUMN streams jsonb;              -- NULL = odkazy ze souboru data/prenosy.json
CREATE TABLE sponsor (
  id        serial PRIMARY KEY,
  name      text NOT NULL,
  url       text NOT NULL DEFAULT '',
  sort      integer NOT NULL DEFAULT 0,
  version   integer NOT NULL,
  mime      text NOT NULL,
  bytes     bytea NOT NULL CHECK (octet_length(bytes) <= 3145728),
  led_mime  text,                                             -- zvláštní logo na černou obrazovku (nepovinné)
  led_bytes bytea CHECK (octet_length(led_bytes) <= 3145728)
);
CREATE TABLE document (                                       -- propozice nahrané v Adminu místo výchozích
  id      text PRIMARY KEY CHECK (id = 'propozice'),
  version integer NOT NULL,
  bytes   bytea NOT NULL CHECK (octet_length(bytes) <= 8388608)
);
CREATE TABLE visit (                                          -- jen počty po dnech, nic o návštěvníkovi
  day  date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('web', 'qr', 'stadion')),
  n    integer NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind)
);
