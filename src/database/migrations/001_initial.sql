-- Migration 001 : structure initiale de la base AESGB Vote

-- Membres de l'association (et administrateurs)
CREATE TABLE users (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name         TEXT NOT NULL,
  email             TEXT NOT NULL UNIQUE COLLATE NOCASE,
  university        TEXT NOT NULL,
  city              TEXT NOT NULL,
  phone             TEXT,
  -- Preuve d'inscription dans une université chinoise : matricule ET/OU document
  student_id        TEXT,                -- matricule / numéro d'étudiant
  proof_file        TEXT,                -- nom du fichier stocké dans data/uploads/
  proof_mime        TEXT,                -- type du fichier (application/pdf, image/png, image/jpeg)
  proof_uploaded_at TEXT,
  password_hash     TEXT NOT NULL,
  role              TEXT NOT NULL DEFAULT 'member'  CHECK (role IN ('member','admin')),
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Scrutins
CREATE TABLE elections (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  title             TEXT NOT NULL,
  description       TEXT NOT NULL DEFAULT '',
  candidacy_ends_at TEXT,                -- fin de l'appel à candidatures (NULL = pas d'appel)
  starts_at         TEXT NOT NULL,       -- ouverture du vote (ISO 8601, UTC)
  ends_at           TEXT NOT NULL,       -- clôture du vote
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Candidatures (déposées par un membre, ou ajoutées par l'administration)
CREATE TABLE candidates (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name        TEXT NOT NULL,             -- nom au moment de la candidature
  program     TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  review_note TEXT,                      -- motif éventuel de la décision du bureau
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Un membre ne peut déposer qu'une candidature par scrutin
CREATE UNIQUE INDEX candidates_one_per_member ON candidates(election_id, user_id) WHERE user_id IS NOT NULL;

-- QUI a voté (sans dire pour qui) : la clé primaire empêche le double vote
CREATE TABLE participations (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, election_id)
);

-- POUR QUI on a voté (sans dire qui) : aucun lien avec l'électeur => secret du vote
CREATE TABLE ballots (
  id           TEXT PRIMARY KEY,         -- identifiant aléatoire, non séquentiel
  election_id  INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
  candidate_id INTEGER NOT NULL REFERENCES candidates(id) ON DELETE CASCADE
);
