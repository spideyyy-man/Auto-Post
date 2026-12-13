const crypto=require('node:crypto');
for(const k of ['POSTGRES_ADMIN_PASSWORD','POSTIZ_DB_PASSWORD','TEMPORAL_DB_PASSWORD','POSTIZ_JWT_SECRET','WA_API_KEY','WA_SECOND_API_KEY'])console.log(k+'='+crypto.randomBytes(32).toString('hex'));
