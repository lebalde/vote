-- Secret du vote renforcé.
-- Une table SQLite ordinaire range ses lignes dans l'ordre d'insertion (rowid). En comparant l'ordre
-- des bulletins avec celui des participations, on pourrait retrouver qui a voté pour qui.
-- Avec WITHOUT ROWID, les lignes sont rangées par leur clé : bulletins par identifiant aléatoire,
-- participations par numéro de membre. L'ordre des votes n'est plus conservé nulle part.

CREATE TABLE ballots_new (
  id           TEXT PRIMARY KEY,
  election_id  INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
  candidate_id INTEGER NOT NULL REFERENCES candidates(id) ON DELETE CASCADE
) WITHOUT ROWID;
INSERT INTO ballots_new (id, election_id, candidate_id) SELECT id, election_id, candidate_id FROM ballots ORDER BY id;
DROP TABLE ballots;
ALTER TABLE ballots_new RENAME TO ballots;

CREATE TABLE participations_new (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, election_id)
) WITHOUT ROWID;
INSERT INTO participations_new (user_id, election_id) SELECT user_id, election_id FROM participations ORDER BY user_id;
DROP TABLE participations;
ALTER TABLE participations_new RENAME TO participations;
