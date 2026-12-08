# Bookshelf

This project was generated using [Angular CLI](https://github.com/angular/angular-cli) version 22.2.6.

## Development server

To start a local development server, run:

```bash
ng serve
```

Once the server is running, open your browser and navigate to `http://localhost:4200/`. The application will automatically reload whenever you modify any of the source files.

## Code scaffolding

Angular CLI includes powerful code scaffolding tools. To generate a new component, run:

```bash
ng generate component component-name
```

For a complete list of available schematics (such as `components`, `directives`, or `pipes`), run:

```bash
ng generate --help
```

## Building

To build the project run:

```bash
ng build
```

This will compile your project and store the build artifacts in the `dist/` directory. By default, the production build optimizes your application for performance and speed.

## Running unit tests

To execute unit tests with the [Vitest](https://vitest.dev/) test runner, use the following command:

```bash
ng test
```

## Running end-to-end tests

For end-to-end (e2e) testing, run:

```bash
ng e2e
```

Angular CLI does not come with an end-to-end testing framework by default. You can choose one that suits your needs.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.

## Serveur (API Node.js)

Les livres sont enregistrés par une petite API Node.js (dossier `server/`, aucune dépendance) dans `data/books.json`.

| Commande | Rôle |
| --- | --- |
| `npm run api` | Démarre l'API sur le port 3000 (redémarre à chaque modification du code) |
| `npm run reseau` | Démarre Angular sur le port 4200. Les appels `/api` sont relayés vers le port 3000 (`proxy.conf.json`) |
| `npm run build && npm run serveur` | Version finale : l'API sert aussi l'application compilée, tout passe par le port 3000 |
| `npm run test:api` | Lance les tests de l'API |

Variables d'environnement : `PORT` (3000), `HOST` (0.0.0.0), `DATA_FILE` (data/books.json) et `GOOGLE_BOOKS_API_KEY`. Le serveur les lit aussi dans `.env`.

### Clé Google Books

Sans clé, la recherche Google utilise un quota anonyme partagé, souvent épuisé. Pour avoir votre propre quota (1 000 recherches par jour, gratuites) :

1. Sur https://console.cloud.google.com/, créez un projet et activez **Books API** (« API et services », puis « Bibliothèque »).
2. Dans « Identifiants », créez une **clé API**. Limitez-la à « Books API » (« Restrictions relatives aux API »).
3. Ajoutez-la dans `.env` : `GOOGLE_BOOKS_API_KEY=…`, puis redémarrez l'API (`npm run api`, ou `docker compose up -d` pour Docker).

La clé reste sur le serveur : le navigateur passe par `/api/lookup/google`.

Points d'accès :

- `GET /api/books`
- `GET|PUT|DELETE /api/books/:id`
- `POST /api/books`
- `POST /api/books/import` (une liste de livres ; les doublons sont ignorés)
- `PUT /api/books/:id/cover` avec `{ "url": "…" }` : télécharge la couverture et la garde dans `data/covers/`
- `GET /api/covers/:fichier`

Les couvertures ne sont téléchargées que depuis Open Library (et archive.org) et Google Books. Seules les images JPEG, PNG et WebP sont acceptées, jusqu'à 5 Mo.

Chaque écriture passe par un fichier temporaire, puis remplace `books.json` d'un coup. La version précédente est gardée dans `books.json.bak`.

## Docker

```bash
docker compose up -d --build
```

- L'application est servie sur `http://localhost:8080` par nginx, qui relaie `/api` vers le conteneur de l'API.
- Les données restent dans `./data/books.json`, sur la machine hôte.
- Le fichier `.env` contient le port (`WEB_PORT`), l'utilisateur propriétaire des données (`DATA_UID` / `DATA_GID`, à obtenir avec `id -u` / `id -g`) et la clé Google Books (`GOOGLE_BOOKS_API_KEY`).
