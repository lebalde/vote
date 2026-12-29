-- Migration 011 : nombre d'inscrits figé à l'ouverture du vote.
-- Il était recalculé à chaque consultation : refuser un membre après la clôture changeait les résultats publiés
-- et l'empreinte du procès-verbal. Il est désormais enregistré une fois pour toutes quand le vote s'ouvre.
-- Scrutins déjà ouverts ou clos : calculé à la première consultation (meilleure valeur encore disponible).
ALTER TABLE elections ADD COLUMN registered_count INTEGER;
