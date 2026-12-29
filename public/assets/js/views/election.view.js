// Détail d'un scrutin : calendrier, candidatures, bulletin de vote, résultats, gestion (admin)
import { api, withLang } from '../api.js';
import { session, instance, org } from '../state.js';
import { t, L, locale } from '../i18n.js';
import { esc, formatDate, toast, waiting, toLocalInput, electionPhase, candidacyStatus } from '../utils.js';
import { bindDeliveryPanel } from './admin.members.js';
import { place } from '../components/countryField.js';

const PROGRAM_MIN = 30;

// ---------- Blocs d'affichage ----------

/** Calendrier du scrutin : étapes passées, en cours et à venir. */
function timeline(e) {
  const order = ['candidacy', 'upcoming', 'open', 'closed'];
  const current = order.indexOf(e.phase);
  const steps = [];
  if (e.candidacy_ends_at) steps.push({ phase: 'candidacy', label: t('Candidatures'), date: t('jusqu\'au {date}', { date: formatDate(e.candidacy_ends_at) }) });
  steps.push({ phase: 'upcoming', label: t('Campagne'), date: t('jusqu\'au {date}', { date: formatDate(e.starts_at) }) });
  steps.push({ phase: 'open', label: t('Vote'), date: t('jusqu\'au {date}', { date: formatDate(e.ends_at) }) });
  steps.push({ phase: 'closed', label: t('Résultats'), date: t('à la clôture') });

  return `<ol class="timeline">${steps.map((s) => {
    const idx = order.indexOf(s.phase);
    const cls = idx < current ? 'done' : idx === current ? 'current' : '';
    return `<li class="${cls}"><strong>${s.label}</strong><span>${s.date}</span></li>`;
  }).join('')}</ol>`;
}

const seatsLabel = (n) => (n > 1 ? t('{n} sièges', { n }) : t('1 siège'));
const num = (n) => Number(n).toLocaleString(locale());

/** Postes à pourvoir, en résumé sous le titre. */
function positionsSummary(e) {
  return `<div class="positions">${e.positions.map((p) =>
    `<span class="position-chip">${esc(p.title)} <span class="muted">· ${seatsLabel(p.seats)}</span></span>`).join('')}</div>`;
}

function candidateCards(candidates, emptyText) {
  if (!candidates.length) return `<div class="card muted center">${emptyText}</div>`;
  return candidates.map((c) => `
    <div class="card">
      <strong>#${c.id} · ${esc(c.name)}</strong>
      ${c.university ? `<span class="muted small"> · ${esc(c.university)}, ${esc(place(c.city, c.country))}</span>` : ''}
      ${c.program ? `<p class="muted pre-line">${esc(c.program)}</p>` : ''}
    </div>`).join('');
}

/** Candidats retenus, regroupés par poste. */
function candidatesByPosition(e, emptyText) {
  const multi = e.positions.length > 1;
  return e.positions.map((p) => {
    const list = e.candidates.filter((c) => c.position_id === p.id);
    return `${multi || p.seats > 1 ? `<h3>${esc(p.title)} <span class="muted small">(${seatsLabel(p.seats)})</span></h3>` : ''}
      ${candidateCards(list, emptyText)}`;
  }).join('');
}

/** Encadré « Se porter candidat » ou « Ma candidature » (membres). */
function candidacyBlock(e) {
  const me = session.user;
  if (me.role !== 'member') return '';
  const mine = e.my_candidacy;

  if (mine) {
    return `
      <h2>${t('Ma candidature')}</h2>
      <div class="card">
        <span class="badge ${mine.status}">${candidacyStatus(mine.status)}</span> #${mine.id}
        ${e.positions.length > 1 ? `<span class="small"> · ${t('poste :')} <strong>${esc(mine.position_title)}</strong></span>` : ''}
        <p class="muted pre-line">${esc(mine.program)}</p>
        ${mine.review_note ? `<p class="small"><strong>${t('Message du {instance} :', { instance: esc(instance()) })}</strong> ${esc(mine.review_note)}</p>` : ''}
        ${e.phase === 'candidacy' && mine.status === 'rejected'
          ? `<p class="small muted">${t('Vous pouvez retirer cette candidature puis en déposer une nouvelle avant la date limite.')}</p>` : ''}
        ${e.phase === 'candidacy' ? `<button class="btn ghost small" id="withdraw-btn">${t('Retirer ma candidature')}</button>` : ''}
      </div>`;
  }
  if (e.phase !== 'candidacy') return '';
  if (e.candidacy_refusal) return `<h2>${t('Se porter candidat')}</h2><div class="alert warn">${e.document_needed
    ? `${t('Pour être candidat, envoyez d’abord un document officiel ({list}).', { list: esc(L(org.documents_acceptes)) })}<br><a class="btn small mt-8" href="#/compte">${t('Envoyer mon document')}</a>`
    : esc(e.candidacy_refusal)}</div>`;
  return `
    <h2>${t('Se porter candidat')}</h2>
    <form id="candidacy-form" class="card">
      <p class="muted no-margin">${t('Vous avez jusqu\'au <strong>{date}</strong> pour déposer votre candidature. Elle sera examinée par le {instance} avant d\'apparaître sur le bulletin.', { date: formatDate(e.candidacy_ends_at), instance: esc(instance()) })}</p>
      ${e.positions.length > 1 ? `<label>${t('Poste visé')} *</label>
      <select name="position_id" required>
        <option value="">${t('— Choisir un poste —')}</option>
        ${e.positions.map((p) => `<option value="${p.id}">${esc(p.title)} (${seatsLabel(p.seats)})</option>`).join('')}
      </select>
      <p class="muted small no-margin">${t('Une seule candidature par scrutin.')}</p>` : ''}
      <label>${t('Votre programme / profession de foi')} *</label>
      <textarea name="program" required minlength="${PROGRAM_MIN}" maxlength="3000" rows="6"
        placeholder="${t('Présentez-vous et expliquez vos projets pour l\'association ({n} caractères minimum).', { n: PROGRAM_MIN })}"></textarea>
      <button class="btn block">${t('Déposer ma candidature')}</button>
    </form>`;
}

const voteSaved = () => `<div class="alert ok">✓ ${t('Votre vote a bien été enregistré. Merci de votre participation !')}</div>`;

/** Bulletin : une rubrique par poste, avec la possibilité de voter blanc. */
function ballotForm(e) {
  return `
    <form id="vote-form" autocomplete="off">
      <div class="ballot-heading">
        <h2>${t('Votre bulletin')}</h2>
        <output id="ballot-count" aria-live="polite"></output>
      </div>
      <progress class="ballot-progress" value="0" max="${e.positions.length}" aria-labelledby="ballot-count"></progress>
      ${e.positions.map((p) => {
        const list = e.candidates.filter((c) => c.position_id === p.id);
        const multi = p.seats > 1;
        const type = multi ? 'checkbox' : 'radio';
        return `
        <fieldset class="ballot-position" data-position="${p.id}" data-seats="${p.seats}" data-title="${esc(p.title)}">
          <legend>${esc(p.title)}</legend>
          <p class="muted small no-margin">${!list.length ? t('Aucun candidat sur le bulletin.') : multi ? t('Choisissez jusqu\'à <strong>{n}</strong> candidats, ou votez blanc.', { n: p.seats }) : t('Choisissez un candidat, ou votez blanc.')}</p>
          ${list.map((c) => `
            <label class="candidate">
              <input type="${type}" name="pos-${p.id}" value="${c.id}">
              <div><strong>#${c.id} · ${esc(c.name)}</strong>
                ${c.university ? `<span class="muted small school">${esc(c.university)}</span>` : ''}
                ${c.program ? `<p>${esc(c.program)}</p>` : ''}</div>
            </label>`).join('')}
          <label class="candidate blank">
            <input type="${type}" name="pos-${p.id}" value="blank">
            <div><strong>${t('Vote blanc')}</strong><p class="muted small no-margin">${t('Je participe sans choisir de candidat pour ce poste.')}</p></div>
          </label>
        </fieldset>`;
      }).join('')}
      <button class="btn block">${t('Valider mon vote')}</button>
      <p class="muted center small">${t('Le vote est définitif. Votre bulletin est enregistré sans votre nom, et aucun écran, pas même celui du bureau, ne montre qui a voté pour qui.')}</p>
    </form>`;
}

/** Résultats : procès-verbal (inscrits, votants, abstentions, blancs, nuls, exprimés), puis élus par poste. */
function resultsBlock(e) {
  const { registered, voters, abstentions, positions } = e.results;
  const pct = (n, total) => num(total ? Math.round((n / total) * 1000) / 10 : 0);
  const multi = positions.length > 1;
  return `
    <h2>${t('Résultats définitifs')}</h2>
    <div class="card scroll-x">
      <h3 class="no-margin-top">${t('Procès-verbal')}</h3>
      <table class="pv">
        <thead><tr><th></th>${positions.map((p) => `<th>${multi ? esc(p.title) : t('Nombre')}</th>`).join('')}<th>%</th></tr></thead>
        <tbody>
          <tr><td>${t('Inscrits')} <span class="muted small">${t('(liste arrêtée à l\'ouverture du vote)')}</span></td>${positions.map(() => `<td>${registered}</td>`).join('')}<td></td></tr>
          <tr><td>${t('Votants')}</td>${positions.map(() => `<td>${voters}</td>`).join('')}<td>${t('{p} % des inscrits', { p: pct(voters, registered) })}</td></tr>
          <tr><td>${t('Abstentions')}</td>${positions.map(() => `<td>${abstentions}</td>`).join('')}<td>${t('{p} % des inscrits', { p: pct(abstentions, registered) })}</td></tr>
          <tr><td>${t('Bulletins blancs')}</td>${positions.map((p) => `<td>${p.blank}</td>`).join('')}<td>${multi ? '' : t('{p} % des votants', { p: pct(positions[0].blank, voters) })}</td></tr>
          <tr><td>${t('Bulletins nuls')}</td>${positions.map((p) => `<td>${p.null}</td>`).join('')}<td></td></tr>
          <tr class="strong"><td>${t('Suffrages exprimés')}</td>${positions.map((p) => `<td>${p.expressed}</td>`).join('')}<td>${multi ? '' : t('{p} % des votants', { p: pct(positions[0].expressed, voters) })}</td></tr>
        </tbody>
      </table>
      <div class="actions"><a class="btn small" href="${withLang(`/api/elections/${e.id}/proces-verbal.pdf`)}" target="_blank" rel="noopener">${t('⬇ Procès-verbal (PDF) à imprimer et signer')}</a></div>
      <p class="muted small no-margin">${t('Empreinte des résultats :')} <code class="fingerprint">${esc(e.results.fingerprint)}</code></p>
      <p class="muted small no-margin">${t('Bulletins nuls : le vote en ligne n\'accepte que des bulletins valides (le système empêche par exemple de choisir plus de candidats que de sièges). Les pourcentages des candidats sont calculés sur les suffrages exprimés.')}</p>
    </div>
    ${positions.map((p) => {
      const tied = p.candidates.filter((c) => c.tied);
      return `
      <h3>${esc(p.title)} <span class="muted small">(${seatsLabel(p.seats)})</span></h3>
      ${p.tie ? `<div class="alert warn">${t(p.seats - p.seats_filled > 1
        ? '<strong>Égalité</strong> entre {names} ({votes} voix chacun) pour les {n} derniers sièges. Le {instance} doit appliquer la règle prévue par les statuts (tour supplémentaire, etc.).'
        : '<strong>Égalité</strong> entre {names} ({votes} voix chacun) pour le dernier siège. Le {instance} doit appliquer la règle prévue par les statuts (tour supplémentaire, etc.).',
        { names: tied.map((c) => `#${c.id} · ${esc(c.name)}`).join(', '), votes: tied[0].votes, n: p.seats - p.seats_filled, instance: esc(instance()) })}</div>
        ${session.user.role === 'admin' ? runoffForm(p) : ''}` : ''}
      <div class="card">
        ${p.candidates.map((c) => `<div class="result ${c.elected ? 'winner' : ''}">
            <div class="top"><strong>#${c.id} · ${esc(c.name)}${c.elected ? ` <span class="badge approved">${t('Élu(e)')}</span>` : ''}</strong>
              <span>${c.votes === 1 ? t('1 voix', { n: 1 }) : t('{n} voix', { n: c.votes })} · ${t('{p} %', { p: num(c.percent) })}</span></div>
            <div class="bar"><span style="width:${Math.min(100, c.percent)}%"></span></div>
          </div>`).join('') || `<p class="muted">${t('Aucun candidat.')}</p>`}
        ${p.seats > 1 ? `<p class="muted small no-margin">${t('Plusieurs choix possibles par bulletin : le total des pourcentages peut dépasser 100 %.')}</p>` : ''}
      </div>`;
    }).join('')}`;
}

/** Second tour en un clic (bureau) : nouveau scrutin avec les seuls candidats à égalité. */
function runoffForm(p) {
  if (p.runoff_id) {
    return `<a class="btn" href="#/election/${p.runoff_id}">${t('Voir le départage')}</a>`;
  }
  const day = 86400000;
  const now = Date.now();
  return `
    <form class="card runoff-form" data-position="${p.id}">
      <strong>${t('Organiser un tour de départage pour « {title} »', { title: esc(p.title) })}</strong>
      <p class="muted small no-margin">${t(p.seats - p.seats_filled > 1
        ? 'Seuls les candidats à égalité y figurent, pour les {n} sièges restants. La liste des votants sera celle des membres validés à l\'ouverture du tour de départage.'
        : 'Seuls les candidats à égalité y figurent, pour le siège restant. La liste des votants sera celle des membres validés à l\'ouverture du tour de départage.', { n: p.seats - p.seats_filled })}</p>
      <div class="row">
        <div><label>${t('Ouverture du vote')}</label><input name="starts_at" type="datetime-local" required value="${toLocalInput(new Date(now + day))}"></div>
        <div><label>${t('Clôture du vote')}</label><input name="ends_at" type="datetime-local" required value="${toLocalInput(new Date(now + 2 * day))}"></div>
      </div>
      <button class="btn block">${t('Créer le départage')}</button>
    </form>`;
}

/** Gestion des candidatures par le bureau. */
function adminCandidacies(e, members) {
  const locked = e.candidates_locked;
  const approvedCount = e.candidacies.filter((c) => c.status === 'approved').length;
  const alreadyCandidates = new Set(e.candidacies.map((c) => c.user_id));
  const available = members.filter((m) => !alreadyCandidates.has(m.id));

  const multi = e.positions.length > 1;
  const short = e.positions.filter((p) => e.candidacies.filter((c) => c.position_id === p.id && c.status === 'approved').length < p.seats);
  const rows = e.candidacies.map((c) => `
    <div class="card">
      <div class="spread">
        <div><strong>#${c.id} · ${esc(c.name)}</strong>
          <span class="muted small"> · ${esc(c.university || '')}${c.city ? `, ${esc(place(c.city, c.country))}` : ''}</span>
          ${multi ? `<br><span class="small">${t('Poste :')} <strong>${esc(c.position_title || '')}</strong></span>` : ''}
          ${org.anciennete_candidat.mois ? `<br><span class="small">${esc(L(org.anciennete_candidat.depuis))} : <strong>${esc(c.member_since || t('non renseignée'))}</strong></span>` : ''}
          ${org.document_candidat ? `<br><span class="small">${t('Document officiel')} : ${c.has_proof
            ? `<a href="/api/admin/users/${c.user_id}/proof" target="_blank" rel="noopener">📄 ${t('Voir')}</a> <span class="muted">${t('(envoyé le {date})', { date: formatDate(c.proof_uploaded_at) })}</span>`
            : `<strong>${t('manquant')}</strong>`}</span>` : ''}</div>
        <span class="badge ${c.status}">${candidacyStatus(c.status)}</span>
      </div>
      <p class="muted pre-line">${esc(c.program) || `<em>${t('Pas de programme')}</em>`}</p>
      ${c.review_note ? `<p class="small"><strong>${t('Note :')}</strong> ${esc(c.review_note)}</p>` : ''}
      ${!locked ? `<div class="actions">
        ${c.status !== 'approved' ? `<button class="btn small" data-review="${c.id}" data-status="approved">${t('Accepter')}</button>` : ''}
        ${c.status !== 'rejected' ? `<button class="btn small danger" data-review="${c.id}" data-status="rejected">${t('Refuser')}</button>` : ''}
      </div>` : ''}
    </div>`).join('');

  return `
    <h2>${t('Gestion des candidatures')} <span class="muted small">${t('({n} reçue(s), {m} acceptée(s))', { n: e.candidacies.length, m: approvedCount })}</span></h2>
    ${locked ? `<div class="alert warn">${t(e.runoff_of_position_id ? 'Seuls les candidats à égalité participent à ce tour. La liste est figée.' : 'Le vote a commencé : la liste des candidats est figée.')}</div>` : ''}
    ${e.unprintable.length ? `<div class="alert warn">${t(locked
      ? 'Le procès-verbal ne sait pas imprimer certains caractères de : {list}. Ils y sont remplacés par « □ » : avant de le signer, écrivez ces noms à la main.'
      : 'Le procès-verbal ne sait pas imprimer certains caractères de : {list}. Avant l’ouverture du vote, écrivez ces noms en lettres latines ou en caractères chinois : celui d’un candidat se corrige dans sa fiche (« Administration »), un titre ou un poste en recréant le scrutin.',
      { list: e.unprintable.map((name) => `<strong>${esc(name)}</strong>`).join(', ') })}</div>` : ''}
    ${!locked && short.length ? `<div class="alert warn">${t('Moins de candidats acceptés que de sièges pour : {list}. Le vote reste possible (les votants peuvent voter blanc), mais certains sièges risquent de rester vacants.', { list: short.map((p) => `<strong>${esc(p.title)}</strong>`).join(', ') })}</div>` : ''}
    ${rows || `<div class="card muted center">${t('Aucune candidature pour le moment.')}</div>`}
    ${!locked ? `
      <form id="add-candidate-form" class="card">
        <h3 class="no-margin-top">${t('Inscrire directement un candidat')}</h3>
        <p class="muted small no-margin">${t('Le candidat doit être un membre validé. Sa candidature est acceptée d\'office.')}</p>
        <label>${t('Membre')} *</label>
        <select name="user_id" required>
          <option value="">${t('— Choisir un membre validé —')}</option>
          ${available.map((m) => `<option value="${m.id}">${esc(m.full_name)} — ${esc(m.university)}${org.document_candidat && !m.has_proof ? ` (${t('document manquant')})` : ''}</option>`).join('')}
        </select>
        ${multi ? `<label>${t('Poste')} *</label>
        <select name="position_id" required>
          <option value="">${t('— Choisir un poste —')}</option>
          ${e.positions.map((p) => `<option value="${p.id}">${esc(p.title)}</option>`).join('')}
        </select>` : ''}
        <label>${t('Programme')}</label>
        <textarea name="program" maxlength="3000" rows="4"></textarea>
        <button class="btn block">${t('Ajouter le candidat')}</button>
      </form>` : ''}`;
}

// ---------- Page ----------

export async function renderElection(root, id) {
  const me = session.user;
  const isAdmin = me.role === 'admin';
  const { election: e } = await api('GET', `/api/elections/${id}`);
  // Les coordonnées des membres ne sont pas nécessaires quand la liste est figée.
  const members = isAdmin && !e.candidates_locked
    ? (await api('GET', '/api/admin/users?status=approved')).users.filter((u) => u.role === 'member') : [];
  if (location.hash !== `#/election/${id}` || session.user?.id !== me.id) return;

  let body = '';

  switch (e.phase) {
    case 'candidacy':
    case 'upcoming':
      if (e.phase === 'upcoming') body += `<div class="alert warn">${t('Le vote ouvrira le <strong>{date}</strong>.', { date: formatDate(e.starts_at) })}</div>`;
      body += candidacyBlock(e);
      body += `<h2>${t('Candidats retenus')}</h2>` + candidatesByPosition(e, t('Aucun candidat retenu pour le moment.'));
      break;
    case 'open':
      if (e.has_voted) {
        body += voteSaved();
      } else if (!isAdmin && !e.vote_refusal) {
        body += ballotForm(e);
      } else if (!isAdmin) {
        body += `<div class="alert warn">${esc(e.vote_refusal)}</div>`;
      }
      if (e.has_voted || isAdmin || e.vote_refusal) body += `<h2>${t('Candidats')}</h2>` + candidatesByPosition(e, t('Aucun candidat.'));
      body += `<p class="muted small">${t('Participation : {n} / {total} inscrits (liste des votants arrêtée à l\'ouverture du vote).', { n: e.participants, total: e.eligible_voters })}</p>`;
      break;
    case 'closed':
      break;
  }

  if (e.results) body += resultsBlock(e);
  if (isAdmin) {
    body += adminCandidacies(e, members);
    body += `<h2>${t('Actions')}</h2><div class="actions">
      ${e.phase !== 'closed' ? `<button class="btn" id="reminder-btn">📣 ${e.phase === 'open' ? t('Relancer ceux qui n\'ont pas voté') : t('Annoncer le vote aux membres')}</button>` : ''}
      ${e.phase === 'open' && !e.close_request ? `<button class="btn ghost" id="close-btn">${t('Demander la clôture anticipée')}</button>` : ''}
      <button class="btn danger" id="delete-btn">${t('Supprimer le scrutin')}</button></div>
      ${e.close_request ? `<div class="alert warn mt-8">${t('Clôture anticipée demandée par {name} (motif : {reason}). Un autre administrateur doit la confirmer dans <a href="#/admin">Administration</a>.',
        { name: esc(e.close_request.requested_by_name), reason: esc(e.close_request.reason) })}</div>` : ''}
      <div id="reminder-result"></div>`;
  }

  root.innerHTML = `
    <p><a href="#/">${t('← Tous les scrutins')}</a></p>
    <span class="badge ${e.phase}">${electionPhase(e.phase)}</span>
    <h1 class="mt-8">${esc(e.title)}</h1>
    ${positionsSummary(e)}
    ${timeline(e)}
    ${e.description ? `<div class="card pre-line">${esc(e.description)}</div>` : ''}
    ${body}`;

  const refresh = () => renderElection(root, id);
  bindCandidacy(root, id, refresh);
  bindVoteForm(root, id, refresh, me.id);
  if (isAdmin) bindAdmin(root, id, refresh);
}

// ---------- Actions ----------

/** Exécute une action, affiche le message de succès ou l'erreur, puis rafraîchit la page. */
async function run(action, successMessage, refresh) {
  try {
    await action();
    if (successMessage) toast(successMessage);
    await refresh();
  } catch (err) {
    toast(err.message, true);
  }
}

function bindCandidacy(root, id, refresh) {
  const form = root.querySelector('#candidacy-form');
  if (form) form.onsubmit = (ev) => {
    ev.preventDefault();
    if (!confirm(t('Déposer votre candidature pour ce scrutin ?'))) return;
    run(() => api('POST', `/api/elections/${id}/candidacy`, {
      program: form.program.value, position_id: form.position_id ? Number(form.position_id.value) : undefined,
    }),
      t('Candidature déposée. Le bureau va l\'examiner.'), refresh);
  };

  const withdrawBtn = root.querySelector('#withdraw-btn');
  if (withdrawBtn) withdrawBtn.onclick = () => {
    if (!confirm(t('Retirer votre candidature ?'))) return;
    run(() => api('DELETE', `/api/elections/${id}/candidacy`), t('Candidature retirée.'), refresh);
  };
}

function bindVoteForm(root, id, refresh, accountId) {
  const form = root.querySelector('#vote-form');
  if (!form) return;
  const sections = [...form.querySelectorAll('.ballot-position')];
  function updateCount() {
    const n = sections.filter((fs) => fs.querySelector('input:checked')).length;
    form.querySelector('progress').value = n;
    form.querySelector('#ballot-count').textContent = t('Postes remplis : {n} / {total}', { n, total: sections.length });
  }
  updateCount();
  sections.forEach((fs) => {
    const seats = Number(fs.dataset.seats);
    const inputs = [...fs.querySelectorAll('input')];
    const sync = (changed) => {
      if (changed?.type === 'checkbox' && changed.checked) {
        // « Vote blanc » exclut les candidats, et inversement ; pas plus de choix que de sièges
        if (changed.value === 'blank') inputs.forEach((i) => { if (i !== changed) i.checked = false; });
        else fs.querySelector('input[value=blank]').checked = false;
        const chosen = inputs.filter((i) => i.checked && i.value !== 'blank');
        if (chosen.length > seats) {
          changed.checked = false;
          toast(t('{title} : {n} choix au maximum.', { title: fs.dataset.title, n: seats }), true);
        }
      }
      updateCount();
      inputs.forEach((i) => i.closest('.candidate').classList.toggle('selected', i.checked));
    };
    inputs.forEach((i) => i.addEventListener('change', () => sync(i)));
  });

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const choices = {};
    const summary = [];
    for (const fs of form.querySelectorAll('.ballot-position')) {
      const checked = [...fs.querySelectorAll('input:checked')];
      if (!checked.length) {
        toast(t('{title} : choisissez un candidat ou « Vote blanc ».', { title: fs.dataset.title }), true);
        fs.querySelector('input').focus({ preventScroll: true });
        fs.scrollIntoView({ block: 'center' });
        return;
      }
      const picked = checked.filter((i) => i.value !== 'blank');
      choices[fs.dataset.position] = picked.map((i) => Number(i.value));
      const names = picked.map((i) => i.closest('.candidate').querySelector('strong').textContent);
      summary.push(`• ${fs.dataset.title} : ${names.length ? names.join(', ') : t('vote blanc')}`);
    }
    if (!confirm(`${t('Confirmez-vous votre vote ?')}\n\n${summary.join('\n')}\n\n${t('Ce choix est définitif.')}`)) return;
    const vote = () => api('POST', `/api/elections/${id}/vote`, { choices }, accountId).then(() => t('Vote enregistré !'), (err) => {
      if (err.status === 412) {
        form.reset();
        form.replaceWith(Object.assign(document.createElement('div'), { className: 'alert err', textContent: err.message }));
        throw err;
      }
      if (err.status === 409) return err.message; // un bulletin est déjà arrivé : première réponse perdue, ou autre onglet
      throw err;
    });
    const message = await waiting(form, t('Envoi de votre bulletin… Gardez cette page ouverte.'), vote,
      t('Le site n’a pas répondu : votre vote est peut-être déjà enregistré. Vérifiez votre connexion à Internet, puis validez de nouveau : la page vous le dira, et un seul bulletin comptera, le premier arrivé.'));
    if (!message) return;
    toast(message);
    if (!form.isConnected) return; // page quittée pendant l'envoi
    form.outerHTML = voteSaved(); // tout de suite : si le réseau se coupe maintenant, la confirmation est déjà affichée
    refresh().catch(() => {});
  };
}

function bindAdmin(root, id, refresh) {
  root.querySelectorAll('[data-review]').forEach((btn) => (btn.onclick = () => {
    const status = btn.dataset.status;
    let note = '';
    if (status === 'rejected') {
      note = prompt(t('Motif du refus (sera visible par le candidat) :'), '');
      if (note === null) return; // annulé
    }
    run(() => api('POST', `/api/admin/candidates/${btn.dataset.review}/status`, { status, note }),
      status === 'approved' ? t('Candidature acceptée.') : t('Candidature refusée.'), refresh);
  }));

  const addForm = root.querySelector('#add-candidate-form');
  if (addForm) addForm.onsubmit = (ev) => {
    ev.preventDefault();
    run(() => api('POST', `/api/admin/elections/${id}/candidates`, {
      user_id: Number(addForm.user_id.value), program: addForm.program.value,
      position_id: addForm.position_id ? Number(addForm.position_id.value) : undefined,
    }), t('Candidat ajouté.'), refresh);
  };

  const reminderBtn = root.querySelector('#reminder-btn');
  if (reminderBtn) reminderBtn.onclick = async () => {
    if (!confirm(t('Envoyer le rappel par e-mail ? Vous obtiendrez aussi un message prêt à copier pour le groupe WeChat ou WhatsApp.'))) return;
    reminderBtn.disabled = true;
    const box = root.querySelector('#reminder-result');
    try {
      const r = await api('POST', `/api/admin/elections/${id}/reminder`, {});
      box.innerHTML = `
        <div class="alert ok delivery">
          ${r.mail_enabled ? `📧 ${t('<strong>{sent}</strong> e-mail(s) envoyé(s) sur {total}', { sent: r.sent, total: r.recipients })}${r.failed ? ` — ${t('{n} échec(s)', { n: r.failed })}` : ''}.`
            : t('L\'envoi d\'e-mails n\'est pas configuré : utilisez le message ci-dessous.')}
          <label class="mt-8">${t('Message à publier dans le groupe (WeChat, WhatsApp…)')}</label>
          <textarea class="delivery-text" rows="10" readonly>${esc(r.message)}</textarea>
          <div class="actions"><button type="button" class="btn small" data-copy>${t('Copier le message')}</button></div>
        </div>`;
      bindDeliveryPanel(box);
      box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (err) {
      box.innerHTML = `<div class="alert err">${esc(err.status ? err.message
        : t('Le site n’a pas répondu : l’envoi a peut-être commencé quand même. Regardez le journal avant de recommencer, pour que personne ne reçoive le rappel deux fois.'))}</div>`;
    } finally {
      reminderBtn.disabled = false;
    }
  };

  root.querySelectorAll('.runoff-form').forEach((f) => (f.onsubmit = async (ev) => {
    ev.preventDefault();
    if (!confirm(t('Créer le départage ? Les candidats à égalité y sont inscrits d\'office.'))) return;
    try {
      const { id: newId } = await api('POST', `/api/admin/elections/${id}/runoff`, {
        position_id: Number(f.dataset.position),
        starts_at: new Date(f.starts_at.value).toISOString(),
        ends_at: new Date(f.ends_at.value).toISOString(),
      });
      toast(t('Départage créé.'));
      location.hash = `#/election/${newId}`;
    } catch (err) {
      toast(err.message, true);
      if (err.status === 409 && err.data?.runoff_id) location.hash = `#/election/${err.data.runoff_id}`;
    }
  }));

  const closeBtn = root.querySelector('#close-btn');
  if (closeBtn) closeBtn.onclick = () => {
    const reason = prompt(t('Clôturer le vote avant la date prévue ? Un autre administrateur devra confirmer. Motif (il est inscrit au journal) :'));
    if (reason === null) return;
    run(() => api('POST', `/api/admin/elections/${id}/close`, { reason }), t('Demande enregistrée : un autre administrateur doit la confirmer.'), refresh);
  };

  const deleteBtn = root.querySelector('#delete-btn');
  if (deleteBtn) deleteBtn.onclick = async () => {
    if (!confirm(t('Supprimer définitivement ce scrutin, ses candidatures et ses bulletins ?'))) return;
    try {
      await api('DELETE', `/api/admin/elections/${id}`);
      toast(t('Scrutin supprimé.'));
      location.hash = '#/';
    } catch (err) {
      toast(err.message, true);
    }
  };
}
