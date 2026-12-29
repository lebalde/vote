// Espace d'administration : création et suivi des comptes des membres, scrutins
import { api } from '../api.js';
import { addMembersSection, bindAddMembers, deliveryPanel, proofRequestPanel, bindDeliveryPanel, memberFields, bindUniversityCity, bindProfileDetail } from './admin.members.js';
import { bindPhoneFields } from '../components/phoneField.js';
import { org, instance } from '../state.js';
import { t, L } from '../i18n.js';
import { esc, formData, formatDate, toast, toLocalInput, userStatus, memberType } from '../utils.js';
import { place } from '../components/countryField.js';

const TABS = () => [['all', t('Tous')], ['approved', t('Validés')], ['pending', t('En attente')], ['rejected', t('Refusés')]];

/** Numéro du membre et lien vers son document, à vérifier avant de valider le compte. */
function proofCell(u) {
  const parts = [];
  if (u.student_id) parts.push(`${esc(L(org.matricule))} : <strong>${esc(u.student_id)}</strong>`);
  if (u.has_proof) parts.push(`<a href="/api/admin/users/${u.id}/proof" target="_blank" rel="noopener">📄 ${t('Voir le justificatif')}</a>
    <br><button class="btn small ghost mt-4" data-proof-delete="${u.id}" data-name="${esc(u.full_name)}">${t('Supprimer le document')}</button>`);
  if (u.proof_requested_at) {
    parts.push(`<span class="badge pending" title="${t('Motif : {reason}', { reason: esc(u.proof_request_reason) })}">${t('Justificatif demandé')}</span>
    <br><button class="btn small ghost mt-4" data-proof-cancel="${u.id}">${t('Annuler la demande')}</button>`);
  } else if (u.role === 'member' && u.status !== 'rejected' && !u.must_change_password) {
    parts.push(`<button class="btn small ghost mt-4" data-proof-request="${u.id}" data-name="${esc(u.full_name)}">${t('Demander un justificatif')}</button>`);
  }
  return parts.join('<br>') || '<span class="muted">—</span>';
}

/** Une même personne avec deux comptes validés pourrait voter deux fois : on le signale au bureau. */
function duplicateWarning(u) {
  if (!u.duplicates?.length) return '';
  return u.duplicates.map((d) => `<div class="duplicate">⚠ ${t('Doublon possible :')} <strong>${esc(d.full_name)}</strong>
    (${esc(d.email)}, ${userStatus(d.status).toLowerCase()}) — ${d.reasons.map(esc).join(', ')}</div>`).join('');
}

/** Inscription en ligne dont l'adresse n'est pas encore confirmée par son titulaire. */
const unconfirmed = (u) => u.self_registered && u.must_change_password;

/**
 * Validation finale : possible seulement si l'adresse est confirmée (inscription en ligne) et, si l'organisme l'exige
 * (organisation.json : « document_membre »), avec un document. Sinon, ce qui manque (le serveur refuse aussi).
 */
function approvalBlocker(u) {
  if (unconfirmed(u)) return t('Validation possible quand le membre aura confirmé son adresse.');
  if (org.document_membre && !u.has_proof) return t('Validation possible quand le membre aura envoyé son document.');
  return '';
}

function statusCell(u) {
  const notes = [];
  if (u.self_registered) notes.push(t('inscrit en ligne'));
  if (u.must_change_password) {
    notes.push(u.self_registered
      ? `<span title="${t('Le membre n\'a pas encore ouvert le lien reçu par e-mail')}">${t('adresse non confirmée')}</span>`
      : `<span title="${t('Le membre n\'a pas encore choisi son mot de passe')}">${t('non activé')}</span>`);
  }
  return `<span class="badge ${u.status}">${userStatus(u.status)}</span>${notes.map((n) => `<br><span class="muted small nowrap">${n}</span>`).join('')}`;
}

function actionsCell(u) {
  const blocker = u.status !== 'approved' && approvalBlocker(u);
  return `
        <button class="btn small ghost" data-edit="${u.id}">${t('Modifier')}</button>
        ${u.status !== 'approved' && !blocker ? `<button class="btn small" data-user="${u.id}" data-status="approved">${t('Valider')}</button>` : ''}
        ${u.status !== 'rejected' ? `<button class="btn small danger" data-user="${u.id}" data-name="${esc(u.full_name)}" data-status="rejected">${t('Refuser')}</button>` : ''}
        ${blocker ? `<span class="muted small blocker">${blocker}</span>` : ''}
        ${u.must_change_password ? `<br><button class="btn small ghost mt-4" data-temp="${u.id}" data-name="${esc(u.full_name)}" title="${t('E-mail non reçu ou lien expiré')}">${t('Renvoyer le lien d’activation')}</button>` : ''}
        ${unconfirmed(u) ? `<br><button class="btn small ghost mt-4" data-register-delete="${u.id}" data-name="${esc(u.full_name)}">${t('Supprimer l’inscription')}</button>` : ''}`;
}

function membersTable(members) {
  if (!members.length) return `<p class="muted center no-margin">${t('Aucun membre dans cette catégorie.')}</p>`;
  return `<table>
    <thead><tr><th>${t('Nom')}</th><th>${t('Justificatif')}</th><th>${t('Établissement / ville')}</th><th>${t('Contact')}</th><th>${t('Statut')}</th><th></th></tr></thead>
    <tbody>${members.map((u) => `<tr>
      <td><strong>${esc(u.full_name)}</strong>${u.role === 'member' ? `<br><span class="muted">${esc(memberType(u))}</span>` : ''}${duplicateWarning(u)}</td>
      <td>${proofCell(u)}</td>
      <td>${esc(u.university)}<br><span class="muted">${esc(place(u.city, u.country))}</span></td>
      <td>${esc(u.email)}${[u.phone, u.phone2].filter(Boolean).map((p) => `<br><span class="muted nowrap">${esc(p)}</span>`).join('')}${u.wechat ? `<br><span class="muted nowrap">WeChat : ${esc(u.wechat)}</span>` : ''}</td>
      <td>${statusCell(u)}</td>
      <td class="nowrap">${actionsCell(u)}</td></tr>`).join('')}
    </tbody></table>`;
}


const positionRow = (title = '', seats = 1) => `
  <div class="position-row">
    <input name="position_title" maxlength="100" placeholder="${t('Intitulé du poste, ex. Président')}" value="${esc(title)}" required>
    <input name="position_seats" type="number" min="1" max="50" value="${seats}" title="${t('Nombre de sièges à pourvoir')}" required>
    <button type="button" class="btn small ghost" data-remove-position title="${t('Retirer ce poste')}">✕</button>
  </div>`;

function electionForm() {
  const now = new Date();
  const day = 86400000;
  return `
    <form id="election-form" class="card">
      <label>${t('Titre')} *</label>
      <input name="title" required maxlength="150" placeholder="${t('ex. Élection du Président {sigle} 2027', { sigle: esc(L(org.sigle)) })}">
      <label>${t('Description')}</label>
      <textarea name="description" maxlength="2000" placeholder="${t('Durée du mandat, conditions d\'éligibilité, modalités…')}"></textarea>

      <label>${t('Postes à pourvoir')} *</label>
      <p class="muted small no-margin">${t('Un ou plusieurs postes par scrutin, chacun avec son nombre de sièges. Les postes peuvent aussi être élus à des dates différentes : créez alors un scrutin par date.')}</p>
      <div class="position-head muted small"><span>${t('Intitulé')}</span><span>${t('Sièges')}</span><span></span></div>
      <div id="positions">${positionRow(L(org.postes_proposes[0]) || t('Président'))}</div>
      <div class="actions">
        <button type="button" class="btn small ghost" id="add-position">${t('+ Ajouter un poste')}</button>
        ${org.postes_proposes.length ? `<button type="button" class="btn small ghost" id="preset-bureau">${t('{instance} complet ({n} postes)', { instance: esc(instance()[0].toUpperCase() + instance().slice(1)), n: org.postes_proposes.length })}</button>` : ''}
      </div>

      <label class="checkbox"><input type="checkbox" name="with_candidacy" checked> ${t('Ouvrir un appel à candidatures aux membres')}</label>
      <div id="candidacy-field">
        <label>${t('Fin de l\'appel à candidatures')} *</label>
        <input name="candidacy_ends_at" type="datetime-local" value="${toLocalInput(new Date(now.getTime() + 7 * day))}">
      </div>
      <div class="row">
        <div><label>${t('Ouverture du vote')} *</label><input name="starts_at" type="datetime-local" required value="${toLocalInput(new Date(now.getTime() + 10 * day))}"></div>
        <div><label>${t('Clôture du vote')} *</label><input name="ends_at" type="datetime-local" required value="${toLocalInput(new Date(now.getTime() + 12 * day))}"></div>
      </div>
      <p class="muted small">${t('Les candidats s\'ajoutent ensuite depuis la page du scrutin : candidatures des membres (chacun choisit son poste) à accepter ou refuser, ou inscription directe par le bureau. Seuls les membres validés <strong>avant l\'ouverture du vote</strong> pourront voter.')}</p>
      <button class="btn block">${t('Créer le scrutin')}</button>
    </form>`;
}

/** Double validation : demandes en attente d'un autre administrateur. Rien ne s'affiche s'il n'y en a pas. */
async function renderApprovals(root) {
  const box = root.querySelector('#approvals');
  const { approvals, alerts } = await api('GET', '/api/admin/approvals');
  box.innerHTML = alerts.map((a) => `<div class="alert err" role="alert">⚠ ${esc(a)}</div>`).join('') + (approvals.length ? `
    <h2>${t('À confirmer par un autre administrateur')} <span class="muted small">(${approvals.length})</span></h2>
    ${approvals.map((a) => `
      <div class="alert warn">
        <strong>${a.kind === 'election.close' ? t('Clôturer maintenant le vote « {title} »', { title: esc(a.election_title) })
          : t('Changer l’e-mail de {name}', { name: esc(a.member_name) })}</strong>
        ${a.kind === 'member.email' ? `<br>${esc(a.email_before)} → <strong>${esc(a.email_after)}</strong>` : ''}
        <br>${t('Motif : {reason}', { reason: esc(a.reason) })}
        <br><span class="muted small">${t('Demandé par {name} le {date}. Sans réponse, la demande expire le {end}.',
          { name: esc(a.requested_by_name), date: formatDate(a.created_at), end: formatDate(a.expires_at) })}</span>
        <div class="actions mt-8">${a.mine
          ? `<span class="muted small">${t('Vous ne pouvez pas confirmer votre propre demande.')}</span>`
          : `<button class="btn small" data-approve="${a.id}" data-kind="${a.kind}">${t('Confirmer')}</button>`}
          <button class="btn small ghost" data-dismiss="${a.id}">${a.mine ? t('Annuler la demande') : t('Refuser la demande')}</button></div>
      </div>`).join('')}` : '');
  const act = async (method, url, message) => {
    try {
      await api(method, url);
      toast(message);
    } catch (err) {
      toast(err.message, true);
    }
    renderAdmin(root);
  };
  box.querySelectorAll('[data-approve]').forEach((b) => (b.onclick = () => {
    const question = b.dataset.kind === 'election.close' ? t('Clôturer le vote maintenant ? Les résultats deviendront visibles par les membres dont le compte est validé.')
      : t('Avez-vous vérifié auprès du membre que la nouvelle adresse est bien la sienne ?');
    if (confirm(question)) act('POST', `/api/admin/approvals/${b.dataset.approve}/confirm`, t('Demande confirmée.'));
  }));
  box.querySelectorAll('[data-dismiss]').forEach((b) => (b.onclick = () =>
    act('DELETE', `/api/admin/approvals/${b.dataset.dismiss}`, t('Demande retirée.'))));
}

/** Liste des membres (onglets), rechargée seule après un import ou un ajout. */
async function renderMembers(root, tab) {
  const { users, mail_enabled: mailEnabled, antivirus } = await api('GET', `/api/admin/users${tab === 'all' ? '' : `?status=${tab}`}`);
  const members = users.filter((u) => u.role === 'member');
  const box = root.querySelector('#members');
  box.innerHTML = `
    <h2>${t('Membres')} <span class="muted small">(${members.length})</span></h2>
    <div class="tabs">${TABS().map(([key, label]) =>
      `<button class="btn small ${key === tab ? '' : 'ghost'}" data-tab="${key}">${label}</button>`).join('')}</div>
    ${!antivirus && members.some((u) => u.has_proof) ? `<div class="alert warn">${t('Documents non analysés par un antivirus : lisez-les dans le navigateur, sans les télécharger.')}</div>` : ''}
    <div id="temp-result"></div>
    <div id="member-edit"></div>
    <div class="card scroll-x">${membersTable(members)}</div>`;
  box.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => renderMembers(root, b.dataset.tab)));
  box.querySelectorAll('[data-user]').forEach((b) => (b.onclick = async () => {
    if (b.dataset.status === 'rejected'
      && !confirm(t('Refuser le compte de {name} ? Ce membre ne pourra plus voter ni consulter les scrutins.', { name: b.dataset.name }))) return;
    try {
      await api('POST', `/api/admin/users/${b.dataset.user}/status`, { status: b.dataset.status });
      toast(t('Statut mis à jour.'));
      renderMembers(root, tab);
    } catch (err) {
      toast(err.message, true);
    }
  }));
  box.querySelectorAll('[data-register-delete]').forEach((b) => (b.onclick = async () => {
    if (!confirm(t('Supprimer l’inscription de {name} et son document ? Cette adresse n’a jamais été confirmée. La personne pourra s’inscrire de nouveau.', { name: b.dataset.name }))) return;
    try {
      await api('DELETE', `/api/admin/users/${b.dataset.registerDelete}/registration`);
      toast(t('Inscription supprimée.'));
      renderMembers(root, tab);
    } catch (err) {
      toast(err.message, true);
    }
  }));
  box.querySelectorAll('[data-proof-request]').forEach((b) => (b.onclick = async () => {
    const reason = prompt(t('Demander un justificatif à {name}. Motif (le membre le verra, et il est inscrit au journal) :', { name: b.dataset.name }), t('Vérification de votre inscription'));
    if (reason === null) return;
    try {
      const r = await api('POST', `/api/admin/users/${b.dataset.proofRequest}/proof-request`, { reason });
      await renderMembers(root, tab);
      if (r.email_sent) return toast(t('Demande envoyée par e-mail.'));
      const panel = box.querySelector('#temp-result');
      panel.innerHTML = proofRequestPanel(r);
      bindDeliveryPanel(panel);
      panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (err) {
      toast(err.message, true);
    }
  }));
  box.querySelectorAll('[data-proof-cancel]').forEach((b) => (b.onclick = async () => {
    try {
      await api('DELETE', `/api/admin/users/${b.dataset.proofCancel}/proof-request`);
      toast(t('Demande annulée.'));
      renderMembers(root, tab);
    } catch (err) {
      toast(err.message, true);
    }
  }));
  box.querySelectorAll('[data-proof-delete]').forEach((b) => (b.onclick = async () => {
    if (!confirm(t('Supprimer définitivement le document de {name} ? Faites-le seulement quand l’élection ne peut plus être contestée.', { name: b.dataset.name }))) return;
    try {
      await api('DELETE', `/api/admin/users/${b.dataset.proofDelete}/proof`);
      toast(t('Document supprimé.'));
      renderMembers(root, tab);
    } catch (err) {
      toast(err.message, true);
    }
  }));
  box.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => {
    const u = members.find((m) => m.id === Number(b.dataset.edit));
    const panel = box.querySelector('#member-edit');
    panel.innerHTML = `
      <form class="card grid-2" id="edit-form">
        <h3 class="full no-margin-top">${t('Modifier la fiche de {name}', { name: esc(u.full_name) })}</h3>
        ${memberFields(u)}
        <p class="full muted small no-margin">${t('La modification est inscrite au journal du {instance}. Si l\'e-mail d\'un compte activé change, un autre administrateur doit confirmer ; l\'ancienne adresse est ensuite prévenue.', { instance: esc(instance()) })}</p>
        <div class="full actions"><button class="btn">${t('Enregistrer')}</button>
          <button type="button" class="btn ghost" id="edit-cancel">${t('Annuler')}</button></div>
      </form>`;
    const form = panel.querySelector('#edit-form');
    bindPhoneFields(form);
    bindUniversityCity(form);
    bindProfileDetail(form);
    panel.querySelector('#edit-cancel').onclick = () => { panel.innerHTML = ''; };
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      try {
        const save = (extra) => api('POST', `/api/admin/users/${u.id}`, { ...formData(form), ...extra });
        const { changed, approval_needed: waiting } = await save().catch((err) => {
          // Changement d'e-mail soumis à un autre administrateur : le serveur demande un motif
          const reason = err.data?.reason_required && prompt(t('Changement d’e-mail : un autre administrateur devra le confirmer. Motif (il est inscrit au journal) :'));
          if (reason) return save({ email_reason: reason });
          throw err;
        });
        toast(waiting ? t('Changement d’e-mail en attente : un autre administrateur doit le confirmer.')
          : changed.length ? t('Fiche mise à jour.') : t('Aucune modification.'));
        renderMembers(root, tab);
        renderApprovals(root);
      } catch (err) {
        toast(err.message, true);
      }
    };
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    form.full_name.focus();
  }));
  box.querySelectorAll('[data-temp]').forEach((b) => (b.onclick = async () => {
    const how = mailEnabled ? t('Il sera envoyé par e-mail.') : t('Il sera affiché ici, à transmettre au membre.');
    if (!confirm(`${t('Envoyer un nouveau lien d’activation à {name} ?', { name: b.dataset.name })}\n${t('L’ancien lien ne fonctionnera plus.')} ${how}`)) return;
    try {
      const result = await api('POST', `/api/admin/users/${b.dataset.temp}/activation-link`, {});
      const panel = box.querySelector('#temp-result');
      panel.innerHTML = deliveryPanel(result, true);
      bindDeliveryPanel(panel);
      panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (err) {
      toast(err.message, true);
    }
  }));
}

export async function renderAdmin(root, tab = 'all') {
  root.innerHTML = `
    <h1>${t('Administration')}</h1>
    <p class="sub">${t('Comptes des membres et scrutins.')}</p>
    <div id="approvals"></div>
    ${addMembersSection()}
    <div id="members"></div>
    <h2>${t('Nouveau scrutin')}</h2>
    ${electionForm()}
    <h2>${t('Journal du {instance}', { instance: esc(instance()) })}</h2>
    <p class="muted small">${t('Toutes les décisions de l\'administration, dans l\'ordre (comptes, candidatures, scrutins). Les votes n\'y figurent jamais. Ce journal ne peut être ni modifié ni effacé depuis l\'application.')}</p>
    <div class="card scroll-x" id="audit"></div>`;

  await Promise.all([renderApprovals(root), renderMembers(root, tab)]);
  bindAddMembers(root, () => renderMembers(root, 'all'));

  bindElectionForm(root);
  loadAudit(root.querySelector('#audit'));
}

/** Journal des actions, 50 par 50. */
async function loadAudit(box, before = null) {
  try {
    const { entries, has_more: more } = await api('GET', `/api/admin/audit?limit=50${before ? `&before=${before}` : ''}`);
    if (!before) box.innerHTML = `<table class="audit"><thead><tr><th>${t('Date')}</th><th>${t('Par')}</th><th>${t('Action')}</th></tr></thead><tbody></tbody></table>`;
    box.querySelector('#audit-more')?.remove();
    box.querySelector('tbody').insertAdjacentHTML('beforeend', entries.map((e) => `<tr>
      <td class="nowrap">${formatDate(e.created_at)}</td><td class="nowrap">${esc(e.actor_name)}</td><td>${esc(e.details)}</td></tr>`).join('')
      || (before ? '' : `<tr><td colspan="3" class="muted">${t('Aucune action pour le moment.')}</td></tr>`));
    if (more) {
      box.insertAdjacentHTML('beforeend', `<button class="btn small ghost mt-8" id="audit-more">${t('Afficher les actions plus anciennes')}</button>`);
      box.querySelector('#audit-more').onclick = () => loadAudit(box, entries[entries.length - 1].id);
    }
  } catch (err) {
    box.innerHTML = `<p class="muted">${esc(err.message)}</p>`;
  }
}

function bindElectionForm(root) {
  const form = root.querySelector('#election-form');
  const candidacyField = root.querySelector('#candidacy-field');
  const toggle = () => { candidacyField.hidden = !form.with_candidacy.checked; };
  form.with_candidacy.onchange = toggle;
  toggle();

  const list = root.querySelector('#positions');
  const add = (title, seats) => list.insertAdjacentHTML('beforeend', positionRow(title, seats));
  root.querySelector('#add-position').onclick = () => { add(); list.lastElementChild.querySelector('input').focus(); };
  const preset = root.querySelector('#preset-bureau');
  if (preset) preset.onclick = () => {
    list.innerHTML = '';
    org.postes_proposes.forEach((p) => add(L(p), 1));
  };
  list.onclick = (ev) => {
    const btn = ev.target.closest('[data-remove-position]');
    if (!btn) return;
    if (list.children.length === 1) return toast(t('Il faut au moins un poste.'), true);
    btn.closest('.position-row').remove();
  };

  form.onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(form);
    const iso = (v) => new Date(v).toISOString();
    try {
      const { id } = await api('POST', '/api/admin/elections', {
        title: d.title,
        description: d.description,
        candidacy_ends_at: d.with_candidacy && d.candidacy_ends_at ? iso(d.candidacy_ends_at) : null,
        starts_at: iso(d.starts_at),
        ends_at: iso(d.ends_at),
        positions: [...list.querySelectorAll('.position-row')].map((row) => ({
          title: row.querySelector('[name=position_title]').value.trim(),
          seats: Number(row.querySelector('[name=position_seats]').value),
        })),
      });
      toast(t('Scrutin créé.'));
      location.hash = `#/election/${id}`;
    } catch (err) {
      toast(err.message, true);
    }
  };
}
