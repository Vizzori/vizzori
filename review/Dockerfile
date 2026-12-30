# vizzori for whoever runs it for others: Node.js, and a git that is new enough (2.45). The usual
# image `node:24` is on Debian 12, where git is 2.39. The hash makes a new image a change somebody sees;
# `docker buildx imagetools inspect node:24-trixie-slim` names the newest one.
FROM node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6
RUN apt-get update \
  && apt-get install --yes --no-install-recommends ca-certificates git \
  && rm -rf /var/lib/apt/lists/* \
  # Nothing here installs a package.
  && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-* /usr/local/bin/yarn* \
  && install --directory --owner=node --group=node --mode=0700 /state
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/reviewers ./reviewers
COPY --from=build /app/service.yaml ./
COPY --from=build /app/tables ./tables
# The records and the fetched code. Give it a volume, or both are gone with the container.
ENV XDG_STATE_HOME=/state
USER node
ENTRYPOINT ["node", "/app/dist/cli.js"]
