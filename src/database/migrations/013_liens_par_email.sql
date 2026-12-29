-- Migration 013 : activation et réinitialisation par lien envoyé par e-mail.
-- Le bureau ne connaît plus aucun mot de passe : il crée le compte, le membre reçoit un lien à usage unique
-- et choisit lui-même son mot de passe. « Mot de passe oublié » envoie de même un lien au membre :
-- le bureau n'a plus à valider de changement de mot de passe.
-- Seule l'empreinte (SHA-256) de chaque lien est conservée : une copie de la base ne permet pas de s'en servir.
CREATE TABLE account_links (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    TEXT NOT NULL CHECK (purpose IN ('activation', 'reset')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at    TEXT
) WITHOUT ROWID;

-- Les anciennes demandes « mot de passe oublié » validées par le bureau sont closes (historique conservé).
UPDATE password_requests SET status = 'replaced', decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE status = 'pending';
