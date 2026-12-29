-- Migration 020 : pays de résidence du membre (organisation.json : « pays_demande »), code ISO 3166-1 à deux lettres.
-- Vide pour les organismes qui ne le demandent pas, et pour les fiches créées avant qu'il soit demandé.
ALTER TABLE users ADD COLUMN country TEXT;
