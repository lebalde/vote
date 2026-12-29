const config = require('../src/config');
const { deploymentChecks } = require('../src/config/deployment');
require('../src/config/organisation');
const { errors, warnings } = deploymentChecks(config);
for (const message of warnings) console.warn('À vérifier — ' + message);
for (const message of errors) console.error('Erreur — ' + message);
if (errors.length) process.exitCode = 1;
else console.log('Configuration locale vérifiée. Tester séparément HTTPS, SMTP, antivirus et restauration sur le serveur cible.');
