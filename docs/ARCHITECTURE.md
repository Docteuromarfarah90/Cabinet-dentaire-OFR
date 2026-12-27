# Architecture — Cabinet dentaire Dr Omar Farah Robleh

## Choix de stack

L’application est construite avec **Node.js 22, Express, EJS et SQLite** (`node:sqlite` en local, Turso via `@libsql/client` si `TURSO_DATABASE_URL` est défini).

Ce choix privilégie :

- un auto-hébergement simple sur un VPS Linux à bas coût ;
- une base SQLite persistante en local, ou Turso pour un hébergement cloud ;
- un démarrage rapide, des tests automatisés sans compilation native ;
- une interface serveur (EJS) responsive, utilisable depuis un ordinateur, une tablette ou un téléphone.

Aucun service payant n’est requis. SMTP, SMS, iCloud CalDAV et Google Calendar sont optionnels.

## Vue d’ensemble

```
Navigateur / Siri / CalDAV / Google
              │
              ▼
        Express (src/app.js)
   ┌──────────┼──────────────┐
   │          │              │
 Vues EJS   API REST      Flux ICS
 session    jeton API     jeton
 CSRF       rate limit
   │          │
   └──────────┼──────────────┘
              ▼
     Services métier
  patients, agenda, soins,
  sync calendrier, rappels,
  facturation, statistiques
              │
              ▼
     SQLite local (data/cabinet.sqlite)
     ou Turso (TURSO_DATABASE_URL)
     + radiographies en BLOB dans la base
```

## Modules

| Dossier | Rôle |
| --- | --- |
| `src/routes` | Pages HTML et endpoints internes |
| `src/routes/rest.js` | API REST JSON pour Siri et intégrations |
| `src/services` | Règles métier, sync, rappels, stats |
| `src/middleware` | Session, CSRF, auth, jeton API, débit |
| `src/views` | Interface française |
| `scripts` | Migrations, seed, bibliothèques |
| `tests` | Tests Node.js + SuperTest |

## Authentification

- Session HTTP sécurisée (`httpOnly`, `sameSite=lax`), stockage SQLite.
- Mots de passe hachés avec bcrypt.
- Protection CSRF sur les formulaires.
- Deux rôles : `praticien` (administrateur) et `secretaire`.
- API REST : jeton `API_TOKEN`, en-têtes `Authorization: Bearer` ou `X-API-Key`, comparaison en temps constant.

## Agenda et miroir calendrier

L’agenda interne est la source de vérité. Apple iCloud (CalDAV) et Google Calendar (OAuth 2.0) restent des miroirs du même agenda.

Champs de synchronisation sur `appointments` :

- `icloud_uid`, `icloud_etag`, `icloud_href`
- `google_event_id`
- `updated_at`, `last_synced_at`, `sync_source`

Résolution de conflits : **last-write-wins** selon l’horodatage de mise à jour. Chaque opération est journalisée dans `calendar_sync_log`.

Un flux `.ics` lecture seule, protégé par jeton, permet l’abonnement depuis iOS ou Android.

## Rappels

Un planificateur interne (`node-cron`) envoie des rappels 24 h et 2 h avant chaque rendez-vous :

- notification dans l’application ;
- e-mail SMTP si configuré, sinon journal local ;
- SMS via passerelle HTTP, Twilio, ou simulation.

## Schéma SQLite

### `users`
`id`, `username`, `email`, `password_hash`, `full_name`, `role`, `is_active`, `created_at`, `updated_at`

### `settings`
Paires `key` / `value` : identité du cabinet, SMTP, SMS, CalDAV, Google OAuth, jeton ICS.

### `sessions`
`sid`, `sess`, `expired`

### `patients`
Identité, `file_number` unique, téléphone avec indicatif, e-mail obligatoire, contact d’urgence, adresse postale complète, antécédents.

Index : nom, téléphone, e-mail, date de création.

### `appointments`
`patient_id`, `type` (`consultation`, `urgence`, `controle`, `chirurgie`), `status` (`planifie`, `confirme`, `honore`, `annule`, `absent`), `start_at`, `end_at`, champs de sync.

Index : début, patient, statut, `icloud_uid`, `google_event_id`.

### `calendar_sync_log`
Journal des poussées et tirages iCloud / Google.

### `icd10_codes` / `ccam_acts`
Bibliothèques préremplies, recherche par code ou libellé.

### `patient_diagnoses` / `diagnosis_acts`
Diagnostic CIM-10 lié à une ou plusieurs dents FDI et à des actes CCAM.

### `treatment_plans` / `treatment_sessions` / `session_acts`
Plans par catégorie, séances, coûts, statuts `planifie`, `en_cours`, `termine`, `annule`.

### `radiographs` / `radiograph_annotations`
Clichés originaux inchangés, stockés en BLOB (`image_data`, `mime_type`, `file_size`, `original_filename`, maximum 10 Mo). Les annotations restent en JSON, avec l’image annotée également en BLOB. `GET /radiologie/:id/image` sert le cliché après authentification (`Cache-Control: private`). Un ancien fichier disque n’est lu que si le BLOB est absent.

### `prescriptions` / `prescription_items` / `prescription_templates`
Ordonnances éditables et modèles.

### `invoices` / `invoice_items` / `payments` / `receipts`
Factures, paiements (`especes`, `carte`, `virement`, `mobile_money`), reçus numérotés.

### `reminders` / `notifications` / `outbound_log`
Historique des rappels, notifications internes, journal e-mail/SMS.

## Migrations et seed

```bash
npm run migrate
npm run seed
```

Le seed charge les bibliothèques CIM-10 / CCAM, les modèles d’ordonnances, des patients djiboutiens (`+253`), des rendez-vous, soins, radios, factures et statistiques sur plusieurs mois. Au démarrage, le seed n’est exécuté que si la base est vide.

## Turso et Render

La couche `src/db/index.js` expose la même API asynchrone pour SQLite local et Turso. Les radiographies sont stockées dans cette même base, afin de survivre au disque éphémère de Render. Render déploie le service via `render.yaml` (`plan: free`, `healthCheckPath: /health`). Les identifiants de production viennent de `ADMIN_PASSWORD`, `SECRETARY_PASSWORD`, `API_TOKEN` et `SESSION_SECRET`.

## API REST

Voir `README.md` et `/api/docs`. Les cinq endpoints Siri sont authentifiés par jeton et limités en débit.
