// Suggestions pour le champ « Établissement » : fichier indiqué dans organisation.json
// (« etablissements_suggeres »), placé dans public/assets/data/. Format : [{ nom, autre_nom, ville }].
// Le membre peut chercher dans les deux langues, ou écrire librement un autre établissement.
import { org } from './state.js';

let cache = null;

/** Charge la liste une seule fois (liste vide si aucun fichier n'est configuré). */
export async function loadInstitutions() {
  if (!cache) {
    cache = org.etablissements_suggeres
      ? fetch(`/assets/data/${encodeURIComponent(org.etablissements_suggeres)}`).then((r) => (r.ok ? r.json() : [])).catch(() => [])
      : Promise.resolve([]);
  }
  return cache;
}

export const institutionLabel = (i) => (i.autre_nom ? `${i.nom} · ${i.autre_nom}` : i.nom);

/** Remplit la liste de suggestions <datalist id="universities"> de la page. */
export async function fillInstitutions(root) {
  const list = root.querySelector('#universities');
  if (!list) return;
  const items = await loadInstitutions();
  list.innerHTML = items.map((i) => `<option value="${institutionLabel(i).replace(/"/g, '&quot;')}">`).join('');
}

/** Ville correspondant à un établissement de la liste (ou null). */
export async function cityOf(label) {
  const match = (await loadInstitutions()).find((i) => institutionLabel(i) === label);
  return match?.ville || null;
}
