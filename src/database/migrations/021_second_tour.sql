-- Une seule suite par poste. Une nouvelle égalité se traite depuis le poste du tour suivant.
-- Les versions précédentes ne conservaient pas cette relation. Ne pas la déduire des titres.
ALTER TABLE elections ADD COLUMN runoff_of_position_id INTEGER
  REFERENCES positions(id) ON DELETE RESTRICT
  CHECK (runoff_of_position_id IS NULL OR candidacy_ends_at IS NULL);
CREATE UNIQUE INDEX elections_one_runoff_per_position ON elections(runoff_of_position_id)
  WHERE runoff_of_position_id IS NOT NULL;
