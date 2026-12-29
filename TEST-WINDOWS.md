# Tester AESGB Vote sur Windows

## Lancer une démonstration isolée

1. Installez [Node.js 24 LTS](https://nodejs.org/). Extrayez le ZIP dans un **nouveau dossier** du Bureau. Conservez votre ancienne version intacte.
2. Ouvrez le dossier qui contient `package.json` et lancez **DEMO-WINDOWS.cmd**. Internet est nécessaire pour installer les dépendances la première fois. Aucun compte GitHub ni fichier .env n’est nécessaire.
3. Attendez les identifiants temporaires dans la fenêtre. Laissez cette fenêtre ouverte. Dans Edge ou Chrome, ouvrez [la démo locale](http://127.0.0.1:3100).
4. Connectez-vous avec **membre5@demo.test** et le mot de passe de la ligne **Membres**. Utilisez une fenêtre privée pour **admin@demo.test** avec le mot de passe de la ligne **Bureau**. Pour tester une double validation, utilisez un autre profil ou un autre navigateur pour **admin2@demo.test**.
5. Arrêtez avec **Ctrl+C**. Chaque lancement utilise des mots de passe différents et un nouveau dossier temporaire. Le chemin est indiqué dans la fenêtre. Utilisez exclusivement des données fictives. Aucun e-mail ne part.

Si vous préférez le terminal, ouvrez PowerShell dans le dossier extrait puis exécutez ces commandes dans cette copie de test.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run demo
```

Si le port est occupé, utilisez `npm.cmd run demo -- 3200` et ouvrez http://127.0.0.1:3200. Si une installation a été interrompue, relancez la commande `ci` dans la copie de test.

## Parcours conseillé

- Dans **Scrutins**, filtrez sur **Vote en cours**. Lisez les numéros des candidats, leur établissement et leur programme.
- Choisissez un seul poste et tentez de valider. Le formulaire doit indiquer le poste manquant. Complétez-le avec **Vote blanc**. Relisez le résumé puis annulez une première fois.
- Confirmez le vote. Après un rechargement, la participation doit être confirmée sans afficher votre choix. Le bureau ne doit voir aucun résultat partiel.
- Consultez le scrutin de démonstration déjà clos. Comparez les numéros, les voix et l’empreinte avec le procès-verbal PDF.
- Pour tester une égalité, votez avec un second membre pour un autre candidat à la présidence. Demandez la clôture depuis le premier compte du bureau et confirmez-la depuis le second. Depuis les résultats, créez le départage. La liste doit être figée et **Voir le départage** doit remplacer le formulaire de création.
- Testez le passage en anglais et l’affichage de votre téléphone en utilisant le mode mobile du navigateur.

## Avant tout vote réel

La démo ne déploie rien. Lisez [le guide de déploiement](docs/DEPLOIEMENT.md) et [la liste de contrôle de la commission](docs/COMMISSION.md). Ne copiez jamais la base de démonstration sur le serveur. Sauvegardez les données réelles et les justificatifs séparément avant une mise à jour. La migration 021 ne rattache pas automatiquement les anciens départages. Vérifiez-les avec le bureau. La migration 022 conserve le calcul d’empreinte des scrutins existants.

La confidentialité dépend aussi des accès au serveur et de la gestion des sauvegardes. Une personne qui observe le serveur pendant le vote pourrait relier une participation à un choix. Le logiciel ne fournit pas de vérification indépendante de bout en bout.

### Mesures historiques avant la version 1.1.0

Consultez le [rapport de la version 1.1.0](AUDIT-1.1.0.md) pour les nouveaux résultats.

Sur une machine Linux partagée avec d’autres essais en cours, 40 connexions lancées ensemble depuis la même adresse IP ont pris 10,8 secondes en médiane et 20,1 secondes au maximum. Les 40 membres ont pu voter, leurs 40 doubles envois ont été refusés. Ces mesures incluent le contrôle des mots de passe. Elles ne prédisent pas la capacité de votre hébergement. Sur une copie isolée du serveur cible, lancez par exemple `npm run test:charge -- 40 partage` puis adaptez le nombre au pic prévu.

Le calcul des résultats a aussi été comparé à la version précédente sur 600 participations fictives, 12 postes et 7 200 choix, dont des blancs. Les résultats JSON étaient identiques. Sur 15 passages par version, le temps médian de dépouillement est passé d’environ 220 à 9 ms sur cette machine. La réécriture confidentielle de SQLite après chaque vote reste activée et peut ralentir les écritures à forte charge.
