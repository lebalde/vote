// Sauvegarde de la base de données, sans arrêter l'application (détails : src/services/backup.service.js).
// Usage : npm run backup            (garde les 30 dernières sauvegardes)
//         npm run backup -- 60      (garde les 60 dernières)
const { backup, MIN_VOTERS } = require('../src/services/backup.service');

try {
  const keep = process.argv[2] === undefined ? 30 : Number(process.argv[2]);
  if (!Number.isFinite(keep)) throw new Error('Le nombre de sauvegardes à conserver doit être un entier positif.');
  const { postponed, file, removed } = backup({ keep });
  if (postponed) console.log(`Ouverture du vote ou groupe de moins de ${MIN_VOTERS} votants : sauvegarde reportée, pour protéger le secret du vote.`);
  else console.log(`Sauvegarde créée : ${file}`);
  if (removed) console.log(`${removed} ancienne(s) sauvegarde(s) supprimée(s).`);
} catch (err) {
  console.error(`Sauvegarde impossible : ${err.message}`);
  process.exit(1);
}
