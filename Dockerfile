FROM node:24-bookworm-slim AS client
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund --ignore-scripts
COPY build.mjs tsconfig.json ./
COPY backend/sample.ts backend/
COPY web/ web/
COPY public/ public/
RUN npm run build

FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund --ignore-scripts && mkdir data && chown node:node data
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
WORKDIR /app
# Only the Node runtime is needed after the build. Dependencies are pure JS.
RUN apk --no-cache upgrade && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* && \
    rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY --from=dependencies /app/node_modules/ node_modules/
COPY --chown=node:node --from=dependencies /app/data/ data/
COPY package.json ./
COPY --from=client /app/public/ public/
COPY server.ts ./
COPY licenses/ licenses/
COPY backend/ backend/
COPY lab/ lab/
USER node
ENV HOST=0.0.0.0 PORT=4280 NODE_ENV=production
EXPOSE 4280
HEALTHCHECK --start-period=10s --start-interval=2s --interval=20s --timeout=6s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>{if(!r.ok)process.exit(1)})"
CMD ["node","server.ts"]
