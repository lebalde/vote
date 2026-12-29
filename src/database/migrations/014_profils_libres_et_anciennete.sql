-- Migration 014 : application réutilisable par tout organisme
-- 1. Profils libres : la liste vient de organisation.json, la base n'en impose plus deux (étudiant / stagiaire).
--    SQLite ne sait pas retirer une contrainte CHECK : la colonne est recopiée dans une colonne sans contrainte.
ALTER TABLE users ADD COLUMN profile_key TEXT NOT NULL DEFAULT 'student';
UPDATE users SET profile_key = member_type;
ALTER TABLE users DROP COLUMN member_type;
ALTER TABLE users RENAME COLUMN profile_key TO member_type;
-- 2. Date (AAAA-MM-JJ) à partir de laquelle se compte l'ancienneté exigée des candidats
--    (AESGB : date d'arrivée en Chine). Vide = inconnue.
ALTER TABLE users ADD COLUMN member_since TEXT;
