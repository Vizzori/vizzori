# vizzori for whoever runs it for others: Node.js, and a git that is new enough (2.45). The usual
# image `node:24` is on Debian 12, where git is 2.39.
FROM node:24-trixie-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-trixie-slim
RUN apt-get update \
  && apt-get install --yes --no-install-recommends ca-certificates git \
  && rm -rf /var/lib/apt/lists/* \
  && install --directory --owner=node --group=node --mode=0700 /state
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/reviewers ./reviewers
COPY --from=build /app/tables ./tables
# The records and the fetched code. Give it a volume, or both are gone with the container.
ENV XDG_STATE_HOME=/state
USER node
ENTRYPOINT ["node", "/app/dist/cli.js"]
