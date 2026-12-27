# Cabinet dentaire — Dr Omar Farah Robleh

Application web **open source (MIT)**, **auto-hébergeable** et **en français** pour la gestion du cabinet du Dr Omar Farah Robleh, chirurgien-dentiste à Djibouti.

Elle fonctionne sans service payant obligatoire : SQLite local ou Turso, rappels en simulation, synchronisation calendrier optionnelle.

## Fonctionnalités

- Authentification multi-utilisateurs (praticien / secrétaire), sessions, CSRF, mots de passe bcrypt
- Fiches patients complètes (téléphone avec indicatif `+253` par défaut, e-mail, urgence, adresse, antécédents)
- Agenda jour / semaine / mois, couleurs par type, détection de conflits
- Synchronisation bidirectionnelle **iCloud CalDAV** et **Google Calendar OAuth**, miroir de l’agenda interne
- Flux `.ics` sécurisé, rappels 24 h et 2 h (notification, e-mail, SMS)
- Diagnostics CIM-10, actes CCAM, schéma FDI, plans de traitement, radiologie annotable
- Ordonnances, factures, reçus, statistiques semaine / mois / année
- **API REST** documentée (OpenAPI / Swagger) pour les **Raccourcis Siri** iPhone

## Architecture

Stack : **Node.js 22 + Express + EJS + SQLite**, avec **Turso** (`@libsql/client`) lorsque `TURSO_DATABASE_URL` est défini.

Documentation détaillée : [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

```
src/           application Express, services, vues
public/        CSS, JS, Chart.js, Swagger UI, radios
scripts/       migrations et données de démonstration
tests/         tests automatisés
data/          base SQLite persistante
```

## Installation locale

Prérequis : Node.js 22.5 ou plus.

```bash
cp .env.example .env
# Modifiez SESSION_SECRET et API_TOKEN
npm install
npm run setup
npm start
```

Ouvrez [http://localhost:3000](http://localhost:3000).

### Identifiants de démonstration

| Rôle | Identifiant | Mot de passe |
| --- | --- | --- |
| Praticien / Administrateur | `omar` | `Cabinet2026!` |
| Secrétaire / Assistante | `secretaire` | `Accueil2026!` |

Jeton API de démonstration (`.env`) : `demo-api-token-change-me`  
Documentation interactive : [http://localhost:3000/api/docs](http://localhost:3000/api/docs)

## Déploiement VPS (Docker)

```bash
cp .env.example .env
# Renseignez SESSION_SECRET, API_TOKEN, APP_URL=https://agenda.example.com
docker compose up -d --build
```

Le volume `./data` conserve la base SQLite. Les radiographies et leurs annotations sont stockées dans la base, pas sur le disque `uploads/`.

### Nginx + HTTPS

```nginx
server {
  listen 80;
  server_name agenda.example.com;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

Puis : `sudo certbot --nginx -d agenda.example.com`

### Caddy + HTTPS

```
agenda.example.com {
  reverse_proxy 127.0.0.1:3000
}
```

### Installation manuelle sans Docker

```bash
sudo apt update && sudo apt install -y nginx
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
git clone <url-du-depot> /opt/cabinet-dentaire
cd /opt/cabinet-dentaire
cp .env.example .env
npm ci --omit=dev
npm run setup
```

Service systemd `/etc/systemd/system/cabinet-dentaire.service` :

```ini
[Unit]
Description=Cabinet dentaire
After=network.target

[Service]
WorkingDirectory=/opt/cabinet-dentaire
EnvironmentFile=/opt/cabinet-dentaire/.env
ExecStart=/usr/bin/node src/server.js
Restart=always
User=www-data

[Install]
WantedBy=multi-user.target
```

### Sauvegarde SQLite

```bash
sqlite3 data/cabinet.sqlite ".backup 'backup/cabinet-$(date +%F).sqlite'"
```

Planifiez cette commande chaque nuit (`cron`) et copiez aussi `public/uploads`.

## iCloud Calendar (CalDAV)

1. Sur [account.apple.com](https://account.apple.com), créez un **mot de passe spécifique à l’application**.
2. Dans **Paramètres**, renseignez l’URL `https://caldav.icloud.com`, l’Apple ID et ce mot de passe.
3. Cliquez sur **Tester iCloud**, choisissez l’URL du calendrier si besoin, puis **Synchroniser maintenant**.

L’application découvre automatiquement le serveur shard `pXX-caldav.icloud.com`. Les créations, modifications et suppressions sont poussées vers iCloud ; les changements iCloud reviennent vers l’agenda interne. En cas de conflit, la dernière écriture (`updated_at`) l’emporte.

Abonnement `.ics` (lecture seule, iOS et Android) : Paramètres → Flux iCalendar.

## Google Calendar (Gmail) — OAuth 2.0

Utile lors d’un changement de téléphone (iPhone ↔ Samsung Android) : l’agenda du cabinet reste disponible dans le compte Google.

1. Ouvrez [Google Cloud Console](https://console.cloud.google.com/).
2. Créez un projet, activez **Google Calendar API**.
3. Configurez l’écran de consentement OAuth (externe, utilisateur de test = votre Gmail).
4. Créez un identifiant **Application Web**.
5. Ajoutez l’URI de redirection : `https://votre-domaine/parametres/google/callback`  
   (en local : `http://localhost:3000/parametres/google/callback`).
6. Copiez le Client ID et le Client Secret dans **Paramètres**.
7. Enregistrez, puis cliquez sur **Connecter Google**.
8. Choisissez l’identifiant du calendrier (`primary` par défaut) et lancez une synchronisation.

Apple et Google restent des miroirs du **même agenda interne**. Les champs `icloud_uid`, `icloud_etag`, `google_event_id` et `updated_at` sont stockés ; le journal de synchronisation est visible dans Paramètres.

La tâche périodique (15 min par défaut) et le bouton manuel relancent le miroir.

## SMTP et SMS

- SMTP : hôte, port, identifiants dans Paramètres ou `.env`. Sans SMTP, les e-mails sont journalisés.
- SMS : `simulation` (défaut), passerelle HTTP, ou Twilio.
- Les rappels utilisent le téléphone et l’e-mail du patient.

## API REST (Siri et intégrations)

Authentification : `Authorization: Bearer <API_TOKEN>` **ou** `X-API-Key: <API_TOKEN>`.

Limite de débit : 60 requêtes / minute / IP par défaut (`API_RATE_LIMIT_MAX`). Réponse `429` avec `Retry-After` et en-têtes `RateLimit-*`.

Spécification : `/api/openapi.json`  
Swagger UI : `/api/docs`

### Exemples curl

```bash
export TOKEN="demo-api-token-change-me"
export BASE="http://localhost:3000"

curl -s -H "Authorization: Bearer $TOKEN" "$BASE/api/agenda/today"
curl -s -H "X-API-Key: $TOKEN" "$BASE/api/agenda/upcoming?days=7&limit=10"
curl -s -H "Authorization: Bearer $TOKEN" "$BASE/api/patients/search?q=Hassan"
curl -s -H "Authorization: Bearer $TOKEN" "$BASE/api/stats/today"

curl -s -X POST "$BASE/api/appointments" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"patient_id":1,"start_at":"2026-12-28T09:00","end_at":"2026-12-28T09:30","type":"consultation","title":"Contrôle"}'
```

| Méthode | Endpoint | Description |
| --- | --- | --- |
| GET | `/api/agenda/today` | Rendez-vous du jour |
| GET | `/api/agenda/upcoming` | Prochains rendez-vous (`days`, `limit`) |
| POST | `/api/appointments` | Création, validation, conflit, sync |
| GET | `/api/patients/search?q=` | Recherche patient |
| GET | `/api/stats/today` | Statistiques du jour |

## Raccourcis Siri sur iPhone

Prérequis : l’application doit être joignable en HTTPS depuis l’iPhone. Remplacez `https://agenda.example.com` et le jeton.

### a) « Mes rendez-vous du jour »

1. Ouvrez l’app **Raccourcis**.
2. Touchez **+** pour créer un raccourci, nommez-le **Mes rendez-vous du jour**.
3. Ajoutez l’action **Obtenir le contenu de l’URL**.
4. URL : `https://agenda.example.com/api/agenda/today`
5. Méthode : **GET**
6. En-têtes :
   - `Authorization` = `Bearer VOTRE_API_TOKEN`
   - `Accept` = `application/json`
7. Ajoutez **Obtenir le dictionnaire** depuis le contenu de l’URL.
8. Ajoutez **Obtenir la valeur** `appointments` du dictionnaire.
9. Ajoutez **Répéter avec chaque** élément :
   - **Obtenir la valeur** `spoken_summary`
   - **Énoncer le texte** (ou **Afficher le résultat**)
10. Si la liste est vide, ajoutez **Énoncer le texte** : « Aucun rendez-vous aujourd’hui. »
11. Dans les détails du raccourci, activez **Afficher dans l’app** et éventuellement **Siri**.
12. Dites : « Dis Siri, Mes rendez-vous du jour. »

### b) Créer un rendez-vous à la voix

1. Créez le raccourci **Nouveau rendez-vous cabinet**.
2. Action **Demander une saisie** : « Nom du patient » (texte).
3. Action **Obtenir le contenu de l’URL** :
   - URL : `https://agenda.example.com/api/patients/search?q=` suivi de la saisie (variable)
   - GET, mêmes en-têtes d’authentification
4. **Obtenir la valeur** `patients`, puis **Obtenir l’élément** « Premier élément », puis `id`.
5. **Demander une saisie** : « Date et heure de début » (date).
6. **Demander une saisie** : « Date et heure de fin » (date).
7. **Demander une saisie** : « Motif » (texte).
8. Action **Obtenir le contenu de l’URL** :
   - URL : `https://agenda.example.com/api/appointments`
   - Méthode : **POST**
   - En-têtes : `Authorization: Bearer VOTRE_API_TOKEN`, `Content-Type: application/json`
   - Corps JSON :
     - `patient_id` = identifiant trouvé
     - `start_at` = début (format `AAAA-MM-JJTHH:MM`)
     - `end_at` = fin
     - `type` = `consultation`
     - `title` = motif
9. **Obtenir la valeur** `appointment` puis `spoken_summary`, puis **Énoncer le texte**.
10. En cas de conflit (`409`), Siri peut lire le message d’erreur.
11. Dites : « Dis Siri, Nouveau rendez-vous cabinet. »

Les dates sans fuseau sont interprétées dans le fuseau du cabinet (`Africa/Djibouti` par défaut). La devise par défaut est le franc djiboutien (`DJF`).

## Turso et déploiement Render (offre gratuite)

Sans `TURSO_DATABASE_URL`, l’application utilise SQLite local (`DATABASE_PATH`). Avec `TURSO_DATABASE_URL` et `TURSO_AUTH_TOKEN`, les migrations, le seed initial (uniquement si la base est vide) et toutes les requêtes passent par Turso.

1. Créez une base Turso et récupérez l’URL `libsql://...` ainsi que le jeton.
2. Sur [Render](https://render.com), créez un Blueprint à partir de ce dépôt : `render.yaml` décrit le service web Node.js en plan `free`, avec `GET /health` comme contrôle de santé.
3. Renseignez les variables secrètes : `SESSION_SECRET`, `API_TOKEN`, `ADMIN_PASSWORD`, `SECRETARY_PASSWORD`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, et `APP_URL` (URL HTTPS Render).
4. En production, l’application refuse de démarrer si ces identifiants manquent ou s’ils reprennent les mots de passe de démonstration.

Le serveur écoute sur `0.0.0.0` et `PORT` (3000 par défaut). `trust proxy` est activé pour les cookies de session derrière le HTTPS de Render.

Les radiographies et leurs annotations sont enregistrées dans SQLite ou Turso (BLOB, 10 Mo maximum par image) et servies par `GET /radiologie/:id/image` après authentification. Elles restent donc disponibles même si le disque Render est éphémère.

## Tests

```bash
npm test
```

Les tests couvrent l’authentification, les patients, l’agenda, CIM-10/CCAM, les traitements, la radiologie (stockage et lecture en base, y compris via le client Turso), les ordonnances, la facturation, les statistiques, l’export `.ics`, les cinq endpoints API, le jeton (401 / 200 / 201) et le rate limiting.

## Licence

MIT — voir [LICENSE](LICENSE).
