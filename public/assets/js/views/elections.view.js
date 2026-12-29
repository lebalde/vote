// Liste des scrutins
import { api } from '../api.js';
import { session } from '../state.js';
import { t } from '../i18n.js';
import { esc, formatDate, electionPhase } from '../utils.js';
import { proofRequestAlert } from '../components/statusAlert.js';

function dates(e) {
  if (e.phase === 'candidacy') {
    return t('Candidatures jusqu\'au {date}', { date: formatDate(e.candidacy_ends_at) }) + '<br>'
      + t('Vote à partir du {date}', { date: formatDate(e.starts_at) });
  }
  return t('Vote du {start}<br>au {end}', { start: formatDate(e.starts_at), end: formatDate(e.ends_at) });
}

export async function renderElections(root) {
  const { elections } = await api('GET', '/api/elections');

  const cards = elections.map((e) => `
    <a class="card card-link" href="#/election/${e.id}">
      <span class="badge ${e.phase}">${electionPhase(e.phase)}</span>
      ${e.has_voted ? `<span class="badge voted">${t('A voté ✓')}</span>` : ''}
      <h2 class="card-title">${esc(e.title)}</h2>
      <div class="muted small">${dates(e)}</div>
    </a>`).join('');

  root.innerHTML = `
    <h1>${t('Scrutins')}</h1>
    <p class="sub">${t('Bienvenue, {name}.', { name: esc(session.user.full_name) })}</p>
    ${proofRequestAlert()}
    ${elections.length ? `<div class="grid">${cards}</div>` : `<div class="card center muted">${t('Aucun scrutin pour le moment.')}</div>`}`;
}
