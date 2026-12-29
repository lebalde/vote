-- Migration 010 : journal lisible dans la langue de chaque lecteur.
-- Chaque entrée garde aussi sa forme structurée (texte source + valeurs, en JSON) : l'affichage la traduit
-- dans la langue de la personne qui consulte, sans jamais modifier ce qui a été enregistré.
-- Les noms, titres et motifs saisis par les personnes restent tels qu'ils ont été écrits.
ALTER TABLE audit_log ADD COLUMN details_i18n TEXT;
