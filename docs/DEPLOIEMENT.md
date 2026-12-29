# Mettre AESGB Vote en ligne sur un serveur Linux

Guide pas à pas pour un serveur **Ubuntu 22.04 / 24.04, Debian 12 ou 13** (VPS à Hong Kong, en Chine ou ailleurs).
Chaque étape explique *pourquoi*, pour apprendre en même temps.

Résultat final :

```
Internet ──HTTPS (443)──▶ nginx ──HTTP local (3000)──▶ Node.js (AESGB Vote) ──▶ data/vote.db
                         certificat Let's Encrypt        service systemd             sauvegarde chaque nuit
```

> Les commandes précédées de `sudo` s'exécutent en administrateur. `vote.aesgb.site` est l'adresse proposée à l'AESGB : remplacez-la
> par celle que vous choisissez (un sous-domaine de votre nom de domaine).

**Choisir le serveur.** Il faut un **serveur virtuel (VPS)** avec un accès administrateur (« root ») : un hébergement web mutualisé
(cPanel, Plesk…) ne convient pas, même s'il propose Node.js. L'application doit y tourner en un seul processus permanent, et
l'antivirus ne peut pas y être installé. Le VPS peut être pris chez l'hébergeur du nom de domaine (à l'AESGB : LWS) ou ailleurs.
L'application seule tient dans 2 Go de mémoire. Avec l'antivirus (étape 7), prévoyez **4 Go** et 5 Go de disque
libre en plus : la documentation de ClamAV demande au moins 3 Go de mémoire pour lui seul. Demandez à l'hébergeur le **chiffrement du disque**
(données au repos), la façon de **désactiver les instantanés automatiques**, et la liste des personnes qui ont accès à la machine.

---

## 1. Préparer le serveur

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y nginx git unzip ufw
```

**Pare-feu** : on n'ouvre que SSH (administration) et le web. Le port 3000 de Node reste fermé à l'extérieur :
seul nginx lui parle.

```bash
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
```

## 2. Installer Node.js 24

L'application utilise SQLite intégré à Node (`node:sqlite`), disponible à partir de Node 22.13. La version 24 est celle
que l'auditeur a utilisée sous Debian 13 pour la version précédente ; l'application est aussi testée avec Node 22 et 26 (Windows).

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs
node -v   # doit afficher v24
```

> Serveur en Chine continentale : si le téléchargement est lent, utilisez le miroir
> `https://npmmirror.com/mirrors/node/` pour Node et `npm config set registry https://registry.npmmirror.com` pour les paquets.

## 3. Créer un utilisateur dédié

L'application ne tourne **jamais en root** : si elle était compromise, l'attaquant n'aurait que les droits de cet utilisateur.

```bash
sudo adduser --system --group --home /opt/aesgb-vote aesgb
```

## 4. Installer l'application

Pour une première installation, vérifiez l’empreinte du fichier livré puis copiez l’archive du serveur.

```bash
# depuis votre ordinateur :
scp AESGB-Vote-1.1.0-Serveur.tar.gz utilisateur@IP_DU_SERVEUR:/tmp/
# sur le serveur :
sudo tar -xzf /tmp/AESGB-Vote-1.1.0-Serveur.tar.gz -C /opt/aesgb-vote/
sudo mv /opt/aesgb-vote/aesgb-vote /opt/aesgb-vote/app
cd /opt/aesgb-vote/app
sudo npm ci --omit=dev --ignore-scripts
```

`npm ci` installe exactement les versions de `package-lock.json` : le serveur a les mêmes bibliothèques que celles testées.
`--ignore-scripts` interdit à une bibliothèque de lancer un programme pendant l'installation : aucune n'en a besoin.

## 5. Configurer (`.env`)

```bash
sudo cp .env.example .env
sudo nano .env
```

Valeurs à régler :

```ini
NODE_ENV=production
PORT=3000
HOST=127.0.0.1
APP_URL=https://vote.aesgb.site
# Vide : l'adresse de contact de organisation.json (admin@aesgb.site à l'AESGB)
ADMIN_EMAIL=
# Vide : un mot de passe aléatoire s'affiche une seule fois dans le journal du service (étape 6), à changer aussitôt
ADMIN_PASSWORD=
TRUST_PROXY=loopback

# Envoi des e-mails (inscription en ligne, activation, « Mot de passe oublié », décisions du bureau) : INDISPENSABLE en ligne.
# APP_URL ci-dessus est obligatoire : c'est l'adresse écrite dans les liens (jamais déduite de la requête en production).
# Boîte du nom de domaine : serveur SMTP, port et identifiant sont indiqués par l'hébergeur dans les réglages de la boîte.
# Le mot de passe de la boîte n'est écrit qu'ici, sur le serveur.
# Le nom doit être celui du certificat de ce serveur : chez certains hébergeurs, « mail.votre-domaine » n'y figure pas et tout envoi
# échoue (« Hostname/IP does not match certificate's altnames »). Le message d'erreur donne les noms acceptés, par exemple
# *.lwspanel.com : demandez alors à l'hébergeur le nom exact du serveur, comme mail98.lwspanel.com.
SMTP_HOST=serveur-smtp-indiqué-par-l-hébergeur
SMTP_PORT=465
SMTP_USER=admin@aesgb.site
SMTP_PASS=mot-de-passe-de-la-boîte
MAIL_FROM="AESGB <admin@aesgb.site>"
# Autre possibilité, Gmail : SMTP_HOST=smtp.gmail.com, validation en 2 étapes et « mot de passe d'application »
```

**Pour que les e-mails n'arrivent pas dans les courriers indésirables** (Gmail, QQ, 163, Outlook…), la zone DNS du domaine doit
contenir, pour la boîte d'envoi :

- **SPF** : un enregistrement TXT `v=spf1 …` qui autorise les serveurs d'envoi de l'hébergeur de la messagerie (il le fournit) ;
- **DKIM** : la signature des e-mails, à activer dans les réglages de la messagerie, qui ajoute son enregistrement DNS ;
- **DMARC** : un enregistrement TXT nommé `_dmarc`, par exemple `v=DMARC1; p=none; rua=mailto:admin@aesgb.site`.

Demandez aussi à l'hébergeur combien d'e-mails la boîte peut envoyer par heure et par jour : chaque inscription en ligne envoie
un e-mail, et chaque décision du bureau un autre. Avec 120 e-mails par heure, 300 membres ne peuvent ni s'inscrire, ni recevoir un rappel de vote dans
la même heure. Un e-mail d'inscription ou de décision refusé repart seul plus tard (pendant un jour environ, tant que le serveur n'est pas
redémarré) ; un rappel ou un « Mot de passe oublié » refusé est à refaire. Le bureau est alerté après trois refus de suite.

Puis on protège le fichier (il contient des secrets) et on donne le dossier à l'utilisateur `aesgb` :

```bash
sudo chown -R aesgb:aesgb /opt/aesgb-vote
sudo chmod 600 /opt/aesgb-vote/app/.env
```

### Vérification avant démarrage en production

Depuis le dossier de l’application avec le compte du service et son environnement, exécutez `npm run check:prod`.
Ce contrôle local ne contacte aucun service et ne crée pas de compte. Corrigez les erreurs et examinez les avertissements.
Au démarrage en production, l’application refuse une adresse APP_URL autre qu’une origine HTTPS telle que `https://vote.aesgb.site`, TRUST_PROXY=true, un transport de test ou une clé de session manuelle trop courte.
Le proxy doit transmettre le nom d’hôte public et le protocole HTTPS. Un accès HTTP direct au serveur Node répondra 403.
Vérifiez aussi le certificat, la réception effective des liens, ClamAV, les permissions, le débit réel et une restauration. Ne journalisez ni le corps des requêtes ni les cookies.

## 6. Lancer l'application comme un service (systemd)

systemd démarre l'application au démarrage du serveur et la **relance automatiquement** si elle s'arrête.

```bash
sudo nano /etc/systemd/system/aesgb-vote.service
```

```ini
[Unit]
Description=AESGB Vote
After=network.target

[Service]
User=aesgb
WorkingDirectory=/opt/aesgb-vote/app
ExecStart=/usr/bin/node --no-warnings --env-file-if-exists=.env src/server.js
Restart=always
RestartSec=5
# Durcissement : l'application ne peut écrire que dans son dossier data/. N'ajoutez pas MemoryDenyWriteExecute : Node ne démarrerait pas
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/opt/aesgb-vote/app/data
PrivateTmp=true
UMask=0077

[Install]
WantedBy=multi-user.target
```

```bash
# Base, documents et sauvegardes : lisibles par l'application seule. À créer avant le premier démarrage.
sudo install -d -o aesgb -g aesgb -m 700 /opt/aesgb-vote/app/data /opt/aesgb-vote/app/data/backups
sudo systemctl daemon-reload
sudo systemctl enable --now aesgb-vote
sudo systemctl status aesgb-vote        # doit afficher « active (running) »
journalctl -u aesgb-vote -f             # journal en direct (Ctrl+C pour quitter)
# Dans ce journal, vérifiez la ligne « Contrôle des fichiers (images, PDF, Excel) : prêt » et l'absence de « ⚠ »
curl -I http://127.0.0.1:3000           # 403 attendu en production sans proxy HTTPS
# Simuler le proxy local avec votre domaine APP_URL pour obtenir 200
curl -I -H 'Host: vote.aesgb.site' -H 'X-Forwarded-Proto: https' http://127.0.0.1:3000
```

## 7. Antivirus (ClamAV)

Il analyse les documents des membres **sur le serveur** : aucun n'est envoyé à un service extérieur. Il est facultatif, mais recommandé dès que
le bureau collecte de vrais documents. N'envoyez jamais un document de membre à un site d'analyse en ligne : il pourrait y être gardé ou rendu public.

```bash
free -h                                  # 4 Go de mémoire conseillés
sudo apt install -y clamav clamav-daemon
sudo systemctl stop clamav-freshclam && sudo freshclam && sudo systemctl start clamav-freshclam   # premières signatures, puis mises à jour automatiques
sudo systemctl enable --now clamav-daemon
ls -l /var/run/clamav/clamd.ctl          # apparaît après une minute environ, le temps de charger les signatures
```

L'antivirus lui-même doit reconnaître le fichier d'essai standard (sans danger) :

```bash
printf 'X5O!P%%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*' > /tmp/eicar.txt
clamdscan --fdpass /tmp/eicar.txt; rm /tmp/eicar.txt     # doit afficher « FOUND »
clamdscan --version                      # la date affichée est celle des signatures : elle doit être récente
```

N'essayez pas de télécharger les signatures autrement (navigateur, `curl`…) : ClamAV
[le refuse](https://docs.clamav.net/faq/faq-freshclam.html), souvent par une erreur 403. `freshclam` est fait pour cela.

Puis l'application : ajoutez `CLAMAV=/var/run/clamav/clamd.ctl` dans `.env`, et redémarrez.

```bash
sudo systemctl restart aesgb-vote
journalctl -u aesgb-vote -n 20           # doit afficher « Antivirus : prêt »
cd /opt/aesgb-vote/app && sudo -u aesgb env CLAMAV=/var/run/clamav/clamd.ctl npm run test:repetition   # scrutin complet, dossiers temporaires
```

Si l'antivirus s'arrête, aucun document ne peut plus être envoyé ni ouvert, et une alerte s'affiche dans « Administration » : c'est voulu.
Le vote, lui, continue.

## 8. nginx (proxy) et HTTPS

Faites d'abord pointer le domaine vers le serveur : dans la zone DNS du nom de domaine, un enregistrement **A** `vote` (soit
`vote.aesgb.site`) → adresse IP du serveur.

```bash
sudo nano /etc/nginx/sites-available/aesgb-vote
```

```nginx
server {
    listen 80;
    server_name vote.aesgb.site;

    client_max_body_size 16m;   # fichier Excel des membres (15 Mo au plus côté application) et documents (5 Mo)

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;   # un import Excel envoie les e-mails avant de répondre : 300 membres au plus par fichier
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/aesgb-vote /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

Certificat HTTPS gratuit (Let's Encrypt), renouvelé automatiquement :

```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d vote.aesgb.site --redirect
```

Ouvrez `https://vote.aesgb.site` : le cadenas doit apparaître. Connectez-vous avec `ADMIN_EMAIL` et
**changez tout de suite le mot de passe administrateur** (« Mon compte »). Laissé vide dans `.env`, il se lit une fois avec
`sudo journalctl -u aesgb-vote | grep provisoire`.

## 9. Sauvegardes automatiques

La commande `npm run backup` copie la base dans `data/backups/` sans arrêter le site (la copie reste cohérente
même pendant un vote) et garde les 30 dernières. **Elle ne contient pas les documents des membres** (`data/uploads/`).

```bash
sudo crontab -u aesgb -e
```

```cron
# Chaque nuit à 3 h. Pendant un vote, la copie retarde de quelques instants la réécriture qui protège le secret
# du vote (voir README, « Sécurité ») : une sauvegarde par nuit suffit, inutile d'en lancer toutes les heures.
0 3 * * * cd /opt/aesgb-vote/app && /usr/bin/npm run backup --silent >> data/backups/backup.log 2>&1
```

**Une sauvegarde qui reste sur le même serveur ne protège pas d'une panne du serveur.** Copiez régulièrement
`data/backups/` et `data/uploads/` ailleurs, dans un endroit **chiffré** (ordinateur au disque chiffré, stockage privé) :

```bash
# sur le serveur : le dossier est réservé à l'application, d'où sudo
sudo tar -czf ~/sauvegarde-aesgb.tgz -C /opt/aesgb-vote/app/data backups uploads
sudo chown "$USER" ~/sauvegarde-aesgb.tgz && chmod 600 ~/sauvegarde-aesgb.tgz
# depuis votre ordinateur
scp utilisateur@IP_DU_SERVEUR:sauvegarde-aesgb.tgz .
# puis sur le serveur
rm ~/sauvegarde-aesgb.tgz
```

L'application supprime les documents du serveur après le délai choisi, **pas ceux de vos copies** : notez où elles sont, et supprimez-les à la même date.

> **Pendant un vote, ne gardez jamais deux copies de la base.** En les comparant, on verrait qui a voté entre les deux, et pour qui
> s'il n'y a eu qu'un votant. `npm run backup` y veille sur le serveur : une seule copie, `vote-pendant-scrutin.db`, remplacée à chaque
> fois. De 1 à 9 votants, la sauvegarde est reportée et une copie déjà présente (faite avant le premier vote) est gardée telle quelle.
> Faites vos copies extérieures **avant l'ouverture et après la clôture**. Restaurer une copie pendant un vote perd les votes déposés
> depuis : le bureau décide alors s'il faut recommencer le scrutin.

**Après la clôture, le serveur fait lui-même la sauvegarde finale**, en moins d'une minute : il la relit pour la vérifier, puis supprime
`vote-pendant-scrutin.db`. Laissez-le allumé, puis contrôlez :

```bash
sudo ls -l /opt/aesgb-vote/app/data/backups      # une copie datée, plus de vote-pendant-scrutin.db
```

Dans « Administration », le journal doit montrer deux lignes « Système » (base réécrite, sauvegarde finale) et aucune alerte rouge.
Faites alors votre copie extérieure.

**Restauration complète** (base et documents), dans un dossier neuf, sans toucher à l'installation en service :

```bash
# depuis votre ordinateur : la copie extérieure faite plus haut
scp sauvegarde-aesgb.tgz utilisateur@IP_DU_SERVEUR:
# sur le serveur (le nom des sauvegardes contient la date et l'heure UTC)
sudo install -d -o aesgb -g aesgb -m 700 /opt/aesgb-vote/essai
sudo tar -xzf ~/sauvegarde-aesgb.tgz -C /opt/aesgb-vote/essai
sudo cp /opt/aesgb-vote/essai/backups/vote-AAAAMMJJ-HHMM.db /opt/aesgb-vote/essai/vote.db
sudo chown -R aesgb:aesgb /opt/aesgb-vote/essai
cd /opt/aesgb-vote/app
# development : le site d'essai s'ouvre sans HTTPS ; memory : aucun e-mail ne part vers les membres
sudo -u aesgb env DATA_DIR=/opt/aesgb-vote/essai HOST=127.0.0.1 PORT=3001 NODE_ENV=development MAIL_TRANSPORT=memory npm start
```

Depuis votre ordinateur, `ssh -L 3001:127.0.0.1:3001 utilisateur@IP_DU_SERVEUR`, puis ouvrez http://localhost:3001 : connectez-vous, comparez les
résultats et leur empreinte, ouvrez un document, lisez le journal. Arrêtez ensuite (Ctrl+C) et supprimez ce qui contient de vraies données :
`sudo rm -r /opt/aesgb-vote/essai ~/sauvegarde-aesgb.tgz`.

Pour remettre **vraiment** une sauvegarde en service (archive de nouveau copiée sur le serveur) :

```bash
cd /opt/aesgb-vote/app
sudo systemctl stop aesgb-vote
sudo mv data data-ancien-$(date +%F)                     # rien n'est perdu si la sauvegarde ne convient pas
sudo install -d -o aesgb -g aesgb -m 700 data
sudo tar -xzf ~/sauvegarde-aesgb.tgz -C data             # dossiers backups et uploads
sudo cp data/backups/vote-AAAAMMJJ-HHMM.db data/vote.db
sudo chown -R aesgb:aesgb data
sudo systemctl start aesgb-vote                          # les membres se reconnectent ; leurs mots de passe n'ont pas changé
```

Une fois le site contrôlé, supprimez l'archive et l'ancien dossier `data-ancien-…` : ils contiennent les mêmes données personnelles.

Vérifiez aussi le lendemain que la sauvegarde nocturne a bien tourné : `sudo ls -l /opt/aesgb-vote/app/data/backups`.

Testez une restauration complète au moins une fois **avant** le jour du vote.

## 10. Mettre à jour l'application

```bash
cd /opt/aesgb-vote/app
sudo -u aesgb npm run backup          # toujours sauvegarder avant
# copier les nouveaux fichiers (sans écraser .env ni data/), puis :
sudo npm ci --omit=dev --ignore-scripts
sudo chown -R aesgb:aesgb /opt/aesgb-vote
sudo chmod 600 .env
sudo systemctl restart aesgb-vote
journalctl -u aesgb-vote -n 30        # vérifier « Migration appliquée … » éventuelle et l'absence d'erreur
sudo find data .env -perm /077 -ls    # ne doit rien afficher : aucun fichier lisible par un autre compte
```

Au démarrage, l'application remet elle-même en accès privé les fichiers de `data/` aux droits trop larges, et prévient si `.env` est lisible par tous.

Les évolutions de la base (`src/database/migrations/`) s'appliquent seules au démarrage.
**Évitez toute mise à jour pendant une période de vote.**

### Passage à la version 1.1.0

Prévoyez une fenêtre sans vote ouvert. Testez la restauration de la base et des justificatifs dans un dossier isolé et conservez les réglages privés. Vérifiez que deux comptes du bureau sont accessibles. Un ancien mot de passe de plus de 72 octets UTF-8 doit être remplacé avant la mise à jour. Supprimez de la configuration la valeur initiale de `ADMIN_PASSWORD` une fois le premier compte créé. Modifier cette variable ne réinitialise aucun compte existant.

Demandez aux utilisateurs de fermer les anciens onglets et de recharger le site. Les anciens clients qui ne transmettent pas l’en-tête `X-Expected-Account` ne bénéficient pas du contrôle de changement de compte.

### Migration 021 et seconds tours existants

Les versions antérieures ne conservaient pas le lien entre le poste et son départage.
La migration conserve les scrutins existants et laisse ce lien vide. Un titre ne suffit pas à identifier le poste d’origine.
Les anciens départages ne bénéficient donc pas automatiquement du verrouillage anticipé ni du contrôle des doublons.

Avant la mise à jour, la commission doit recenser les départages dans le journal et les comparer aux procès-verbaux.
Pour un départage déjà clos, conservez les archives et ne recréez pas de tour depuis le même poste.
Pour un départage programmé, le plus simple est d’attendre sa clôture avant la mise à jour.
Si la commission décide de le reprogrammer avant son ouverture, consignez cette décision, puis supprimez
uniquement le départage à venir sans vote et recréez-le après migration depuis le poste d’origine.
Vérifiez les dates, les sièges restants, les noms et le lien **Voir le départage** avant toute annonce.

### Migration 022 et bulletins

Les clients API doivent envoyer une liste par poste, même pour un vote blanc (`[]`). Mettez à jour les clients avant la réouverture et rechargez les pages.
Les numéros des candidatures entrent dans l’empreinte des nouveaux scrutins. Pour les anciens scrutins, cette empreinte garde sa définition précédente sans les numéros.
Conservez les PDF originaux signés. Un PDF réédité affichera les numéros des candidatures.

## 11. Avant le jour du vote — liste de contrôle

Ce que la **commission** décide et signe (liste électorale, confiance, accès, documents, recours) est dans [COMMISSION.md](COMMISSION.md).

- [ ] HTTPS actif, mot de passe administrateur changé
- [ ] Un compte administrateur **par membre du bureau** (`sudo -u aesgb npm run admin -- create …`), compte initial désactivé ; **au moins deux
      administrateurs** ont choisi leur mot de passe (double validation)
- [ ] Un e-mail de test reçu (ajoutez un membre de test avec une adresse à vous, puis refusez ce compte), **pas dans les indésirables**,
      sur Gmail, QQ, 163 et Outlook : SPF, DKIM et DMARC en place (étape 5)
- [ ] Inscription en ligne essayée depuis un téléphone, dans le navigateur intégré de WeChat : fiche envoyée, e-mail de confirmation reçu et
      lien ouvert, puis photo du document prise sur le moment dans « Mon compte », compte validé par le bureau, e-mail de décision reçu. Texte de « Documents acceptés » approuvé
      (`documents_acceptes` dans `organisation.json`)
- [ ] Onglet « En attente » vidé **avant l'ouverture** du vote : chaque inscription validée ou refusée. Le formulaire peut rester ouvert
      (les comptes validés après l'ouverture votent au scrutin suivant) ou être fermé : `inscription_en_ligne` à `false`, puis redémarrage
- [ ] Limite d'envoi de la messagerie connue. Gmail bloque une boîte gratuite jusqu'à 24 heures au-delà de 500 e-mails par jour
      ([aide de Google](https://support.google.com/mail/answer/22839)) : avec 300 membres, les liens d'activation et un rappel ne doivent pas partir
      le même jour, sinon les liens « Mot de passe oublié » ne partent plus non plus. Au-delà de 500 membres, importez la liste en plusieurs jours
- [ ] Sauvegarde nocturne présente dans `data/backups/`, et une **restauration complète** testée, documents compris
- [ ] `npm run test:repetition` réussi sur ce serveur, et « Contrôle des fichiers … : prêt » (et « Antivirus : prêt ») dans le journal du service
- [ ] Répétition générale avec de vraies personnes, sur une **installation de test séparée** (autre dossier `DATA_DIR`, un scrutin qui a reçu des
      votes ne peut plus être supprimé) : messagerie, HTTPS, horaires réels, clôture, recours ; essai depuis les réseaux des campus et un réseau mobile,
      avec de vrais téléphones (iPhone et Android, navigateur intégré de WeChat compris). Le bureau importe un fichier
      de membres enregistré avec son propre logiciel (Excel, WPS…), puis ouvre un document PDF, une photo et le procès-verbal avec ses propres appareils
- [ ] Page de chaque scrutin ouverte par un administrateur : aucun avertissement « Le procès-verbal ne sait pas imprimer… » (nom dans un alphabet inconnu)
- [ ] Pas de copie extérieure de `data/` entre l'ouverture et la clôture (voir « Sauvegardes »)
- [ ] Beaucoup d'inscrits : laisser voter sur plusieurs jours. Les connexions sont calculées une à la fois : si tous les membres arrivent à la même
      seconde, les derniers attendent. Pour 300 membres : d'environ 1 min 10 s à 1 min 45 s selon les essais sur un même ordinateur de bureau, jusqu'à 2 min 20 s sur la
      machine Linux de l'auditeur, peut-être plus sur un petit serveur. À mesurer **sur le serveur**, avant d'y mettre les vrais membres :
      `npm run test:charge -- 300 partage`, puis `-- 300 partage activation` (base temporaire, 300 = nombre d'inscrits). **N'annoncez aucune de ces
      durées aux membres comme un maximum**
- [ ] Message aux membres : « Votez tôt, n'attendez pas la dernière heure : après l'heure de clôture, aucun vote n'est accepté, même si vous étiez en
      train de vous connecter. Si la connexion tarde, gardez la page ouverte. Si le site annonce trop de tentatives, réessayez 15 minutes plus tard
      ou passez sur votre réseau mobile. »
- [ ] Liste écrite des personnes et services qui ont accès au serveur et à ses copies : hébergeur, instantanés, sauvegardes, reprise
- [ ] Documents des candidats : délai de suppression décidé **avant** de les demander (`suppression_documents_jours` dans `organisation.json`, 90 jours
      après la clôture à l'AESGB, à choisir après la fin des recours) ; disque du serveur et copies extérieures chiffrés
- [ ] Fichiers de liens d'activation (remis au bureau quand un e-mail n'est pas parti) : gardés par une seule personne, transmis en message privé,
      supprimés dès que les liens sont envoyés. Qui a ce fichier peut activer les comptes à la place des membres
- [ ] Imports Excel et validation des comptes terminés **avant** l'ouverture du vote
- [ ] Heure du serveur correcte : `timedatectl` (les dates d'ouverture et de clôture en dépendent)
- [ ] Liste des membres validés à jour **avant l'ouverture** (la liste des votants est arrêtée à l'ouverture)
- [ ] Ne pas modifier le serveur pendant le vote, et **ne jamais ouvrir `vote.db`** avec un autre programme (outil SQLite…)
- [ ] Si l'hébergeur fait des instantanés (« snapshots ») du disque, les désactiver pendant le vote (voir docs/AUDIT.md)

## 12. Après la clôture

- [ ] « Administration » : aucune alerte rouge ; au journal, « base réécrite et journal temporaire vidé (vérifié) » puis « Sauvegarde finale … créée et vérifiée »
- [ ] `data/backups/` : une copie datée, plus de `vote-pendant-scrutin.db` ; copie extérieure chiffrée faite, puis restaurée une fois pour essai
- [ ] Procès-verbal PDF téléchargé, relu (chaque nom est lisible) et signé ; son empreinte est la même que sur le site. Chiffres comparés :
      voir [COMMISSION.md](COMMISSION.md), section 5
- [ ] Après le délai de recours : documents supprimés (lignes « Système » au journal), puis copies extérieures des documents supprimées à la main
