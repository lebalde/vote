// Procès-verbal de l'élection en PDF : à imprimer, signer et archiver, comme pour un vote sur papier.
const crypto = require('node:crypto');
const PDFDocument = require('pdfkit');
const { organisation: org, logoPath } = require('../config/organisation');
const { t, locale, o } = require('../i18n');
const { dateTime: fmtDate, day } = require('../utils/dates');
const { MISSING, isPrintable, prepare } = require('../utils/print');

const GREEN = org.couleurs.principale;
const GREY = '#5f6b7a';

const pct = (n, total, lang) => (total ? t(lang, '{p} %', { p: (Math.round((n / total) * 1000) / 10).toLocaleString(locale(lang)) }) : '—');

/**
 * Empreinte des résultats (SHA-256) : imprimée sur le PV. Si quelqu'un modifiait un chiffre sur une copie,
 * l'empreinte recalculée par l'application ne correspondrait plus.
 */
function fingerprint(election, results) {
  const canonical = JSON.stringify({
    id: election.id, title: election.title, starts_at: election.starts_at, ends_at: election.ends_at,
    registered: results.registered, voters: results.voters,
    positions: results.positions.map((p) => ({
      title: p.title, seats: p.seats, blank: p.blank, null: p.null,
      candidates: p.candidates.map((c) => election.fingerprint_version === 2
        ? [c.id, c.name, c.votes, c.elected] : [c.name, c.votes, c.elected]),
    })),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

/** Titre, postes et candidats que le procès-verbal ne saurait pas écrire en entier (le bureau est prévenu avant l'ouverture). */
const unprintable = (texts) => [...new Set(texts)].filter((text) => !isPrintable(text));

/** Construit le PDF dans la langue demandée ; renvoie un Buffer. */
function buildMinutes(election, results, lang = org.langue_par_defaut) {
  const T = (key, vars) => t(lang, key, vars);
  const ELECTED = T('ÉLU(E)');
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `${T('Procès-verbal')} — ${election.title}`, Author: o(org.sigle, lang) } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const width = doc.page.width - 100;
    let missing = false; // un caractère n'a pas pu être imprimé
    /** Écrit un texte, sous le précédent si `y` n'est pas donné. */
    const write = (text, { x = 50, y = doc.y, width: w = width, ...style }) => {
      missing ||= !isPrintable(text);
      prepare(doc, text, { width: w, ...style }).write(x, y);
    };

    // Bandeau aux couleurs de l'organisme
    const band = org.couleurs.bandeau;
    band.forEach((c, i) => doc.rect((doc.page.width / band.length) * i, 0, doc.page.width / band.length, 6).fill(c));

    if (logoPath) doc.image(logoPath, doc.page.width - 50 - 110, 22, { fit: [110, 70], align: 'right' });
    doc.fillColor(GREEN);
    write(o(org.sigle, lang), { y: 40, size: 18, bold: true });
    doc.fillColor(GREY);
    write(o(org.nom, lang), { size: 10 });
    doc.moveDown(1.5);
    doc.fillColor('black');
    write(T('PROCÈS-VERBAL DES RÉSULTATS'), { size: 16, bold: true, align: 'center' });
    write(election.title, { size: 13, align: 'center' });
    doc.moveDown(0.5);
    doc.fillColor(GREY);
    write(T('Vote électronique ouvert le {start} et clos le {end}.', { start: fmtDate(election.starts_at, lang), end: fmtDate(election.ends_at, lang) }), { size: 10, align: 'center' });
    doc.moveDown(1.2);

    // Tableau récapitulatif : une colonne par poste
    const rows = [
      [T("Inscrits (liste arrêtée à l'ouverture)"), () => results.registered],
      [T('Votants'), () => results.voters],
      [T('Abstentions'), () => results.abstentions],
      [T('Bulletins blancs'), (p) => p.blank],
      [T('Bulletins nuls'), (p) => p.null],
      [T('Suffrages exprimés'), (p) => p.expressed],
    ];
    const positions = results.positions;
    const labelW = 190;
    const colW = (width - labelW) / Math.min(Math.max(positions.length, 1), 4);
    // Une ligne de tableau : `widths` = largeur de chaque colonne (la 1re alignée à gauche, les autres à droite)
    const drawRow = (cells, widths, { bold = false, header = false } = {}) => {
      const total = widths.reduce((a, b) => a + b, 0);
      const style = (i) => ({ width: widths[i] - 8, size: 9, bold: bold || header, align: i === 0 ? 'left' : 'right' });
      const h = Math.max(...cells.map((t, i) => prepare(doc, t, style(i)).height)) + 8;
      if (doc.y + h > doc.page.height - 60) doc.addPage();
      const y = doc.y;
      if (header) doc.rect(50, y, total, h).fill('#eef6f2');
      let x = 50;
      cells.forEach((t, i) => {
        doc.fillColor(String(t) === ELECTED ? GREEN : 'black');
        write(t, { x: x + 4, y: y + 4, ...style(i) });
        x += widths[i];
      });
      doc.moveTo(50, y + h).lineTo(50 + total, y + h).strokeColor('#d9dee3').lineWidth(0.5).stroke();
      doc.x = 50;
      doc.y = y + h;
    };
    // Les postes sont regroupés par 4 colonnes au maximum pour rester lisibles
    for (let start = 0; start < positions.length; start += 4) {
      const group = positions.slice(start, start + 4);
      const widths = [labelW, ...group.map(() => colW)];
      drawRow(['', ...group.map((p) => p.title)], widths, { header: true });
      rows.forEach(([label, value], i) => drawRow([label, ...group.map((p) => value(p))], widths, { bold: i === rows.length - 1 }));
      doc.moveDown(0.8);
    }
    doc.fillColor(GREY);
    write(T("Bulletins nuls : le vote en ligne n'accepte que des bulletins valides. Pourcentages calculés sur les suffrages exprimés."), { size: 8 });
    doc.moveDown(1);

    // Résultats détaillés par poste
    for (const p of positions) {
      if (doc.y > doc.page.height - 150) doc.addPage();
      doc.fillColor(GREEN);
      write(`${p.title} — ${T(p.seats > 1 ? '{n} sièges à pourvoir' : '1 siège à pourvoir', { n: p.seats })}`, { size: 12, bold: true });
      doc.moveDown(0.3);
      for (const c of p.candidates) {
        const mark = c.elected ? ELECTED : c.tied ? T('ÉGALITÉ') : '';
        drawRow([c.id == null ? c.name : `#${c.id} · ${c.name}`, c.votes === 1 ? T('1 voix', { n: 1 }) : T('{n} voix', { n: c.votes }), pct(c.votes, p.expressed, lang), mark], [width - 230, 80, 70, 80], { bold: c.elected });
      }
      if (!p.candidates.length) {
        doc.fillColor(GREY);
        write(T('Aucun candidat.'), { size: 9 });
      }
      if (p.tie) {
        doc.moveDown(0.3).fillColor('#b45309');
        write(T(p.seats - p.seats_filled > 1
          ? 'Égalité pour les derniers sièges : le {instance} applique la règle prévue par les statuts (second tour…).'
          : 'Égalité pour le dernier siège : le {instance} applique la règle prévue par les statuts (second tour…).', { instance: o(org.instance, lang) }), { size: 9, bold: true });
      }
      doc.moveDown(1);
    }

    // Signatures
    if (doc.y > doc.page.height - (missing ? 220 : 190)) doc.addPage();
    if (missing) {
      doc.fillColor('#b45309');
      write(T('{sign} : caractère que ce document ne sait pas imprimer. Les noms complets sont affichés avec les résultats, sur le site de vote.', { sign: MISSING }), { size: 9 });
      doc.moveDown(0.8);
    }
    doc.fillColor('black');
    write(T("Fait le {date}, d'après les résultats enregistrés par l'application de vote.", { date: day(Date.now(), lang) }), { size: 10 });
    doc.moveDown(1.5);
    const sigY = doc.y;
    [T('Le Président de séance'), T('Le Secrétaire'), T('Les Assesseurs')].forEach((role, i) => {
      const x = 50 + (width / 3) * i;
      write(role, { x, y: sigY, width: width / 3 - 10, size: 9, bold: true });
      doc.fillColor(GREY);
      write(T('Nom et signature'), { x, y: sigY + 14, width: width / 3 - 10, size: 8 });
      doc.fillColor('black');
    });

    // Pied de page : empreinte des résultats (hors marge : on lève la marge basse pour éviter une page blanche)
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(7).fillColor(GREY)
      .text(T('Empreinte des résultats (SHA-256) : {hash}', { hash: fingerprint(election, results) }), 50, doc.page.height - 45,
        { width, align: 'center', lineBreak: false });
    doc.end();
  });
}

module.exports = { buildMinutes, fingerprint, unprintable };
