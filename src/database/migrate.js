// Migrations : applique dans l'ordre les fichiers migrations/NNN_*.sql pas encore appliqués.
// La version courante est mémorisée dans la base (PRAGMA user_version).
// Pour faire évoluer la structure : ajoutez un fichier 002_..., 003_... — ne modifiez jamais un fichier déjà déployé.
const fs = require('node:fs');
const path = require('node:path');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

function migrate(db) {
  const current = db.prepare('PRAGMA user_version').get().user_version;
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();

  for (const file of files) {
    const version = parseInt(file, 10);
    if (version <= current) continue;
    db.exec('BEGIN');
    try {
      db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
      db.exec(`PRAGMA user_version = ${version}`);
      db.exec('COMMIT');
      console.log(`Migration appliquée : ${file}`);
    } catch (err) {
      db.exec('ROLLBACK');
      throw new Error(`Échec de la migration ${file} : ${err.message}`);
    }
  }
}

module.exports = { migrate };
