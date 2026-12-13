FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production CONTENT_OS_CONTAINER_PREVIEW=1
COPY --chown=node:node scripts/ ./scripts/
COPY --chown=node:node docker/entrypoint.mjs ./entrypoint.mjs
RUN mkdir -p /app/state /app/state/data /app/state/brain /app/state/backups /app/state/logs \
    && chown -R node:node /app/state \
    && ln -s /app/state/data /app/data \
    && ln -s /app/state/brain /app/brain \
    && ln -s /app/state/backups /app/backups \
    && ln -s /app/state/logs /app/logs
USER node
EXPOSE 4517
HEALTHCHECK --interval=20s --timeout=15s --start-period=30s CMD ["node","-e","require('node:http').get('http://127.0.0.1:4517/favicon.ico',r=>{r.resume();if(r.statusCode!==204)process.exitCode=1}).on('error',()=>{process.exitCode=1})"]
CMD ["node","/app/entrypoint.mjs"]
