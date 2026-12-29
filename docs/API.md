# Référence de l'API

Toutes les routes sont préfixées par `/api`. Les requêtes qui modifient des données envoient
du JSON (`Content-Type: application/json`), sauf les envois de fichiers (`multipart/form-data`).
La session est portée par un cookie `httpOnly`.

**Langue** : les messages (erreurs, e-mails, PDF, Excel) suivent, dans cet ordre, le paramètre `?lang=fr|en`,
l'en-tête `X-Lang` (envoyé par l'interface), la langue enregistrée du membre, puis l'en-tête `Accept-Language`.
Une requête qui modifie des données avec un en-tête `Origin` d'un autre site est refusée (`403`).

## Authentification — `/api/auth`

| Méthode | Route        | Accès     | Format    | Description                                              |
|---------|--------------|-----------|-----------|----------------------------------------------------------|
| POST    | `/proof`     | membre | multipart | Non validé : compléter / remplacer son justificatif (`student_id` et/ou `proof` ; `proof` exigé si `document_membre` vaut `true` et qu'aucun document n'a encore été reçu). Validé : envoyer le document officiel des candidats (`proof`). PDF, JPG ou PNG, 5 Mo au plus, lu en entier avant d'être gardé ; une image est réécrite. `400` si le fichier est abîmé, trop lourd, protégé par un mot de passe, ou contient un script ou un fichier joint ; `409` si une candidature est à l'examen ou acceptée ; `422` si l'antivirus le bloque ; `429` si un envoi de ce membre est déjà en cours, ou après 20 envois en 15 minutes ; `503` si l'antivirus réglé ne répond pas |
| POST    | `/register`  | public    | JSON      | Inscription en ligne, seulement si `inscription_en_ligne` vaut `true` (sinon `404`). Mêmes champs que `/admin/members`, plus `consent` (`on`) et `lang` facultatif ; **aucun fichier** (le document s'envoie après la confirmation de l'adresse, avec `/proof`) → toujours `{ ok: true, email }` (`email` : vrai si la messagerie et `APP_URL` sont configurées), **même réponse que l'adresse ait déjà un compte ou non**. Nouvelle adresse : compte `pending`, sans mot de passe ni document ; e-mail de confirmation (lien d'activation) envoyé après la réponse, sans aucun texte saisi par le visiteur. Adresse déjà inscrite : rien ne change, son titulaire est prévenu par e-mail, sans lien (rien pour un compte refusé). `400` : fiche invalide, consentement absent ; `415` : envoi qui n'est pas du JSON ; `429` : plus de 60 inscriptions par adresse IP, ou de 3 par adresse e-mail, en 15 minutes (seules comptent les fiches valables) ; `503` : 500 inscriptions non confirmées (le visiteur réessaie plus tard) |
| POST    | `/login`     | public    | JSON      | Connexion `{ email, password }`                          |
| POST    | `/logout`    | public    | JSON      | Déconnexion (la session est révoquée côté serveur)       |
| GET     | `/me`        | public    | —         | Utilisateur connecté (ou `null`)                         |
| POST    | `/password`  | connecté  | JSON      | Changement de mot de passe `{ current, next }`           |
| POST    | `/language`  | connecté  | JSON      | Langue préférée `{ lang: "fr" \| "en" }` |
| POST    | `/contact`        | connecté (membre) | JSON | Modifier ses coordonnées `{ phone_code?, phone, phone2_code?, phone2?, wechat? }` |
| POST    | `/forgot`    | public    | JSON      | Mot de passe oublié `{ email }` → toujours `{ ok: true }` (même réponse que l'adresse ait un compte ou non). L'e-mail part après la réponse : lien de réinitialisation (30 min) ou lien d'activation si le compte n'est pas activé ; rien si l'adresse n'a pas de compte. `503` si l'envoi d'e-mails ou `APP_URL` (en production) n'est pas configuré. 5 demandes au plus par adresse |
| POST    | `/link`      | public    | JSON      | Lien encore valable ? `{ token }` → `{ purpose: "activation" \| "reset", email }` ; `400` si utilisé, expiré ou inconnu |
| POST    | `/link/use`  | public    | JSON      | Choisir son mot de passe avec le lien `{ token, password }` → `{ user, purpose }` : seul ce mot de passe est désormais valable, les sessions ouvertes sont révoquées, le lien et les autres liens du membre sont supprimés, et une session est ouverte. Après une réinitialisation, un avis est envoyé par e-mail |

## Organisme — `/api/organisation`

`GET /api/organisation` (public) → `{ organisation, limits, countries }` : contenu de `organisation.json` (sigle, nom, logo, contact, instance, anciennete_candidat, document_candidat, document_membre, inscription_en_ligne, documents_acceptes, matricule, aide_nom, suppression_documents_jours, langues, langue_par_defaut, couleurs, ville_par_defaut, pays_demande, pays_par_defaut, fuseau_horaire, profils, profils_a_preciser, etablissement, pays_telephone, postes_proposes). Les textes sont soit une chaîne, soit un objet par langue `{ "fr": …, "en": … }`. `limits` : `{ maxFileMb, maxExcelMb, activationDays, resetMinutes }`, réglés dans `src/config/index.js` ; l'interface les affiche sans les recopier. `countries` : si `pays_demande` vaut `true`, les 249 pays et territoires de la norme ISO 3166-1 `[{ code, name: { fr, en } }]` (noms tirés des données de langue de Node) ; sinon `[]`.

## Scrutins — `/api/elections`

Réservés aux comptes **validés** par le bureau (membres et administrateurs) : un compte en attente ou refusé reçoit `403` sur toutes ces routes,
même si son adresse est confirmée.

| Méthode | Route             | Accès         | Description                                                 |
|---------|-------------------|---------------|-------------------------------------------------------------|
| GET     | `/`               | compte validé | Liste des scrutins (`phase`, `has_voted`)                   |
| GET     | `/:id`            | compte validé | Détail : `positions` [{ id, title, seats }], candidats acceptés (avec `position_id`), ma candidature, `eligible_voters` (inscrits ; liste arrêtée à l'ouverture : `voters_frozen`), `vote_refusal` (raison si le membre ne peut pas voter), `candidacy_refusal` (raison si son ancienneté ne lui permet pas d'être candidat), toutes les candidatures (admin), `unprintable` (admin : titre, postes et candidats que le procès-verbal ne sait pas écrire en entier), `results` (après clôture uniquement) |
| POST    | `/:id/candidacy`  | membre validé | Déposer sa candidature `{ program, position_id }` (pendant l'appel ; `position_id` facultatif s'il n'y a qu'un poste). Une candidature par scrutin. `400` si l'ancienneté exigée n'est pas atteinte à l'ouverture du vote, ou si le document officiel manque |
| DELETE  | `/:id/candidacy`  | membre validé | Retirer sa candidature (pendant l'appel)                    |
| GET     | `/:id/proces-verbal.pdf` | compte validé | Procès-verbal PDF (après la clôture uniquement, sinon `400`) |
| POST    | `/:id/vote`       | membre validé avant l'ouverture | Voter `{ choices: { [position_id]: [candidate_id, …] } }` : jusqu'à `seats` candidats par poste ; chaque poste doit être présent. Seule une liste vide `[]` signifie un vote blanc. Un poste absent, inconnu ou nul donne `400` sans enregistrer le bulletin |

Phases (`phase`) : `candidacy` → `upcoming` → `open` → `closed`, calculées d'après les dates.

Pour le vote, l’interface envoie l’en-tête `X-Expected-Account` avec l’identifiant du compte qui a ouvert le bulletin. Conservez cette valeur en cas de nouvel essai. Si la session correspond à un autre compte, le serveur renvoie `412` sans enregistrer ce bulletin. Fermez le formulaire et rechargez le scrutin. Cet en-tête reste facultatif pour les anciens clients. Seule la session authentifiée donne les droits.

`results` : `{ registered, voters, abstentions, positions: [{ id, title, seats, blank, null, expressed, seats_filled, tie, runoff_id, candidates: [{ id, name, votes, percent, elected, tied }] }] }` — `percent` est calculé sur les suffrages exprimés.

Le champ `candidate.id` est le numéro public de la candidature pour ce tour. Il distingue les homonymes et change lors d’un départage.
Les scrutins créés depuis la migration 022 ont `fingerprint_version = 2`. Leur empreinte inclut ce numéro en plus du nom, des voix et de la décision. La version 1 garde le calcul initial, sans numéro.

Le champ `runoff_of_position_id` désigne le poste du tour précédent ou vaut `null` en l’absence de lien.
Pour un départage lié, `candidates_locked` vaut `true` dès la création. L’ajout et le changement de statut
par le bureau renvoient `409`. Dans les résultats du tour précédent, `runoff_id` désigne le scrutin
de départage ou vaut `null`. Ce lien ne modifie pas l’empreinte des résultats.

## Administration — `/api/admin`

| Méthode | Route                        | Description                                                  |
|---------|------------------------------|--------------------------------------------------------------|
| GET     | `/members/template`          | Modèle Excel vierge à faire remplir par les membres (`.xlsx`) |
| POST    | `/members/import`            | Import du fichier rempli (multipart, champ `file`). `201` → `{ created: [{ line, full_name, email, email_sent }], skipped, mail_enabled, emails_sent, links_file }` : chaque membre reçoit son lien d'activation par e-mail ; `links_file` (base64, fourni une seule fois) ne contient que les membres dont l'e-mail n'a pas pu partir, avec leur lien, un message à copier et un lien WhatsApp ; `null` si tous les e-mails sont partis. `422` → `{ error, errors: [{ line, message }] }` : rien n'est créé. `400` : fichier illisible, de plus de 15 Mo, de plus de 30 Mo une fois décompressé, ou de plus de 5 000 lignes. `409` : une adresse du fichier vient d'être inscrite par ailleurs |
| POST    | `/members`                   | Créer un membre `{ full_name, email, member_type, member_type_detail?, university, city?, country?, phone_code?, phone, phone2_code?, phone2?, wechat?, student_id?, member_since? }` (`member_type_detail` : obligatoire pour un profil de `profils_a_preciser` ; `member_since` : AAAA-MM-JJ ; `country` : seulement si `pays_demande`, code à deux lettres ou nom du pays dans une langue de l'interface, `pays_par_defaut` si vide, sinon ignoré et enregistré vide) → `{ user, email_sent, email_error }` ; le compte n'a aucun mot de passe, le lien d'activation part par e-mail. **Seulement si l'e-mail n'a pas pu partir** : `activation_link`, `message`, `whatsapp_url`, pour le transmettre autrement |
| GET     | `/users?status=pending`      | Liste des membres (`pending`, `approved`, `rejected`), avec `duplicates` (doublons possibles), `must_change_password` (compte pas encore activé, ou adresse pas encore confirmée) et `self_registered` (inscrit en ligne) ; `mail_enabled` indique si l'envoi d'e-mails est configuré, `antivirus` si un antivirus est réglé |
| GET     | `/users/:id/proof`           | Afficher le justificatif d'un membre, analysé de nouveau par l'antivirus s'il est réglé (`422` : bloqué ; `503` : l'antivirus ne répond pas). Consultation ou blocage : une ligne au journal |
| DELETE  | `/users/:id/proof`           | Supprimer ce document après la clôture (`409` si le membre est candidat à un scrutin en cours). Sans action du bureau, il est supprimé après le délai de `organisation.json` |
| POST    | `/users/:id/proof-request`   | Demander un justificatif `{ reason }` (motif obligatoire, vu par le membre) → `{ user, email_sent, email_error }` ; e-mail non parti : `message` et `whatsapp_url` en plus. Le droit de vote n'est pas modifié |
| DELETE  | `/users/:id/proof-request`   | Annuler la demande |
| POST    | `/users/:id`                 | Corriger la fiche d'un membre (mêmes champs que `/members`) → `{ user, changed }` ; `409` si l'e-mail est déjà pris ; journalisé. Si l'e-mail change : l'ancienne adresse est prévenue et les liens en cours sont annulés. Compte activé, ou votant pendant un vote : `email_reason` obligatoire (sinon `400` avec `reason_required`), les autres champs changent aussitôt et l'e-mail attend une confirmation (`approval_needed: true`) |
| POST    | `/users/:id/status`          | Valider / refuser un membre `{ status }`. `409` : refus d'un votant pendant un vote ouvert ; validation d'un inscrit en ligne qui n'a pas confirmé son adresse ; validation sans document si `document_membre` vaut `true`. Le membre est prévenu par e-mail de la validation ou du refus, si son compte est activé |
| DELETE  | `/users/:id/registration`    | Supprimer une inscription en ligne jamais confirmée, document compris (`409` pour tout autre compte) ; journalisé |
| POST    | `/users/:id/activation-link` | Nouveau lien d'activation (compte **pas encore activé** uniquement, sinon `400` : le bureau n'agit jamais sur le mot de passe d'un compte activé). L'ancien lien est annulé. Même réponse que `/members` |
| GET     | `/audit?limit=100&before=ID` | Journal des actions du bureau, plus récentes d'abord → `{ entries: [{ id, created_at, actor_name, action, details }], has_more }` (lecture seule ; aucun vote n'y figure). `actor_name` vaut « Système » pour les opérations automatiques : `system.sealed` (base réécrite après la clôture), `system.backup` (sauvegarde finale), `system.proof_delete` (document supprimé), `system.register_delete` (inscription jamais confirmée supprimée avec son document), `system.alert` (échec d'une de ces opérations). Une inscription en ligne reçue est aussi notée par « Système » (`member.register`) |
| POST    | `/elections`                 | Créer un scrutin `{ title, description, candidacy_ends_at?, starts_at, ends_at, positions: [{ title, seats }] }` (1 à 20 postes, 1 à 50 sièges ; sans `positions` : un poste unique au nom du scrutin) |
| POST    | `/elections/:id/candidates`  | Inscrire directement un membre validé `{ user_id, position_id, program }` |
| POST    | `/candidates/:id/status`     | Accepter / refuser une candidature `{ status, note? }`       |
| POST    | `/elections/:id/close`       | Demander la clôture anticipée `{ reason }` → `202` ; appliquée après confirmation (`409` si une demande est en attente ou s'il n'y a qu'un administrateur actif) |
| GET     | `/approvals`                 | Demandes en attente d'une double validation, et alertes à montrer au bureau → `{ alerts: ["texte", …], approvals: [{ id, kind, reason, requested_by_name, mine, expires_at… }] }` (`kind` : `election.close` ou `member.email` ; `alerts` est vide quand tout va bien) |
| POST    | `/approvals/:id/confirm`     | Confirmer et appliquer, par un **autre** administrateur (`403` pour l'auteur) |
| DELETE  | `/approvals/:id`             | Refuser, ou annuler sa propre demande |
| POST    | `/elections/:id/reminder`    | Rappel par e-mail : annonce à tous les membres validés avant le vote, relance des non-votants pendant le vote → `{ recipients, sent, failed, mail_enabled, message }` (`message` : texte prêt à copier pour un groupe). Deux lignes au journal : avant l'envoi, puis avec le nombre d'e-mails partis. `409` si un rappel du même scrutin est en train de partir |
| POST    | `/elections/:id/runoff`      | Second tour `{ position_id, starts_at, ends_at }` : poste à égalité d'un scrutin clos ; candidats à égalité inscrits d'office → `201 { id }`. Si un départage existe déjà pour ce poste, `409 { error, runoff_id }` |
| DELETE  | `/elections/:id`             | Supprimer un scrutin (refusé pendant le vote ou s'il a reçu des votes : `400`) |

Un compte connecté avec un **mot de passe provisoire** (administrateur créé par `npm run admin`, ou compte créé par une version antérieure) reçoit `403` partout, sauf sur `/auth/me`, `/auth/password`, `/auth/language`, `/auth/logout`, `/auth/link*` et `/organisation`, tant qu'il ne l'a pas remplacé.

Un **compte pas encore activé** (créé par le bureau ou inscrit en ligne) n'a aucun mot de passe : il ne peut pas se connecter avant d'avoir utilisé son lien.

## Codes d'erreur

Les erreurs renvoient `{ "error": "message" }` (dans la langue de la requête) avec le code HTTP approprié :
`400` données invalides · `401` non connecté · `403` accès refusé · `404` introuvable ·
`409` conflit (déjà voté, déjà candidat, e-mail déjà utilisé) · `415` JSON requis · `422` lignes du fichier Excel à corriger, ou document
bloqué par l'antivirus · `429` trop de tentatives · `503` service du serveur absent ou muet (messagerie, antivirus, contrôle des fichiers).
Une décision du bureau qui ne peut pas être inscrite au journal est annulée en entier et répond `500`.
