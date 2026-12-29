// État partagé de l'application : l'utilisateur connecté, et l'identité de l'organisme (organisation.json)
import { t, L } from './i18n.js';

export const session = { user: null };
export const org = {
  sigle: '', nom: '', instance: 'bureau', profils: {}, profils_a_preciser: [], pays_telephone: [], postes_proposes: [], logo: '', contact: { email: '', wechat: '' }, anciennete_candidat: { mois: 0, depuis: '' }, document_candidat: false,
  document_membre: false, inscription_en_ligne: false, documents_acceptes: '', matricule: '', suppression_documents_jours: 0,
  etablissement: 'Établissement', aide_nom: '', ville_par_defaut: '', pays_demande: false, pays_par_defaut: '', langues: ['fr', 'en'], langue_par_defaut: 'fr',
};

/** Plafonds et durées fixés par le serveur (src/config/index.js), reçus au chargement : aucune copie dans les pages. */
/** Pays proposés quand l'organisme demande le pays de résidence : [{ code, name: { fr, en… } }], envoyés par le serveur. */
export const countries = [];

export const limits = { maxFileMb: 0, maxExcelMb: 0, activationDays: 0, resetMinutes: 0 };

/** Nom de l'instance dirigeante dans la langue courante : « bureau », « executive board »… */
export const instance = () => L(org.instance);

/** « le bureau (AESGB) » / « the executive board (AESGB) » */
export const governingBody = () => t('le {instance} ({sigle})', { instance: instance(), sigle: L(org.sigle) });
