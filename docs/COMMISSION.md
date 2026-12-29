# Avant l'ouverture du vote : ce que la commission décide et signe

Ce document s'adresse à la commission électorale, au bureau et à la personne qui gère le serveur. Le logiciel ne peut pas prendre ces
décisions à leur place. Remplissez-le **avant l'ouverture**, faites-le signer et joignez-le au procès-verbal.

**À savoir avant de signer.** Aucun écran ne montre qui a voté pour qui. Une copie de la base prise **entre deux votes** (le fichier est réécrit dans les millisecondes qui
suivent chacun), examinée seule, ne relie pas un électeur à son choix : un test le vérifie avec 900 votants, à trois compteurs d'écritures de
l'en-tête du fichier près. En revanche, **plusieurs copies comparées**, ou une copie prise à l'instant même d'un vote, peuvent révéler des choix
(docs/AUDIT.md, limites 3 et 11). Le secret du vote
dépend de la **confiance accordée à l'hébergeur et à la personne qui gère le serveur** : quelqu'un qui contrôle la machine pendant le vote pourrait, en
le cherchant, retrouver des choix ou modifier le programme. Un membre ne peut pas non plus vérifier lui-même que son bulletin a été compté.
Si cette part de confiance n'est pas acceptée, il faut voter sur papier.

## 1. Commission

- [ ] Liste électorale relue et validée par des personnes qui ne sont pas candidates. Nombre d'inscrits : ________
- [ ] Administrateurs nommés, au moins deux, un compte par personne : ________________________________
- [ ] Personne qui gère le serveur, non candidate : ________________________________
- [ ] Limites du secret du vote décrites ci-dessus : lues et acceptées
- [ ] Pouvoir du bureau sur les comptes : lu et accepté. Il compose la liste des votants et peut refuser un membre avant l'ouverture. Deux
      administrateurs d'accord entre eux peuvent clore un vote plus tôt que prévu, ou changer l'adresse e-mail d'un votant. Chaque action est au journal
- [ ] Inscription des membres : formulaire en ligne (document obligatoire, envoyé après la confirmation de l'adresse), et/ou fichier Excel du bureau. Date limite des inscriptions (toutes
      examinées avant l'ouverture) : ________ ; documents acceptés, tels qu'affichés aux membres : ________________________________
- [ ] Noms des candidats : chaque candidat a approuvé l'écriture de son nom sur le bulletin et au procès-verbal (le site avertit si un nom
      ne s'imprime pas), avant l'ouverture
- [ ] Ouverture et clôture (heure de Beijing), sur plusieurs jours : ________________________________
- [ ] Recours : à qui, sous quelle forme, pendant combien de jours : ________________________________
- [ ] Panne longue pendant le vote : qui décide, et quoi. Le logiciel ne prolonge pas un vote ouvert ; il faut alors créer un nouveau scrutin

## 2. Hébergement

- [ ] Hébergeur et lieu du serveur : ________________________________
- [ ] Toutes les personnes qui ont accès au serveur, à la console de l'hébergeur ou aux copies : ________________________________
- [ ] Disque du serveur chiffré, copies extérieures chiffrées
- [ ] Instantanés automatiques désactivés et aucune copie extérieure, de l'ouverture à la clôture
- [ ] Restauration complète réussie sur une installation de test, documents compris, à partir des copies dont on disposera vraiment, le : ________
- [ ] Perte possible pendant le vote : lue et acceptée. Une copie restaurée perd les votes déposés depuis qu'elle a été faite (une par nuit) ; si le disque
      est perdu, il n'y a aucune copie ailleurs, et le vote est à refaire

## 3. Bureau

- [ ] Documents des membres : qui peut les ouvrir, et pour quelle raison : ________________________________
- [ ] Inscriptions en ligne : qui examine chaque document avant de valider le compte, et que faire d'un document douteux (refus, demande d'un
      autre document, contact) : ________________________________. Le bureau ne peut pas authentifier un document : il le compare à la fiche
- [ ] Documents ouverts dans le navigateur, sans les télécharger, et sur un ordinateur à jour réservé à cet usage si possible : ________________
- [ ] Suppression automatique des documents ________ jours après la clôture (90 à l'AESGB), un délai plus long que celui des recours
- [ ] Documents que cette suppression ne prend pas (envoyés après la clôture, ou un autre scrutin se prépare) : qui les supprime, et quand : ________________
- [ ] Copies extérieures des documents : où elles sont, qui les supprime, et quand : ________________________________
- [ ] Fichiers de liens d'activation : une seule personne les garde, et les supprime dès que les liens sont transmis : ________________
- [ ] Aucun document de membre n'est envoyé à un site d'analyse ou de conversion en ligne

## 4. Exploitation

- [ ] Répétition avec de vraies personnes, mais des documents fictifs, sur le serveur prévu et avec leurs propres appareils (iPhone et Android, lien ouvert
      dans WeChat compris, Firefox), depuis les réseaux des campus et un réseau mobile : messagerie, nom de domaine et HTTPS, fichier des membres
      enregistré avec le logiciel du bureau (Excel, WPS…), documents ouverts par le bureau, réseau coupé juste après « Valider mon vote », vote tenté à l'heure exacte
      de la clôture, clôture par deux administrateurs, sauvegarde finale, recours. Faite le : ________
- [ ] Sur ce serveur, `npm test`, `npm run test:repetition` et `npm run test:charge` réussis le : ________
- [ ] `npm run test:navigateur` réussi en entier, sur un ordinateur qui a Chrome, Chromium ou Edge, le : ________
- [ ] Antivirus actif (« Antivirus : prêt ») et signatures à jour **avant de recevoir le premier vrai document**, le : ________ ; sinon, décision écrite de
      s'en passer, avec les précautions prises : ________________________________
- [ ] Membres prévenus de voter tôt : aucun vote n'est accepté après l'heure de clôture
- [ ] Personne joignable pendant tout le vote : ________________________________
- [ ] Empreinte SHA-256 de l'archive installée, la même que celle de l'audit : ________________________________
- [ ] Alertes connues de `npm audit` (modérées, sur `glob`, utilisé par `exceljs` pour une fonction que l'application n'emploie pas) : décision
      écrite, par exemple « acceptées en l'état, aucune mise à jour des dépendances avant la fin des recours » : ________________________________
- [ ] Version et réglages gelés dès cette validation : aucune mise à jour jusqu'à la fin des recours

## 5. Après la clôture

- [ ] Aucune alerte rouge dans « Administration » ; au journal, base réécrite puis sauvegarde finale vérifiée
- [ ] Copie extérieure chiffrée de la sauvegarde finale et des documents faite, puis restaurée une fois pour essai
- [ ] Chiffres comparés : inscrits = liste validée avant l'ouverture ; votants + abstentions = inscrits ; pour chaque poste, bulletins blancs + suffrages
      exprimés = votants
- [ ] Si un chiffre ne concorde pas : résultats non proclamés, et procédure de recours appliquée
- [ ] Procès-verbal relu (chaque nom est lisible) et signé, avec l'empreinte des résultats affichée sur le site

| Rôle | Nom | Date | Signature |
|------|-----|------|-----------|
| Commission électorale | | | |
| Bureau | | | |
| Gestion du serveur | | | |

Les commandes et réglages correspondants sont dans [DEPLOIEMENT.md](DEPLOIEMENT.md), les limites détaillées dans [AUDIT.md](AUDIT.md).
