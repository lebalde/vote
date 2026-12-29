// Connexion SQLite (module intégré à Node.js >= 22.13) et mise à jour de la structure
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR } = require('../config');
const { migrate } = require('./migrate');
const { restrict } = require('../utils/permissions');

fs.mkdirSync(DATA_DIR, { recursive: true });
restrict(DATA_DIR);

const FILE = path.join(DATA_DIR, 'vote.db');
const db = new DatabaseSync(FILE);
// busy_timeout : si un autre programme écrit au même instant (npm run admin), un vote attend son tour au lieu d'être refusé
// secure_delete : les données effacées sont écrasées par des zéros (rien ne reste dans le fichier)
// temp_store : la réécriture (VACUUM) se prépare en mémoire, jamais dans le dossier temporaire du système
const WAIT = 'PRAGMA busy_timeout = 2000';
db.exec(`${WAIT}; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA temp_store = MEMORY;`);
migrate(db);

/**
 * Secret du vote : SQLite écrit les nouvelles lignes dans la page au fil de leur arrivée. Même avec des tables
 * rangées par clé (WITHOUT ROWID), la position physique des octets trahirait l'ordre des votes, et donc,
 * en le comparant à l'ordre des participations, le choix de chacun. On reconstruit donc le fichier
 * (VACUUM : chaque table est réécrite dans l'ordre de sa clé) et on vide le journal WAL après chaque vote et après la
 * clôture. Renvoie true seulement si c'est vérifié ; sinon, nouvel essai automatique et alerte au bureau (upkeep.service.js).
 */
let retry = null;
function compact() {
  try {
    db.exec('PRAGMA busy_timeout = 0; VACUUM'); // sans attendre : un programme qui garde la base ouverte ne doit pas figer le site
    // Un autre programme qui lit vote.db (sauvegarde, outil SQLite…) empêche de vider le journal WAL :
    // SQLite ne lève pas d'erreur, il répond « busy ». On le vérifie, et on réessaie jusqu'à y parvenir.
    const { busy } = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
    if (busy || fs.statSync(`${FILE}-wal`, { throwIfNoEntry: false })?.size) throw new Error('journal WAL encore lu par un autre programme');
    if (retry) {
      clearInterval(retry);
      retry = null;
      console.log('Secret du vote : réécriture de la base effectuée.');
    }
    return true;
  } catch (err) {
    // Le vote est déjà enregistré : une réécriture différée ne doit jamais faire échouer la requête
    if (!retry) {
      console.warn(`⚠  Secret du vote : réécriture de la base différée (${err.message}). Nouvel essai toutes les 2 secondes.`);
      console.warn('   Pendant un vote, n\'ouvrez pas vote.db avec un autre programme.');
      retry = setInterval(compact, 2000);
      retry.unref();
    }
    return false;
  } finally {
    db.exec(WAIT);
  }
}
/** Une réécriture est-elle en attente ? */
const compactPending = () => !!retry;
compact(); // au démarrage : efface aussi l'ordre laissé par une version antérieure

let depth = 0;

/**
 * Exécute fn dans une transaction (tout ou rien). Imbricable : une transaction ouverte dans une autre
 * devient un point de sauvegarde (SAVEPOINT), annulé seul en cas d'erreur.
 */
function transaction(fn) {
  const name = `sp${depth}`;
  const outer = depth === 0;
  db.exec(outer ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${name}`);
  depth++;
  try {
    const result = fn();
    db.exec(outer ? 'COMMIT' : `RELEASE ${name}`); // peut échouer aussi (disque plein) : annulé comme le reste
    return result;
  } catch (err) {
    try { db.exec(outer ? 'ROLLBACK' : `ROLLBACK TO ${name}; RELEASE ${name}`); } catch { /* déjà annulé par SQLite (disque plein) */ }
    throw err;
  } finally {
    depth--;
  }
}

module.exports = { db, transaction, compact, compactPending };
