-- Migration 008 : journal des actions du bureau (traçabilité de l'élection).
-- Chaque décision de l'administration y est inscrite : comptes, candidatures, scrutins, mots de passe.
-- Les VOTES n'y figurent jamais (secret du vote) : seules les actions du bureau sont journalisées.
-- Le journal ne peut pas être modifié depuis l'application (aucune route de modification ou de suppression).
CREATE TABLE audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  actor_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,              -- nom au moment de l'action
  action     TEXT NOT NULL,              -- ex. member.status, election.create
  details    TEXT NOT NULL DEFAULT ''    -- description lisible
);
