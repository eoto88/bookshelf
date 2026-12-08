# Bookshelf

A self-hosted web app to catalogue a home library and keep track of the books lent to friends.

*Une application web auto-hébergée pour cataloguer une bibliothèque personnelle et suivre les livres prêtés. [Version française ↓](#version-française)*

![Angular 22](https://img.shields.io/badge/Angular-22-dd0031?logo=angular)
![TypeScript](https://img.shields.io/badge/TypeScript-6-3178c6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-zero%20dependency%20API-5fa04e?logo=nodedotjs&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-compose-2496ed?logo=docker&logoColor=white)
![Tests](https://img.shields.io/badge/tests-Vitest%20%2B%20node%3Atest-6e9f18)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

![Table view](docs/screenshots/table.png)

| Shelf view | Book viewer | Mobile |
| --- | --- | --- |
| ![Shelf view](docs/screenshots/shelf.png) | ![Book viewer](docs/screenshots/viewer.png) | ![Mobile](docs/screenshots/mobile.png) |

*Screenshots use fictional demo data.*

## Features

- **Two ways to browse**: a sortable, paginated table, or a bookcase where each book is a spine standing on its real shelf.
- **Book viewer** (`/livre/:id`): the spine grows into the cover with the browser's View Transitions API. You can link to a book directly, and the phone's Back button works.
- **Loans**: lend a book to a friend with an optional due date. Overdue loans are flagged, and each book keeps its loan history.
- **Online lookup**: search Open Library and Google Books by title, author or ISBN to fill in details and covers.
- **Covers**: chosen covers are downloaded and stored on the server. Books without one get a generated cover.
- **Search and filters**: search titles, authors, genres and friends' names, and filter by status (available, lent, overdue).
- **Backup**: export and import the whole collection as JSON. Duplicates are skipped on import.
- **English and French**: follows the browser's language and can be switched from the menu. Dates, plurals and even the direction of the titles on the spines follow the language.
- **Responsive**, with light and dark themes in a wood-and-brass look built on Angular Material.

## Tech highlights

| Area | Choices |
| --- | --- |
| Frontend | Angular 22 standalone components, signals, Angular Material, router with component input binding, View Transitions API |
| Backend | Node.js HTTP API written in TypeScript and run directly by Node (type stripping), with **no runtime dependencies** |
| Storage | A single JSON file. Writes are queued and atomic (temp file + rename), and the previous version is kept as `.bak` |
| Security | Cover downloads go through a host allow-list (including after redirects), with content-type and 5 MB size checks. The Google Books API key stays on the server behind a proxy endpoint |
| Deployment | Multi-stage Docker build: nginx serves the app and proxies `/api`. The API container runs as a non-root user with a health check |
| Tests | Vitest for the frontend, `node:test` for the API, with external services mocked |

## Quick start

### Docker

```bash
cp .env.example .env   # optional: WEB_PORT, DATA_UID/DATA_GID, GOOGLE_BOOKS_API_KEY
docker compose up -d --build
```

Open `http://localhost:8080`. Data is stored on the host in `./data/books.json`.

### Local development

Requires Node.js 24 or later.

```bash
npm install
npm run api      # API on :3000, restarts on change
npm start        # Angular on :4200, /api proxied to :3000
```

Load sample data from the app menu with **Importer (JSON)** and the file [`imports/exemple.json`](imports/exemple.json).

### Tests

```bash
npm test             # frontend (Vitest)
npm run test:api     # API (node:test)
```

---

## Version française

**Bookshelf** est une application web auto-hébergée qui sert à cataloguer les livres de la maison, étagère par étagère, et à savoir à qui on les a prêtés.

### Fonctionnalités

- **Vue Tableau** (triable, paginée) ou **vue Étagère**, où chaque livre est un dos rangé sur sa tablette.
- **Lutrin** (`/livre/:id`) : le dos s'agrandit jusqu'à la couverture (View Transitions). On peut ouvrir un livre par un lien direct, et le bouton Retour du téléphone fonctionne.
- **Prêts** : nom de l'ami, date de retour facultative, retards signalés et historique des prêts.
- **Recherche en ligne** sur Open Library et Google Books (titre, auteur ou ISBN).
- **Couvertures** téléchargées sur le serveur, ou générées quand il n'y en a pas.
- **Sauvegarde** : export et import JSON. Les doublons sont ignorés à l'import.
- **Français et anglais** : la langue du navigateur est choisie par défaut et se change dans le menu.
- Interface adaptée au téléphone, avec thème clair et sombre.

### Commandes

| Commande | Rôle |
| --- | --- |
| `npm run api` | Démarre l'API sur le port 3000 (redémarre à chaque modification du code) |
| `npm start` | Démarre Angular sur le port 4200. Les appels `/api` sont relayés vers le port 3000 (`proxy.conf.json`) |
| `npm run reseau` | Comme `npm start`, mais accessible depuis les autres appareils du réseau local |
| `npm run build && npm run serveur` | Version finale : l'API sert aussi l'application compilée, tout passe par le port 3000 |
| `npm test` / `npm run test:api` | Lance les tests du frontend ou de l'API |

Variables d'environnement : `PORT` (3000), `HOST` (0.0.0.0), `DATA_FILE` (data/books.json) et `GOOGLE_BOOKS_API_KEY`. Le serveur les lit aussi dans `.env`.

### Docker

```bash
docker compose up -d --build
```

- nginx sert l'application sur `http://localhost:8080` et relaie `/api` vers le conteneur de l'API.
- Les données restent sur la machine hôte, dans `./data/books.json`.
- Le fichier `.env` contient le port (`WEB_PORT`), l'utilisateur propriétaire des données (`DATA_UID` / `DATA_GID`, à obtenir avec `id -u` / `id -g`) et la clé Google Books (`GOOGLE_BOOKS_API_KEY`).

### Clé Google Books (facultative)

Sans clé, la recherche Google utilise un quota anonyme partagé, souvent épuisé. Pour avoir votre propre quota (1 000 recherches gratuites par jour) :

1. Sur https://console.cloud.google.com/, créez un projet et activez **Books API** (« API et services », puis « Bibliothèque »).
2. Dans « Identifiants », créez une **clé API**. Limitez-la à « Books API » (« Restrictions relatives aux API »).
3. Ajoutez-la dans `.env` (`GOOGLE_BOOKS_API_KEY=…`), puis redémarrez l'API (`npm run api`, ou `docker compose up -d` avec Docker).

La clé reste sur le serveur : le navigateur passe par `/api/lookup/google`.

### API

| Route | Rôle |
| --- | --- |
| `GET /api/books` | Liste des livres |
| `POST /api/books` | Ajoute un livre |
| `GET` · `PUT` · `DELETE /api/books/:id` | Lit, modifie ou supprime un livre |
| `POST /api/books/import` | Ajoute une liste de livres. Les doublons sont ignorés |
| `PUT /api/books/:id/cover` | Avec `{ "url": "…" }` : télécharge la couverture et la garde dans `data/covers/` |
| `GET /api/covers/:fichier` | Sert une couverture enregistrée |
| `GET /api/lookup/google` | Relais vers Google Books, avec la clé du serveur |

Les couvertures ne sont téléchargées que depuis Open Library (et archive.org) et Google Books. Seuls les formats JPEG, PNG et WebP sont acceptés, jusqu'à 5 Mo.

Chaque écriture passe par un fichier temporaire, qui remplace ensuite `books.json` d'un seul coup. La version précédente est gardée dans `books.json.bak`.

## License / Licence

[MIT](LICENSE)
