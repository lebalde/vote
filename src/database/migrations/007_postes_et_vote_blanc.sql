-- Migration 007 : postes à pourvoir, vote blanc, liste des votants arrêtée à l'ouverture.
--
-- Un scrutin comporte un ou plusieurs postes (ex. « Président », 1 siège ; « Commissaires aux comptes », 2 sièges).
-- Le bureau choisit les postes de chaque scrutin : tout le bureau le même jour, ou un scrutin par poste.

CREATE TABLE positions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,                              -- intitulé du poste
  seats       INTEGER NOT NULL DEFAULT 1 CHECK (seats BETWEEN 1 AND 50), -- nombre de sièges à pourvoir
  sort_order  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX positions_by_election ON positions(election_id, sort_order);

-- Scrutins existants : un poste unique, du nom du scrutin
INSERT INTO positions (election_id, title, seats) SELECT id, title, 1 FROM elections;

-- Chaque candidature vise un poste
ALTER TABLE candidates ADD COLUMN position_id INTEGER REFERENCES positions(id) ON DELETE CASCADE;
UPDATE candidates SET position_id = (SELECT p.id FROM positions p WHERE p.election_id = candidates.election_id);

-- Bulletins : un enregistrement par choix et par poste. candidate_id NULL = vote blanc pour ce poste.
-- Toujours sans lien avec le votant, et sans ordre d'insertion (WITHOUT ROWID, voir migration 005).
CREATE TABLE ballots_new (
  id           TEXT PRIMARY KEY,
  election_id  INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
  position_id  INTEGER NOT NULL REFERENCES positions(id) ON DELETE CASCADE,
  candidate_id INTEGER REFERENCES candidates(id) ON DELETE CASCADE
) WITHOUT ROWID;
INSERT INTO ballots_new (id, election_id, position_id, candidate_id)
  SELECT b.id, b.election_id, c.position_id, b.candidate_id FROM ballots b JOIN candidates c ON c.id = b.candidate_id ORDER BY b.id;
DROP TABLE ballots;
ALTER TABLE ballots_new RENAME TO ballots;

-- Date de validation du compte : seuls les membres validés AVANT l'ouverture d'un vote y participent
-- (liste des votants arrêtée, comme une liste électorale).
ALTER TABLE users ADD COLUMN approved_at TEXT;
UPDATE users SET approved_at = replace(created_at, ' ', 'T') || '.000Z' WHERE status = 'approved';
