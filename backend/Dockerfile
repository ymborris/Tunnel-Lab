# Build with: docker build -f backend/Dockerfile -t tunnellab-api .
FROM node:24-bookworm-slim AS compile
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.backend.json ./
COPY scripts/build-api.mjs ./scripts/build-api.mjs
COPY src/backend ./src/backend
COPY src/lib ./src/lib
COPY backend/package.json backend/package-lock.json backend/README.md ./backend/
COPY .env.example ./
RUN npm run build:api

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=4000 HOST=0.0.0.0
COPY --from=compile /app/build/backend/package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --from=compile --chown=node:node /app/build/backend/server ./server
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=4s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz',{signal:AbortSignal.timeout(2000)}).then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "server/backend/index.js"]
