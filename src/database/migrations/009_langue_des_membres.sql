-- Langue choisie par chaque membre (interface, e-mails, documents). NULL : pas encore choisie.
ALTER TABLE users ADD COLUMN lang TEXT;
