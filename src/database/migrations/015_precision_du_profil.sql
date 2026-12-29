-- Migration 015 : précision du profil, demandée pour les profils trop généraux
-- (organisation.json : « profils_a_preciser » ; ex. profil « Autre » → « chercheur »). Vide pour les autres profils.
ALTER TABLE users ADD COLUMN member_type_detail TEXT;
