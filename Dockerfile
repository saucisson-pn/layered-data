# Production image for the Layered Data workshop (issue 05).
#
# Multi-stage: the builder installs the locked npm graph and builds the
# frontend bundle; the runtime carries only the dependency-free Node
# server, the built bundle and the package manifest (the ESM marker),
# and runs as the unprivileged `node` user.
#
# HOST=0.0.0.0 here on purpose: inside a container, published ports route
# through the container interface, and docker-compose.yml publishes the
# port on host loopback only (127.0.0.1:4173). Bare-metal runs keep the
# code default of 127.0.0.1 (server/models/settings.ts).

FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build
# The VS Code extension (item 45): package the .ld grammar into the
# static output so the Install page serves the built .vsix from the
# same origin. vsce runs from the npm cache (no graph change - the
# extension itself is zero-dependency data), the output lands beside
# the app's own hashed assets.
RUN cd editors/vscode && npx --yes "@vscode/vsce@^2.32.0" package --out /app/dist/layered-data.vsix

FROM node:24-alpine AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4173
WORKDIR /app
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/server ./server
COPY --from=build /app/dist ./dist
USER node
EXPOSE 4173
# Exec form (JSON array) on purpose: shell form breaks on the embedded
# quotes of the probe one-liner. The probe hits the loopback-bound
# server on $PORT (4173 in the image, 8791 in the VPS deployment).
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/api/health`).then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "server/main.ts"]
