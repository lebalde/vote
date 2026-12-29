// Contrôles locaux, sans lire les comptes, envoyer de courrier ni afficher de secret.
const fs = require('node:fs');
const path = require('node:path');

function deploymentChecks(config) {
  const { IS_PROD, ROOT_DIR, DATA_DIR, appUrl, trustProxy, HOST, mail, antivirus, session } = config;
  const errors = [];
  const warnings = [];
  if (!IS_PROD) errors.push('Définissez NODE_ENV=production uniquement sur le serveur HTTPS.');
  const url = URL.parse(appUrl);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.origin !== appUrl) {
    errors.push('APP_URL doit être une origine HTTPS sans chemin, identifiants ni paramètres.');
  }
  if (trustProxy === true) errors.push('Limitez TRUST_PROXY au proxy réel. La valeur true accepte toutes les sources.');
  if (mail.transport !== 'smtp') errors.push('Réservez MAIL_TRANSPORT=memory aux tests. En production, utilisez smtp.');
  if (Buffer.byteLength(config.admin?.password || '') > 72) errors.push('ADMIN_PASSWORD dépasse 72 octets UTF-8.');
  if (session.jwtSecret && session.jwtSecret.length < 32) errors.push('JWT_SECRET trop court. Laissez la clé vide pour une génération locale.');
  if (!['127.0.0.1', '::1', 'localhost'].includes(HOST)) warnings.push("Vérifiez le pare-feu et l'accès au port Node depuis le réseau.");
  if (!mail.host || !mail.from || (mail.user && !mail.pass)) warnings.push("SMTP incomplet. Vérifiez l'envoi et la réception des liens avant ouverture.");
  if (!antivirus.address) warnings.push('CLAMAV absent. Les justificatifs ne seront pas analysés par un antivirus.');
  if (process.platform !== 'win32') {
    for (const [name, file] of [['.env', path.join(ROOT_DIR, '.env')], ['DATA_DIR', DATA_DIR]]) {
      if (fs.statSync(file, { throwIfNoEntry: false })?.mode & 0o077) warnings.push(name + ' est accessible à d’autres comptes. Vérifiez ses permissions.');
    }
  }
  return { errors, warnings };
}
module.exports = { deploymentChecks };
