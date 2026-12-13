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
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s CMD ["node","-e","fetch('http://127.0.0.1:4517/').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node","/app/entrypoint.mjs"]
