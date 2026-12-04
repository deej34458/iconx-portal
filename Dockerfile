# Build stage: install dependencies (build tools are only here in case the SQLite driver must compile).
FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Runtime stage: only the app code that should ship. No spreadsheets, tests, or data.
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=3000
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY scripts ./scripts
COPY public ./public
COPY admin-assets ./admin-assets
COPY views ./views
RUN mkdir -p /data
EXPOSE 3000
CMD ["node", "src/server.js"]
