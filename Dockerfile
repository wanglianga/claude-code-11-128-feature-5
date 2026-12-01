# syntax=docker/dockerfile:1

# --- build stage -----------------------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app

ARG NPM_REGISTRY=https://registry.npmmirror.com
RUN npm config set registry "$NPM_REGISTRY"

COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund

COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src

RUN npm run build

# --- runtime stage -----------------------------------------------------------
# Dependency-free static server (Node built-ins only) for the built SPA.
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY server.mjs ./
COPY --from=build /app/dist ./dist

EXPOSE 4173
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD node -e "fetch('http://127.0.0.1:4173/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.mjs"]
