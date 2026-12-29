# syntax=docker/dockerfile:1

FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-slim
# Chromium prints the resume PDF; the fonts cover accented text.
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium fonts-dejavu-core fonts-liberation \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/examples ./examples
ENV NODE_ENV=production \
    HEARTHWAY_HOST=0.0.0.0 \
    HEARTHWAY_PORT=3000 \
    HEARTHWAY_DATA_DIR=/app/data \
    HEARTHWAY_CHROMIUM_PATH=/usr/bin/chromium
# HEARTHWAY_BEHIND_AUTH_PROXY is deliberately not set: the guard in config.ts
# keeps refusing non-loopback hosts unless the operator opts in.
RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + process.env.HEARTHWAY_PORT + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "dist/src/server/index.js"]
