-- Les comptes sont créés par le bureau (import Excel ou formulaire), avec un mot de passe provisoire
-- propre à chaque membre, qu'il doit remplacer à sa première connexion.
ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;
