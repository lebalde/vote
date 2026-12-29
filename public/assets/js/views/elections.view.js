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

  const phases = ['open', 'candidacy', 'upcoming', 'closed'];
  elections.sort((a, b) => phases.indexOf(a.phase) - phases.indexOf(b.phase));
  const filters = ['all', ...phases].map((phase) => {
    const count = phase === 'all' ? elections.length : elections.filter((e) => e.phase === phase).length;
    if (!count) return '';
    return `<button type="button" data-phase="${phase}" aria-pressed="${phase === 'all'}">${phase === 'all' ? t('Tous') : electionPhase(phase)} <span>${count}</span></button>`;
  }).join('');
  const cards = elections.map((e) => `
    <a class="card card-link" data-phase="${e.phase}" href="#/election/${e.id}">
      <div class="card-badges"><span class="badge ${e.phase}">${electionPhase(e.phase)}</span>
      ${e.has_voted ? `<span class="badge voted">${t('A voté ✓')}</span>` : ''}</div>
      <h2 class="card-title">${esc(e.title)}</h2>
      <div class="muted small">${dates(e)}</div>
      <div class="card-go">${e.phase === 'closed' ? t('Voir les résultats') : t('Ouvrir le scrutin')} <span aria-hidden="true">→</span></div>
    </a>`).join('');

  root.innerHTML = `
    <h1>${t('Scrutins')}</h1>
    <p class="sub">${t('Bienvenue, {name}.', { name: esc(session.user.full_name) })}</p>
    ${proofRequestAlert()}
    ${elections.length ? `<div class="phase-filters" role="group" aria-label="${t('Filtrer les scrutins')}">${filters}</div><div class="grid election-grid">${cards}</div>` : `<div class="card center muted">${t('Aucun scrutin pour le moment.')}</div>`}`;
  const buttons = root.querySelectorAll('.phase-filters button');
  buttons.forEach((btn) => btn.onclick = () => {
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    for (const card of root.querySelectorAll('.card-link')) {
      card.hidden = btn.dataset.phase !== 'all' && card.dataset.phase !== btn.dataset.phase;
    }
  });
}
