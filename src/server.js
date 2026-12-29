// Démarrage du serveur. L'identité de l'organisme (nom, couleurs…) se règle dans organisation.json.
const path = require('node:path');
const { PORT, HOST, IS_PROD, ROOT_DIR } = require('./config');
const { organisation } = require('./config/organisation');
const { ensureAdmin } = require('./database/seed');
const { createApp } = require('./app');

require('./utils/permissions').warnIfPublic(path.join(ROOT_DIR, '.env'));
ensureAdmin();

// Effectif figé à l'ouverture des votes, contrôles et sauvegarde après la clôture, suppression des anciens documents
require('./services/upkeep.service').start();
if (IS_PROD && !require('./services/antivirus.service').isEnabled()) {
  console.warn('⚠  Aucun antivirus réglé (variable CLAMAV) : les documents des membres ne sont pas analysés. Voir docs/DEPLOIEMENT.md.');
}

createApp().listen(PORT, HOST, () => {
  console.log(`${organisation.sigle} — vote en ligne sur http://localhost:${PORT}`);
  require('./services/inspect.service').selfTest();
});
