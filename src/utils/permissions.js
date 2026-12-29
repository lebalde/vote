// Droits des fichiers de données (Linux, macOS) : ce que l'application crée est déjà réservé à son compte (umask, voir
// config/index.js). Ici, on corrige au démarrage les fichiers plus anciens, copiés ou restaurés avec des droits trop larges.
const fs = require('node:fs');
const path = require('node:path');

/** Retire aux autres comptes du serveur tout accès aux données. Renvoie le nombre de droits corrigés. */
function restrict(dataDir) {
  if (process.platform === 'win32') return 0;
  const list = [dataDir, ...['vote.db', 'vote.db-wal', 'vote.db-shm', '.jwt_secret'].map((f) => path.join(dataDir, f))];
  for (const folder of ['backups', 'uploads'].map((d) => path.join(dataDir, d))) {
    if (fs.existsSync(folder)) list.push(folder, ...fs.readdirSync(folder).map((f) => path.join(folder, f)));
  }
  let fixed = 0;
  const failed = [];
  for (const file of list) {
    const info = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!info || info.isSymbolicLink() || !(info.mode & 0o077)) continue;
    try {
      fs.chmodSync(file, info.isDirectory() ? 0o700 : 0o600);
      fixed++;
    } catch { failed.push(file); }
  }
  if (fixed) console.warn(`Droits corrigés sur ${fixed} fichier(s) ou dossier(s) de données : lisibles par ce seul compte.`);
  if (failed.length) console.warn(`⚠  Données lisibles par d'autres comptes du serveur, droits impossibles à corriger : ${failed.join(', ')}`);
  return fixed;
}

/** Le fichier .env contient des mots de passe (messagerie) : on prévient s'il est ouvert à tous, sans y toucher. */
function warnIfPublic(file) {
  if (process.platform === 'win32' || !((fs.statSync(file, { throwIfNoEntry: false })?.mode ?? 0) & 0o007)) return false;
  console.warn(`⚠  ${file} contient des mots de passe et tous les comptes du serveur peuvent le lire : chmod 600 ${path.basename(file)}`);
  return true;
}

module.exports = { restrict, warnIfPublic };
