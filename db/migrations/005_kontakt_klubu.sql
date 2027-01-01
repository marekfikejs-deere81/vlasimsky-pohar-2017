-- Kontaktní osoba klubu (Marek 1. 1. 2027): jméno, telefon a e-mail na web, jen když to správce zaškrtne.
-- Dřív zadané e-maily zůstávají neveřejné, dokud je správce nezveřejní.
ALTER TABLE stay ADD COLUMN contact_name text NOT NULL DEFAULT '';
ALTER TABLE stay ADD COLUMN contact_phone text NOT NULL DEFAULT '';
ALTER TABLE stay ADD COLUMN contact_public boolean NOT NULL DEFAULT false;
