# Sécurité / Security

## Signaler une faille

Vous avez trouvé une faille de sécurité dans AESGB Vote (vote d'un tiers, secret du vote, accès aux données des membres…) ?
**Ne la publiez pas dans une discussion ou un ticket public.** Signalez-la en privé avec l'onglet
**Security › Report a vulnerability** du dépôt GitHub (« Private vulnerability reporting »).

Indiquez la version concernée, les étapes pour reproduire le problème et son impact. Vous recevrez une réponse
dès que possible ; la correction sera publiée avant toute annonce publique de la faille, et vous serez remercié(e)
si vous le souhaitez.

## Reporting a vulnerability

Found a security issue in AESGB Vote (voting on someone else's behalf, breaking ballot secrecy, accessing member data…)?
**Please do not open a public issue.** Report it privately through the repository's
**Security › Report a vulnerability** tab, with the affected version, steps to reproduce and impact.

## Pour celles et ceux qui installent l'application

- Mettez-la en ligne uniquement derrière **HTTPS**, avec `NODE_ENV=production` (guide : [docs/DEPLOIEMENT.md](docs/DEPLOIEMENT.md)).
- Choisissez un `ADMIN_PASSWORD` long et unique, ou notez le mot de passe aléatoire affiché au premier démarrage.
- Ne publiez jamais le fichier `.env` ni le dossier `data/` (base de données, justificatifs, clé des sessions) :
  ils sont exclus du dépôt par `.gitignore`.
- Appliquez les mises à jour (`git pull`, `npm ci`) et lancez `npm audit` de temps en temps.
