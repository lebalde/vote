// Analyse des documents par l'antivirus du serveur (ClamAV, service « clamd »), sur la même machine : les documents des
// membres ne sont jamais envoyés à un service extérieur. Réglage : variable CLAMAV (voir docs/DEPLOIEMENT.md).
// Antivirus réglé mais injoignable : rien n'est accepté ni ouvert (mieux vaut attendre que laisser passer).
const net = require('node:net');
const { antivirus } = require('../config');
const { HttpError } = require('../utils/http');

const CHUNK = 64 * 1024;
const isEnabled = () => !!antivirus.address;

let silent = false; // réglé, mais il ne répond pas : signalé au bureau (upkeep.service.js)
const isSilent = () => isEnabled() && silent;
function setSilent(value, reply) {
  if (value !== silent) console[value ? 'error' : 'log'](value ? `⚠  Antivirus injoignable : ${reply || 'aucune réponse'}` : 'Antivirus : il répond de nouveau');
  silent = value;
}

/** « /var/run/clamav/clamd.ctl » ou « 127.0.0.1:3310 ». Une adresse d'une autre machine est refusée. */
function target(address) {
  const tcp = address.match(/^(127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})$/);
  if (tcp) return { host: tcp[1].replace(/[[\]]/g, ''), port: Number(tcp[2]) };
  if (address.startsWith('/')) return { path: address };
  throw new Error('CLAMAV : indiquez le fichier de clamd (/var/run/clamav/clamd.ctl) ou 127.0.0.1:3310. Un antivirus distant n\'est pas accepté.');
}
if (isEnabled()) target(antivirus.address); // réglage faux : le serveur ne démarre pas

/** Réponse de clamd à la commande INSTREAM (« stream: OK », « stream: Nom FOUND »). */
function ask(buffer) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(target(antivirus.address));
    let reply = '';
    socket.setTimeout(antivirus.timeoutMs, () => socket.destroy(new Error('délai dépassé')));
    socket.on('connect', () => {
      socket.write('zINSTREAM\0');
      for (let at = 0; at < buffer.length; at += CHUNK) {
        const part = buffer.subarray(at, at + CHUNK);
        const size = Buffer.alloc(4);
        size.writeUInt32BE(part.length);
        socket.write(size);
        socket.write(part);
      }
      socket.write(Buffer.alloc(4)); // fin du fichier
    });
    socket.on('data', (d) => { if (reply.length < 1000) reply += d; });
    socket.on('error', reject);
    socket.on('close', () => resolve(reply.replace(/\0/g, '').trim()));
  });
}

/** Lève une erreur claire si le document est infecté, ou si l'antivirus ne répond pas. Sans antivirus réglé : ne fait rien. */
async function scan(buffer) {
  if (!isEnabled()) return;
  const reply = await ask(buffer).catch((err) => err.message);
  const infected = / FOUND$/.test(reply);
  setSilent(!infected && reply !== 'stream: OK', reply);
  if (infected) {
    console.warn(`Antivirus : ${reply}`);
    throw new HttpError(422, 'Document bloqué par l’antivirus du serveur.', { infected: true });
  }
  if (silent) throw new HttpError(503, 'L’antivirus du serveur ne répond pas : aucun document ne peut être envoyé ni ouvert. Réessayez dans quelques minutes.');
}

/** L'antivirus répond-il ? (au démarrage, puis tant qu'il est muet) */
const ping = () => scan(Buffer.from('essai')).then(() => true, () => false);

module.exports = { isEnabled, isSilent, scan, ping };
