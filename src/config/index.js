// Configuration centrale de l'application (lue depuis les variables d'environnement / fichier .env)
const path = require('node:path');

// Base, sauvegardes, justificatifs et clé des sessions : lisibles par le seul compte qui lance l'application (Linux, macOS)
process.umask(0o077);

const ROOT_DIR = path.resolve(__dirname, '..', '..');

/** TRUST_PROXY : « false », un nombre de proxys (« 1 »), ou des adresses (« loopback », « 10.0.0.1 »). */
function parseTrustProxy(value) {
  if (value === undefined || value === '') return 'loopback';
  if (value === 'false') return false;
  if (value === 'true') return true;
  return /^\d+$/.test(value) ? Number(value) : value;
}

const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DATA_DIR = path.resolve(ROOT_DIR, process.env.DATA_DIR || 'data');
// Résoudre les liens existants même si la dernière partie du chemin reste à créer.
function canonical(dir) {
  const fs = require('node:fs');
  if (fs.existsSync(dir)) return fs.realpathSync(dir);
  const parent = path.dirname(dir);
  if (parent === dir) throw new Error('Chemin de données inaccessible.');
  return path.join(canonical(parent), path.basename(dir));
}
const relative = path.relative(canonical(PUBLIC_DIR), canonical(DATA_DIR));
if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)) {
  throw new Error('DATA_DIR doit être en dehors du répertoire public.');
}

module.exports = {
  ROOT_DIR,
  PUBLIC_DIR,
  DATA_DIR,
  PORT: Number(process.env.PORT) || 3000,
  // Adresse d'écoute : « 127.0.0.1 » derrière un proxy installé sur la même machine ; vide = toutes les adresses
  HOST: process.env.HOST || undefined,
  IS_PROD: process.env.NODE_ENV === 'production',

  session: {
    cookieName: 'vote_session',
    maxAgeMs: 7 * 24 * 3600 * 1000, // 7 jours
    jwtSecret: process.env.JWT_SECRET || null, // sinon généré automatiquement (voir utils/secret.js)
  },

  // Liens à usage unique envoyés par e-mail. Les messages, les pages et le nettoyage des inscriptions non confirmées
  // lisent ces valeurs : les changer ici suffit.
  links: {
    activationDays: 7,  // activation d'un compte, confirmation d'une inscription : le temps de lire l'e-mail
    resetMinutes: 30,   // mot de passe oublié : le membre vient de le demander
  },

  admin: {
    // Vide : l'adresse de contact de organisation.json (« contact.email »). Aucune adresse écrite dans le code.
    email: (process.env.ADMIN_EMAIL || '').trim().normalize('NFC').toLowerCase(),
    // Sans ADMIN_PASSWORD : mot de passe aléatoire affiché une seule fois au premier démarrage (aucune valeur par défaut connue)
    password: process.env.ADMIN_PASSWORD || null,
  },

  // Adresse publique du site, utilisée dans les liens envoyés par e-mail (ex. https://vote.example.org). Obligatoire en
  // production pour « mot de passe oublié » ; en développement, vide = adresse de la requête.
  appUrl: (process.env.APP_URL || '').replace(/\/+$/, ''),

  // Envoi des liens d'activation et de réinitialisation par e-mail. Indispensable en ligne : sans SMTP_HOST, le bureau
  // transmet lui-même les liens d'activation, et « mot de passe oublié » renvoie vers lui.
  mail: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT) || 465,
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE !== 'false' : (Number(process.env.SMTP_PORT) || 465) === 465,
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.MAIL_FROM || process.env.SMTP_USER || '',
    // « memory » : rien n'est envoyé, les messages sont gardés en mémoire (tests automatiques)
    transport: process.env.MAIL_TRANSPORT || 'smtp',
    // E-mail d'inscription ou de décision refusé par la messagerie (souvent une limite d'envoi par heure) : attente avant chaque
    // nouvel essai, un peu plus d'un jour en tout. Ces attentes sont en mémoire : un redémarrage les oublie.
    retryMinutes: [15, 60, 120, 240, 480, 960],
  },

  uploads: {
    // Justificatifs d'inscription : stockés hors du dossier public, consultables par l'administration uniquement
    maxFileSizeMb: 5,
    // Fichier Excel des membres (administration seulement). Plus haut : « client_max_body_size » de nginx est à relever aussi,
    // ainsi que le plafond de décompression (workers/inspect.js).
    maxExcelSizeMb: 15,
  },

  // Antivirus du serveur (ClamAV) : fichier du service « clamd », ou 127.0.0.1:3310. Vide = documents non analysés.
  antivirus: { address: process.env.CLAMAV || '', timeoutMs: 20_000 },

  // Proxy HTTPS (nginx…) devant l'application : nécessaire pour connaître la vraie adresse IP des visiteurs.
  // Par défaut « loopback » : proxy installé sur la même machine. « false » = pas de proxy, « 1 » = un proxy externe.
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),

  security: {
    bcryptRounds: 12,
    passwordMinLength: 8,
    // Limites de tentatives, par tranche de 15 minutes. Une université partage souvent la même adresse IP :
    // les limites par IP sont donc larges, la protection contre le « brute force » se fait par compte.
    rateWindowMs: 15 * 60 * 1000,
    loginFailuresPerAccount: 10,       // échecs sur un même compte depuis une même adresse IP
    loginFailuresPerAccountTotal: 100, // échecs sur un même compte, toutes adresses confondues
    // Échecs depuis une même adresse IP (campus, Wi-Fi partagé…) : au moins ce nombre, et jamais moins de 3 par membre
    // inscrit, pour que tous les membres puissent se connecter ou activer leur compte depuis un même réseau
    failuresPerIp: 200,
    failuresPerIpPerMember: 3,
    currentPasswordFailures: 10, // mots de passe actuels faux, pour un membre connecté qui veut changer le sien
    uploadsPerMember: 20,        // documents envoyés par un même membre
    passwordRequestsPerIp: 60,   // demandes « mot de passe oublié » depuis une même adresse IP (chacune peut envoyer un e-mail)
    // Inscriptions en ligne : chacune envoie un e-mail (le document ne vient qu'après la confirmation de l'adresse). Par adresse
    // IP (tout un campus peut partager la même) et par adresse e-mail ; au-delà du plafond d'inscriptions non confirmées, le
    // formulaire attend.
    registrationsPerIp: 60,
    registrationsPerEmail: 3,
    maxUnconfirmedRegistrations: 500,
  },
};
