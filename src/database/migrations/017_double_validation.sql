-- Migration 017 : double validation des décisions qui peuvent priver un membre de son vote.
-- Un administrateur demande (avec un motif), un autre confirme : clôture anticipée d'un vote,
-- changement de l'adresse e-mail d'un votant. Rien ne change tant que la demande n'est pas confirmée.
CREATE TABLE approvals (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  kind         TEXT NOT NULL CHECK (kind IN ('election.close', 'member.email')),
  election_id  INTEGER REFERENCES elections(id) ON DELETE CASCADE,
  user_id      INTEGER REFERENCES users(id) ON DELETE CASCADE,
  email_before TEXT,
  email_after  TEXT,
  reason       TEXT NOT NULL,
  requested_by INTEGER NOT NULL REFERENCES users(id),
  created_at   TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'refused', 'cancelled')),
  decided_by   INTEGER REFERENCES users(id),
  decided_at   TEXT
);
-- Une seule demande en attente par scrutin et par membre
CREATE UNIQUE INDEX approvals_election ON approvals(election_id) WHERE status = 'pending' AND kind = 'election.close';
CREATE UNIQUE INDEX approvals_member ON approvals(user_id) WHERE status = 'pending' AND kind = 'member.email';
