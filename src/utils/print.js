// Écriture d'un texte dans un PDF, quel que soit son alphabet.
// Helvetica, la police que tout lecteur de PDF possède, ne connaît que les lettres du français et de ses voisins : elle imprime
// « 王 » ou « Ɓ » en signes sans aucun sens, et sans erreur. Au-delà, on passe aux polices Noto (src/fonts/, licence OFL) : latin
// complet (pular, vietnamien…), grec, cyrillique et chinois. Ce qu'elles ne connaissent pas (arabe, N'Ko…) est imprimé « □ ».
const path = require('node:path');
const fontkit = require('fontkit');

const MISSING = '□';
const BASELINE = 0.718; // hauteur de la première ligne de base d'Helvetica : les deux écritures s'alignent dans un tableau
const OPTIONS = { lineBreak: false, baseline: 'alphabetic', features: { liga: false } }; // « ffi » reste trois lettres, pour copier ou rechercher un nom
/** Caractères de Helvetica dans un PDF (Windows-1252). */
const BASIC = /^[\x20-\x7e\xa0-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]*$/;

/** Police ouverte au premier besoin, puis gardée : celles du chinois pèsent 8 Mo. */
const opened = new Map();
function open(name, bold) {
  const file = `${name}-${bold ? 'Bold' : 'Regular'}.${name === 'NotoSansSC' ? 'otf' : 'ttf'}`;
  if (!opened.has(file)) opened.set(file, fontkit.openSync(path.join(__dirname, '../fonts', file)));
  return opened.get(file);
}

/** Accents réunis à leur lettre, espaces ordinaires, aucun caractère invisible. */
const clean = (text) => String(text).normalize('NFC').replace(/[^\S\xa0]+/g, ' ').replace(/[\p{Cc}\p{Cf}\p{Variation_Selector}]/gu, '');

/** Chaque caractère visible (avec ses accents), et la police qui le connaît : latine d'abord, chinoise ensuite. */
function characters(text, bold) {
  return [...new Intl.Segmenter().segment(clean(text))].map(({ segment }) => {
    const knows = (font) => [...segment].every((c) => font.hasGlyphForCodePoint(c.codePointAt(0)));
    const latin = open('NotoSans', bold);
    if (knows(latin)) return { text: segment, font: latin };
    const chinese = open('NotoSansSC', bold);
    return knows(chinese) ? { text: segment, font: chinese, chinese: true } : { text: MISSING, font: chinese, missing: true };
  });
}

/** Ce texte contient-il un caractère qu'aucune des polices ne sait imprimer ? */
const isPrintable = (text) => BASIC.test(clean(text)) || !characters(text, false).some((c) => c.missing);

/** Découpe en lignes : après une espace ou entre deux caractères chinois, sinon au milieu d'un mot trop long. */
function wrap(list, width) {
  const lines = [];
  let start = 0;
  let cut = 0;
  let total = 0;
  list.forEach((c, i) => {
    if (total + c.width > width && i > start && c.text !== ' ') {
      const end = cut > start ? cut : i;
      lines.push(list.slice(start, end));
      start = end;
      total = list.slice(start, i).reduce((sum, { width: w }) => sum + w, 0);
    }
    total += c.width;
    const next = list[i + 1];
    if (c.text === ' ' || ((c.chinese || next?.chinese) && !/^[\p{Pe}\p{Pf}\p{Po}]/u.test(next?.text || '') && !/^[\p{Ps}\p{Pi}]/u.test(c.text))) cut = i + 1;
  });
  lines.push(list.slice(start));
  for (const line of lines) while (line.at(-1)?.text === ' ') line.pop();
  return lines;
}

/** Mesure et prépare un texte : renvoie sa hauteur, et de quoi l'écrire à un endroit donné. */
function prepare(doc, text, { width, size, bold = false, align = 'left' }) {
  const basic = () => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
  const content = clean(text);
  if (BASIC.test(content)) {
    return { height: basic().heightOfString(content, { width, align }), write: (x, y) => basic().text(content, x, y, { width, align }) };
  }
  const measure = (font, string) => doc.font(font).fontSize(size).widthOfString(string, OPTIONS);
  const list = characters(content, bold).map((c) => ({ ...c, width: measure(c.font, c.text) }));
  // Une ligne est faite de morceaux, un par police, posés sur la même ligne de base
  const lines = wrap(list, width).map((line) => {
    const parts = [];
    for (const c of line) {
      if (parts.at(-1)?.font === c.font) parts.at(-1).text += c.text;
      else parts.push({ font: c.font, text: c.text });
    }
    for (const part of parts) part.width = measure(part.font, part.text);
    return parts;
  });
  const step = size * 1.4;
  const height = (lines.length - 1) * step + basic().currentLineHeight(true);
  return {
    height,
    write: (x, y) => {
      lines.forEach((parts, i) => {
        const free = width - parts.reduce((sum, part) => sum + part.width, 0);
        let left = x + (align === 'center' ? free / 2 : align === 'right' ? free : 0);
        for (const part of parts) {
          doc.font(part.font).fontSize(size).text(part.text, left, y + i * step + size * BASELINE, OPTIONS);
          left += part.width;
        }
      });
      basic();
      doc.x = x;
      doc.y = y + height;
    },
  };
}

module.exports = { MISSING, isPrintable, prepare };
