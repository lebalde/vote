// Variante de organisation.json pour un fichier de tests : le vrai fichier de l'organisme, avec seulement quelques réglages
// changés (rien n'est recopié). À appeler avant de charger l'application.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

module.exports = function useOrganisation(changes) {
  const real = path.resolve(__dirname, '..', process.env.ORGANISATION_FILE || 'organisation.json');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'organisation-')), 'organisation.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(real, 'utf8')), ...changes }));
  process.env.ORGANISATION_FILE = file;
};
