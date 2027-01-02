FROM node:22-bookworm-slim
WORKDIR /app

COPY saas/package.json ./saas/package.json
RUN cd saas && npm install --omit=dev --no-audit --no-fund

COPY scripts ./scripts
COPY saas ./saas
COPY workers/whatsapp ./workers/whatsapp

RUN chown -R node:node /app
USER node

EXPOSE 4600 3030
CMD ["node", "saas/server.mjs"]
