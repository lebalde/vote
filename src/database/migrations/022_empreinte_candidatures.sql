-- Les anciens procès-verbaux signés gardent leur empreinte d'origine.
ALTER TABLE elections ADD COLUMN fingerprint_version INTEGER NOT NULL DEFAULT 1
  CHECK (fingerprint_version IN (1, 2));
