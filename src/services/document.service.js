// Stockage des justificatifs (admission, carte d'étudiant, convention ou attestation de stage…)
// Les fichiers sont rangés dans data/uploads/, hors du dossier public : seul l'administrateur y accède.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR } = require('../config');
const { HttpError } = require('../utils/http');
const { inspect } = require('./inspect.service');
const antivirus = require('./antivirus.service');

const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// Formats acceptés, reconnus par leurs premiers octets (« signature ») et non par le nom du fichier
const FORMATS = [
  { mime: 'application/pdf', ext: 'pdf', signature: [0x25, 0x50, 0x44, 0x46] },        // %PDF
  { mime: 'image/png',       ext: 'png', signature: [0x89, 0x50, 0x4e, 0x47] },
  { mime: 'image/jpeg',      ext: 'jpg', signature: [0xff, 0xd8, 0xff] },
];

function detectFormat(buffer) {
  return FORMATS.find((f) => f.signature.every((byte, i) => buffer[i] === byte)) || null;
}

/**
 * Contrôle complet d'un fichier envoyé : antivirus, puis lecture entière dans un processus séparé (workers/inspect.js).
 * Les images sont réécrites (plus aucune donnée cachée) ; les PDF sont gardés tels quels. Renvoie { buffer, mime, ext }.
 */
async function check(buffer) {
  const format = detectFormat(buffer);
  if (!format) throw new HttpError(400, 'Justificatif invalide : seuls les fichiers PDF, JPG et PNG sont acceptés.');
  await antivirus.scan(buffer);
  const rewritten = await inspect(format.ext, buffer);
  return { buffer: rewritten ? Buffer.from(rewritten) : buffer, mime: format.mime, ext: format.ext };
}

/** Enregistre un document déjà contrôlé ; renvoie { file, mime }. */
function store({ buffer, mime, ext }) {
  const file = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, file), buffer, { mode: 0o600 });
  return { file, mime };
}

/** Contenu d'un document pour le bureau, analysé de nouveau : l'antivirus a pu apprendre à reconnaître une menace depuis l'envoi. */
async function read(file) {
  const full = pathOf(file);
  if (!full) return null;
  const buffer = fs.readFileSync(full);
  await antivirus.scan(buffer);
  return buffer;
}

/** Chemin absolu d'un fichier stocké (le nom est contrôlé pour empêcher toute sortie du dossier). */
function pathOf(file) {
  if (!/^[a-f0-9]{32}\.(pdf|png|jpg)$/.test(file || '')) return null;
  const full = path.join(UPLOAD_DIR, file);
  return fs.existsSync(full) ? full : null;
}

function remove(file) {
  const full = pathOf(file);
  if (full) fs.rmSync(full, { force: true });
}

/** Documents enregistrés avant `before` et absents de `owned` (noms des fichiers que la base connaît). */
const withoutOwner = (owned, before) => fs.readdirSync(UPLOAD_DIR)
  .filter((f) => pathOf(f) && !owned.includes(f) && fs.statSync(path.join(UPLOAD_DIR, f)).mtime <= before);

module.exports = { check, store, read, pathOf, remove, withoutOwner, UPLOAD_DIR };
