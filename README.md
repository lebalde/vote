# AESGB Vote 1.1.0

Pour commencer, consultez le [rapport de contrôle](AUDIT-1.1.0.md), le [guide Windows](TEST-WINDOWS.md) ou le [guide serveur](docs/DEPLOIEMENT.md).

Application de vote en ligne de l'**Association des Étudiants et Stagiaires Guinéens de Beijing (AESGB)** :
inscription en ligne des membres, puis envoi de leur document justificatif (ou import Excel par le bureau), validation de chaque compte par le bureau,
appel à candidatures, vote à bulletin secret et publication des résultats.
L'interface existe en **français et en anglais** : chaque membre choisit sa langue.

*English version: [README.en.md](README.en.md).*

![Gestion des candidatures](docs/captures/gestion-candidatures.png)

## Sommaire
- [Démarrage rapide](#démarrage-rapide)
- [Fonctionnement](#fonctionnement)
- [Captures d'écran](#captures-décran)
- [Langues](#langues)
- [Organisation du projet](#organisation-du-projet)
- [Configuration](#configuration)
- [Sécurité](#sécurité)
- [Tests](#tests)
- [Mise en ligne](#mise-en-ligne)

## Démarrage rapide

[Démonstration sur Windows](TEST-WINDOWS.md) · [Préparer le déploiement](docs/DEPLOIEMENT.md)

Prérequis : **Node.js 22.13 ou plus récent**.

```bash
npm install
cp .env.example .env     # puis choisissez ADMIN_PASSWORD
npm start
```

Ouvrez http://localhost:3000. Au premier lancement, le compte administrateur est créé avec l'e-mail `ADMIN_EMAIL`
(à défaut, l'adresse de contact de `organisation.json`) et le mot de passe `ADMIN_PASSWORD` de `.env`. **Il n'existe aucun mot de passe par défaut** :
sans `ADMIN_PASSWORD`, un mot de passe aléatoire est affiché **une seule fois** dans la console, à remplacer dès la première connexion.

| Commande      | Rôle                                                       |
|---------------|------------------------------------------------------------|
| `npm start`   | Lance l'application                                        |
| `npm run dev` | Lance l'application et la redémarre à chaque modification |
| `npm run check:prod` | Vérifie les réglages de production sans lancer le serveur |
| `npm test`    | Exécute les tests automatiques                             |
| `npm run test:navigateur` | Textes piégés, documents affichés, puis réseau coupé pendant un vote, dans un vrai navigateur (Chrome, Chromium ou Edge) ; une seule partie : `-- pages`, `-- documents` ou `-- reseau` |
| `npm run test:repetition` | Un scrutin complet avec le vrai serveur : import, inscription en ligne, activation, documents, validation des comptes, votes, sauvegardes, clôture à deux, sauvegarde finale, puis restauration de la base et des documents dans un dossier vide (moins d'une minute) |
| `npm run test:charge` | 300 membres fictifs qui se connectent et votent en même temps (`-- 300 partage`, `-- 300 distinct`, `-- 300 partage activation` pour 300 premières activations, `-- 300 partage rechargement` si chacun recharge sa page pendant l'attente, `-- 300 partage coupure` si aucun navigateur n'attend plus d'une minute) |
| `npm run backup` | Sauvegarde la base sans arrêter le site                 |
| `npm run demo` | Démonstration locale avec des membres fictifs, des inscriptions en ligne à examiner et trois scrutins, dans un dossier temporaire (voir docs/AUDIT.md) |
| `npm run admin -- …` | Gère les comptes administrateurs (voir « Journal du bureau ») |

## Fonctionnement

### 1. Comptes des membres
Un compte n'a le droit de vote qu'une fois **validé par le bureau**, ce qui évite les faux comptes. À l'AESGB, chaque membre doit
fournir un **document officiel** (lettre d'admission, carte d'étudiant, badge, attestation de stage… en PDF, JPG ou PNG) : sans lui,
le bureau ne peut pas valider son compte. Les comptes arrivent de trois façons, qui peuvent servir en même temps.

#### Inscription en ligne : chaque membre remplit lui-même sa fiche

1. Dans « Administration › Inscription en ligne », le bureau **copie le lien du formulaire** (`https://adresse-du-site/#/inscription`)
   et le partage aux membres (groupe WeChat…). La page de connexion propose aussi « Créer mon compte ».
2. Le membre remplit sa fiche (les mêmes informations que le fichier Excel ci-dessous) et accepte que le bureau la consulte. **Aucun fichier
   n'est envoyé avec ce formulaire public**. Avec « Autre pays », le téléphone s'écrit avec son indicatif (+…). Le bouton « Envoyer mon
   inscription » ne s'active qu'une fois remplis tous les champs marqués * et la case cochée ; la page dit ce qui manque.
3. Il reçoit un **e-mail pour confirmer son adresse** et choisir son mot de passe (lien valable **7 jours**, une seule fois).
   Sans confirmation dans ce délai, l'inscription est supprimée automatiquement.
4. Une fois son mot de passe choisi, il arrive dans « Mon compte », qui lui demande la **dernière étape : son document officiel**
   (5 Mo au plus ; une photo plus lourde est réduite automatiquement par la page). Le document est contrôlé à l'envoi comme tous les
   autres (voir « Contrôle et suppression des documents »). Seul un compte à l'adresse confirmée peut donc déposer un fichier.
5. Le bureau ouvre le document depuis l'onglet « En attente » (« inscrit en ligne »), le compare à la fiche, puis **valide** ou
   **refuse** le compte. « Valider » n'apparaît qu'une fois l'adresse confirmée et le document reçu. Le membre est prévenu par e-mail.

Le lien partagé est **le même pour tous** et ne numérote personne. Chaque inscrit reçoit ensuite son propre lien, personnel et à usage
unique, par e-mail. Les autres membres ne voient jamais la fiche d'un inscrit (e-mail, téléphones, document…) : seul le bureau la voit ; d'un candidat,
ils ne voient que ce que présente le bulletin (nom, programme, établissement, ville).

Confirmer une adresse ne prouve pas que la personne est membre : **tant que le bureau n'a pas validé le compte**, seule la page « Mon compte »
s'ouvre. Les scrutins, les candidats, les résultats et les procès-verbaux restent masqués.

Protections du formulaire, ouvert à tous :
- **Même réponse** pour une adresse déjà inscrite et pour une nouvelle : le site ne révèle à personne qui est inscrit. Rien ne change
  pour le compte existant ; son titulaire reçoit un e-mail qui le prévient, sans aucun lien (rien pour un compte refusé).
- L'e-mail de confirmation ne reprend **rien de ce que le visiteur a écrit** (ni son nom) : le formulaire ne peut pas servir à envoyer
  des messages à des inconnus.
- **Limites** : 60 inscriptions par réseau et 3 par adresse en 15 minutes ; seules comptent les fiches valables
  (un formulaire incomplet ne compte pas). Au plus **500 inscriptions non confirmées** en même temps : au-delà, le visiteur est invité
  à réessayer plus tard, et une alerte s'affiche au bureau.
- Le bureau peut **supprimer une inscription jamais confirmée** (bouton « Supprimer l'inscription ») ; un compte activé ne se supprime pas.

Sans boîte d'envoi configurée (`SMTP_…`), le site prévient le visiteur que le bureau lui transmettra le lien : le bureau clique
« Renvoyer le lien d'activation » et copie le message affiché.

#### Fichier Excel ou ajout à la main, par le bureau

1. Dans « Administration › Ajouter des membres », le bureau télécharge le **modèle Excel** (`AESGB-membres.xlsx`)
   et le partage aux membres (groupe WeChat…). Une ligne par membre : nom, e-mail, profil (**Étudiant** / **Stagiaire** / **Autre**,
   liste déroulante ; « Autre » demande une **précision** obligatoire, ex. chercheur : Excel bloque la ligne tant qu'elle manque), établissement (en anglais ou en chinois), ville (Beijing par défaut), **téléphone principal** ;
   facultatifs : téléphone secondaire, WeChat, matricule ou n° de stagiaire. Un onglet « Mode d'emploi » explique tout.
2. Le bureau **importe le fichier rempli**. S'il y a la moindre erreur (e-mail invalide, téléphone manquant, e-mail en double…),
   **aucun compte n'est créé** et chaque erreur est indiquée avec son numéro de ligne : on corrige et on réimporte.
   Les adresses déjà inscrites sont ignorées : on peut réimporter un fichier complété au fil des arrivées.
   Fichier `.xlsx` de **15 Mo** au plus (300 membres pèsent environ 30 Ko : seules des photos collées dans le classeur l'alourdissent).
   Au-delà de **300 nouveaux membres**, faites plusieurs fichiers : leurs e-mails partent pendant l'import.
3. Les comptes créés ne sont **pas encore activés** : ils n'ont **aucun mot de passe**. À l'AESGB, ils sont aussi **en attente** :
   après l'activation, le membre envoie son document depuis « Mon compte », puis le bureau valide son compte (sans document exigé,
   `document_membre` à `false`, ils sont validés d'emblée). Chaque membre reçoit **par e-mail un lien d'activation** personnel (valable **7 jours**, utilisable **une seule fois**)
   et choisit lui-même son mot de passe. **Le bureau ne connaît jamais le mot de passe d'un membre** et ne voit pas les liens
   envoyés par e-mail.
4. Si l'e-mail d'un membre ne peut pas partir (adresse refusée, envoi non configuré), le bureau télécharge un fichier
   (**disponible une seule fois**) qui ne contient que ces membres-là : leur lien, un **message prêt à copier** (WeChat, SMS)
   et un **lien WhatsApp** vers leur numéro guinéen. Gardez-le pour vous et **supprimez-le dès que les liens sont transmis** : qui
   l'obtient peut activer ces comptes à la place des membres. Dans la liste des membres, « non activé » indique ceux qui n'ont pas encore
   choisi leur mot de passe.

Un retardataire peut aussi être ajouté **à la main** (« Ajouter un membre à la main ») : le lien part par e-mail ; s'il n'a
pas pu partir, le message à copier s'affiche une fois, avec un bouton « Copier » et un bouton « Envoyer sur WhatsApp ».

Un membre **non activé** qui n'a rien reçu (ou dont le lien a expiré) : bouton « Renvoyer le lien d'activation » dans la liste
des membres. L'ancien lien cesse de fonctionner. Ce bouton n'existe pas pour un compte déjà activé : le bureau n'a **aucun
moyen** de changer ou de connaître le mot de passe d'un membre. Le membre peut aussi demander lui-même un nouveau lien avec
« Mot de passe oublié ».

#### Envoi des liens d'activation : quel canal ?

| Canal | Comment | Remarques |
|-------|---------|-----------|
| **E-mail** (automatique) | Boîte d'envoi de l'association configurée dans `.env` (`SMTP_…`) | Gratuit, et **indispensable** pour « Mot de passe oublié ». N'importe quel fournisseur convient (Gmail avec un « mot de passe d'application », QQ Mail, 163…) ; chaque membre utilise l'adresse de son choix. Les membres doivent vérifier les courriers indésirables. |
| **WeChat** (manuel) | Bouton « Copier le message », puis coller en conversation privée | Gratuit, tout le monde l'utilise à Beijing. |
| **WhatsApp** (semi-manuel) | Lien « Envoyer sur WhatsApp » : ouvre la conversation avec le numéro guinéen, message déjà écrit | Gratuit. WhatsApp ne fonctionne pas en Chine sans VPN ; utile pour les membres en Guinée. |
| **SMS** (manuel) | Coller le message dans un SMS depuis le téléphone du bureau | Un envoi automatique demanderait un fournisseur payant : en Chine (Aliyun, Tencent Cloud), la « signature » SMS exige un enregistrement d'entreprise ; vers la Guinée, environ 0,2 à 0,4 $ par SMS (Twilio…). |


- **Téléphones** : tout numéro valide est accepté, quel que soit le pays. Dans le fichier Excel, un numéro sans indicatif
  est reconnu guinéen (9 chiffres) ou chinois (11 chiffres) ; sinon il faut l'écrire avec « + » (ex. +33 6 12 34 56 78).
- **Établissement** : le formulaire propose une liste d'une centaine d'universités chinoises en anglais et en chinois
  (« Peking University · 北京大学 », `public/assets/js/universities.js`) ; un lieu de stage s'écrit librement.
- **Doublons** : un compte qui partage un matricule, un téléphone, un WeChat ou un nom (quel que soit l'ordre des mots, les majuscules
  et les accents) avec un autre est signalé au bureau
  (« ⚠ Doublon possible »), pour éviter qu'une même personne vote deux fois.
- Le bureau peut **refuser** (retirer le droit de vote à) un membre, puis le **valider** à nouveau.
- Seuls les membres **validés** peuvent voter ou se porter candidats.
- **Mot de passe oublié** (par e-mail, sans intervention du bureau) :
  1. sur la page de connexion, le membre clique « Mot de passe oublié ? » et saisit **l'adresse e-mail de son compte**
     (celle où il a reçu son lien d'activation) ;
  2. il reçoit un **lien de réinitialisation**, valable **30 minutes** et utilisable **une seule fois** ;
  3. il ouvre le lien et choisit son nouveau mot de passe : c'est à ce moment seulement que l'ancien cesse de fonctionner,
     et que ses sessions ouvertes sont déconnectées. Il reçoit ensuite un e-mail l'avertissant du changement.

  **Tant que le lien n'a pas servi, l'ancien mot de passe reste valable** : si le membre s'en souvient entre-temps, il se
  connecte normalement et ignore l'e-mail. Il n'y a jamais deux mots de passe valables en même temps. Une nouvelle demande
  annule le lien précédent. Un compte jamais activé reçoit un nouveau lien d'activation.

  **Adresse sans compte** (faute de frappe, autre adresse) : aucun e-mail n'est envoyé, et le site affiche exactement le
  même message, pour ne révéler à personne qui est inscrit. Ce message invite le membre qui ne reçoit rien à vérifier qu'il
  a saisi l'adresse utilisée à la création du compte, ou à contacter le bureau.

  Plus tard, un code par SMS pourrait compléter l'e-mail ; il n'est pas prévu : il est payant (fournisseur SMS) et moins sûr
  (un numéro peut être détourné par duplication de carte SIM).

### 2. Postes à pourvoir
À la création d'un scrutin, le bureau choisit **ses postes** : intitulé et **nombre de sièges** de chacun.
Un scrutin peut porter sur un seul poste (« Président », 1 siège), sur plusieurs postes (tout le bureau le même jour :
le bouton « Bureau complet » propose les 7 postes des statuts, modifiables), ou sur un poste à plusieurs sièges
(« Commissaires aux comptes », 2 sièges). Si les postes sont élus à des dates différentes, on crée un scrutin par date.

- Chaque membre peut se porter candidat à **un poste par scrutin** ; le bureau accepte ou refuse.
- Sur le bulletin, il y a une rubrique par poste : un candidat (ou jusqu'à N pour N sièges), ou **vote blanc**. Le compteur indique les postes remplis. Chaque poste exige une réponse explicite.
- Le numéro précédé de # identifie la candidature pour ce tour dans le bulletin, le résumé, les résultats et le PDF. Deux homonymes ont deux numéros différents. La commission communique les numéros aux électeurs avant chaque tour.
- Les postes pourvus par nomination ne passent pas par l'application.

### 3. Déroulement d'un scrutin
Chaque scrutin passe automatiquement par ces phases, selon les dates fixées à sa création :

| Phase | Ce qui se passe |
|-------|-----------------|
| **Candidatures** (facultative) | Les membres validés déposent leur candidature avec leur programme. Ils peuvent la retirer jusqu'à la date limite. |
| **Campagne** | Plus de nouvelles candidatures. Le bureau termine l'examen (accepter / refuser avec un motif) et peut inscrire directement un membre validé. |
| **Vote** | La liste des candidats **et la liste des votants** sont **figées** : seuls les membres validés avant l'ouverture votent, et le bureau ne peut en refuser aucun jusqu'à la clôture. Chaque membre vote une seule fois. Le **nombre d'inscrits** est enregistré à l'ouverture : une validation pendant le vote ou un refus après la clôture ne modifient plus les résultats ni leur empreinte. Seule la **participation** est visible : aucun résultat partiel, même pour le bureau. |
| **Terminé** | Les résultats deviennent **visibles par les comptes validés** (membres et bureau, une fois connectés ; rien n'est publié hors du site : la proclamation et la diffusion du procès-verbal signé suivent les statuts), avec un **procès-verbal** comme pour une élection sur papier : inscrits, votants, abstentions, bulletins blancs, bulletins nuls (toujours 0 en ligne : le système n'accepte que des bulletins valides), suffrages exprimés. Pour un poste à N sièges, les N candidats ayant le plus de voix sont élus ; une égalité pour le dernier siège est signalée sans désigner de gagnant (le bureau applique les statuts). Un scrutin qui a reçu des votes ne peut plus être supprimé : ses résultats font partie des archives. |

Seules les candidatures **acceptées** apparaissent sur le bulletin de vote.

**Condition d'ancienneté.** À l'AESGB, un candidat doit être en Chine depuis au moins un an **au jour de l'ouverture du vote**
(un an jour pour jour suffit, à l'heure de Beijing). La règle est la même pour tous les profils.
La date figure dans la fiche du membre (colonne facultative du fichier Excel) et seul le bureau la modifie. L'application refuse
la candidature, l'acceptation ou l'inscription directe si la date manque ou est trop récente ; voter reste possible. La durée et
la date prise en compte se règlent dans `organisation.json`. Il s'agit de la **première** admission :
changer d'université ou commencer un master ne remet pas le compteur à zéro. Les autres conditions des statuts sont vérifiées par le bureau,
qui accepte ou refuse chaque candidature.

**Document officiel.** Ce même document prouve cette date. À l'AESGB, chaque membre l'a déjà envoyé pour faire valider son compte ;
s'il a été supprimé depuis (voir ci-dessous), le candidat en envoie un nouveau depuis « Mon compte ». Sans lui, aucune candidature
n'est possible. Le bureau l'ouvre depuis la page du scrutin, le compare à la date déclarée, puis accepte ou refuse. Le document est
**verrouillé** dès le dépôt de la candidature : ni le membre ni le bureau ne peuvent le changer, sauf si la candidature est refusée
ou retirée.

**Contrôle et suppression des documents.** Chaque fichier est lu en entier avant d'être accepté ; un PDF abîmé, protégé par un mot de
passe, ou contenant un script, une autre action cachée ou un fichier joint est refusé ; une photo est réécrite, sans sa position GPS ni aucune autre donnée
cachée. Si l'antivirus du serveur est installé (variable `CLAMAV`), il analyse le fichier à l'envoi et avant chaque ouverture.
L'application **supprime elle-même** les documents un certain nombre de jours après la clôture du dernier scrutin
(`suppression_documents_jours` dans `organisation.json` : 90 à l'AESGB), s'ils ont été envoyés avant cette clôture et si aucun autre
scrutin n'est en préparation. Le bureau peut aussi en supprimer un plus tôt. Vos copies extérieures du dossier `data/uploads/` restent
à supprimer à la main.

**En cas de doute sur un membre**, le bureau clique sur « Demander un justificatif » dans « Administration » et indique un motif.
Le membre reçoit un e-mail et voit la demande sur le site. Il envoie le document **dans l'application** (« Mon compte »), jamais par e-mail ; la demande disparaît quand il envoie son document, ou si le bureau l'annule.
Demandes et motifs sont inscrits au journal. **Le droit de vote d'un membre déjà validé n'est pas suspendu** : si le document manque ou ne convient pas,
c'est au bureau de refuser le compte, **avant l'ouverture du vote** (ensuite, la liste des votants est figée : le refus est bloqué jusqu'à la clôture).

### 4. Pendant et après le vote
- **Rappels** : sur la page du scrutin, le bureau envoie un e-mail d'annonce à tous les membres avant le vote,
  puis une relance aux seuls membres qui n'ont pas encore voté. Un message prêt à copier est fourni pour le groupe
  WeChat ou WhatsApp. On sait qui a voté (participation), jamais pour qui.
- **Procès-verbal PDF** : après la clôture, un PDF à imprimer et signer (président de séance, secrétaire, assesseurs).
  Il reprend le procès-verbal et les résultats par poste, et porte une **empreinte des résultats** (SHA-256), aussi affichée
  sur le site : une copie modifiée ne correspondrait plus. Les noms peuvent y être écrits en lettres latines (pular compris), grecques ou
  cyrilliques et en chinois ; pour une autre écriture (arabe, N'Ko…), le bureau est averti sur la page du scrutin.
- **Second tour en un clic** : en cas d'égalité pour le dernier siège, le bureau crée un second tour avec les seuls
  candidats à égalité, pour les sièges restants. Leurs noms et leur liste sont figés dès la création.
  Le bouton **Voir le départage** ouvre le scrutin existant, même après sa clôture.
  Si les candidats restent à égalité, créez le départage suivant depuis les résultats du dernier tour.
  Pour reprogrammer un départage avant son ouverture, supprimez le scrutin à venir puis recréez-le depuis le poste d’origine.
  Voir [la procédure de mise à jour](docs/DEPLOIEMENT.md#10-mettre-à-jour-lapplication) pour les anciennes bases.
- **Après la clôture, sans action du bureau** : en moins d'une minute, l'application réécrit la base et vérifie que le journal
  temporaire est vide (secret du vote), puis crée la **sauvegarde finale**, la relit pour la vérifier et supprime la copie faite pendant
  le vote. Si une de ces opérations échoue, une **alerte rouge** s'affiche en haut de « Administration », une ligne est inscrite au
  journal et l'application réessaie toutes les 15 secondes. Laissez donc le serveur allumé, et regardez le journal après la clôture.

### 5. Fiches des membres
Le membre corrige lui-même ses téléphones et son WeChat (« Mon compte »). Le bureau corrige toute la fiche
(nom, e-mail de connexion, profil, établissement…) avec le bouton « Modifier » ; chaque modification est journalisée
avec l'ancienne et la nouvelle valeur. L'e-mail d'un compte activé demande une double validation (voir ci-dessous).

### 6. Journal du bureau
Toutes les décisions de l'administration sont inscrites dans un **journal** (page Administration) : comptes créés,
validés ou refusés, liens d'activation renvoyés, fiches modifiées, scrutins créés, clôturés ou supprimés,
candidatures acceptées ou refusées, rappels envoyés, documents officiels consultés, demandés ou supprimés. Chaque ligne indique la date
et l'auteur (« Système » pour les opérations automatiques). Une décision et sa ligne sont enregistrées **ensemble ou pas du tout**. **Les votes n'y figurent jamais**,
et le journal ne peut être ni modifié ni effacé depuis l'application : l'élection reste vérifiable après coup.
Chaque membre du bureau le lit dans sa propre langue (français ou anglais).

**Un compte par membre du bureau.** Pour que le journal dise *qui* a fait quoi, chaque membre du bureau reçoit son propre
compte administrateur. Ces comptes se gèrent depuis le serveur uniquement (aucune page web ne permet d'en créer) :

```bash
npm run admin -- create prenom.nom@exemple.org "Prénom Nom"   # mot de passe provisoire affiché une fois (à changer à la connexion)
npm run admin -- list
npm run admin -- disable prenom.nom@exemple.org               # fin de mandat : le journal garde son nom
```

Une fois les comptes nommés créés, désactivez le compte administrateur initial (`ADMIN_EMAIL`).

### 7. Double validation
Deux décisions peuvent priver un membre de son vote. Un administrateur les **demande** avec un motif, un **autre** les
**confirme** ou les refuse dans « Administration » :

- **clore un vote avant la date prévue** ;
- **changer l'adresse e-mail** d'un compte activé, ou de tout membre de la liste des votants pendant un vote.

Rien ne change avant la confirmation : le vote continue, et le membre garde son adresse. Son auteur peut annuler la demande, mais
pas la confirmer. Sans réponse, elle expire après 7 jours. Demandes, confirmations et refus sont au journal, avec les deux noms et le motif.

Il faut donc **au moins deux administrateurs actifs**, chacun avec son propre compte : créez-les avant l'élection. Corriger l'adresse
d'un compte jamais activé (faute de frappe à l'inscription) reste immédiat en dehors d'un vote.

## Captures d'écran

| | |
|---|---|
| ![Inscription en ligne](docs/captures/inscription.png) | ![Inscriptions à valider](docs/captures/inscriptions-a-valider.png) |
| *Le membre remplit lui-même sa fiche, sans aucun fichier* | *Le bureau valide chaque compte, une fois l'adresse confirmée et le document reçu* |
| ![Administration : comptes des membres](docs/captures/administration-membres.png) | ![Gestion des candidatures](docs/captures/gestion-candidatures.png) |
| *Le bureau crée les comptes (fichier Excel ou à la main)* | *Examen des candidatures, poste par poste* |
| ![Ma candidature](docs/captures/ma-candidature.png) | ![Bulletin de vote](docs/captures/vote.png) |
| *Le membre voit la décision du bureau et son motif* | *Bulletin à plusieurs postes, vote blanc possible* |
| ![Résultats et procès-verbal](docs/captures/resultats.png) | ![Results in English](docs/captures/results-english.png) |
| *Résultats, procès-verbal et empreinte* | *La même page en anglais* |
| ![Journal du bureau](docs/captures/journal-du-bureau.png) | ![Dernière étape : le document](docs/captures/document-mon-compte.png) |
| *Journal du bureau : chaque décision, jamais les votes* | *Adresse confirmée : « Mon compte » demande le document officiel* |

## Adapter l'application à un autre organisme

L'identité de l'organisme est regroupée dans **`organisation.json`**, à la racine. Pour un autre organisme,
on modifie ce fichier (ou on en indique un autre avec la variable `ORGANISATION_FILE`), sans toucher au code :

| Clé | Rôle | Exemple (AESGB) |
|-----|------|-----------------|
| `sigle`, `nom` | En-tête du site (toujours dans la langue par défaut de l'organisme), e-mails, fichiers Excel | `AESGB`, « Association des Étudiants et Stagiaires Guinéens de Beijing » |
| `instance` | Nom de l'instance dirigeante dans les textes | `bureau` (« le bureau (AESGB) ») |
| `contact` | `email` et `wechat` **publics** : bouton « Contacter le bureau » sur la page de connexion (vides = pas de bouton). L'e-mail sert aussi d'adresse au premier administrateur si `ADMIN_EMAIL` est vide | `admin@aesgb.site` |
| `logo` | Image `.png` ou `.jpg` placée dans `public/assets/img/` : en-tête du site, icône de l'onglet et procès-verbal (vide = aucun logo) | `logo-aesgb.jpg` |
| `couleurs` | Couleur principale et bandeau du haut | vert, et rouge-jaune-vert |
| `ville_par_defaut` | Ville proposée (vide = ville obligatoire) | `Beijing` |
| `pays_demande` | `true` : chaque fiche indique le **pays de résidence** du membre, choisi dans la liste des 249 pays et territoires de la norme ISO 3166-1 (noms dans la langue de chacun, fournis par Node : aucun nom écrit dans le code) ; colonne « Pays » dans le fichier Excel, où l'on écrit le nom ou le code à deux lettres. Le pays s'affiche après la ville | `false` (pas demandé) |
| `pays_par_defaut` | Pays présélectionné, en code à deux lettres (vide = chacun choisit) ; pris aussi quand la case Excel est vide | vide (ex. `CN`) |
| `profils` | Profils des membres, un ou plusieurs, au choix : une clé (minuscules, sans accent) et un libellé. Ne retirez pas un profil déjà utilisé par des membres | Étudiant / Stagiaire / Autre |
| `profils_a_preciser` | Clés des profils trop généraux, pour lesquels une précision est obligatoire (liste vide = aucun) | `["other"]` : « Autre (chercheur) » |
| `etablissement` | Libellé du champ « établissement » | « Établissement (université ou lieu de stage) » |
| `etablissements_suggeres` | Fichier de suggestions dans `public/assets/data/` (vide = aucune) | `etablissements-chine.json` (101 universités, anglais et chinois) |
| `aide_etablissement` | Texte d'aide du champ | « Tapez en anglais ou en chinois… » |
| `aide_nom` | Texte grisé dans le champ « Nom complet » : comment écrire son nom (vide = aucun) | « Comme écrit sur votre passeport » |
| `whatsapp_exclus` | Indicatifs vers lesquels on ne propose pas de lien WhatsApp | `+86` (WhatsApp bloqué en Chine) |
| `pays_telephone` | Indicatifs proposés (le 1er pour le téléphone principal, le 2e pour le secondaire) | Guinée +224, Chine +86 |
| `fuseau_horaire` | Heure des e-mails, du procès-verbal et du journal, et jour d'ouverture du vote pour l'ancienneté des candidats | `Asia/Shanghai` |
| `anciennete_candidat` | Ancienneté exigée pour **être candidat** (jamais pour voter) : `mois` (0 = aucune condition) et `depuis`, le nom de la date prise en compte | 12 mois depuis la « Date d'arrivée en Chine (première admission) » |
| `inscription_en_ligne` | `true` : formulaire d'inscription public (`#/inscription`), comptes validés ensuite par le bureau ; `false` : seul le bureau crée les comptes | `true` |
| `document_membre` | `true` : chaque compte reste **en attente** tant que le membre n'a pas envoyé son document officiel, et le bureau ne peut pas le valider sans lui ; `false` : les comptes créés par le bureau sont validés d'emblée | `true` |
| `documents_acceptes` | Liste des documents acceptés, affichée aux membres | lettre d'admission, carte d'étudiant, badge… |
| `matricule` | Libellé du champ « numéro de membre » (facultatif) | « Matricule (学号) ou n° de stagiaire » |
| `document_candidat` | `true` : un document officiel (PDF ou image) est exigé pour **être candidat** ; `false` : non | `true` |
| `suppression_documents_jours` | Documents des membres supprimés automatiquement ce nombre de jours après la clôture du dernier scrutin (0 = jamais : le bureau les supprime lui-même) | `90` |
| `postes_proposes` | Postes pré-remplis par le bouton « Bureau complet » | les 7 postes des statuts |
| `langues`, `langue_par_defaut` | Langues proposées aux membres, et celle utilisée par défaut | `["fr", "en"]`, `fr` |
| `mots_de_passe_interdits` | Mots propres à l'organisme qu'un mot de passe ne peut pas être (en plus du sigle, de la ville et des pays des téléphones) | Conakry, Pékin… |

Chaque texte peut être écrit dans une seule langue (`"bureau"`) ou dans chacune : `{ "fr": "bureau", "en": "executive board" }`.

Les durées et les limites (validité des liens, taille des fichiers, limites du formulaire d'inscription…) se règlent au même
endroit pour tous, dans `src/config/index.js` : les pages, les e-mails et les fichiers Excel les lisent de là.

À adapter aussi si besoin : le texte des e-mails (`src/services/mail.service.js`). Un fichier `organisation.json` invalide empêche
le démarrage, avec un message clair, plutôt que d'afficher un site cassé.

## Langues

L'interface, les messages d'erreur, les e-mails, le procès-verbal PDF et les fichiers Excel existent en **français** et en **anglais**.

- Chaque visiteur voit d'abord la langue de son navigateur (sinon `langue_par_defaut`), et peut en changer avec le menu en haut de page.
- Le choix est **enregistré sur le compte** : le membre retrouve sa langue sur tous ses appareils, et ses e-mails arrivent dans cette langue.
  Tant qu'un membre n'a pas choisi (compte tout juste créé), ses e-mails sont envoyés dans toutes les langues de l'organisme.
- Le procès-verbal et les fichiers Excel sont produits dans la langue de la personne qui les télécharge.
- Le **journal du bureau** se lit lui aussi dans la langue de chaque lecteur : chaque entrée est enregistrée une fois pour toutes,
  sous une forme traduisible, et seul l'affichage change. Rien n'est réécrit, le registre reste fidèle.
- Restent dans la langue où ils ont été saisis : les titres des scrutins, programmes, noms, motifs de refus…

**Ajouter une langue** : le français est la langue source, chaque texte français sert de clé. Il suffit de copier
`public/assets/js/locales/en.js` (interface) et `src/i18n/en.js` (serveur) sous le code de la nouvelle langue, de traduire les valeurs,
puis de la déclarer dans `public/assets/js/i18n.js` et `src/i18n/languages.js`. Le test `tests/i18n.test.js` signale tout texte oublié.

## Organisation du projet

```
aesgb-vote/
├── src/                        # Serveur (Node.js / Express)
│   ├── server.js               # Point d'entrée : démarre le serveur
│   ├── app.js                  # Assemble l'application Express
│   ├── config/
│   │   └── index.js            # Configuration (variables d'environnement)
│   ├── database/
│   │   ├── migrations/         # Structure des tables, version par version
│   │   │   ├── 001_initial.sql
│   │   │   ├── 002_stagiaires.sql  # Profil étudiant / stagiaire
│   │   │   ├── 003_telephones.sql  # Téléphone secondaire et WeChat
│   │   │   ├── 004_mot_de_passe_oublie.sql  # Demandes de nouveau mot de passe
│   │   │   ├── 005_secret_du_vote.sql  # Bulletins et participations sans ordre d'insertion
│   │   │   ├── 006_comptes_crees_par_le_bureau.sql  # Comptes créés par le bureau
│   │   │   ├── 009_langue_des_membres.sql, 010_journal_multilingue.sql  # Français et anglais
│   │   │   ├── 011_inscrits_figes.sql, 012_sessions_revoquees.sql       # Effectif arrêté, déconnexion réelle
│   │   │   ├── 013_liens_par_email.sql  # Activation et réinitialisation par lien
│   │   │   ├── 014_profils_libres_et_anciennete.sql  # Profils libres, ancienneté des candidats
│   │   │   ├── 015_precision_du_profil.sql  # Précision du profil « Autre »
│   │   │   ├── 016_demande_de_justificatif.sql  # Justificatif demandé en cas de doute
│   │   │   ├── 017_double_validation.sql       # Demandes à confirmer par un second administrateur
│   │   │   ├── 018_apres_la_cloture.sql        # Contrôles et sauvegarde finale après la clôture
│   │   │   ├── 019_inscription_en_ligne.sql    # Comptes inscrits en ligne par les membres eux-mêmes
│   │   │   ├── 022_empreinte_candidatures.sql  # Numéros des candidats dans les nouvelles empreintes
│   │   │   ├── 021_second_tour.sql            # Un départage par poste d’origine
│   │   │   ├── 020_pays.sql                    # Pays de résidence (si l'organisme le demande)
│   │   │   ├── 007_postes_et_vote_blanc.sql         # Postes, sièges, vote blanc, liste des votants arrêtée
│   │   │   └── 008_journal_du_bureau.sql            # Journal des actions du bureau
│   │   ├── migrate.js          # Applique les migrations manquantes au démarrage
│   │   ├── connection.js       # Connexion SQLite + transactions
│   │   └── seed.js             # Création du compte administrateur initial
│   ├── routes/                 # Définition des URL de l'API
│   │   ├── index.js
│   │   ├── auth.routes.js
│   │   ├── election.routes.js
│   │   └── admin.routes.js
│   ├── controllers/            # Lecture des requêtes, validation, réponses
│   │   ├── auth.controller.js
│   │   ├── election.controller.js
│   │   └── admin.controller.js
│   ├── services/               # Logique métier et accès aux données
│   │   ├── user.service.js     # Membres
│   │   ├── election.service.js # Phases, candidatures, vote
│   │   ├── member.service.js   # Comptes créés par le bureau : modèle Excel, import, fichier des liens non envoyés
│   │   ├── mail.service.js     # Envoi des identifiants par e-mail, message à copier, lien WhatsApp
│   │   ├── audit.service.js    # Journal des actions du bureau
│   │   ├── report.service.js   # Procès-verbal PDF et empreinte des résultats
│   │   ├── link.service.js     # Liens à usage unique : activation, mot de passe oublié
│   │   ├── approval.service.js # Double validation : demander, confirmer, refuser
│   │   ├── document.service.js # Justificatifs : contrôle, stockage, lecture, suppression
│   │   ├── inspect.service.js  # Lance le contrôle d'un fichier dans un processus séparé
│   │   ├── antivirus.service.js # Analyse par l'antivirus du serveur (ClamAV)
│   │   ├── backup.service.js   # Sauvegarde vérifiée de la base
│   │   └── upkeep.service.js   # Opérations automatiques : après la clôture, suppression des documents, alertes
│   ├── fonts/                  # Polices du procès-verbal : Noto Sans (latin, grec, cyrillique) et Noto Sans SC (chinois), licence OFL
│   ├── workers/inspect.js      # Processus séparé, aux droits limités : lit en entier les PDF, images et fichiers Excel
│   ├── i18n/                   # Traductions du serveur (en.js) et langue de chaque requête
│   ├── middlewares/            # Traitements communs à toutes les requêtes
│   │   ├── auth.js             # Utilisateur connecté, droits admin
│   │   ├── security.js         # En-têtes de sécurité, protection CSRF (origine des requêtes)
│   │   ├── rateLimiter.js      # Limites de tentatives (par compte et par adresse IP)
│   │   ├── upload.js           # Réception des fichiers envoyés
│   │   └── errorHandler.js     # Gestion centralisée des erreurs
│   └── utils/
│       ├── http.js             # Erreurs HTTP, nettoyage des données
│       ├── dates.js            # Dates à l'heure de l'organisme
│       ├── memberData.js       # Contrôle des fiches (formulaire et Excel)
│       ├── print.js            # Écriture d'un texte dans un PDF, quel que soit son alphabet
│       ├── phone.js            # Vérification des numéros (+224 / +86 / autre)
│       ├── countries.js        # Pays de résidence : codes ISO 3166-1, noms et lecture d'un nom écrit
│       ├── session.js          # Cookie de session (JWT)
│       ├── queue.js            # Connexions et activations : une à la fois, sans ceux qui sont partis
│       ├── passwords.js        # Mots de passe trop faciles à deviner
│       ├── permissions.js      # Droits des fichiers de données, corrigés au démarrage (Linux, macOS)
│       └── secret.js           # Clé de signature des sessions
│
├── public/                     # Interface web (envoyée au navigateur)
│   ├── index.html
│   └── assets/
│       ├── data/               # Suggestions d'établissements
│       ├── img/                # Logo de l'organisme
│       ├── css/style.css       # Styles (couleurs de la Guinée)
│       └── js/
│           ├── main.js         # Point d'entrée + navigation
│           ├── api.js          # Appels au serveur
│           ├── state.js        # Utilisateur connecté, identité de l'organisme
│           ├── i18n.js         # Langue de l'interface, t() pour traduire
│           ├── locales/en.js   # Traduction anglaise de l'interface
│           ├── utils.js        # Fonctions utilitaires
│           ├── universities.js # Suggestions d'établissements (fichier choisi dans organisation.json)
│           ├── components/     # Éléments réutilisables (menu, alertes, justificatif)
│           └── views/          # Pages : connexion, scrutins, vote, admin, compte
│
├── tests/
│   ├── second-tour.test.js     # Départages par poste et migration depuis la version 20
│   ├── api.test.js             # Tests automatiques de l'API
│   ├── inscription.test.js     # Inscription en ligne avec la configuration réelle de l'AESGB
│   ├── organisation-variante.js # Copie temporaire de organisation.json avec quelques réglages changés
│   ├── i18n.test.js            # Traductions complètes, langue de chaque membre
│   ├── security.test.js        # Mot de passe administrateur, en-têtes, origine des requêtes
│   ├── audit.test.js           # Points relevés par les relectures internes (secret du vote dans le fichier, inscrits figés…)
│   ├── campus.test.js          # Tous les membres derrière une seule adresse IP
│   ├── robustesse.test.js      # Relecture avant audit : requêtes mal formées, mots de passe faibles, durées de réponse
│   ├── secret.test.js          # Secret du vote : contenu du fichier comparé pour d'autres ordres des votes, 900 votants
│   ├── journal.test.js         # Chaque décision du bureau et sa ligne au journal : ensemble, ou rien
│   ├── fichiers.test.js        # PDF, images et Excel piégés, antivirus, processus séparé
│   ├── cloture.test.js         # Après la clôture : sauvegarde finale, alertes, suppression des documents
│   ├── proces-verbal.test.js   # Noms chinois, pular… lisibles au procès-verbal ; bureau averti des autres
│   ├── repetition.js           # Scrutin complet avec le vrai serveur, puis restauration (npm run test:repetition)
│   ├── charge.js               # Essai de charge (npm run test:charge)
│   ├── navigateur.js           # Textes piégés, documents, réseau coupé, dans un vrai navigateur (npm run test:navigateur)
│   └── organisation.test.js    # Réutilisation par un autre organisme
├── docs/
│   ├── API.md                  # Référence de l'API
│   ├── AUDIT.md                # Dossier pour un audit de sécurité indépendant
│   ├── COMMISSION.md           # À décider et à signer avant l'ouverture du vote
│   ├── DEPLOIEMENT.md          # Mise en ligne pas à pas, sauvegardes, restauration
│   └── captures/               # Captures d'écran
├── data/                       # Créé au démarrage, non versionné :
│   ├── vote.db                 #   base de données
│   ├── backups/                #   sauvegardes de la base
│   └── uploads/                #   justificatifs (jamais accessibles publiquement)
├── .env.example                # Modèle de configuration
├── SECURITY.md                 # Signaler une faille de sécurité
├── organisation.json           # Identité de l'organisme (nom, couleurs, profils, postes…)
├── scripts/backup.js           # Sauvegarde de la base (npm run backup)
├── scripts/admin.js            # Comptes administrateurs nommés (npm run admin)
├── scripts/demo.js             # Démonstration avec des données fictives (npm run demo)
├── .editorconfig
├── .gitignore
├── package.json
└── README.md
```

Le serveur suit une architecture en couches :
**routes → contrôleurs → services → base de données**.
Chaque couche a un rôle précis, ce qui rend le code facile à lire, tester et faire évoluer.

## Configuration

Les paramètres se règlent dans le fichier `.env` (modèle : `.env.example`).

| Variable         | Rôle                                                        | Défaut           |
|------------------|-------------------------------------------------------------|------------------|
| `PORT`           | Port HTTP                                                   | `3000`           |
| `HOST`           | Adresse d'écoute : `127.0.0.1` si le proxy HTTPS est sur la même machine | toutes les adresses |
| `NODE_ENV`       | `production` une fois en ligne (cookies sécurisés)          | —                |
| `ADMIN_EMAIL`    | E-mail du premier administrateur                            | `contact.email` de organisation.json |
| `ADMIN_PASSWORD` | Mot de passe du premier administrateur                      | aléatoire, affiché une fois |
| `JWT_SECRET`     | Clé des sessions : à laisser vide (générée automatiquement dans data/) ; sinon 32 caractères au moins, une clé plus courte est refusée au démarrage | auto             |
| `DATA_DIR`       | Dossier de la base de données                               | `data`           |
| `CLAMAV`         | Antivirus du serveur : `/var/run/clamav/clamd.ctl` ou `127.0.0.1:3310` (une autre machine est refusée). Vide : documents non analysés, et le bureau en est averti | — |
| `TRUST_PROXY`    | Proxy HTTPS devant l'application (voir « Mise en ligne »)   | `loopback`       |
| `APP_URL`        | Adresse publique du site, écrite dans les liens envoyés. **Obligatoire en production** pour « Mot de passe oublié » | adresse de la requête (hors production) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Boîte d'envoi des liens (ex. `smtp.gmail.com` avec un mot de passe d'application, ou `smtp.qq.com` avec le « code d'autorisation » QQ). Sans `SMTP_HOST`, aucun e-mail n'est envoyé et « Mot de passe oublié » renvoie vers le bureau | — |

## Sécurité

- **Aucun mot de passe par défaut** : le code étant public, le premier administrateur reçoit `ADMIN_PASSWORD`, ou un mot de passe aléatoire à changer à la première connexion.
- Mots de passe hachés (bcrypt) ; session dans un cookie `httpOnly` / `SameSite=strict` (`Secure` en production).
- **Requêtes d'autres sites refusées** (contrôle de l'en-tête `Origin`, en plus des cookies `SameSite`), modifications en JSON uniquement.
- **En-têtes de protection** : CSP stricte (aucun script extérieur ni en ligne), anti-iframe, `nosniff`, `Permissions-Policy`, HSTS en production ;
  réponses de l'API jamais mises en cache.
- Connexion et « mot de passe oublié » : même réponse que l'adresse ait un compte ou non. Les durées sont rendues comparables (même calcul
  dans les deux cas, e-mail envoyé après la réponse) ; le test le vérifie par un seuil sur quelques mesures, pas pour toute requête.
- Limites de tentatives, par tranche de 15 minutes. En Chine, tout un campus partage souvent la même adresse IP :
  la protection se fait donc **par compte** : 10 échecs sur un même e-mail depuis une même adresse IP, 100 toutes adresses
  confondues. Quelqu'un qui connaît l'e-mail d'un électeur ne peut donc pas le bloquer depuis chez lui le jour du vote.
  Par adresse IP, seuls les échecs comptent, avec une limite qui suit le nombre d'inscrits (3 par membre, 200 au moins) : tous
  les membres peuvent se connecter ou activer leur compte en même temps depuis le Wi-Fi d'un campus. Une page rechargée pendant
  l'attente ne compte pas comme un échec et ne rallonge pas la file des autres. « Mot de passe oublié »
  reste limité à 60 demandes par adresse IP, car chacune peut envoyer un e-mail.
  « Mot de passe oublié » : 5 demandes au plus par adresse e-mail, ce qui empêche aussi d'inonder une boîte de messages.
- **Formulaire d'inscription public** (s'il est ouvert) : c'est la seule page où un inconnu peut créer une fiche, sans aucun fichier.
  Seules les fiches valables comptent dans les limites (60 par adresse IP, 3 par adresse e-mail, par tranche de 15 minutes), et au plus
  500 inscriptions non confirmées. Une fois l'adresse confirmée, le compte n'ouvre que « Mon compte », pour envoyer son document (même
  contrôle que les autres) : ni scrutins, ni candidats, ni résultats avant la validation par le bureau. L'e-mail envoyé ne contient aucun texte saisi par le visiteur. Un inconnu peut donc tout au plus remplir la liste
  « En attente » de fausses demandes, que le bureau supprime ou qui disparaissent après 7 jours.
- **Personne d'autre que le membre ne connaît son mot de passe** : il le choisit lui-même avec un lien d'activation, puis,
  s'il l'oublie, avec un lien de réinitialisation. Liens aléatoires (256 bits), à **usage unique**, de durée limitée
  (7 jours pour l'activation, 30 minutes pour la réinitialisation), un seul valable à la fois par membre ; la base n'en garde
  que l'empreinte (SHA-256) : une copie de la base ne permet pas de s'en servir. Le jeton est placé après le « # » de l'adresse :
  il n'apparaît ni dans les journaux du serveur, ni dans l'en-tête `Referer`.
- **Un seul mot de passe valable à la fois** : l'ancien reste valable jusqu'à ce que le nouveau soit choisi, puis cesse aussitôt.
- Changer son mot de passe **déconnecte les autres sessions** ouvertes, et le membre reçoit un **avis par e-mail** :
  si ce n'est pas lui, il le sait aussitôt.
- Si le bureau remplace l'adresse e-mail d'un membre, l'**ancienne adresse est prévenue** et les liens déjà envoyés sont annulés.
- **Se déconnecter révoque la session** côté serveur : une copie du cookie ne sert plus à rien.
- **Mots de passe faciles à deviner refusés** : mots courants, nom ou e-mail du membre, sigle et ville de l'organisme, pays de ses
  téléphones et mots choisis dans `organisation.json` (`mots_de_passe_interdits`), même suivis de chiffres, et chiffres seuls.
- Mots de passe limités à 72 octets UTF-8 (au-delà, bcrypt ignorerait la fin). Adresses e-mail acceptées dans tous les alphabets, sous une seule écriture : ni nom, ni commentaire, ni lettres jumelles dans le domaine.
- **Compte pas encore validé, ou refusé** par le bureau : aucun accès aux scrutins, candidats, résultats et procès-verbaux. **Administrateur désactivé** : plus aucun droit, immédiatement.
- **Fichiers envoyés lus dans un processus séparé** (PDF, images, Excel), un par un, sans accès à la base, aux secrets, à l'écriture ni aux
  autres programmes, avec 30 secondes et 384 Mo de mémoire JavaScript au plus. Un fichier piégé n'arrête que ce processus, pas le site.
  Excel : chaque partie est réellement décompressée, avec un plafond commun de 30 Mo (« bombe zip »), 5 000 lignes au plus.
  C'est une protection contre les pannes et les erreurs, pas un bac à sable complet : ces interdictions ne contiendraient pas une faille du code
  compilé de la bibliothèque d'images, et la mémoire du décodage n'est pas plafonnée (une image est limitée à 50 mégapixels).
- **Fichiers de données** (base, sauvegardes, justificatifs, clé des sessions) lisibles par le seul compte du serveur (Linux, macOS) : à leur
  création, et corrigés à chaque démarrage s'ils ont été copiés ou restaurés avec des droits trop larges.
- **E-mails chiffrés** jusqu'au serveur d'envoi : sans chiffrement possible, rien n'est envoyé.
- **E-mail refusé par la messagerie** (panne, limite d'envoi par heure) : les liens d'inscription et les décisions du bureau repartent seuls pendant
  un jour environ ; après trois refus de suite, le bureau est alerté en haut de « Administration ».
- **Justificatifs protégés** : stockés hors du site public, consultables par l'administration uniquement, dans une page qui n'autorise aucun script.
  Lus en entier avant d'être acceptés, analysés par l'antivirus du serveur s'il est installé, supprimés automatiquement après le délai choisi.
  Un contrôle et un antivirus réduisent le risque sans l'annuler : lisez les documents dans le navigateur, sans les télécharger.
- **Décisions du bureau et journal** : enregistrés dans une même transaction, jamais l'un sans l'autre.
- **Équité** : la liste des candidats ne peut plus être modifiée une fois le vote ouvert.
- **Un seul vote par membre**, garanti par une contrainte de la base de données. Si le réseau se coupe pendant l'envoi, la page dit que le vote est
  peut-être déjà enregistré et garde les choix ; le membre valide de nouveau, et un seul bulletin compte (le premier arrivé).
- **Secret du vote** : la table `participations` enregistre *qui* a voté, la table `ballots`
  *pour qui* — sans aucun lien entre les deux, ni dans les données, ni dans le fichier lui-même : après chaque vote,
  la base est réécrite dans l'ordre des clés et son journal (WAL) vidé, pour qu'aucune trace de l'ordre d'arrivée des
  bulletins ne subsiste. `tests/secret.test.js` le vérifie avec 900 votants, pendant le vote et dès la réponse à la clôture : les mêmes
  votes, remis dans d'autres ordres tirés au hasard, donnent un fichier au contenu identique, après normalisation de trois champs
  d'en-tête SQLite (12 octets, des compteurs d'écritures). Un tirage au hasard ne couvre pas tous les ordres possibles.
  **Limites** : une personne qui a accès au serveur et compare plusieurs copies prises pendant le vote, ou une copie prise à
  l'instant même d'un vote, peut retrouver un choix (voir « Limites connues » dans [docs/AUDIT.md](docs/AUDIT.md)). Le secret
  dépend donc aussi de la **confiance accordée à l'hébergeur et à la personne qui gère le serveur**.
  Si un autre programme lit `vote.db` au même moment (outil SQLite, sauvegarde), la réécriture est différée puis refaite
  automatiquement dès qu'il libère la base : **n'ouvrez jamais `vote.db` avec un autre programme pendant un vote**.
- **Ce que le bureau peut faire, et qui le voit** : l'administration crée les comptes mais ne connaît aucun mot de passe et
  ne peut ni en choisir ni en changer. Il lui reste un pouvoir : modifier l'adresse e-mail d'un compte (erreur de saisie).
  Pour un compte activé, ce changement demande **deux administrateurs** (double validation). Ensemble, ils pourraient détourner
  un compte en y mettant leur propre adresse puis en demandant un lien ; mais l'ancienne adresse est aussitôt prévenue, la modification est inscrite au journal (qui ne peut être ni modifié ni effacé depuis l'application),
  et le membre ne peut plus se connecter, ce qu'il remarque. Confiez l'administration à plusieurs personnes et relisez le
  journal après chaque scrutin.
- **Dépendances**. Relancez `npm audit --omit=dev` avant le déploiement. Certains composants indirects d’ExcelJS restent dépréciés, dont `glob`. Voir le [rapport de contrôle](AUDIT-1.1.0.md).
- Faille découverte ? Voir [SECURITY.md](SECURITY.md) : la signaler en privé, pas dans une discussion publique.

## Tests

```bash
npm test
```

Les tests automatisés (deux d'entre eux, sur les droits des fichiers, ne tournent que sous Linux et macOS) utilisent une base temporaire et vérifient notamment : inscription en ligne avec la configuration réelle de l'AESGB (formulaire public sans aucun fichier, document envoyé seulement après la confirmation de l'adresse, même réponse pour une adresse déjà inscrite, e-mails sans texte du visiteur même si le lien est redemandé, e-mails renvoyés et bureau alerté si la messagerie refuse, limites et plafonds, validation seulement après confirmation de l'adresse et réception du document, décision annoncée au membre, suppression des inscriptions jamais confirmées), un membre ne voit des autres que ce que présente le bulletin, un compte pas encore validé ou refusé ne voit aucun scrutin, création des comptes par le bureau (formulaire et import Excel, erreurs par ligne, adresses déjà inscrites ignorées, taille maximale des fichiers), aucun mot de passe avant l'activation, lien d'activation par e-mail (sans envoi réel) jamais montré au bureau, lien à usage unique et à durée limitée, fichier des liens non envoyés avec message prêt à copier et lien WhatsApp, nouveau lien d'activation refusé pour un compte activé, stagiaires, doublons signalés, scrutins à plusieurs postes et sièges, vote blanc, procès-verbal, égalité au dernier siège, liste des votants arrêtée à l'ouverture, procès-verbal PDF et noms dans plusieurs alphabets, rappels de vote, second tour, modification des fiches, journal du bureau, traductions complètes et langue de chaque membre (interface, erreurs, e-mails, journal du bureau), absence de mot de passe par défaut, en-têtes de sécurité, requêtes d'autres sites refusées, adaptation à un autre organisme (organisation.json), aucun résultat partiel pendant le vote, ordre des votes effacé jusque dans le fichier de la base, nombre d'inscrits figé à l'ouverture, aucun votant retiré pendant le vote, double validation, scrutins avec votes impossibles à supprimer, dates de vote cohérentes, réécriture différée si un autre programme lit la base, sauvegarde finale vérifiée et alertes après la clôture, suppression automatique des documents, décisions annulées si le journal ne peut pas être écrit ou si le disque est plein, vote accepté même si un autre programme écrit dans la base, blocage d'un compte impossible depuis une autre adresse, page rechargée pendant l'attente d'une connexion, clé des sessions jamais courte, session révoquée à la déconnexion, PDF, images et fichiers Excel piégés, antivirus (simulé), administrateurs nommés,
téléphone principal obligatoire, numéros de tous pays (guinéens, chinois fixes et portables, internationaux), identifiant WeChat facultatif, pays de résidence si l'organisme le demande (nom ou code accepté, fichier Excel, journal), établissement en anglais et en chinois, mot de passe oublié (ancien mot de passe valable jusqu'au bout, même réponse et aucun e-mail pour une adresse inconnue, lien précédent annulé, expiration), ancienne adresse prévenue, limite de tentatives par compte,
rejet des faux fichiers (justificatif, Excel), accès aux justificatifs, dépôt et examen des candidatures, respect des phases,
liste figée pendant le vote, interdiction du double vote, confidentialité des résultats et secret du bulletin.

## Faire évoluer la base de données

Ne modifiez jamais une migration existante une fois l'application en service. Ajoutez plutôt un fichier
`src/database/migrations/NNN_description.sql` (numéro suivant) : il sera appliqué automatiquement au prochain démarrage,
sans perte de données.

## Mise en ligne

Guide pas à pas pour un serveur Linux (Node, systemd, nginx, HTTPS, sauvegardes) : [docs/DEPLOIEMENT.md](docs/DEPLOIEMENT.md).
Sauvegarde de la base sans arrêter le site : `npm run backup` (copie dans `data/backups/`, garde les 30 dernières).
Pendant un vote, une seule copie est gardée (`vote-pendant-scrutin.db`), et la sauvegarde est reportée tant qu'il y a de 1 à 9 votants
(la copie déjà présente est gardée telle quelle) : comparer deux copies du même vote pourrait révéler le choix d'un membre.
Après la clôture, le serveur crée lui-même la sauvegarde finale. Les documents des membres ne sont pas dans ces sauvegardes.
Ce que la commission doit décider avant l'ouverture : [docs/COMMISSION.md](docs/COMMISSION.md).

- Hébergez l'application derrière **HTTPS**, avec `NODE_ENV=production`.
- **Proxy HTTPS** (nginx, Caddy…) : s'il est sur la même machine, rien à faire (`TRUST_PROXY=loopback` par défaut).
  S'il est sur une autre machine ou chez l'hébergeur, mettez `TRUST_PROXY=1`. Sans ce réglage, tous les visiteurs
  sembleraient venir de la même adresse IP et les limites de tentatives s'appliqueraient à tout le monde à la fois.
- Depuis la Chine, privilégiez un hébergeur accessible sans VPN
  (Alibaba Cloud, Tencent Cloud, ou un serveur à Hong Kong).
- Sauvegardez régulièrement le dossier `data/` (base `vote.db` **et** justificatifs `uploads/`).

Documentation de l'API : [docs/API.md](docs/API.md).

## Licence

Ce projet est distribué sous **licence MIT** (voir le fichier [LICENSE](LICENSE)) : chacun peut l'utiliser,
le copier, le modifier et le redistribuer librement, y compris pour un autre organisme, à condition de conserver
la mention de copyright et le texte de la licence. Le logiciel est fourni « tel quel », sans garantie.

Le **logo de l'AESGB** (`public/assets/img/logo-aesgb.jpg`) appartient à l'association et n'est pas couvert par la licence MIT :
remplacez-le par le vôtre, ou laissez `logo` vide dans `organisation.json`.

Les **polices Noto** (`src/fonts/`) gardent leur propre licence libre, la SIL Open Font License 1.1 : voir [OFL.txt](src/fonts/OFL.txt).

Vous utilisez cette application pour votre organisme ? Faites-le savoir en ouvrant une discussion sur le dépôt :
c'est la meilleure façon de soutenir le projet.
