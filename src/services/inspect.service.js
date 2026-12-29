// Contrôle des fichiers envoyés (Excel, PDF, images) dans un processus séparé : voir workers/inspect.js.
// Limites : mémoire JavaScript, durée, un seul fichier à la fois ; aucune variable secrète transmise, aucun droit d'écriture.
const { fork } = require('node:child_process');
const path = require('node:path');
const { ROOT_DIR } = require('../config');
const { HttpError } = require('../utils/http');

const limits = { timeoutMs: 30_000, memoryMb: 384 };
const WORKER = path.join(ROOT_DIR, 'src', 'workers', 'inspect.js');
const DOCUMENT = {
  broken: 'Document illisible ou abîmé : enregistrez-le de nouveau, ou envoyez une photo (JPG).',
  too_big: 'Document trop lourd à lire : réduisez le nombre de pages ou la taille de l’image.',
  locked: 'Document protégé par un mot de passe : envoyez une version sans protection, ou une photo (JPG).',
  active: 'Document refusé : il contient un programme ou un fichier joint. Envoyez une photo (JPG) ou un PDF simple.',
};
const EXCEL = {
  broken: 'Fichier illisible : envoyez le modèle Excel (.xlsx) rempli.',
  unreadable: 'Fichier illisible : envoyez le modèle Excel (.xlsx) rempli.',
  too_big: 'Fichier trop volumineux une fois décompressé.',
  too_many_rows: 'Fichier trop long : 5000 lignes au maximum.',
};

/**
 * Lancement du processus : seuls ce programme et ses bibliothèques lui sont lisibles. « --permission » protège des erreurs, ce
 * n'est pas un bac à sable : il ne contraint pas le code compilé (sharp) et, avant Node 25, laisse le réseau ouvert (docs/AUDIT.md, 15).
 */
const childOptions = () => ({
  cwd: ROOT_DIR,
  env: { SystemRoot: process.env.SystemRoot || '' }, // ni .env, ni mots de passe ; SystemRoot : indispensable sous Windows
  serialization: 'advanced',
  stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  execArgv: ['--no-warnings', `--max-old-space-size=${limits.memoryMb}`, '--permission', '--allow-addons',
    ...[...['src/workers', 'node_modules', 'package.json'].map((p) => path.join(ROOT_DIR, p)),
      // Lus par la bibliothèque d'images pour reconnaître la variante de Linux (glibc ou musl)
      ...(process.platform === 'linux' ? ['/proc/self/exe', '/usr/bin/ldd'] : [])].map((p) => `--allow-fs-read=${p}`)],
});

function run(kind, buffer) {
  return new Promise((resolve) => {
    const child = fork(WORKER, [], childOptions());
    let reply = null;
    let errors = ''; // ce que le processus a écrit avant de s'arrêter, pour la console du serveur
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolve({ code: 'too_big', detail: 'durée maximale dépassée' }); }, limits.timeoutMs);
    child.stderr.on('data', (d) => { if (errors.length < 300) errors += d; });
    child.on('message', (message) => { reply = message; });
    child.on('error', (err) => { reply ??= { code: 'unavailable', detail: err.message }; });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve(reply || { code: 'too_big', detail: `processus arrêté (${signal || `code ${code}`}) ${errors}` }); // mémoire dépassée, le plus souvent
    });
    child.send({ kind, buffer }, () => {}); // une erreur d'envoi se termine par « close »
  });
}

let queue = Promise.resolve();
/** Contrôle un fichier (`kind` : excel, pdf, png, jpg). Renvoie le résultat, ou lève une erreur 400 claire. */
async function inspect(kind, buffer) {
  const turn = queue.then(() => run(kind, buffer));
  queue = turn.catch(() => {});
  const { result, code, detail } = await turn;
  // Une seule ligne dans la console, sans caractère de contrôle : le texte peut venir du fichier
  if (detail) console.warn(`Contrôle de fichier (${kind}) : ${detail.replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ').slice(0, 400)}`);
  if (code === 'unavailable') throw new HttpError(503, 'Le contrôle des fichiers ne fonctionne pas sur ce serveur. Prévenez le bureau.');
  if (code) { const texts = kind === 'excel' ? EXCEL : DOCUMENT; throw new HttpError(400, texts[code] || texts.broken); }
  return result;
}

/** Au démarrage : le contrôle fonctionne-t-il sur cette machine ? Une image, un PDF et un classeur minuscules. */
async function selfTest() {
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n'
    + 'xref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000052 00000 n \n0000000101 00000 n \ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n164\n%%EOF');
  const ExcelJS = require('exceljs');
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Essai').addRow(['essai']);
  const failed = [];
  for (const [kind, content] of [['png', image], ['pdf', pdf], ['excel', Buffer.from(await workbook.xlsx.writeBuffer())]]) {
    try { await inspect(kind, content); } catch (err) { failed.push(`${kind} : ${err.message}`); }
  }
  if (failed.length) console.error(`⚠  Contrôle des fichiers en panne, les envois seront refusés (${failed.join(' ; ')})`);
  else console.log('Contrôle des fichiers (images, PDF, Excel) : prêt');
  return !failed.length;
}

module.exports = { inspect, limits, childOptions, selfTest };
