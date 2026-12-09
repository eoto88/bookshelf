# syntax=docker/dockerfile:1

# ── API: Node.js runs the TypeScript sources directly, no dependencies needed ──
FROM node:26-alpine AS api
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 DATA_FILE=/app/data/books.json
COPY server/ ./server/
# Models shared with the app (types, reading statuses and rating bounds).
# package.json only says the sources are ES modules; nothing is installed.
COPY package.json ./
COPY src/app/models/book.ts src/app/models/api-error.ts ./src/app/models/
RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "server/main.ts"]

# ── Frontend build ──
FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY angular.json tsconfig*.json ./
COPY public/ ./public/
COPY src/ ./src/
RUN npx ng build

# ── Frontend: nginx serves the app and forwards /api to the API container ──
FROM nginx:1.29-alpine AS frontend
# Runs as the image's unprivileged "nginx" user: no "user" directive, the pid file in /tmp,
# temporary files in a directory it owns, and a port above 1024 (see docker/nginx.conf).
RUN sed -i -e '/^user /d' -e 's,^pid .*,pid /tmp/nginx.pid;,' /etc/nginx/nginx.conf \
 && chown -R nginx:nginx /var/cache/nginx
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/bookshelf/browser /usr/share/nginx/html
USER nginx
EXPOSE 8080
