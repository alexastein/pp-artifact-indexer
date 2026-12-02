# Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
# Prompt Summary: "PA3 H3/CWE-1389: multi-stage image, non-root, HEALTHCHECK, no npm or apk in the runtime stage"
# AI Contribution: 100% AI generated / 0% human refactored
# Human Modifications: none yet (started from the PA2 baseline, which was also AI generated)
# Verification: tests/hardening.test.ts (deployment files), docker compose build + health check
# Confidence: Medium

# Stage 1: install all deps and compile TypeScript.
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# Stage 2: production dependencies only. npm runs HERE, so the runtime image does not need it.
FROM node:22-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts

# Stage 3: minimal runtime image.
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
# CWE-1389: the npm bundled in the base image carried known CVEs and nothing here needs it at runtime,
# so we first patch the OS packages, then remove npm, npx, corepack and yarn, and finally the apk package manager.
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg \
 && rm -rf /sbin/apk /etc/apk /lib/apk /usr/share/apk /var/cache/apk
COPY package.json ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY mock-data ./mock-data
COPY migrations ./migrations
# Encrypted manuscripts are written here (mounted as a named volume in compose).
RUN mkdir -p /app/uploads && chown -R node:node /app/uploads
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "dist/server.js"]
