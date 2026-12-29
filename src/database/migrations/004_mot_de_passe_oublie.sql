-- Migration 004 : mot de passe oublié
-- Le membre saisit lui-même son nouveau mot de passe ; il ne s'applique qu'après validation par le bureau,
-- qui vérifie l'identité du membre (WeChat, téléphone) et le code de la demande.

-- Date du dernier changement de mot de passe : les sessions ouvertes avant sont déconnectées
ALTER TABLE users ADD COLUMN password_changed_at TEXT;

CREATE TABLE password_requests (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  password_hash TEXT NOT NULL,           -- nouveau mot de passe choisi par le membre (haché)
  code          TEXT NOT NULL,           -- code donné au membre, qu'il communique au bureau (ex. K7P-3QX)
  status        TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'approved', 'rejected', 'replaced')),
  created_at    TEXT NOT NULL,
  decided_at    TEXT
);
-- Une seule demande en attente par membre (une nouvelle demande remplace la précédente)
CREATE UNIQUE INDEX password_requests_one_pending ON password_requests(user_id) WHERE status = 'pending';
