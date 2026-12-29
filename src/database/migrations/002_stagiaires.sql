-- Migration 002 : ouverture de l'association aux stagiaires
-- Profil du membre : étudiant (inscrit dans une université chinoise) ou stagiaire (en stage en Chine).
-- Les colonnes existantes gardent leur nom mais couvrent les deux profils :
--   university = université (étudiant) ou organisme d'accueil (stagiaire)
--   student_id = matricule (étudiant) ou numéro de stagiaire / de convention (stagiaire)
-- Les membres déjà inscrits sont des étudiants.
ALTER TABLE users ADD COLUMN member_type TEXT NOT NULL DEFAULT 'student'
  CHECK (member_type IN ('student', 'trainee'));
