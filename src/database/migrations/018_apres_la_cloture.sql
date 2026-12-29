-- Migration 018 : contrôles automatiques après la clôture d'un vote (src/services/upkeep.service.js).
-- sealed_at       : base réécrite et journal temporaire (WAL) vidé, vérifié après la clôture
-- final_backup_at : sauvegarde finale créée et vérifiée ; elle remplace la copie faite pendant le vote
ALTER TABLE elections ADD COLUMN sealed_at TEXT;
ALTER TABLE elections ADD COLUMN final_backup_at TEXT;
