# AESGB Vote 1.1.0 — rapport de contrôle et livraison

**Avis pour la commission** — La version peut passer en recette sur données fictives. Avant un scrutin réel, validez les règles électorales, les accès au serveur, la restauration et la capacité de l’hébergement. Cette revue interne ne constitue pas une certification électorale.

## Choisir une archive

| Environnement | Fichier | Premier démarrage |
| --- | --- | --- |
| Windows | `AESGB-Vote-1.1.0-Windows.zip` | Installer Node.js 24 LTS, extraire dans un nouveau dossier et lancer `DEMO-WINDOWS.cmd`. Attendre les identifiants et ouvrir http://127.0.0.1:3100 dans un onglet normal. |
| Serveur Linux | `AESGB-Vote-1.1.0-Serveur.tar.gz` | Suivre [le guide serveur](docs/DEPLOIEMENT.md), configurer le domaine et exécuter `npm run check:prod` avant le démarrage. |

Les deux archives utilisent le même code et le même verrou de dépendances. Le lanceur Windows est réservé au ZIP. La première installation demande Internet. Aucun compte GitHub n’est nécessaire. Les données, les clés et la configuration privée sont à conserver séparément.

En démonstration, choisissez **membre5@demo.test** avec le mot de passe affiché sur la ligne **Membres**. Pour **admin@demo.test**, utilisez un autre profil de navigateur et le mot de passe de la ligne **Bureau**. Les mots de passe et la base temporaire changent à chaque démarrage. Le [guide Windows](TEST-WINDOWS.md) décrit la marche à suivre si le port est occupé.

## Revue du code depuis la précédente livraison de test

La référence de départ est la révision locale `16f81b7`. La revue concerne le parcours de connexion, le bulletin, les dates, les sauvegardes et la configuration de déploiement. Les essais ont utilisé des comptes fictifs et des bases temporaires.

| Priorité | Constat | Correction et vérification |
| --- | --- | --- |
| Haute | Deux onglets partageaient la session. Un bulletin préparé par un membre pouvait partir sous le compte suivant. | L’interface mémorise le compte à l’ouverture et le serveur le compare à la session. Dans Chromium, le changement de compte a provoqué un refus HTTP 412. Le formulaire a été retiré et le nouveau compte pouvait encore voter. |
| Haute | Le nombre de sauvegardes à conserver acceptait des valeurs qui pouvaient supprimer la dernière copie. | La commande exige un nombre entier positif. Les essais couvrent zéro, nombres négatifs, fraction et valeur invalide. |
| Haute | Un vote pouvait commencer pendant la copie de la base. | Contrôle de l’intervalle de copie, de l’intégrité SQLite, des relations et des effectifs. L’ouverture simulée pendant la copie a entraîné un report sans laisser de fichier temporaire. |
| Moyenne | Une tolérance de dix minutes autorisait une ouverture passée, même pour un scrutin déjà terminé. | Le serveur exige une ouverture future pour le premier tour et les départages. Les tests incluent deux horaires récemment dépassés. |
| Moyenne | Le navigateur pouvait perdre la session juste après une connexion réussie. | L’interface vérifie la session et indique comment rouvrir le site. Le message a été vérifié en simulant une perte de session. |
| Moyenne | La limite des mots de passe était appliquée de façon inégale. | Contrôle de 72 octets UTF-8 à la connexion et à l’initialisation du compte du bureau. Test avec caractères accentués. Le serveur revérifie également l’adresse du compte avant de créer la session. |

Les contrôles couvrent aussi les correctifs précédents. Les candidats du départage sont figés et chaque poste source ne peut engendrer qu’un seul départage. Un blanc exige une liste vide explicite pour le poste concerné. Les numéros de candidature distinguent les homonymes, y compris sur le procès-verbal.

## Résultats techniques

Environnement Linux partagé, Node.js 24.22.3, npm 11.19.1 et Chromium 156. Le lanceur Windows n’a pas été exécuté sous Windows.

| Contrôle | Résultat |
| --- | --- |
| `npm test` | 169 tests réussis, aucun échec et aucun test ignoré. |
| `npm run test:navigateur` | 60 pages, 35 textes de contrôle, affichage PDF et photo, inscription, pertes de réponse et nouvel envoi du vote sans doublon. |
| `npm run test:repetition` | 12 votants sur 12. Décompte et blancs conformes. Après restauration, résultats et empreinte identiques, 5 documents sur 5 relus et 26 entrées du journal sur 26 identiques. |
| `npm run test:charge -- 40 partage` | Deux essais avec 40 membres sur une même adresse IP. À chaque essai, 40 votes acceptés et 40 doublons refusés. Connexions en essai isolé, médiane 10,7 s et maximum 20,1 s. Avec les autres tests en parallèle, médiane 40 s et maximum 66 s. |
| Mode production local | HTTP direct refusé avec 403. Avec les en-têtes du proxy HTTPS simulé, réponse 200 et session du bureau vérifiée avec un cookie Secure et HttpOnly. |
| Dépendances | Installation vérifiée avec `npm ls --omit=dev --depth=0`. Le registre n’a signalé aucune alerte via `npm audit --omit=dev` lors du contrôle. Certains composants indirects d’ExcelJS restent dépréciés, notamment glob et inflight. |

## Points à valider avant toute ouverture réelle

1. **Superviser le scrutin.** Confirmer l’identité AESGB et les règles de départage avec la commission. Contrôler les listes, le fuseau horaire et les droits de deux administrateurs distincts. Suivre [la liste de contrôle](docs/COMMISSION.md).
2. **Préparer une mise à jour hors scrutin.** Conserver l’ancienne installation. Sauvegarder la base et les pièces jointes séparément, puis tester la restauration. Faire vérifier manuellement les départages antérieurs à la migration 021. La migration 022 conserve les anciennes empreintes.
3. **Renouveler les anciens mots de passe de plus de 72 octets avant la migration.** Une valeur initiale résiduelle trop longue dans ADMIN_PASSWORD bloque le démarrage en production. Fermer les anciens onglets. Les clients externes doivent transmettre `X-Expected-Account` pour bénéficier de la nouvelle protection du bulletin.
4. **Tester sur le serveur cible.** Les certificats HTTPS, l’envoi et la réception de courriels SMTP, l’antivirus ClamAV et le pic réel de connexions restent à vérifier. La simulation locale a signalé l’absence de SMTP et de ClamAV. Les temps relevés sur cette machine ne prédisent pas ceux du serveur.
5. **Protéger le secret du vote.** Limiter les accès privilégiés au serveur et aux copies de la base. Une personne observant le serveur en direct ou comparant des instantanés rapprochés pourrait établir un lien entre une personne et son choix. Le système ne fournit pas de vérification indépendante de bout en bout. Prévoir une revue indépendante avant un scrutin sensible.

Le site livré bloque son intégration dans un cadre externe. Ouvrez son adresse directement dans votre navigateur. La démo intégrée à Codex reste une copie distincte et temporaire.
