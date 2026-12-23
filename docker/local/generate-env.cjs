// Run once, inside a container, by the start scripts. Its output is written to .env and never shown.
const crypto=require('node:crypto');
for(const k of ['POSTGRES_ADMIN_PASSWORD','POSTIZ_DB_PASSWORD','TEMPORAL_DB_PASSWORD','POSTIZ_JWT_SECRET','WA_TOKEN'])console.log(k+'='+crypto.randomBytes(32).toString('hex'));
