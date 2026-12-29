// Sauvegarde de la base sans arrêter l'application (npm run backup, et automatiquement après chaque clôture).
// La copie est faite par SQLite lui-même (VACUUM INTO) : elle est cohérente même si des votes arrivent pendant ce temps.
// Elle est réécrite dans l'ordre des clés : elle ne garde aucune trace de l'ordre des votes. Les documents des membres
// (data/uploads/) n'y sont pas.
//
// Secret du vote : comparer deux copies faites pendant un même vote montrerait qui a voté entre les deux, et pour qui
// s'il n'y a eu qu'un votant. Pendant un vote, on ne garde donc qu'UNE copie (`vote-pendant-scrutin.db`), remplacée à chaque
// sauvegarde et supprimée, même inachevée, par la première qui suit la clôture. De 1 à `MIN_VOTERS` - 1 votants, la sauvegarde
// est reportée (une copie déjà présente reste telle quelle).
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { DATA_DIR } = require('../config');

const MIN_VOTERS = 10;
const SOURCE = path.join(DATA_DIR, 'vote.db');
const DIR = path.join(DATA_DIR, 'backups');
const PARTIAL = path.join(DIR, 'vote-pendant-scrutin.db'); // copie faite pendant un vote
/** Copies faites pendant un vote encore présentes, y compris une copie inachevée (sauvegarde interrompue). */
const copiesDuringVote = () => (fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => f.startsWith(path.basename(PARTIAL))) : []);

const COUNTS = `SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM participations) AS participations,
                       (SELECT COUNT(*) FROM ballots) AS ballots`;

function openVotes(db, instant, since = instant) {
  return db.prepare(`SELECT (SELECT COUNT(*) FROM participations p WHERE p.election_id = e.id) AS voters
                     FROM elections e WHERE e.starts_at <= ? AND e.ends_at > ?`).all(instant, since);
}

const smallGroup = (open) => open.some((e) => e.voters > 0 && e.voters < MIN_VOTERS);

/** Relit la copie : fichier intact, et tous les membres, votants et bulletins de la base. */
function verify(file, expected, startedAt) {
  const copy = new DatabaseSync(file, { readOnly: true });
  try {
    const { integrity_check: state } = copy.prepare('PRAGMA integrity_check').get();
    if (state !== 'ok') throw new Error(`sauvegarde abîmée (${state})`);
    if (copy.prepare('PRAGMA foreign_key_check').get()) throw new Error('sauvegarde incohérente : relations invalides');
    const found = copy.prepare(COUNTS).get(); // « au moins » : un vote a pu arriver entre le compte et la copie
    if (Object.keys(expected).some((k) => found[k] < expected[k])) throw new Error('sauvegarde incomplète');
    return openVotes(copy, new Date().toISOString(), startedAt);
  } finally { copy.close(); }
}

/** Copie inachevée : le programme qui l'écrivait (son numéro est dans le nom du fichier) y travaille-t-il encore ? */
function stillWriting(name) {
  try { process.kill(Number(name.split('.').slice(-2)[0]), 0); } catch (err) { if (err.code !== 'EPERM') return false; } // signal 0 : simple question
  const info = fs.statSync(path.join(DIR, name), { throwIfNoEntry: false });
  return !!info && Date.now() - info.mtimeMs < 10 * 60e3; // plus ancienne : un autre programme a repris ce numéro
}

/**
 * Crée une sauvegarde et la vérifie avant de remplacer la précédente. Renvoie { file, final } — `final` : aucun vote en
 * cours, donc copie datée et durable — ou { postponed: true }.
 */
function backup({ keep = 30 } = {}) {
  if (keep !== Infinity && (!Number.isSafeInteger(keep) || keep < 1)) {
    throw new Error('Le nombre de sauvegardes à conserver doit être un entier positif.');
  }
  if (!fs.existsSync(SOURCE)) throw new Error(`Base introuvable : ${SOURCE}`);
  fs.mkdirSync(DIR, { recursive: true });
  const now = new Date().toISOString();

  // Copies inachevées (sauvegarde interrompue) : l'une d'elles pourrait dater d'un vote en cours
  for (const f of fs.readdirSync(DIR)) if (f.endsWith('.tmp') && !stillWriting(f)) fs.rmSync(path.join(DIR, f), { force: true });

  let target;
  let final;
  let temporary;
  const db = new DatabaseSync(SOURCE, { readOnly: true });
  try {
    const open = openVotes(db, now);
    if (smallGroup(open)) return { postponed: true };
    final = !open.length;
    const stamp = now.replace(/[-:]/g, '').replace('T', '-').slice(0, 13); // 20270115-0930
    target = final ? path.join(DIR, `vote-${stamp}.db`) : PARTIAL;
    temporary = `${target}.${process.pid}.tmp`; // l'ancienne copie n'est remplacée que si la nouvelle est bonne
    fs.rmSync(temporary, { force: true });
    const expected = db.prepare(COUNTS).get();
    db.exec(`VACUUM INTO '${temporary.replace(/'/g, "''")}'`);
    // Contrôler la copie elle-même : un vote peut s'ouvrir pendant VACUUM INTO.
    const copied = verify(temporary, expected, now);
    if ((final && copied.length) || smallGroup(copied)) {
      fs.rmSync(temporary, { force: true });
      return { postponed: true };
    }
  } catch (err) {
    if (temporary) fs.rmSync(temporary, { force: true });
    throw err;
  } finally { db.close(); }
  fs.renameSync(temporary, target);
  if (final) {
    for (const f of copiesDuringVote()) fs.rmSync(path.join(DIR, f), { force: true });
    if (copiesDuringVote().length) throw new Error(`une copie faite pendant le vote n'a pas pu être supprimée dans ${DIR}`);
  }
  // Rotation : on ne garde que les plus récentes
  const old = fs.readdirSync(DIR).filter((f) => /^vote-\d{8}-\d{4}\.db$/.test(f)).sort().reverse().slice(keep);
  for (const f of old) fs.unlinkSync(path.join(DIR, f));
  return { file: target, final, removed: old.length };
}

module.exports = { backup, copiesDuringVote, MIN_VOTERS, DIR, PARTIAL };
