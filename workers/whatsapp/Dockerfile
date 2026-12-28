FROM docker.io/library/node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
ENV NODE_ENV=production WA_HOST=0.0.0.0 WA_DATA_DIR=/sessions
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force && mkdir /sessions && chown node:node /sessions
COPY core.mjs inbox.mjs crypto.mjs db.mjs credits.mjs provider-baileys.mjs provider-meta.mjs manager.mjs server.mjs ./
USER node
CMD ["node","server.mjs"]
