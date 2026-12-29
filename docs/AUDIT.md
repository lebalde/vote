# Dossier pour un audit de sécurité indépendant

Ce document s'adresse à la personne chargée d'auditer AESGB Vote. Il décrit ce que l'application garantit,
**comment**, où le vérifier dans le code et les tests, et ce qu'elle **ne garantit pas**. Rien n'y est caché :
les limites connues sont listées à la fin, avec leur raison.

## Par où commencer

Il faut Node.js 22.13 ou plus récent, et une connexion à Internet pour `npm ci`.

| Étape | Commande | Résultat attendu |
|-------|----------|------------------|
| 1. Installer les versions exactes | `npm ci` | Dépendances de `package-lock.json` |
| 2. Lancer les tests | `npm test` | 160 tests, aucun échec (sous Windows : 158 réussis et 2 sautés, faute de droits de fichiers Unix) |
| 2 bis. Navigateur | `npm run test:navigateur` | 54 pages vérifiées avec des textes piégés, dont la page d'inscription ; un PDF, une photo et le procès-verbal réellement affichés ; deux inscriptions envoyées par le vrai formulaire (bouton inactif tant qu'un champ obligatoire manque, réponse perdue, puis photo trop lourde réduite par la page) ; puis réseau coupé pendant la connexion, le vote et le changement de mot de passe : un seul bulletin. Demande Chrome, Chromium ou Edge et deux cœurs : environ 45 s sur l'ordinateur de bureau de l'équipe (59 s sur deux de ses cœurs lents, mesuré avant l'ajout de l'inscription). Chaque résultat indique le temps écoulé ; si votre machine limite la durée d'une commande, lancez les parties une à une : `-- pages`, `-- documents`, `-- reseau`. Dans un conteneur : `CHROME_OPTIONS=--no-sandbox` |
| 2 ter. Essai de charge | `npm run test:charge -- 300 partage`, puis `-- 300 distinct`, `-- 300 partage activation`, `-- 300 partage rechargement` et `-- 300 partage coupure` | chaque membre vote exactement une fois ; affiche la répartition des IP, les refus et les durées (1 à 3 min par essai) |
| 2 quater. Répétition d'un scrutin | `npm run test:repetition` | aucune ligne « ÉCHEC » : import, inscription en ligne, activation, document de chaque membre, validation des comptes par le bureau, votes, sauvegardes, clôture à deux, sauvegarde finale, restauration complète dans un dossier vide, avec le vrai serveur (moins d'une minute) |
| 3. Examiner les dépendances | `npm audit` | Alertes modérées connues (section 4, point 7) |
| 4. Essayer l'application | `npm run demo` | Site sur http://127.0.0.1:3100 ; les comptes s'affichent dans la console |

La démonstration crée 10 membres fictifs, 2 inscriptions en ligne à examiner (l'une confirmée, l'autre jamais) et 3 scrutins (appel à
candidatures, vote ouvert, vote clos). Le formulaire d'inscription est sur http://127.0.0.1:3100/#/inscription. Elle n'envoie aucun
e-mail et écrit dans un dossier temporaire, indiqué au démarrage : vous pouvez y examiner `vote.db` et tout casser sans risque.
Faites vos essais sur cette démonstration, sur votre machine, **jamais sur le site en service**.

**Ordre de lecture conseillé** : `src/app.js` et `src/middlewares/` (ce qui protège chaque requête), `src/services/election.service.js`
(règles du vote), `src/database/connection.js` (secret du vote), `src/utils/session.js` et `src/services/link.service.js` (connexion
et liens), puis `src/controllers/`. La liste des routes est dans [API.md](API.md).

### Questions auxquelles l'audit doit répondre

1. Avec une copie de `vote.db` prise pendant ou après le vote, peut-on relier un électeur à son choix ?
2. Un membre peut-il voter deux fois (requêtes simultanées comprises), voter pour un autre, ou voter hors des dates ?
3. Peut-on connaître une tendance avant la clôture (API, PDF, journal, messages d'erreur, temps de réponse) ?
4. Un membre peut-il agir comme le bureau, ou lire les données et les documents d'un autre membre ?
5. Le bureau peut-il connaître un vote, modifier un résultat, ou agir sans laisser de trace au journal ?
6. Peut-on prendre le contrôle d'un compte (lien d'activation, « mot de passe oublié », session, changement d'adresse) ?
7. Un fichier envoyé (PDF, image, Excel) peut-il exécuter du code, sortir de son dossier ou bloquer le serveur ?
8. Un texte saisi par un membre (nom, programme, précision du profil) peut-il exécuter du script chez le bureau ?
9. Après la clôture, la copie faite pendant le vote et les documents des membres peuvent-ils subsister sans que le bureau le sache ?
10. Le formulaire d'inscription, ouvert à tous, permet-il d'obtenir un droit de vote sans validation du bureau, de savoir qui est inscrit,
    de faire envoyer un texte de son choix par e-mail, de remplir le disque ou de bloquer le serveur ?
11. Les limites de la section 4 sont-elles complètes, et acceptables pour l'élection d'une association ?

### Rapport attendu

Pour chaque constat : gravité (critique, élevée, moyenne, faible), fichier et ligne, étapes pour le reproduire, effet concret sur
l'élection et correction proposée. Précisez la version auditée (empreinte SHA-256 de l'archive, ou numéro de commit), ce qui n'a pas
été examiné, et votre conclusion : l'application peut-elle servir à une élection réelle, et à quelles conditions ?
Transmettez le rapport en privé ; ne publiez pas une faille avant sa correction.

Ce que la commission doit décider et signer, et que le logiciel ne peut pas garantir, est dans [COMMISSION.md](COMMISSION.md).

## 1. Périmètre

| Élément | Détail |
|---------|--------|
| Code | Serveur Node.js 22+ / Express 5 (`src/`), interface sans framework (`public/`), base SQLite intégrée (`node:sqlite`) |
| Dépendances directes | express, express-rate-limit, bcryptjs, jsonwebtoken, cookie-parser, multer, exceljs, pdfkit, fontkit (polices du procès-verbal, déjà utilisé par pdfkit), nodemailer ; contrôle des fichiers : sharp (images, code compilé), pdfjs-dist (PDF) |
| Données | `data/vote.db` (membres, scrutins, bulletins, journal), `data/uploads/` (justificatifs), `data/backups/` (copies de la base, sans les justificatifs), `data/.jwt_secret` |
| Hors périmètre | Serveur, nginx, HTTPS, messagerie (voir docs/DEPLOIEMENT.md) |
| Lancer les tests | `npm ci && npm test` (160 tests, bases temporaires, aucun envoi d'e-mail réel) |

## 2. Acteurs et menaces considérées

| Acteur | Ce qu'il peut faire normalement | Ce qu'il ne doit pas pouvoir faire |
|--------|---------------------------------|------------------------------------|
| Visiteur anonyme | Se connecter, demander un nouveau mot de passe ; s'inscrire en ligne avec un document (si l'organisme l'a ouvert) | Lire des données, voter, bloquer le compte d'un électeur ; obtenir un droit de vote sans validation du bureau ; savoir si une adresse est inscrite ; faire envoyer un texte de son choix ; saturer le disque ou le serveur |
| Membre | Candidater, voter une fois, voir les résultats après clôture | Voter deux fois, voter pour un autre, voir des résultats partiels, lire les données d'autres membres |
| Membre du bureau (administrateur) | Gérer comptes, scrutins, candidatures ; lire le journal | Connaître le choix d'un électeur ; modifier ou effacer le journal ; modifier les candidats ou les résultats après coup |
| Hébergeur / détenteur d'une copie de `vote.db` | Lire la base | Relier un électeur à son bulletin à partir d'une copie (avec plusieurs copies : voir limites 3 et 11) |
| Site tiers malveillant | — | Faire agir le navigateur d'un membre connecté (CSRF), afficher le site dans un cadre |

## 3. Propriétés garanties, et où les vérifier

| Propriété | Mécanisme | Code | Tests |
|-----------|-----------|------|-------|
| **Secret du vote** | Tables `participations` (qui) et `ballots` (pour qui) sans lien ; bulletins identifiés par un UUID aléatoire ; tables `WITHOUT ROWID` ; **après chaque vote et dès la clôture confirmée, VACUUM + vidage du WAL** pour qu'aucune trace de l'ordre d'arrivée ne subsiste dans le fichier ; copie de travail en mémoire, jamais dans le dossier temporaire du système ; réécriture différée et refaite automatiquement si un autre lecteur bloque le WAL | `migrations/005`, `election.service.js` (castVote), `database/connection.js` (compact) | `secret.test.js` (900 votants ; détail sous ce tableau), `audit.test.js` (lecteur concurrent), `api.test.js`, `repetition.js` (taille du WAL à chaque étape) |
| Un seul vote par membre | Clé primaire (user_id, election_id) + transaction. Réponse perdue (réseau coupé) : la page dit que le vote est peut-être déjà enregistré et garde les choix ; un nouvel envoi est refusé (409) et la page affiche le vote enregistré | `election.service.js`, `election.view.js` | `api.test.js`, `navigateur.js` |
| Liste des votants arrêtée | Seuls les membres validés avant l'ouverture votent ; pendant le vote, aucun votant ne peut être ajouté ni retiré ; effectif enregistré à l'ouverture (`registered_count`) | `election.service.js` (voteRefusal, onOpenVoterList, registeredCount) | `audit.test.js`, `api.test.js` |
| Aucun résultat partiel | Résultats calculés et exposés seulement après la clôture, y compris le PDF | `election.controller.js` | `api.test.js` |
| Candidats figés pendant le vote | Refus de toute modification de candidature une fois le vote ouvert | `election.service.js` | `api.test.js` |
| Résultats non falsifiables après coup | Empreinte SHA-256 des résultats (site et PDF) ; scrutin avec votes impossible à supprimer | `report.service.js`, `admin.controller.js` | `audit.test.js` |
| Sauvegardes | Chaque copie est relue avant de remplacer la précédente. Pendant un vote : une seule copie, remplacée à chaque fois ; reportée de 1 à 9 votants, en gardant telle quelle une copie antérieure. Copie inachevée (sauvegarde interrompue) : supprimée par la sauvegarde suivante. Comparer deux copies révélerait le choix d'un votant isolé | `backup.service.js`, `scripts/backup.js` | `audit.test.js`, `cloture.test.js`, `repetition.js` |
| Après la clôture | Sans action du bureau, dans les 15 secondes environ : (1) base réécrite et WAL vide, vérifié ; (2) sauvegarde finale datée, relue (intégrité, nombre de membres, de votants et de bulletins), puis suppression vérifiée de la copie faite pendant le vote, même inachevée (les autres sauvegardes ne sont pas touchées). Elle attend la fin du dernier vote ouvert. Échec : l'ancienne copie reste, alerte en haut de « Administration », ligne au journal, nouvel essai toutes les 15 secondes | `upkeep.service.js`, `backup.service.js`, `migrations/018` | `cloture.test.js`, `repetition.js` |
| Droits du bureau | `requireAdmin` devant toutes les routes `/api/admin` | `admin.routes.js`, `middlewares/auth.js` | `audit.test.js` (chaque route essayée sans compte et en membre) |
| Traçabilité du bureau | **Décision et ligne au journal dans une même transaction** : l'une n'existe jamais sans l'autre, même si le disque est plein au dernier instant ; journal sans route de modification ni de suppression ; administrateurs nommés (`npm run admin`) ; opérations automatiques signées « Système » ; jamais de vote dans le journal | `audit.service.js` (record), `admin.controller.js`, `scripts/admin.js` | `journal.test.js` (pour chacune des 18 routes qui modifient quelque chose : journal bloqué, la décision est annulée et aucun e-mail ne part ; puis auteur, action, cible et motif ; validation impossible et base pleine), `api.test.js`, `audit.test.js` |
| Authentification | bcrypt (coût 12) ; aucun mot de passe par défaut ; **aucun mot de passe connu du bureau** : activation et réinitialisation par lien à usage unique envoyé par e-mail (256 bits, empreinte SHA-256 en base, 7 jours / 30 minutes, mots de passe courants ou personnels refusés ; un seul lien valable par membre et par usage, jeton dans le fragment `#`) ; l'ancien mot de passe reste valable jusqu'à l'utilisation du lien, jamais deux à la fois ; connexion et « mot de passe oublié » : même réponse que l'adresse ait un compte ou non, et durées comparables (même calcul dans les deux cas, e-mail envoyé après la réponse ; le test vérifie un seuil sur quelques mesures, pas toute requête) ; sessions JWT HS256 dans un cookie `httpOnly` `SameSite=Strict` (`Secure` en production) ; clé de 384 bits créée au premier démarrage (ou `JWT_SECRET`, refusée sous 32 caractères) ; révocation à la déconnexion et au changement de mot de passe | `auth.controller.js`, `link.service.js`, `utils/session.js`, `utils/secret.js`, `middlewares/auth.js`, `database/seed.js` | `security.test.js`, `audit.test.js`, `api.test.js`, `robustesse.test.js` |
| Limites de tentatives | 10 échecs par compte et adresse IP, 100 par compte toutes adresses ; 10 mots de passe actuels faux pour un membre connecté ; par adresse IP, 3 échecs par membre inscrit et 200 au moins ; seuls les échecs comptent (une requête en cours compte jusqu'à sa réponse). Connexion coupée avant son tour (page rechargée, téléphone verrouillé) : aucun calcul, rien n'est compté ; coupée pendant le calcul : elle compte comme un échec | `middlewares/rateLimiter.js`, `utils/queue.js` | `campus.test.js`, `audit.test.js`, `api.test.js` |
| Double validation | Clôture anticipée, et changement d'e-mail d'un compte activé ou d'un votant pendant un vote : demande motivée d'un administrateur, confirmation par un **autre** (session et identité vérifiées par le serveur), dans une transaction ; expiration à 7 jours ; tout est au journal | `approval.service.js`, `migrations/017` | `audit.test.js`, `api.test.js` |
| Inscription en ligne | Seulement si `inscription_en_ligne` vaut `true` (sinon `404`). Compte créé `pending`, sans mot de passe : aucune connexion possible avant la confirmation de l'adresse par le lien d'activation. Ensuite, et jusqu'à la validation par le bureau, il n'ouvre que « Mon compte » (ses coordonnées, son mot de passe, son document) : scrutins, candidats, participation, résultats et procès-verbal répondent `403` (`requireApproved`) ; validation refusée (`409`) avant confirmation, et sans document si `document_membre`. Même réponse, même e-mail différé, que l'adresse soit nouvelle ou déjà inscrite (le compte existant n'est pas modifié ; son titulaire est prévenu, sans lien). E-mails sans aucun texte saisi par le visiteur. Le formulaire est en JSON et **n'accepte aucun fichier** (`415` sinon) : le document ne s'envoie qu'ensuite, depuis « Mon compte », par un compte à l'adresse confirmée (`POST /proof`, mêmes contrôles que tout document). Seules les fiches valables comptent dans les limites (60 par IP, 3 par adresse, par quart d'heure) ; au plus 500 inscriptions non confirmées (`503` au-delà, et une alerte au bureau) ; inscriptions jamais confirmées supprimées après 7 jours, ou plus tôt par le bureau. Toutes ces valeurs : `src/config/index.js` | `auth.controller.js` (register), `middlewares/auth.js` (requireApproved), `middlewares/rateLimiter.js` (registrationLimiters), `user.service.js` (expiredRegistrations, removeUnconfirmed), `upkeep.service.js`, `admin.controller.js` (setUserStatus, deleteRegistration) | `inscription.test.js` (configuration réelle de l'AESGB), `journal.test.js`, `navigateur.js`, `repetition.js` |
| Documents officiels | Selon `organisation.json` : exigés de **chaque membre** pour que le bureau puisse valider son compte (`document_membre`, cas de l'AESGB), et des **candidats** (`document_candidat`) ; hors de ces cas, le bureau peut en demander un avec un motif inscrit au journal, sans effet sur le droit de vote ; lecture réservée au bureau ; document verrouillé tant que la candidature est en attente ou acceptée dans un scrutin non clos ; **supprimés automatiquement** N jours après la clôture du dernier scrutin (`suppression_documents_jours`, 90 à l'AESGB), s'ils ont été envoyés avant et si aucun autre scrutin ne se prépare | `election.service.js` (candidacyRefusal, documentLocked), `admin.controller.js` (requestProof, deleteProof), `auth.controller.js` (updateProof), `upkeep.service.js` (deleteOldDocuments) | `api.test.js`, `cloture.test.js` |
| Ancienneté des candidats | Un an en Chine au jour d'ouverture du vote, compté en jours à l'heure de Beijing ; vérifiée au dépôt et de nouveau à l'acceptation | `election.service.js` (seniorityRefusal) | `api.test.js` |
| CSRF / cadres | Cookies SameSite=Strict, contrôle de l'en-tête `Origin`, JSON obligatoire, `frame-ancestors 'none'` | `middlewares/security.js` | `security.test.js` |
| XSS | CSP sans script en ligne ni extérieur ; toute donnée insérée dans le HTML passe par `esc()` | `public/assets/js/utils.js`, vues | `navigateur.js` (35 champs piégés, toutes les pages, membre et bureau, deux langues) |
| Fichiers envoyés | Type reconnu par le contenu, puis fichier **lu en entier dans un processus séparé** (Node `--permission` : ni base, ni secret, ni écriture, ni autre programme pour le code JavaScript ; 384 Mo de mémoire JavaScript, 30 s, un fichier à la fois). PDF : toutes les pages, 100 au plus ; abîmé, protégé, avec fichier joint, script, programme à lancer ou envoi de données (à l'ouverture, sur une page, derrière un lien, dans le sommaire, enchaîné, dans un bloc compressé) : refusé. Images : décodées et réécrites, 50 mégapixels au plus. Excel : 15 Mo au plus (documents : 5 Mo), réellement décompressé, 30 Mo en tout et 5 000 lignes au plus. **Antivirus local** (ClamAV, facultatif) à l'envoi et avant chaque ouverture : infecté ou sans réponse, le document n'est ni gardé ni montré. Un envoi à la fois par membre, 20 par quart d'heure (inscription en ligne : ligne « Inscription en ligne » ci-dessus). Une photo plus lourde que le plafond est réduite par la page avant l'envoi (JPEG, 2 400 points de côté), puis contrôlée comme les autres. Noms générés, stockage hors du dossier public, affichage dans une page qui n'autorise aucun script (CSP `default-src 'none'` ; `sandbox` en plus pour les images, mais pas pour un PDF, que Safari n'affichait alors pas avant 2025) ; cellules Excel écrites en texte (pas de formule) | `inspect.service.js`, `workers/inspect.js`, `antivirus.service.js`, `document.service.js`, `member.service.js`, `middlewares/security.js` (PDF_CSP) | `fichiers.test.js`, `api.test.js`, `navigateur.js` |
| Droits des fichiers de données | Créés pour le seul compte du serveur (0600, dossiers 0700), et **corrigés à chaque démarrage** s'ils ont été copiés ou restaurés avec des droits plus larges ; avertissement si tous les comptes peuvent lire `.env` (Linux, macOS) | `config/index.js` (umask), `utils/permissions.js` | `robustesse.test.js`, `cloture.test.js`, `repetition.js` |

**Ce que montre `secret.test.js`.** 900 membres votent dans un ordre tiré au hasard ; les participations et les bulletins occupent plusieurs pages
SQLite. Le test copie le fichier laissé par l'application, efface les votes et remet les mêmes dans un autre ordre : le contenu obtenu est identique,
après normalisation de trois champs de l'en-tête (12 octets : des compteurs d'écritures). Contrôle fait à la moitié des votes, à la fin, puis dès la réponse
à une vraie clôture par deux administrateurs, sans que le test vide lui-même le WAL. Sans la réécriture de l'application, le même contrôle échoue.
**Ce qu'il ne montre pas** : les ordres sont tirés au hasard, tous ne sont pas essayés ; ni les traces sur le disque physique, ni une copie prise pendant
l'écriture d'un vote, ni la comparaison de plusieurs copies (limites 3 et 11).

**Taille du journal WAL, moment par moment** (`npm run test:repetition` : le vrai programme du serveur, sur un PC Windows) : 0 octet après le dernier vote ; environ 16 Ko après la
*demande* de clôture (la demande et sa ligne au journal du bureau : aucun vote) ; 0 dès la réponse à la *confirmation* ; 0 après la sauvegarde finale.
Toute écriture suivante (consultation d'un document, nouveau compte) le remplit de nouveau, sans vote.

## 4. Limites connues (acceptées, et pourquoi)

1. **Le bureau ne connaît aucun mot de passe, mais garde un pouvoir indirect.** Il ne voit jamais les liens envoyés par
   e-mail et ne peut ni choisir ni changer le mot de passe d'un compte activé. Restent deux cas : (a) quand l'e-mail d'un
   nouveau membre n'a pas pu partir, le bureau voit son lien d'activation pour le lui transmettre, et pourrait l'utiliser
   lui-même avant le membre (le fichier de liens remis après un import donne ce pouvoir à toute personne qui l'obtient : à garder par une
   seule personne, à supprimer dès que les liens sont transmis) ; (b) **deux administrateurs d'accord entre eux** peuvent changer l'adresse e-mail d'un compte activé,
   puis demander un lien à la nouvelle adresse. Contre-mesures : chaque action est au journal avec le nom de l'administrateur ; l'ancienne adresse est prévenue
   du changement ; un membre détourné ne peut plus se connecter et le remarque ; un membre qui découvre que « son » vote a
   déjà été enregistré le voit immédiatement (409). **Pas de vérifiabilité de bout en bout** :
   un électeur ne peut pas prouver que son bulletin a été compté tel quel. Le système suppose un serveur honnête.
2. **L'administrateur du serveur** (accès root) peut modifier le code ou la base. Hors du modèle : c'est le cas de tout vote en ligne
   non vérifiable de bout en bout. À confier à une personne de confiance, distincte des candidats si possible.
3. **Rémanence sur disque.** Le journal WAL est vidé après chaque vote, mais les octets ont pu atteindre le disque : une analyse
   du disque ou un instantané (« snapshot ») de la machine virtuelle pris pendant le vote pourrait les contenir. L'application ne voit
   ni les instantanés de l'hébergeur ni les copies faites par d'autres programmes : elle ne peut pas les supprimer. Recommandation :
   désactiver les instantanés pendant le vote, disque chiffré. De même, une copie prise dans le court instant entre l'enregistrement
   d'un vote et la réécriture du fichier (quelques millisecondes ; plus si un autre programme lit la base) contient ce dernier vote
   avec sa participation dans le journal WAL.
4. **« Mot de passe oublié ».** Le site répond toujours de la même façon et une adresse sans compte ne reçoit rien (pas
   d'énumération des inscrits, et le formulaire ne peut pas servir à écrire à des inconnus). Un tiers peut faire envoyer
   des liens à un membre : limité à 5 demandes par adresse et 60 par adresse IP par quart d'heure (une limite fixe, qui protège aussi le quota d'envoi) ; le lien ne sert qu'au
   titulaire de la boîte et l'ancien mot de passe reste valable tant qu'il n'est pas utilisé. La réinitialisation dépend de la sécurité de la boîte
   e-mail du membre (comme sur la plupart des sites).
5. **Horloge du serveur** : les phases du scrutin dépendent de l'heure du serveur (NTP requis, voir la liste de contrôle du déploiement).
6. **Alphabets du procès-verbal.** Il sait écrire le latin (pular, vietnamien… compris), le grec, le cyrillique et le chinois, grâce aux polices Noto
   fournies (`src/fonts/`). Les autres écritures (arabe, N'Ko, coréen, émojis…) y sont remplacées par « □ », avec une phrase qui l'explique. Le bureau en
   est averti sur la page du scrutin dès la préparation, et peut corriger le nom jusqu'à l'ouverture ; ensuite, il l'écrit à la main avant de signer.
   L'empreinte porte toujours sur le nom complet. Le site, lui, affiche toutes les écritures.
7. **Dépendances** : `npm audit` signale des alertes modérées sur `glob`, utilisé par `exceljs` pour écrire des archives sur disque,
   fonction non utilisée par l'application. `npm ci` affiche aussi des avertissements de versions dépréciées (`glob`, `inflight`,
   `lodash.isequal`…) : toutes viennent d'`exceljs`, dont la dernière version les utilise encore.
8. **Documents des membres** : les fichiers de `data/uploads/` ne sont pas chiffrés par l'application. Elle les supprime du serveur après le délai
   choisi, **pas des copies faites ailleurs** (copie extérieure, instantané de l'hébergeur) : c'est à la personne qui les a faites de les supprimer.
   Un document envoyé **après** la clôture attend le scrutin suivant : s'il n'y en a pas, c'est au bureau de le supprimer (« Administration »).
   `npm run backup` et la sauvegarde finale ne contiennent que la base, jamais ces documents : une restauration complète demande aussi une copie
   de `data/uploads/`.
9. **Accès aux documents** : chaque administrateur peut ouvrir tous les documents. Chaque consultation, demande et suppression est au
   journal, avec son nom ; une personne qui a accès au serveur peut lire les fichiers sans laisser de trace dans ce journal.
10. **Le bureau garde un pouvoir sur la participation.** Pendant un vote, il ne peut ni ajouter ni retirer un votant. Mais il peut
    refuser un membre **avant** l'ouverture et, avec deux administrateurs, clore un vote plus tôt que prévu ou changer l'adresse d'un votant.
    La double validation suppose que les deux comptes appartiennent à deux personnes : le logiciel ne peut pas le vérifier.
    Hors d'un vote, l'adresse d'un compte **jamais activé** se corrige seul (faute de frappe à l'inscription).
    Le logiciel n'arbitre pas ces décisions : elles sont au journal, avec le nom de l'administrateur.
    Il compose aussi la liste des votants (il valide chaque inscription en ligne, au vu d'un document qu'il ne peut pas authentifier) : rien n'empêche d'inscrire une personne qui n'existe pas, ou deux fois la même avec deux adresses
    (les doublons possibles sont signalés au bureau). Recommandation : faire vérifier la liste par les membres ou les candidats avant l'ouverture.
11. **Copies successives et petits scrutins.** Une personne qui a accès au serveur pendant le vote peut copier la base plusieurs fois et
    comparer les copies : elle verrait le choix d'un membre ayant voté seul entre deux copies. Cela s'ajoute au point 2 et ne se corrige
    pas dans le logiciel : accès au serveur limité à une personne non candidate, pas d'instantané ni de copie extérieure pendant le vote.
    De même, si tous les votants d'un poste font le même choix, ou s'ils sont très peu, les résultats eux-mêmes le révèlent.
12. **Charge.** bcrypt est lent exprès (0,2 à 0,4 s par connexion sur ce PC, une à la fois). Mesure avec `npm run test:charge -- 300` sur un
    ordinateur de bureau (i5-13500H, Node 26, un seul processus) : 300 membres lancés en moins de 0,1 s, deux envois de vote chacun.
    Même résultat avec **une seule adresse IP**, avec une adresse par membre, et pour 300 **premières activations** : 300 entrées, 300 votes,
    300 doublons refusés (409). Attente médiane d'environ 35 à 55 s et maximale d'environ 70 à 105 s selon les essais, sur ce même ordinateur ; sur la machine
    Debian 13 de l'auditeur (dernier contrôle, version précédente), médiane de 60 à 69 s et maximum de 118 à 139 s selon l'essai (premières
    activations, connexions depuis une ou plusieurs adresses).
    **Aucune de ces durées n'est un maximum garanti** : l'essai est à refaire sur le serveur réel. Il n'interroge
    qu'une seule autre route pendant ce temps (`/api/auth/me`, moins d'une seconde à chaque essai), sans nginx, HTTPS ni messagerie.
    Se connecter ne réserve pas le droit de voter : un vote envoyé après l'heure de clôture est refusé, même si la connexion a commencé avant.
    D'où le conseil donné aux membres : voter tôt. Une page rechargée pendant l'attente perd sa place, au lieu d'allonger la file
    (60 membres qui rechargent leur page jusqu'à deux fois : attente médiane de 25 s avec la version précédente, de 8 s avec celle-ci).
    Certains navigateurs ou réseaux n'attendent peut-être pas plus d'une minute : la page redemande alors seule, pendant 5 minutes au plus
    (option `coupure` de l'essai, toute attente coupée à 60 s : une cinquantaine de demandes renvoyées, 300 votes, durée totale semblable ;
    la connexion a aussi été essayée à la main avec Edge, derrière un relais qui coupe tout au bout de 6 s).
    Contrepartie des limites adaptées au nombre d'inscrits : une personne malveillante peut occuper la file des connexions plus
    longtemps (3 essais par membre inscrit et par quart d'heure), ou faire refuser un quart d'heure les connexions de son propre
    réseau. De même, 100 échecs répartis sur au moins 10 adresses IP bloquent un compte un quart d'heure.
    D'où un vote ouvert plusieurs jours. Les compteurs sont en mémoire : ils repartent de zéro si l'application redémarre.
    Chaque vote réécrit la base : 4 ms avec 1 000 membres, 55 ms avec 10 000 (même ordinateur). Au-delà, l'application n'a pas été essayée.
    Une inscription en ligne n'entre pas dans la file des connexions (aucun mot de passe à calculer) et n'envoie aucun fichier. Les documents,
    envoyés ensuite depuis « Mon compte », occupent le processus de contrôle des fichiers, un fichier à la fois : sur un petit serveur, fermer
    le formulaire quelques jours avant le vote (`inscription_en_ligne`), pour que ces envois aient lieu avant.
13. **Environnements essayés.** Par l'équipe : Windows 11, avec Node 22, 24 et 26 (tous les tests et la répétition complète). Par l'auditeur, sur la
    version précédente : Debian 13 et Node 24 (tous les tests, droits des fichiers compris, répétition complète avec un vrai `clamd`, 300 premières
    activations). Son `clamd` n'avait qu'une signature d'essai : **l'antivirus avec ses signatures officielles n'a pas encore été essayé**. Avec Chromium,
    chaque partie de `npm run test:navigateur` a réussi, mais pas en une seule fois, faute de temps. Ce qui est nouveau dans cette version (polices
    du procès-verbal, essai du navigateur réécrit, inscription en ligne, réduction des photos) **n'a pas encore tourné sous Linux**, ni avec de vrais
    téléphones (photo prise depuis le navigateur intégré de WeChat). Restent à essayer sur le serveur de test : les mêmes
    commandes, systemd, nginx, HTTPS et messagerie réelle. Au démarrage, le serveur contrôle lui-même une image, un PDF et un fichier Excel minuscules, et dit si
    l'antivirus répond. Pendant une connexion, une activation ou un vote, la page demande au téléphone de garder l'écran allumé (s'il se verrouille,
    la connexion est coupée) : vérifié avec un navigateur d'ordinateur, **pas avec de vrais téléphones**, à essayer lors de l'élection blanche.
    L'interface n'emploie que des fonctions présentes dans les navigateurs depuis 2020 (Chrome 80, Safari 13.1), mais l'essai automatique n'a tourné
    qu'avec Edge 159 et, chez l'auditeur, Chromium (même moteur) : **ni Safari (iPhone) ni Firefox n'ont été essayés**. L'affichage des PDF dans Safari a été réglé d'après
    les fiches publiques de son moteur (bugs.webkit.org, n° 284594, 223576, 166630 et 277416), sans pouvoir l'essayer. Un navigateur trop ancien
    garde la page « Chargement… », qui invite à en changer.
14. **E-mails et fichiers hors transaction.** Une décision et sa ligne au journal sont enregistrées ensemble, mais les e-mails partent après : un arrêt
    brutal à cet instant laisse une décision enregistrée dont le membre n'est pas prévenu (le bureau peut renvoyer le lien ou la demande). Un document
    est effacé du disque juste avant l'enregistrement : un arrêt entre les deux laisserait une fiche qui annonce un document déjà effacé.
15. **Contrôle des fichiers : il réduit le risque, il ne l'annule pas.** Un document accepté peut contenir une attaque encore inconnue. Le bureau
    l'ouvre dans une page qui n'autorise aucun script, et les navigateurs isolent leur visionneuse de PDF ; un fichier téléchargé puis ouvert ailleurs
    n'a plus cette protection. Un PDF **chiffré** mais qui s'ouvre sans mot de passe (« impression interdite », fréquent dans les universités) est accepté :
    le script d'un lien ou du sommaire n'y est pas toujours vu, car ses blocs compressés sont illisibles pour ce contrôle. L'antivirus est facultatif (le bureau est averti s'il manque) et ne reconnaît que les menaces connues. Le processus
    séparé protège des pannes et des erreurs de lecture, ce n'est **pas un bac à sable complet** : d'après la documentation de Node, `--permission` n'est pas une garantie contre du code malveillant ; il ne contraint pas le
    code compilé (sharp, nécessaire aux images) et, avec Node 22 et 24, n'interdit pas le réseau. Une faille du décodeur d'images donnerait donc les
    droits du compte du serveur, dans les limites du service systemd. Les 384 Mo sont ceux de JavaScript, pas ceux du décodage d'une image. Les limites
    d'Excel réduisent le travail, elles ne garantissent pas un maximum de mémoire (environ 0,5 Go mesuré sous Windows pendant 3 secondes, pour un
    classeur de 28 Mo de texte une fois décompressé) : faire les imports **avant** l'ouverture du vote.
16. **Opérations automatiques.** Elles supposent un serveur allumé ; arrêté à l'heure de la clôture, il les fait au démarrage suivant. La sauvegarde
    finale reste sur ce même serveur : la copie extérieure est à faire par une personne.
17. **Formulaire d'inscription public.** C'est la seule page où un inconnu peut créer quelque chose dans la base, et donc la principale surface
    d'attaque ajoutée. Elle **n'accepte aucun fichier** : un document ne vient que d'un compte dont l'adresse a été confirmée (une vraie boîte
    e-mail par compte), un envoi à la fois et 20 par quart d'heure pour chacun.
    (a) **Pas de CAPTCHA** (choix délibéré : aucun service tiers, et ceux de Google sont bloqués en Chine) : une personne qui dispose de nombreuses
    adresses IP peut remplir l'onglet « En attente » de fausses demandes, jusqu'au plafond de 500 inscriptions non confirmées ; au-delà, les vraies
    inscriptions attendent (le bureau est alerté, peut supprimer ces demandes, et elles disparaissent seules après 7 jours). Chaque fausse demande
    ne laisse qu'une fiche dans la base, sans fichier.
    (b) Un tiers peut faire envoyer à une adresse le message de confirmation, puis l'avis « déjà inscrit » : 3 par adresse et par quart d'heure,
    sans aucun texte de son choix, même si le lien est redemandé par « Mot de passe oublié » (limite 4) ou renvoyé par le bureau. (c) Le **document n'est pas authentifié** : le bureau le compare à la
    fiche à l'œil ; un faux document bien fait passe. (d) Le nom saisi par le visiteur apparaît au journal du bureau (« Inscription en ligne
    reçue : … »), échappé comme tout texte, mais un nom trompeur y reste écrit tel quel. (e) Les limites par adresse IP et par adresse e-mail sont en mémoire : un redémarrage les remet à zéro.

## 5. Historique des revues internes

**Aucun audit externe complet n'a encore eu lieu.** Une première revue externe, partielle, a été faite le 20 décembre 2026. Elle a relevé
une archive incomplète (fichier de suggestions manquant : l'application ne démarrait pas), corrigée depuis, et a conduit à inscrire au
journal la consultation des documents, à mettre à jour `pdfkit` et à ajouter la double validation. Elle ne certifie ni le secret ni l'unicité du vote.
Une contre-revue, le même jour, n'a pas démontré de faille et recommande une élection blanche. En y répondant, trois points ont été
ajoutés : une seule sauvegarde pendant un vote, des connexions qui ne bloquent plus le serveur, et des tests des droits et de l'affichage.
Un contrôle de cette version a ensuite montré que 100 membres sur 300 étaient refusés derrière une seule adresse IP, et que trois preuves
étaient trop générales (secret du vote sur une seule page, journal vérifié dans le code source, essai de charge non fourni). La limite a été
corrigée, y compris pour l'activation des comptes ; les preuves ont été refaites (`campus.test.js`, `secret.test.js`, `api.test.js`, `charge.js`).

Une relecture complète du code a suivi. Corrigés, chacun avec un test dans `tests/robustesse.test.js` sauf mention :
durée de réponse qui révélait un compte pas encore activé ; essais illimités du mot de passe actuel avec une session ouverte ; limite par
compte contournable avec une autre écriture Unicode de l'adresse ; mots de passe courants acceptés ; bulletin mal formé compté comme vote blanc
ou comme un vote pour le candidat n° 1 (requête fabriquée à la main seulement) ; `ADMIN_EMAIL` avec majuscules inutilisable ; erreur 500 sur
une adresse illisible ; fichiers de données lisibles par les autres comptes du serveur ; envoi d'e-mails possible sans chiffrement (port 587 ;
vérifié à la main avec un serveur factice). Les textes du site ne promettent plus que « personne ne peut savoir » pour qui un membre a voté.

Un nouveau contrôle externe a refait ces mesures sous Debian 13, avec un avis favorable à une répétition générale, pas encore à l'élection réelle.
Les corrections demandées sont dans cette version : décision et ligne au journal dans une même transaction ; réécriture de la base et sauvegarde finale
faites et vérifiées par le serveur après la clôture, avec alerte ; PDF, images et fichiers Excel lus en entier dans un processus séparé ; antivirus local ;
suppression automatique des documents ; droits des fichiers corrigés au démarrage ; tests portés à 300 premières activations et 900 votants ; répétition
complète avec restauration (`npm run test:repetition`). En les relisant, nous avons corrigé treize autres points, chacun avec un test :

- une écriture impossible à valider (disque plein) bloquait toutes les suivantes jusqu'au redémarrage ;
- un vote était refusé si un autre programme écrivait dans la base au même instant (`npm run admin`) ;
- la réécriture d'une base de plus de 2 Mo environ passait par le dossier temporaire du système ;
- la sauvegarde finale automatique ne gardait que 30 copies, même sur un serveur réglé pour en garder plus ;
- la copie faite pendant un vote remplaçait la précédente sans avoir été relue ;
- une sauvegarde interrompue pendant un vote pouvait laisser une copie inachevée à côté de la suivante, ou de la sauvegarde finale ;
- un PDF (document d'un candidat, procès-verbal) pouvait rester invisible, ou réduit à une vignette, dans certaines versions de Safari (réglé
  d'après les fiches publiques de son moteur, voir limite 13) ;
- un document impossible à enregistrer (disque plein) pouvait quand même effacer la demande de justificatif du bureau ;
- une année seule (« 2024 ») dans une case de date d'Excel était lue 16 juillet 1905 : le membre passait pour assez ancien pour être candidat ;
- une page rechargée pendant l'attente d'une connexion allongeait la file de tous, et dix connexions coupées bloquaient un membre un quart
  d'heure malgré son bon mot de passe ;
- quand la réponse à un vote se perdait, la page montrait un message du navigateur, puis « Vous avez déjà voté » sans dire que le vote était
  bien enregistré ; une longue attente coupée en route affichait une erreur, alors qu'il suffit que la page redemande ;
- une clé de sessions trop courte était acceptée ;
- un second clic pendant l'envoi d'un rappel l'envoyait deux fois à tous les membres.

Le contrôle des fichiers a aussi été essayé à la main, sous Windows, avec de vrais fichiers : le modèle rempli puis enregistré par Excel (Microsoft 365)
s'importe, comme le même classeur dont l'archive est refaite par six autres outils ou réglages ; sur 57 PDF (faits avec Word, Excel et Edge, ou livrés
avec des logiciels), 53 sont acceptés et les 4 autres contenaient bien un script ; 120 images sont toutes acceptées. Les fichiers enregistrés par WPS,
LibreOffice ou Google Sheets n'ont pas été essayés.

Deux réglages ont aussi changé : un fichier Excel des membres peut peser 15 Mo (5 auparavant), et 30 Mo une fois
décompressé (20 auparavant) ; les documents des membres sont supprimés 90 jours après la clôture du dernier scrutin.

Un contrôle externe de cette version, de nouveau sous Debian 13, a donné le même avis : favorable à une répétition générale avec des données fictives, pas
encore à l'élection réelle. Ce n'est ni une certification, ni une analyse complète du code. Corrigé depuis :

- le procès-verbal imprimait les noms chinois, arabes ou pular (Ɓ, Ɗ, Ŋ…) en signes sans aucun sens, et sans prévenir (voir limite 6 ;
  `tests/proces-verbal.test.js`) ;
- un nom corrigé dans la fiche d'un membre déjà candidat restait mal écrit sur le bulletin et au procès-verbal ; il y est maintenant corrigé
  aussi, tant que le vote n'est pas ouvert ;
- `npm run test:navigateur` attendait 0,9 seconde par page, prête ou non, et pouvait perdre une page sur une machine chargée ; interrompu, il
  laissait le navigateur tourner et ralentir l'essai suivant ;
- `npm run test:repetition` comptait les lignes du journal restauré sans les comparer ; chaque ligne est maintenant comparée en entier ;
- l'essai de la suppression des documents utilise le délai livré (90 jours), et non plus 30 ;
- [COMMISSION.md](COMMISSION.md) a été complété : pouvoir du bureau, pertes possibles, chiffres à comparer, que faire en cas d'écart.

Le contrôle externe suivant (version 0B4D5A8D, sous Debian 13) a donné un avis favorable à une répétition générale avec des données fictives, et
favorable **sous conditions** à l'élection réelle : décisions de la commission sur le secret, les accès et la reprise, l'antivirus, et un essai sur
le terrain (voir [COMMISSION.md](COMMISSION.md)). Ce n'est pas une certification. Changé depuis, **à faire auditer de nouveau** :

- **inscription en ligne**, à la demande de l'AESGB : chaque membre remplit lui-même sa fiche (sans aucun fichier), confirme son adresse, puis
  envoie son document officiel depuis « Mon compte » ; le bureau valide ensuite le compte. C'est une **nouvelle surface d'attaque** (des inconnus
  créent des fiches ; un fichier ne vient que d'un compte à l'adresse confirmée), décrite à la ligne « Inscription en ligne » de la section 3 et
  à la limite 17, et couverte par `tests/inscription.test.js` avec la configuration réelle de l'AESGB ;
- un test vérifie qu'un membre connecté ne reçoit des autres membres que ce que présente le bulletin (nom, programme, établissement, ville,
  pays) et jamais leurs e-mails, téléphones, WeChat, numéros ou documents ; qu'un visiteur ne reçoit rien ;
- **accès aux scrutins réservé aux comptes validés**. Jusque-là, un compte en attente pouvait les lire (candidats, résultats, procès-verbal) sans
  pouvoir voter : avec l'inscription ouverte à tous, une simple adresse e-mail aurait suffi. Trouvé en relisant l'application, pas par un test ;
  désormais refusé par le serveur, masqué dans les pages et vérifié par `inscription.test.js` et `navigateur.js` ;
- la demande de justificatif cite les documents acceptés de `organisation.json`, et ne parle plus du droit de vote à un compte pas encore validé ;
- document exigé de chaque membre avant la validation de son compte (`document_membre`) ; photo trop lourde réduite par la page avant l'envoi ;
  « Autre pays » : l'indicatif est demandé dès la saisie du téléphone ; envoi impossible tant qu'un champ obligatoire manque ; consigne d'écriture
  du nom (`aide_nom`, « comme sur le passeport ») ; doublons possibles repérés même quand le nom est écrit dans un autre ordre ;
- pays de résidence, **désactivé pour l'AESGB** (`pays_demande`), pour les organismes répartis dans plusieurs pays : codes ISO 3166-1 (249),
  noms tirés des données de langue de Node, nom ou code accepté dans le fichier Excel, un code désignant toujours son propre pays
  (« RU » est la Russie, bien que « R.-U. » soit le nom court du Royaume-Uni en français) ; migration 020 ;
- plus aucune valeur propre à l'AESGB dans le code : adresse du premier administrateur, mots interdits dans les mots de passe, libellés, durées et
  limites viennent de `organisation.json` ou de `src/config/index.js`, et l'interface les lit sur le serveur ;
- le test des traductions ne lisait pas les messages d'erreur du serveur (`HttpError`) : il les contrôle désormais ;
- la répétition vérifie chaque poste (votes blancs, suffrages exprimés, pourcentages) ; les textes disent qui voit les résultats (les comptes
  validés) et ce que montre, ou non, une copie de la base prise seule.

Audit interne complet du 24 décembre 2026, avec une contre-expertise : tout le code relu, puis environ 400 vérifications faites de l'extérieur contre
le serveur en marche, écrites sans s'appuyer sur les tests existants (droits de chaque adresse du site, comptes, liens, bulletins, fichiers piégés,
e-mails, clôture, redémarrage). C'est une seconde méthode, pas une seconde personne. Corrigés, chacun avec un test :

- « Mot de passe oublié », ou un lien renvoyé par le bureau, sur une inscription pas encore confirmée : l'e-mail reprenait le **nom écrit par
  l'inconnu**, qui pouvait y placer l'adresse d'un site piégé. Il envoie désormais le même message neutre que l'inscription ;
- adresses comme « x<a@b.org> », « a@b.org; » ou écrites avec des lettres jumelles : acceptées comme des comptes différents, alors que tous leurs
  e-mails arrivaient à a@b.org. Une seule règle, et une seule écriture, partout ;
- PDF dont le script est sur une page, derrière un lien, dans le sommaire ou enchaîné à une autre action, ou qui lance un programme ou envoie des
  données : acceptés. Ils sont refusés ; sur 72 PDF réels, aucun refus à tort (les 5 refusés pour programme en contenaient un) ;
- caractères invisibles, ou qui inversent le sens d'écriture, gardés dans les noms et les titres ;
- bulletin fabriqué à la main avec un nombre au lieu d'une liste : accepté (et compté comme écrit) ;
- en-têtes HTTP indiquant les essais restants : ils révélaient qu'une adresse venait de servir à une inscription ;
- e-mail d'inscription ou de décision refusé par la messagerie (limite d'envoi par heure) : perdu sans que personne ne le sache. Il repart seul
  pendant un jour environ, et le bureau est alerté à partir de trois refus de suite. Ces renvois sont en mémoire : un redémarrage les oublie.

Ces dernières corrections n'ont pas encore été relues par l'auditeur.

Le développement et les relectures internes ont été assistés par une intelligence
artificielle (Claude, d'Anthropic) : deux relectures adverses du code, avec reproductions par scripts. Elles ne remplacent pas
un audit indépendant.
Constats corrigés, chacun couvert par un test dans `tests/audit.test.js` :

- **Ordre des votes lisible dans le fichier de la base** (positions physiques des lignes, journal WAL) : le choix de chaque électeur
  était retrouvable depuis une copie de `vote.db`. Corrigé par la réécriture après chaque vote, avec vérification du vidage du WAL.
- Nombre d'inscrits recalculé après la clôture (résultats et empreinte modifiables) : figé à l'ouverture.
- Blocage du compte d'un électeur par des échecs volontaires : limite par compte et adresse IP, 429 non comptés.
- Import Excel bloquant le serveur ; « bombe zip » ; mots de passe de plus de 72 octets ; adresses Unicode non normalisées.
- Votant privé de son vote par un refus du bureau pendant le scrutin : refus bloqué jusqu'à la clôture.
- Session encore valable après déconnexion ; compte refusé gardant l'accès aux scrutins ; administrateur unique partagé.
- Scrutin avec votes supprimable ; dates de vote absurdes acceptées ; plantages sur données mal formées.

Révision ensuite, à la demande de l'association : le bureau ne fixe ni ne valide plus aucun mot de passe. Les mots de passe
provisoires et les demandes « mot de passe oublié » approuvées par le bureau sont remplacés par des liens à usage unique
envoyés par e-mail (migration `013_liens_par_email.sql`, `src/services/link.service.js`).

Signaler une faille : [SECURITY.md](../SECURITY.md).
