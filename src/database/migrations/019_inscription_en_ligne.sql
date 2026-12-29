-- Migration 019 : inscription en ligne (organisation.json : « inscription_en_ligne »).
-- Le membre remplit lui-même le formulaire et confirme son adresse avec le lien reçu par e-mail ; il envoie ensuite son document,
-- puis le bureau valide son compte. Une inscription jamais confirmée est supprimée automatiquement
-- (src/services/upkeep.service.js) : une adresse saisie par erreur, ou par quelqu'un d'autre, ne reste pas.
ALTER TABLE users ADD COLUMN self_registered INTEGER NOT NULL DEFAULT 0;
