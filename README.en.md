# AESGB Vote

Online voting application built for the **Association of Guinean Students and Trainees in Beijing (AESGB)**,
and reusable by any association: online registration of members with a supporting document (or Excel import by the board),
each account approved by the board, call for candidates,
secret ballot, official report of results. The interface is available in **French and English**; each member picks their language.

*Version française : [README.md](README.md).*

![Managing candidacies](docs/captures/gestion-candidatures.png)

## Quick start

Requires **Node.js 22.13 or later**.

```bash
npm install
cp .env.example .env     # then choose ADMIN_PASSWORD
npm start
```

Open http://localhost:3000. On first start, the administrator account is created with `ADMIN_EMAIL`
(or, if empty, the contact address in `organisation.json`) and `ADMIN_PASSWORD`. **There is no default password**: without `ADMIN_PASSWORD`,
a random password is printed **once** in the console and must be changed at first sign-in.

| Command          | Purpose                                         |
|------------------|-------------------------------------------------|
| `npm start`      | Start the application                           |
| `npm run dev`    | Start and restart on every change               |
| `npm test`       | Run the automated tests                         |
| `npm run test:repetition` | Run a complete election on the real server, then restore the database and documents into an empty folder |
| `npm run backup` | Back up the database without stopping the site  |

## Features

- **Online registration** (optional, `inscription_en_ligne`): the board shares the form's link (the same for everyone); each member fills
  in their own record, **without any file**, then confirms their address with the personal link received by email (valid 7 days). Only then,
  from “My account”, do they send their **official document** (admission letter, student card, badge… PDF, JPG or PNG): files
  only ever come from a confirmed address. The board views the document and **approves** or rejects the account; the member is told by email.
  **Until the board approves it, an account opens nothing but “My account”**: no elections, candidates or results. Other members never see a
  registrant's record (email, phones, document…); of a candidate, only what the ballot shows. The form gives the same answer whether or
  not the address is already registered, never repeats what the visitor typed in its emails, and is rate-limited (per network, per
  address, unconfirmed registrations). Registrations never confirmed are deleted after 7 days.
- **Accounts created by the board**: Excel template to share with members, import with row-by-row error report,
  each member receives a single-use **activation link by email** and chooses their own password: the board never knows it
  (if an email cannot be sent, the board gets that member's link as a ready-to-copy message / WhatsApp link).
  With `document_membre`, every account stays **pending** until its document is sent and the board approves it.
- **Forgot password by email**: a single-use link valid for 30 minutes; the old password keeps working until the new one is
  chosen, and the site gives the same answer whether or not the address has an account.
- **Elections with one or more positions**, each with its number of seats; members apply and the board accepts or rejects.
- **Secret ballot**: who voted and who they voted for are stored in two unrelated tables, and no screen links them. Known limits (several copies of the database taken during a vote, small elections) are listed in [docs/AUDIT.md](docs/AUDIT.md), in French.
  Blank votes, voter list frozen when voting opens, one vote per member.
- **Explicit voting**. Every position requires a choice or an explicit blank vote. The candidate number identifies a candidacy within a round, including on the PDF. New election fingerprints include those numbers.
- **Results like a paper election**: registered voters, voters, abstentions, blank and spoilt ballots, valid votes;
  printable **PDF report** with a SHA-256 fingerprint of the results; tie detection and **one-click run-off**.
  Each tied position can lead to just one run-off. Its candidate list is fixed at creation.
  If there is another tie, start from the latest round. Review any run-offs created before
  migration 021 manually because earlier versions did not record the source position.
- **Vote reminders** by email (announcement, then only to members who have not voted) plus a message for WeChat/WhatsApp groups.
- **After closing, with no action from the board**: the database is rewritten and checked, a verified final backup replaces the copy taken
  during the vote, and members' documents are deleted after the delay you choose. If any of this fails, the board sees a red alert and the
  server tries again.
- **Board log**: every administrative decision, never the votes; it cannot be edited from the application. A decision and its log entry are
  saved together or not at all.
  Each board member has a named administrator account (`npm run admin -- create …`, server-side only), so the log says who did what.
  Each board member reads it in their own language: entries are stored once, in a translatable form, and only the display changes.
- **Two languages**: interface, error messages, emails, PDF and Excel files in French or English.

## Adapting it to another organisation

Everything specific to the association lives in **`organisation.json`** (or the file named by `ORGANISATION_FILE`):
acronym and name, logo, name of the governing body, colours, online registration on or off, whether every member must send a document,
list of accepted documents, member profiles (any number), optional country of residence (ISO 3166-1 list, names in each language), minimum seniority required to stand as a candidate, number of days before members' documents are deleted, phone country codes, suggested institutions,
proposed positions, available languages. Each text can be a plain string or one value per language:
`{ "fr": "bureau", "en": "executive board" }`. See the French README for the full list of keys.
Durations and limits (link validity, file sizes, registration limits…) are set once for everyone in `src/config/index.js`.

**Adding a language**: French is the source language and each French text is the key. Copy
`public/assets/js/locales/en.js` (interface) and `src/i18n/en.js` (server), translate the values, then declare the language
in `public/assets/js/i18n.js` and `src/i18n/languages.js`. `tests/i18n.test.js` reports any missing text.

## Security

A single copy of the database file, taken between two votes, does not link a voter to their choice: the file is rewritten in key order within
milliseconds of each vote, so it keeps no trace of the order ballots arrived in. Several copies compared, or one taken at the very moment of a
vote, can reveal choices. **Ballot secrecy still depends on trusting the hosting company and the person who runs the server**: someone who
copies the database several times during a vote could work out a choice.

No default password, bcrypt hashes, `httpOnly` / `SameSite=strict` session cookie, cross-site requests rejected, strict Content Security Policy,
per-account rate limiting (a whole campus often shares one IP address in China). Uploaded PDF, image and Excel files are read in full by a separate
process with restricted rights; images are re-encoded, and PDFs with scripts or attached files are rejected. Documents are stored outside the public
folder and can be scanned by an antivirus on your own server (ClamAV, `CLAMAV` variable). See [SECURITY.md](SECURITY.md) to report a vulnerability, and [docs/AUDIT.md](docs/AUDIT.md) (in French) for the threat model and known limitations prepared for independent auditors.

## Deployment

Step-by-step Linux guide (Node, systemd, nginx, HTTPS, backups), in French: [docs/DEPLOIEMENT.md](docs/DEPLOIEMENT.md).
API reference: [docs/API.md](docs/API.md).

## Licence

[MIT](LICENSE) © 2026 Boubacar BALDE. The Noto fonts in `src/fonts/` keep their own licence, the SIL Open Font License 1.1 ([OFL.txt](src/fonts/OFL.txt)).
