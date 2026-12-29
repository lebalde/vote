-- Migration 012 : sessions révoquées.
-- Se déconnecter efface le cookie du navigateur, mais une copie du jeton (appareil partagé, cookie volé)
-- serait restée valable jusqu'à son expiration (7 jours). L'identifiant de chaque session fermée est
-- désormais conservé jusqu'à cette expiration : le jeton correspondant est refusé.
CREATE TABLE revoked_sessions (
  sid        TEXT PRIMARY KEY,
  expires_at TEXT NOT NULL
) WITHOUT ROWID;
