// The approval page: this week's LinkedIn posts exactly as they will go out, each with Send / Don't send.
// A slot (Post n) can hold several suggestions: the locked one (any status but "option") and alternatives with status
// "option". Lock swaps them; Edit opens a Claude terminal on one suggestion (agent.ps1 -Action edit).
// Usage: node scripts/approve.mjs   (or powershell -File scripts\agent.ps1 -Action approve). Opens http://127.0.0.1:4517.
// Send writes the approved post to data/outbox/, then agent.ps1 -Action send runs Claude headless with only the Uplika
// upload/publish/read tools to schedule exactly that. This server checks Claude's read-back against what was approved
// and writes the final status into brain/week.md. Nothing is scheduled without a click on this page.
import http from 'node:http';
import {openCore} from './upgrade-core.mjs';
import {openStudio,checkDraft} from './studio-core.mjs';
import {publisherMode,publisherConfigured,observeRemote} from './publisher.mjs';
import {openScheduler,mediaManifest,scheduleDigest,validatePolicy,suggestions} from './scheduler-core.mjs';
import {openOps,maintain,fullBackup,analyticsSummary,verifyBackup} from './operations.mjs';
import {library} from './media-intelligence.mjs';
import {openLearning,performanceBacktest} from './learning-core.mjs';
import {remoteEnabled,connectionCheck,changeRemote,openRemoteLog,remoteDigest} from './remote-controls.mjs';
import {openGallery} from './gallery-core.mjs';
import {youtubeAccounts} from './platform-accounts.mjs';
import {localPublishers,openMessageBank} from './local-publishers.mjs';
import {productConnections} from './product-connections.mjs';
import {platformOverview} from './platform-overview.mjs';
import {openWaRules} from './wa-rules.mjs';
import {waAccounts} from './wa-accounts.mjs';
import {existingOpenWAEnv,serviceAdmin} from './service-admin.mjs';
import {exportGallery} from './offline-export.mjs';
import {openPostizWorkspace} from './postiz-workspace.mjs';
import {openProviderLab} from './provider-lab.mjs';
import {openProviderControl} from './provider-control.mjs';
let _providerControl;const providerControl=()=>{providerLab();return _providerControl??=openProviderControl(LI,gallery(),{postizRoot:path.resolve(LI,'..','postiz'),waRoot:path.resolve(LI,'..','..','openwa-control')})};
let _providerLab;const providerLab=()=>_providerLab??=openProviderLab(LI,gallery(),{postizRoot:path.resolve(LI,'..','postiz'),waRoot:path.resolve(LI,'..','..','openwa-control')});
let _postizWorkspace;const postizWorkspace=()=>_postizWorkspace??=openPostizWorkspace(LI,gallery());
import {contentReview,styleProfile,predictionReview,scheduleAudit,openContentMeta,platforms} from './content-intelligence.mjs';
let _contentMeta;const contentMeta=()=>_contentMeta??=openContentMeta(LI);
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const LI = fileURLToPath(new URL('..', import.meta.url));
const WEEK = path.join(LI, 'brain', 'week.md');
const OUTBOX = path.join(LI, 'data', 'outbox');
const PORT = 4517;
const CONTAINER_PREVIEW = process.env.CONTENT_OS_CONTAINER_PREVIEW === '1';
const NATIVE_PREVIEW = process.env.CONTENT_OS_NATIVE_PREVIEW === '1';
let _gallery;const gallery=()=>_gallery??=openGallery(LI);
const youtube=youtubeAccounts(PORT),connections=productConnections(LI,{env:existingOpenWAEnv()}),local=localPublishers({env:existingOpenWAEnv()}),services=serviceAdmin();
let _waRules;const waRules=()=>_waRules??=openWaRules(LI);
let _messageBank;const messageBank=()=>_messageBank??=openMessageBank(LI);
let _core;
const core=()=>_core??=openCore(LI);
let _studio;
const studio=()=>_studio??=openStudio(LI);
let _scheduler;
const scheduler=()=>_scheduler??=openScheduler(LI);
let _ops;
const ops=()=>_ops??=openOps(LI);
let _library,_learning,sourceBusy=false;
const sources=()=>_library??=library(LI),learning=()=>_learning??=openLearning(LI);
let _remote;const remoteLog=()=>_remote??=openRemoteLog(LI);
const LIMIT = 3000;          // LinkedIn's own post limit (Uplika allows more, LinkedIn cuts at 3000)
const MIN_LEAD_MS = 15 * 60e3; // Uplika needs 10 minutes; 5 more for the upload run
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' };
// Same heading shape agent.ps1 reads for reminders.
const HEAD = /^## Post (\d+) · (\w{3}) (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) IST · ([^·]+?) · (.+?)\s+\[status: ([^\]]*)\]\s*$/;

// ---------- week.md ----------
export function parseWeek(src) {
  const lines = src.split(/\r?\n/);
  const posts = [], seen = {};
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(HEAD);
    if (!m) continue;
    let end = i + 1;
    while (end < lines.length && !lines[end].startsWith('## ')) end++;
    const meta = [];
    let j = i + 1;
    for (; j < end && /^(Why|Media|Files):/.test(lines[j]); j++) meta.push(lines[j]);
    const body = lines.slice(j, end).join('\n').trim();
    const field = k => (meta.find(l => l.startsWith(k + ':')) || '').slice(k.length + 1).trim();
    const k = seen[m[1]] = (seen[m[1]] ?? -1) + 1;
    posts.push({
      key: m[1] + String.fromCharCode(97 + k), n: +m[1], date: m[3], time: m[4], kind: m[5].trim(), project: m[6].trim(), status: m[7].trim(),
      why: field('Why'), media: field('Media'), files: field('Files').split(';').map(s => s.trim()).filter(Boolean),
      text: body, meta, start: i, end,
    });
  }
  return { lines, posts, eol: src.includes('\r\n') ? '\r\n' : '\n' };
}

// key: the slot number plus a letter for its order in the slot ("1a", "1b"), as parseWeek gives it.
export function updatePost(src, key, patch) {
  const { lines, posts, eol } = parseWeek(src);
  const p = posts.find(x => x.key === key);
  if (!p) throw new Error(`Post ${key} is not in week.md`);
  const n = p.n;
  const q = { ...p, ...patch };
  const day = DAYS[new Date(q.date + 'T00:00:00Z').getUTCDay()];
  const meta = p.meta.filter(l => !l.startsWith('Files:'));
  if (q.files.length) meta.push('Files: ' + q.files.join('; '));
  const section = [`## Post ${n} · ${day} ${q.date} ${q.time} IST · ${q.kind} · ${q.project}   [status: ${q.status}]`, ...meta, '', ...q.text.split(/\r?\n/), ''];
  lines.splice(p.start, p.end - p.start, ...section);
  return lines.join(eol);
}

const slotDate = (date, time) => new Date(`${date}T${time}:00+05:30`);
const fmtSlot = (date, time) => `${DAYS[new Date(date + 'T00:00:00Z').getUTCDay()]} ${new Date(date + 'T00:00:00Z').getUTCDate()} ${new Date(date + 'T00:00:00Z').toLocaleString('en', { month: 'short', timeZone: 'UTC' })}, ${time} IST`;
const clean = s => String(s).replace(/[\[\]\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
const norm = s => String(s ?? '').replace(/\r\n/g, '\n').split('\n').map(l => l.trimEnd()).join('\n').trim();

// What must be true before a post may be sent. Every item must be ok.
function validSlot(date,time){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||!/^\d{2}:\d{2}$/.test(time||''))return false;
  const ms=+slotDate(date,time);if(!Number.isFinite(ms))return false;
  return new Date(ms+5.5*36e5).toISOString().slice(0,16)===date+'T'+time;
}
export function checks(p, now = Date.now()) {
  const out = [];
  out.push({ ok: p.text.trim().length > 0 && p.text.length <= LIMIT, msg: p.text.trim() ? `${p.text.length} / ${LIMIT} characters` : 'The post is empty' });
  const valid = validSlot(p.date,p.time);
  const lead = valid ? slotDate(p.date, p.time) - now : NaN;
  out.push({ ok: lead >= MIN_LEAD_MS, msg: !valid ? 'Pick a date and time' : lead < 0 ? 'This time has passed: pick a new one' : lead < MIN_LEAD_MS ? 'Less than 15 minutes away: pick a later time' : `Goes out ${fmtSlot(p.date, p.time)}` });
  const missing = p.files.filter(f => {try{return !fs.statSync(f).isFile();}catch{return true;}});
  const kinds = p.files.map(f => (TYPES[path.extname(f).toLowerCase()] || '').split('/')[0]);
  const videos = kinds.filter(k => k === 'video').length;
  if (missing.length) out.push({ ok: false, msg: `File not found: ${missing.map(f => path.basename(f)).join(', ')}` });
  else if (kinds.some(k => !k)) out.push({ ok: false, msg: 'A file is not an image or video LinkedIn takes' });
  else if (videos && p.files.length > 1) out.push({ ok: false, msg: 'LinkedIn takes either images or one video, not both' });
  else if (p.files.length > 20) out.push({ ok: false, msg: 'LinkedIn takes at most 20 images' });
  else if (p.files.length) out.push({ ok: true, msg: videos ? '1 video attached' : `${p.files.length} image${p.files.length > 1 ? 's' : ''} attached` });
  else if (/^none\b/i.test(p.media)) out.push({ ok: true, msg: 'Text only' });
  else out.push({ ok: false, msg: `Media is planned but not prepared yet (${p.media || 'no plan'}). Attach the planned media in the dashboard.` });
  return out;
}

// Makes `key` the locked post of its slot; the one locked before becomes an option. Returns the new week.md.
export function lockPost(src, key) {
  const { posts } = parseWeek(src);
  const p = posts.find(x => x.key === key);
  if (!p) throw Object.assign(new Error(`Post ${key} is not in this week's plan`), { code: 404 });
  if (p.status !== 'option') throw Object.assign(new Error('This post is already the locked one.'), { code: 409 });
  const cur = posts.find(x => x.n === p.n && x.status !== 'option');
  if (cur && (!(actionable(cur.status) || cur.status === 'skipped') || /was created/.test(cur.status)))
    throw Object.assign(new Error(`The locked post of this slot is ${cur.status}: deal with that in Uplika first.`), { code: 409 });
  // The slot's time stays with the slot.
  const out = cur ? updatePost(src, cur.key, { status: 'option' }) : src;
  return updatePost(out, key, { status: 'drafted', ...(cur && { date: cur.date, time: cur.time }) });
}

// Compares what Claude read back from Uplika with what was approved. Returns the new week.md status.
export function verify(approved, r) {
  if (!r) return 'failed: the send run left no result. Check Uplika before sending again';
  if (!r.postId) return `failed: ${clean(r.error || 'Uplika returned no post id')}`;
  const problems = [];
  if (r.status !== 'scheduled') problems.push(`its status is ${clean(r.status)}`);
  if (norm(r.content) !== norm(approved.text)) problems.push('its text differs from what you approved');
  if (r.mediaCount !== approved.files.length) problems.push(`${r.mediaCount ?? 0} of ${approved.files.length} files are attached`);
  if (Date.parse(r.scheduledAt) !== Date.parse(approved.scheduledAt)) problems.push('its time differs');
  return problems.length ? `failed: ${clean(r.postId)} was created but ${problems.join(', ')}. Delete or fix it in Uplika` : `scheduled ${clean(r.postId)}`;
}

// ---------- brain files the page shows (read-only) ----------
// Every markdown table in a file, as { head, rows: [{ header: cell }] }. Bold and code marks are dropped.
export function tables(src) {
  const out = [];
  let cur = null;
  for (const l of src.split(/\r?\n/)) {
    if (!l.trim().startsWith('|')) { cur = null; continue; }
    const cells = l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim().replace(/\*\*|`/g, ''));
    if (cells.every(c => /^:?-+:?$/.test(c))) continue;
    if (!cur) out.push(cur = { head: cells, rows: [] });
    else cur.rows.push(Object.fromEntries(cur.head.map((h, i) => [h, cells[i] ?? ''])));
  }
  return out;
}

// The default slots from insights.md "Timing strategy": "1. **Tue 09:00 IST** (why)".
export function timing(src) {
  return [...src.matchAll(/^\d+\.\s+\*\*(\w{3}) (\d{2}:\d{2}) IST\*\*\s*\(?([^)\r\n]*)\)?/gm)].map(m => ({ day: m[1], time: m[2], why: m[3].trim() }));
}

const brainFile = f => core().read(f);
function brain() {
  const [log, sched] = tables(brainFile('posts.md'));
  return { history: log?.rows ?? [], scheduledLog: sched?.rows ?? [], projects: tables(brainFile('projects.md'))[0]?.rows ?? [], timing: timing(brainFile('insights.md')) };
}

// ---------- server ----------
let lastWeekRead='';
const readWeek = () => {lastWeekRead=core().read('week.md',parseWeek);return lastWeekRead;};
function writeWeek(src,afterStore) {
  const previous=new Map(parseWeek(lastWeekRead).posts.map(p=>[p.key,p]));
  core().write('week.md',src,parseWeek,afterStore);lastWeekRead=src;
  try{for(const p of parseWeek(src).posts){const old=previous.get(p.key);if(!old||old.text!==p.text){if(old)studio().version(p.key,'draft',old.text);studio().version(p.key,'draft',p.text);}}}
  catch(e){core().event('revision-error',e.message);}
}
const outboxFile = p => path.join(OUTBOX, `${p.date}-post${p.n}.json`);
function actionable(s) { return s === 'drafted' || s === 'approved' || (s.startsWith('failed: could not start the send run')); }
let sending = null; // slot number while a send run is going
let editing = null; // { key, n } while a Claude terminal is open on that post ({ key: 'new' } for a new suggestion)
let planning = false, planError = null; // the "Suggest posts" run

// A post stuck in "sending" with no run going: finish it from the result file, or mark it interrupted.
function settleStale() {
  const src = readWeek();
  for (const p of parseWeek(src).posts) {
    if (p.status !== 'sending' || sending === p.n) continue;
    const job=scheduler().latest(p.key);
    if(job&&job.slot===p.date+'T'+p.time&&JSON.parse(job.approved).text===p.text){
      if(['unarmed','queued','running','blocked'].includes(job.state))continue;
      let status;
      if(job.state==='cancelled')status='drafted';
      else if(job.state==='scheduled')status=verify(JSON.parse(job.approved),JSON.parse(job.result));
      else if(job.state==='uncertain')status='failed: '+clean(job.error||'Publishing outcome uncertain. Check Uplika before retrying.');
      if(status){writeWeek(updatePost(readWeek(),p.key,{status}));continue;}
    }
    const f = outboxFile(p);
    const res=f.replace(/\.json$/,'.result.json');let status='failed: the send was interrupted. Check Uplika before sending again';
    try{const approved=fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):null;if(approved&&fs.existsSync(res))status=verify(approved,JSON.parse(fs.readFileSync(res,'utf8')));}catch{status='failed: invalid publishing result. Check Uplika before sending again';}
    core().finish(p,status); writeWeek(updatePost(readWeek(), p.key, { status }));
  }
}

function view() {
  settleStale();
  return parseWeek(readWeek()).posts.map(p => ({
    key: p.key, n: p.n, locked: p.status !== 'option', date: p.date, time: p.time, kind: p.kind, project: p.project, status: p.status, why: p.why, media: p.media,
    files: p.files.map(f => ({ name: path.basename(f), type: (TYPES[path.extname(f).toLowerCase()] || '').split('/')[0] })),
    text: p.text, slot: fmtSlot(p.date, p.time), checks: checks(p), actionable: actionable(p.status), sending: sending === p.n, scheduleJob:(()=>{const j=scheduler().latest(p.key);return j?scheduler().publicJob(j):null})(),
  }));
}

const state = () => { const posts=view(), b=brain(); core().syncBrain(b); return { posts, sending, editing: editing?.key ?? null, planning, planError, brain:b, monitor:core().monitor(), schedule:scheduler().overview(), storageMode:core().authoritative()?'sqlite':'compatibility', remoteControl:remoteEnabled(), remoteChanges:remoteLog().list(), operations:ops().overview(), gallery:gallery().list().map(p=>({...p,meta:contentMeta().get(p.id)})), forecasts:Object.fromEntries([...new Set(posts.map(p=>p.kind))].map(k=>[k,core().intelligence(b.history,k)])) }; };

function find(key) {
  const p = parseWeek(readWeek()).posts.find(x => x.key === key);
  if (!p) throw Object.assign(new Error(`Post ${key} is not in this week's plan`), { code: 404 });
  return p;
}

function edit(p, body) {
  const patch = {};
  if (typeof body.text === 'string') patch.text = body.text.replace(/\r\n/g, '\n').trim();
  if (/^## /m.test(patch.text ?? '')) throw Object.assign(new Error('A line may not start with "## " (it would split the plan file).'), { code: 400 });
  if(body.date!==undefined||body.time!==undefined){
    const date=body.date??p.date,time=body.time??p.time;
    if(!validSlot(date,time))throw Object.assign(new Error('Choose a valid date and time.'),{code:400});
    patch.date=date;patch.time=time;
  }
  return { ...p, ...patch, patch };
}

function startScheduleWorker(){
  const child=spawn(process.execPath,[path.join(LI,'scripts','schedule-worker.mjs')],{cwd:LI,stdio:'ignore',windowsHide:true,detached:true});
  child.on('error',e=>{core().event('scheduler-launch-error',e.message);});child.unref();
}

// A Claude terminal in its own window (a Windows Terminal tab when that is the default terminal): agent.ps1 -Action
// edit <key> on one post, or draft <row> for a new suggestion about a projects.md row. This hidden helper waits until
// that window's process ends, which is how the page knows to move on to the next post.
// -WindowStyle Normal is explicit because the hidden helper's own style would otherwise be passed on.
// arg is a validated post key or row number, so it is safe inside the quoted command.
function startTerminal(action, arg, mark) {
  editing = mark;
  const run = `Start-Process powershell.exe -Wait -WindowStyle Normal -WorkingDirectory '${LI}' -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','scripts\\agent.ps1','-Action','${action}','-Post','${arg}'`;
  const child = spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', run], { cwd: LI, stdio: 'ignore', windowsHide: true });
  child.on('exit', () => { editing = null; });
  child.on('error', e => { editing = null; console.error(e); });
}

// "Suggest posts": Claude headless (no Uplika) writes suggestions for the next free slots into week.md.
function startPlan() {
  planning=true;planError=null;
  import('./routine.mjs').then(({plan})=>{
    const added=plan(LI);
    if(!added)planError='No new ready projects or available slots. Use Compose to create a custom draft.';
  }).catch(e=>{planError=clean(e.message);core().event('plan-failed',planError);}).finally(()=>{planning=false;});
}

const TOKEN = crypto.randomBytes(16).toString('hex');
const confirms=new Map();
function approvalDigest(p){try{return scheduleDigest(p);}catch(e){throw Object.assign(new Error(e.message),{code:400});}}

let lastHit = Date.now();

async function handle(req, res) {
  lastHit = Date.now();
  const json = (code, data) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  if (req.headers.host !== `127.0.0.1:${PORT}`) return json(403, { error: 'wrong host' }); // blocks DNS rebinding
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (CONTAINER_PREVIEW) {
    const offline = /^\/api\/(connections\/postiz\/(connect|disconnect)|gallery\/(upload|create|save|meta|remember|variant|export|duplicate|restore|assign)|intelligence\/review|provider-control\/(prepare|confirm|simulate|recover|resolve|revoke|release-plan)|provider-lab\/(campaign|rehearse|inventory)|postiz-workspace\/(channel|preview|archive)|whatsapp\/(create|save|rules\/(save|remove|preview))|memory\/(save|remove|search)|operations\/(settings|ack|preference|backup|verify-backup)|schedule\/(settings|cancel)|studio\/backup|source\/upload|upload|quality|new|plan|lock|remove-media|restore-version|save|skip|undo)$/;
    if (url.pathname.startsWith('/oauth/') || url.pathname.startsWith('/api/remote/') || (req.method !== 'GET' && !offline.test(url.pathname))) return json(409,{error:'This preview supports local planning only. Live publishing, external AI and host service controls are not enabled.'});
  }
  if (url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'" });
    const page=PAGE.replace('__TOKEN__', TOKEN).replace('__PRODUCT_STYLE__',()=>fs.readFileSync(path.join(LI,'scripts','product-style.css'),'utf8')).replace('__GALLERY_UI__',()=>fs.readFileSync(path.join(LI,'scripts','gallery-ui.js'),'utf8'));
    return res.end(CONTAINER_PREVIEW?page.replace(/<body([^>]*)>/i,'<body$1><div role="status" style="padding:10px 16px;background:#263d55;color:#fff;font:14px system-ui">'+(NATIVE_PREVIEW?'Content OS Windows preview':'Content OS Docker preview')+' · Local planning and review · Live publishing disabled</div>'):page);
  }
  if(req.method==='GET'&&url.pathname==='/oauth/youtube/callback'){
    let ok=false;try{await youtube.callback(url.searchParams);ok=true;}catch(e){core().event('youtube-oauth','Authorization not completed');}
    res.writeHead(ok?200:400,{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'"});
    return res.end('<!doctype html><meta charset="utf-8"><title>Account connection</title><p>'+(ok?'YouTube channel verified for this dashboard session.':'Authorization was not completed. Return to Accounts and try again.')+'</p><a href="/">Return to Content OS</a>');
  }
  // Everything below needs the token, which only this page has (it is in the HTML, which other sites cannot read).
  const token = req.headers['x-token'] || url.searchParams.get('t');
  if (token !== TOKEN) return json(403, { error: 'Reload the page.' });
  if(req.method==='GET'&&url.pathname==='/gallery/media'){
    const a=gallery().asset(url.searchParams.get('id')),st=fs.statSync(a.file);
    if(!st.isFile()||st.size!==a.bytes)return json(404,{error:'Asset unavailable'});
    const headers={'content-type':a.type,'x-content-type-options':'nosniff','cache-control':'private, no-store','accept-ranges':'bytes'};
    const range=req.headers.range;
    if(range){
      const m=/^bytes=(\d+)-(\d*)$/.exec(range),start=m?Number(m[1]):NaN,end=m?(m[2]?Math.min(Number(m[2]),st.size-1):st.size-1):NaN;
      if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>end||end>=st.size){res.writeHead(416,{'content-range':'bytes */'+st.size});return res.end();}
      res.writeHead(206,{...headers,'content-range':'bytes '+start+'-'+end+'/'+st.size,'content-length':end-start+1});return fs.createReadStream(a.file,{start,end}).pipe(res);
    }
    res.writeHead(200,{...headers,'content-length':st.size});return fs.createReadStream(a.file).pipe(res);
  }
  if(req.method==='GET'&&url.pathname==='/api/gallery')return json(200,{posts:gallery().list().map(p=>({...p,meta:contentMeta().get(p.id)})),assets:gallery().assets()});
  if(req.method==='GET'&&url.pathname==='/api/intelligence')return json(200,{style:styleProfile(learning().list()),performance:predictionReview(brain().history,url.searchParams.get('kind')||''),schedule:scheduleAudit(parseWeek(readWeek()).posts,scheduler().settings()),kinds:[...new Set(brain().history.map(r=>r.Kind).filter(Boolean))]});
  if(req.method==='GET'&&url.pathname==='/api/gallery/versions')return json(200,{versions:gallery().versions(url.searchParams.get('id'))});
  if(req.method==='GET'&&url.pathname==='/api/admin/services')return json(200,await services.status());
  if(req.method==='GET'&&url.pathname==='/api/provider-control')return json(200,providerControl().overview());
  if(req.method==='GET'&&url.pathname==='/api/provider-lab')return json(200,providerLab().overview());
  if(req.method==='GET'&&url.pathname==='/api/postiz-workspace')return json(200,{...postizWorkspace().overview(),connection:await connections.client().postizStatus(),service:await services.status()});
  if(req.method==='GET'&&url.pathname==='/api/local-publishers')return json(200,{postiz:await connections.client().postizStatus(),whatsapp:await local.waStatus(),product:connections.enabled,nativePreview:NATIVE_PREVIEW});
  if(req.method==='GET'&&url.pathname==='/api/platform-overview'){const client=connections.client();const [p,w]=await Promise.all([client.postizStatus(),client.waStatus()]);return json(200,{platforms:platformOverview({drafts:gallery().list(),history:brain().history,channels:p.channels,whatsapp:w,messages:messageBank().list(),previews:postizWorkspace().overview().previews}),source:'Latest 200 local gallery drafts; provider channels when authorized. Live performance is not imported.'});}
  if(req.method==='GET'&&url.pathname==='/api/whatsapp/rules')return json(200,{rules:waRules().list(),accounts:await waAccounts(),mode:'simulation',sending:false});
  if(req.method==='GET'&&url.pathname==='/api/whatsapp/drafts')return json(200,{drafts:messageBank().list()});
  if(req.method==='GET'&&url.pathname==='/api/accounts')return json(200,{youtube:youtube.status(),linkedin:{platform:'linkedin',configured:publisherConfigured(),mode:publisherMode(),remote:remoteEnabled()}});
  if(req.method==='POST'&&url.pathname==='/api/gallery/upload'){
    const name=decodeURIComponent(String(req.headers['x-filename']||'')),max=100*1024*1024;
    if(Number(req.headers['content-length']||0)>max)return json(413,{error:'Maximum upload size is 100 MB.'});
    const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>max)return json(413,{error:'Maximum upload size is 100 MB.'});chunks.push(c);}
    return json(200,{asset:gallery().addAsset(name,Buffer.concat(chunks))});
  }
  if (req.method === 'GET' && url.pathname === '/media') {
    const p = find(url.searchParams.get('k'));
    const file = p.files[+url.searchParams.get('i')];
    const type = file && TYPES[path.extname(file).toLowerCase()];
    if (!type || !fs.existsSync(file)) return json(404, { error: 'not found' });
    res.writeHead(200, { 'content-type': type, 'x-content-type-options': 'nosniff' });
    return fs.createReadStream(file).pipe(res);
  }
  if (req.method === 'GET' && url.pathname === '/api/posts') return json(200, state());
  if (req.method === 'GET' && url.pathname === '/api/report') return json(200,{report:brainFile('report.md')});
  if(req.method==='GET'&&url.pathname==='/api/source/list')return json(200,{files:sources().list(),busy:sourceBusy});
  if(req.method==='GET'&&url.pathname==='/api/memory/list')return json(200,{examples:learning().list()});
  if(req.method==='POST'&&url.pathname==='/api/source/upload'){
    const name=path.basename(decodeURIComponent(String(req.headers['x-filename']||''))),max=50*1024*1024;
    if(Number(req.headers['content-length']||0)>max)return json(413,{error:'Maximum source size is 50 MB.'});
    let size=0;const chunks=[];for await(const c of req){size+=c.length;if(size>max)return json(413,{error:'Maximum source size is 50 MB.'});chunks.push(c);}
    const r=sources().add(name,Buffer.concat(chunks));return json(200,{id:r.id,name:r.name});
  }
  if (req.method === 'GET' && url.pathname === '/api/operations') return json(200,ops().overview());
  if (req.method === 'GET' && url.pathname === '/api/analytics-summary') return json(200,{...analyticsSummary(brain().history),backtest:performanceBacktest(brain().history)});
  if(req.method==='GET'&&url.pathname==='/api/remote/connection')return json(200,await connectionCheck());
  if (req.method === 'GET' && url.pathname === '/api/schedule') return json(200,scheduler().overview());
  if (req.method === 'GET' && url.pathname === '/api/schedule/suggestions') {
    const p=find(url.searchParams.get('k'));
    return json(200,{slots:suggestions(p,parseWeek(readWeek()).posts,brain().timing,scheduler().settings())});
  }
  if (req.method === 'GET' && url.pathname === '/api/studio') return json(200,{...studio().overview(),publisher:{mode:publisherMode(),configured:publisherConfigured()}});
  if (req.method === 'GET' && url.pathname === '/api/job') {const j=studio().get(url.searchParams.get('id'));return json(j?200:404,j||{error:'Job not found.'});}
  if (req.method === 'GET' && url.pathname === '/api/versions') {const p=find(url.searchParams.get('k'));return json(200,{versions:studio().versions(p.key)});}

  if(req.method==='POST'&&url.pathname==='/api/upload'){
    if(planning||editing||sending!=null)return json(409,{error:'Another operation is in progress.'});
    const p=find(url.searchParams.get('k'));if(!actionable(p.status))return json(409,{error:'Post is not editable.'});
    const name=path.basename(decodeURIComponent(String(req.headers['x-filename']||''))),ext=path.extname(name).toLowerCase(),type=TYPES[ext];
    if(!type)return json(400,{error:'Select an image or video.'});
    const isVideo=type.startsWith('video/');
    if(p.files.length>=20||(p.files.length&&(isVideo||p.files.some(f=>(TYPES[path.extname(f).toLowerCase()]||'').startsWith('video/')))))return json(400,{error:'One video or up to 20 images per post.'});
    const max=100*1024*1024;if(Number(req.headers['content-length']||0)>max)return json(413,{error:'Maximum upload size is 100 MB.'});
    const chunks=[];let size=0;
    for await(const c of req){size+=c.length;if(size>max)return json(413,{error:'Maximum upload size is 100 MB.'});chunks.push(c);}
    if(!size)return json(400,{error:'Empty file.'});
    const data=Buffer.concat(chunks),dir=path.join(LI,'data','uploads');fs.mkdirSync(dir,{recursive:true});
    const magic=ext==='.png'?data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):ext==='.jpg'||ext==='.jpeg'?data[0]===255&&data[1]===216:ext==='.gif'?['GIF87a','GIF89a'].includes(data.subarray(0,6).toString()):ext==='.webp'?data.subarray(0,4).toString()==='RIFF'&&data.subarray(8,12).toString()==='WEBP':ext==='.webm'?data.subarray(0,4).equals(Buffer.from([26,69,223,163])):data.subarray(4,8).toString()==='ftyp';
    if(!magic)return json(400,{error:'File content does not match its extension.'});
    const signature=crypto.createHash('sha256').update(data).digest('hex');
    const f=path.join(dir,signature+ext);
    if(p.files.includes(f))return json(409,{error:'Already attached.'});
    if(!fs.existsSync(f))fs.writeFileSync(f,data,{flag:'wx'});
    const latest=find(p.key);if(!actionable(latest.status)||planning||editing||sending!=null)return json(409,{error:'Post changed while uploading.'});
    if(latest.files.includes(f)||latest.files.length>=20||(latest.files.length&&(isVideo||latest.files.some(f=>(TYPES[path.extname(f).toLowerCase()]||'').startsWith('video/')))))return json(409,{error:'Duplicate attachment or attachment limit reached.'});
    writeWeek(updatePost(readWeek(),p.key,{files:[...latest.files,f]}));
    core().event('media-upload',name);return json(200,state());
  }
  if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return json(404, { error: 'not found' });

  let raw = '';
  for await (const c of req) { raw += c; if (raw.length > 100e3) return json(413, { error: 'too large' }); }
  let body;try{body=JSON.parse(raw||'{}');}catch{return json(400,{error:'Malformed JSON.'});}if(!body||typeof body!=='object'||Array.isArray(body))return json(400,{error:'Expected a JSON object.'});
  if(url.pathname==='/api/connections/postiz/connect')return json(200,await connections.connect(body.key));
  if(url.pathname==='/api/connections/postiz/disconnect')return json(200,connections.disconnect());
  if(url.pathname==='/api/admin/action'){if(body.confirm!==true)return json(400,{error:'Confirm the local service operation first.'});return json(200,await services.action(body.service,body.action));}
  if(url.pathname==='/api/whatsapp/rules/save')return json(200,{rule:waRules().save(body)});
  if(url.pathname==='/api/whatsapp/rules/remove')return json(200,{rules:waRules().remove(body.id)});
  if(url.pathname==='/api/whatsapp/rules/preview')return json(200,waRules().preview(body));
  if(url.pathname==='/api/whatsapp/create')return json(200,{draft:messageBank().create()});
  if(url.pathname==='/api/whatsapp/save')return json(200,{draft:messageBank().save(body)});
  if(url.pathname==='/api/whatsapp/prepare'||url.pathname==='/api/whatsapp/confirm'){
    const d=messageBank().get(String(body.id));
    if(d.revision!==body.revision||!d.recipient||!d.message.trim()||body.consent!==true)return json(400,{error:'Review the saved message and confirm that this recipient expects it.'});
    const digest=crypto.createHash('sha256').update(JSON.stringify([d.id,d.revision,d.recipient,d.message])).digest('hex');
    if(url.pathname==='/api/whatsapp/prepare'){
      const health=await local.waStatus();
      if(!health.sending)return json(409,{error:'OpenWA is not connected or sending is disabled. Your draft is saved.'});
      for(const [k,v] of confirms)if(v.until<Date.now())confirms.delete(k);
      const nonce=crypto.randomBytes(24).toString('hex');confirms.set(nonce,{key:'whatsapp:'+d.id,digest,until:Date.now()+120000});
      return json(200,{confirmation:nonce,recipient:d.recipient,message:d.message});
    }
    const t=confirms.get(body.confirmation);confirms.delete(body.confirmation);
    if(!t||t.key!=='whatsapp:'+d.id||t.digest!==digest||t.until<Date.now())return json(409,{error:'Message confirmation expired or changed.'});
    const id=messageBank().begin(d);
    let result;try{result=await local.sendApproved({recipient:d.recipient,message:d.message,id});}catch(e){result={state:'blocked',detail:'OpenWA is disabled; no message submitted.'};}
    messageBank().finish(id,result);
    return json(result.state==='accepted'?200:409,{...result,error:result.detail});
  }
  if(url.pathname==='/api/accounts/youtube/connect')return json(200,youtube.begin());
  if(url.pathname==='/api/accounts/youtube/disconnect')return json(200,await youtube.disconnect());
  if(url.pathname==='/api/gallery/create')return json(200,{post:gallery().create({platform:body.platform||'linkedin'})});
  if(url.pathname==='/api/gallery/save'){
    const {id,revision,platform,title,body:text,assets,state}=body;
    const p=gallery().save(String(id),revision,{platform,title,body:text,assets,state});
    return json(200,{post:{...p,meta:contentMeta().get(p.id)},duplicates:gallery().duplicates(p.body,p.id)});
  }
  if(url.pathname==='/api/gallery/meta'){
    const p=gallery().get(String(body.id));if(p.revision!==body.revision)return json(409,{error:'Draft changed; reload first.'});
    return json(200,{meta:contentMeta().set(p.id,body)});
  }
  if(url.pathname==='/api/gallery/remember'){
    const p=gallery().get(String(body.id));if(p.revision!==body.revision)return json(409,{error:'Draft changed; reload first.'});
    return json(200,{id:learning().save(p.title||p.platform,p.body)});
  }
  if(url.pathname==='/api/gallery/variant'){
    const p=gallery().get(String(body.id));if(p.revision!==body.revision)return json(409,{error:'Source draft changed; reload first.'});
    if(!Object.hasOwn(platforms,body.platform)||body.platform===p.platform||!Array.isArray(body.assets)||body.assets.some(id=>!p.assets.some(a=>a.id===id)))return json(400,{error:'Choose another platform and only source attachments.'});
    if(typeof body.text!=='string'||!body.text.trim()||checkDraft(body.text).some(w=>w.level==='error'&&w.message.includes('credential')))return json(400,{error:'Review non-sensitive variant text before saving.'});
    const variant=gallery().create({platform:body.platform,title:body.title,body:body.text,assets:body.assets});contentMeta().link(variant.id,p.id);
    return json(200,{post:{...variant,meta:contentMeta().get(variant.id)}});
  }
  if(url.pathname==='/api/intelligence/review'){
    const text=body.text,platform=body.platform||'linkedin',history=parseWeek(readWeek()).posts.filter(p=>p.key!==body.key);
    const source=body.id?gallery().get(String(body.id)):null;
    const assets=source?source.assets:[],other=gallery().list().filter(p=>p.id!==body.id&&p.platform===platform).map(p=>({key:p.title||p.id,text:p.body}));
    return json(200,contentReview({text,platform,assets,history:[...history,...other]}));
  }
  if(url.pathname==='/api/provider-control/prepare')return json(200,providerControl().prepare(body.id));
  if(url.pathname==='/api/provider-control/confirm')return json(200,{approval:providerControl().confirm(body)});
  if(url.pathname==='/api/provider-control/simulate')return json(200,providerControl().simulate(body));
  if(url.pathname==='/api/provider-control/recover')return json(200,providerControl().recover());
  if(url.pathname==='/api/provider-control/resolve')return json(200,providerControl().resolve(body));
  if(url.pathname==='/api/provider-control/revoke')return json(200,providerControl().revoke(body.id));
  if(url.pathname==='/api/provider-control/release-plan')return json(200,providerControl().releasePlan());
  if(url.pathname==='/api/provider-lab/campaign')return json(200,{id:providerLab().campaign(body.title)});
  if(url.pathname==='/api/provider-lab/rehearse')return json(200,providerLab().rehearse(body));
  if(url.pathname==='/api/provider-lab/inventory')return json(200,providerLab().capture());
  if(url.pathname==='/api/postiz-workspace/channel')return json(200,{channel:postizWorkspace().addChannel(body.platform,body.label)});
  if(url.pathname==='/api/postiz-workspace/preview')return json(200,{preview:postizWorkspace().prepare(body)});
  if(url.pathname==='/api/postiz-workspace/archive'){postizWorkspace().archive(String(body.id));return json(200,{archived:true});}
  if(url.pathname==='/api/gallery/export')return json(200,await exportGallery(LI,gallery(),String(body.id),body.revision));
  if(url.pathname==='/api/gallery/duplicate')return json(200,{post:gallery().duplicate(String(body.id))});
  if(url.pathname==='/api/gallery/restore')return json(200,{post:gallery().restore(String(body.id),body.revision,body.from)});
  if(url.pathname==='/api/gallery/assign'){
    if(planning||editing||sending!=null)return json(409,{error:'Another operation is in progress.'});
    const item=gallery().assignment(String(body.id),body.revision);
    if(!validSlot(body.date,body.time)||+slotDate(body.date,body.time)<Date.now()+MIN_LEAD_MS)return json(400,{error:'Choose a future date and time.'});
    const src=readWeek(),posts=parseWeek(src).posts,n=Math.max(0,...posts.map(p=>p.n))+1,key=n+'a';
    const project=String(item.title).replace(/[\r\n\u00b7\[\]]/g,' ').trim(),text=item.body.trim();
    if(!project||!text||/^## /m.test(text))return json(400,{error:'Invalid title or post text (headings beginning ## are not allowed in this editor).'});
    const normalized=t=>String(t).normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
    if(posts.some(p=>p.status!=='skipped'&&p.status!=='option'&&normalized(p.text)===normalized(text)))return json(409,{error:'Identical content exists in the scheduling workspace. Edit the copy before assigning.'});
    const candidate={n,key,date:body.date,time:body.time,project,text,status:'drafted',files:item.files};
    const policy=validatePolicy(candidate,posts,scheduler().settings());
    if(policy.errors.length)return json(409,{error:policy.errors.join(' ')});
    if(posts.some(p=>p.status!=='skipped'&&p.date===body.date&&p.time===body.time))return json(409,{error:'That slot is occupied.'});
    const day=DAYS[new Date(body.date+'T00:00:00Z').getUTCDay()];
    const next=src.trimEnd()+'\n\n## Post '+n+' \u00b7 '+day+' '+body.date+' '+body.time+' IST \u00b7 gallery \u00b7 '+project+'   [status: drafted]\nWhy: Content bank '+item.id+'\nMedia: '+(item.files.length?'Attached':'none')+'\n'+(item.files.length?'Files: '+item.files.join('; ')+'\n':'')+'\n'+text+'\n';
    if(!parseWeek(next).posts.some(p=>p.key===key&&p.text===text))return json(400,{error:'Cannot represent this draft in scheduling workspace.'});
    writeWeek(next,db=>gallery().linkWithin(db,item.id,item.revision,key));
    core().event('gallery-assigned',key);return json(200,state());
  }
  if(url.pathname==='/api/schedule/verify'){
    const p=find(String(body.key)),j=scheduler().latest(p.key);
    const id=p.status.startsWith('scheduled ')?p.status.slice(10).trim():j?.result?JSON.parse(j.result).postId:null;
    if(!id)return json(409,{error:'No known remote post identifier.'});
    const r=await observeRemote(id);scheduler().observe(p.key,r);return json(200,{observation:r});
  }
  if(url.pathname==='/api/memory/save'){
    const p=find(String(body.key));if(!['drafted','approved'].includes(p.status)&&!p.status.startsWith('scheduled '))return json(409,{error:'Choose a saved draft or previously scheduled post.'});
    return json(200,{id:learning().save(p.project,p.text)});
  }
  if(url.pathname==='/api/memory/remove'){learning().remove(String(body.id));return json(200,{examples:learning().list()});}
  if(url.pathname==='/api/memory/search'){
    if(sourceBusy||studio().busy())return json(409,{error:'Local AI is busy.'});
    sourceBusy=true;try{return json(200,await learning().search(body.query));}finally{sourceBusy=false;}
  }
  if(url.pathname==='/api/source/inspect'){
    if(sourceBusy||studio().busy())return json(409,{error:'Local AI is busy.'});
    sourceBusy=true;try{return json(200,await sources().inspect(String(body.id)));}finally{sourceBusy=false;}
  }
  if(url.pathname==='/api/operations/settings')return json(200,{settings:ops().configure(body)});
  if(url.pathname==='/api/operations/ack'){ops().acknowledge(String(body.id));return json(200,ops().overview());}
  if(url.pathname==='/api/operations/preference')return json(200,ops().setPreference(body.text));
  if(url.pathname==='/api/operations/run'){
    if(planning||editing||sending!=null)return json(409,{error:'Another operation is in progress.'});
    const result=maintain(LI);return json(200,{result,operations:ops().overview()});
  }
  if(url.pathname==='/api/operations/verify-backup')return json(200,await verifyBackup(LI,String(body.name)));
  if(url.pathname==='/api/operations/backup'){
    if(planning||editing||sending!=null||studio().busy()||sourceBusy||scheduler().overview().jobs.some(j=>['queued','running','unarmed'].includes(j.state)))return json(409,{error:'Run a full backup when editing, generation and scheduling are idle.'});
    return json(200,await fullBackup(LI));
  }
  if(url.pathname==='/api/batch/prepare'||url.pathname==='/api/batch/confirm'){
    if(planning||editing||sending!=null)return json(409,{error:'Another operation is in progress.'});
    if(!Array.isArray(body.keys)||body.keys.length<1||body.keys.length>10||new Set(body.keys).size!==body.keys.length)return json(400,{error:'Select 1–10 distinct drafts.'});
    if(publisherMode()==='rest'&&!publisherConfigured())return json(409,{error:'Direct publisher not configured.'});
    const src=readWeek(),posts=parseWeek(src).posts,selected=body.keys.map(k=>posts.find(p=>p.key===k));
    if(selected.some(p=>!p||!actionable(p.status)))return json(409,{error:'All selected posts must be editable locked drafts.'});
    const errors=[],warnings=[];
    for(const p of selected){
      const policy=validatePolicy(p,posts,scheduler().settings()),quality=checkDraft(p.text,posts.filter(x=>x.key!==p.key));
      errors.push(...checks(p).filter(c=>!c.ok).map(c=>p.project+': '+c.msg),...policy.errors.map(x=>p.project+': '+x),...quality.filter(w=>w.level==='error').map(w=>p.project+': '+w.message));
      warnings.push(...policy.warnings.map(x=>p.project+': '+x),...quality.filter(w=>w.level!=='error').map(w=>p.project+': '+w.message));
    }
    if(errors.length)return json(409,{error:errors.join(' · ')});
    const digests=selected.map(p=>approvalDigest(p)),digest=crypto.createHash('sha256').update(JSON.stringify(digests)).digest('hex');
    if(url.pathname==='/api/batch/prepare'){
      for(const [k,v] of confirms)if(v.until<Date.now())confirms.delete(k);
      const nonce=crypto.randomBytes(24).toString('hex');confirms.set(nonce,{key:'batch',digest,until:Date.now()+120000});
      return json(200,{confirmation:nonce,warnings,posts:selected.map(p=>({key:p.key,project:p.project,text:p.text,date:p.date,time:p.time,files:p.files.map(f=>path.basename(f))}))});
    }
    const token=confirms.get(body.confirmation);confirms.delete(body.confirmation);
    if(!token||token.key!=='batch'||token.until<Date.now()||token.digest!==digest)return json(409,{error:'Batch approval expired or content changed. Review again.'});
    core().monitor();const jobs=[];let next=src,written=false;
    try{
      for(const p of selected){jobs.push(scheduler().enqueue(p,posts,publisherMode(),mediaManifest(p.files)));next=updatePost(next,p.key,{status:'sending'});}
      writeWeek(next);written=true;scheduler().armMany(jobs.map(j=>j.id));
    }catch(e){
      if(!written)for(const j of jobs){try{scheduler().cancel(j.id);}catch{}}
      throw e;
    }
    startScheduleWorker();return json(200,state());
  }
  if(url.pathname==='/api/remote/prepare'||url.pathname==='/api/remote/confirm'){
    if(!remoteEnabled())return json(409,{error:'Remote controls require direct authorization and explicit enablement.'});
    if(planning||editing||sending!=null)return json(409,{error:'Another operation is running.'});
    const p=find(String(body.key)),operation=body.operation;
    if(!p.status.startsWith('scheduled ')||!['cancel','move'].includes(operation)||+slotDate(p.date,p.time)<Date.now()+30*60e3)return json(409,{error:'Only future schedules more than 30 minutes away may be changed.'});
    const date=operation==='move'?body.date:p.date,time=operation==='move'?body.time:p.time;
    if(!validSlot(date,time))return json(400,{error:'Choose a valid date and time.'});
    if(operation==='move'){
      const policy=validatePolicy({...p,date,time},parseWeek(readWeek()).posts,scheduler().settings());
      if(policy.errors.length)return json(409,{error:policy.errors.join(' ')});
      if(core().monitor().attempts.some(a=>a.slot===date+'T'+time&&a.slot!==p.date+'T'+p.time))return json(409,{error:'Replacement slot has a previous publishing attempt.'});
    }
    const payload={id:p.status.slice(10).trim(),operation,previousAt:p.date+'T'+p.time+':00+05:30',content:p.text,newAt:operation==='move'?date+'T'+time+':00+05:30':null},digest=remoteDigest(payload);
    if(url.pathname==='/api/remote/prepare'){
      const nonce=crypto.randomBytes(24).toString('hex');confirms.set(nonce,{key:'remote:'+p.key,digest,until:Date.now()+120000});
      return json(200,{confirmation:nonce,project:p.project,text:p.text,oldSlot:p.date+' '+p.time+' IST',newSlot:operation==='move'?date+' '+time+' IST':'Remote draft (unscheduled)'});
    }
    const t=confirms.get(body.confirmation);confirms.delete(body.confirmation);
    if(!t||t.key!=='remote:'+p.key||t.until<Date.now()||t.digest!==digest)return json(409,{error:'Remote change confirmation expired or changed.'});
    const id=remoteLog().begin(p.key,payload);
    let result;
    try{result=await changeRemote(payload);}catch(e){result={state:'blocked',detail:e.message};}
    if(['moved','unscheduled'].includes(result.state)){
      try{
        const src=readWeek(),current=parseWeek(src).posts.find(x=>x.key===p.key);
        if(!current||current.status!==p.status||current.text!==p.text||current.date!==p.date||current.time!==p.time)throw Error('Local record changed while remote change was in progress.');
        let next=updatePost(src,p.key,operation==='move'?{date,time}:{status:'remote draft (unscheduled)'});
        if(operation==='move')for(const a of parseWeek(next).posts.filter(x=>x.n===p.n&&x.status==='option'))next=updatePost(next,a.key,{date,time});
        writeWeek(next);scheduler().observe(p.key,{state:operation==='move'?'scheduled':'draft',detail:'Verified remote change',scheduledAt:result.scheduledAt||null});
      }catch(e){result={state:'uncertain',detail:e.message,remoteResult:result};}
    }
    remoteLog().finish(id,result);
    if(!['moved','unscheduled'].includes(result.state))return json(409,{error:result.detail||'Remote change needs reconciliation.'});
    return json(200,state());
  }
  if(url.pathname==='/api/schedule/settings')return json(200,{settings:scheduler().configure(body)});
  if(url.pathname==='/api/schedule/cancel'){
    const job=scheduler().get(String(body.id));if(!job)return json(404,{error:'Job not found.'});
    scheduler().cancel(job.id);settleStale();return json(200,state());
  }
  if(url.pathname==='/api/schedule/wake'){startScheduleWorker();return json(200,scheduler().overview());}
  if(url.pathname==='/api/jobs/cancel')return json(200,studio().cancel(body.id));
  if(url.pathname==='/api/jobs/write'){if(sourceBusy)return json(409,{error:'Local source analysis is running.'});return json(202,studio().submit('write',{provider:body.provider||'auto',context:body.context,style:[ops().preference().body,body.learnStyle===true?styleProfile(learning().list()).style:''].filter(Boolean).join('\n').slice(0,1500)}));}
  if(url.pathname==='/api/jobs/vision'){
    if(sourceBusy)return json(409,{error:'Local source analysis is running.'});
    const p=find(String(body.key)),i=Number(body.index);
    if(!Number.isInteger(i)||i<0||i>=p.files.length)return json(400,{error:'Choose an attached image.'});
    const f=fs.realpathSync(p.files[i]),dir=fs.realpathSync(path.join(LI,'data','uploads'));
    const rel=path.relative(dir,f);
    if(rel.startsWith('..')||path.isAbsolute(rel)||!fs.statSync(f).isFile()||fs.statSync(f).size>5*1024*1024||!['.png','.jpg','.jpeg','.webp'].includes(path.extname(f).toLowerCase()))return json(400,{error:'Vision accepts dashboard-uploaded PNG, JPEG or WebP images up to 5 MB.'});
    return json(202,studio().submit('vision',{file:f}));
  }
  if(url.pathname==='/api/studio/backup')return json(200,await studio().snapshot());
  if(url.pathname==='/api/studio/scan')return json(200,{projects:studio().scan(brain().projects,path.resolve(LI,'..','..'))});
  if(url.pathname==='/api/quality'){
    const text=String(body.text??''),other=parseWeek(readWeek()).posts.filter(p=>p.key!==body.key);
    return json(200,{warnings:checkDraft(text,other)});
  }
  if (planning) return json(409, { error: 'The local planner is writing suggestions. Try again shortly.' });
  const busy = editing ? `${editing.key === 'new' ? 'A new suggestion' : 'Post ' + editing.key} is open in Claude. Close that window first.` : sending != null ? 'A post is being scheduled. Wait for it to finish.' : null;
  if (url.pathname === '/api/generate') {
    if (busy||sourceBusy) return json(409,{error:busy||'Local source analysis is running.'});
    const context=String(body.context??'').trim();
    if(!context||context.length>4500)return json(400,{error:'Enter context (up to 4,500 characters).'});
    const j=studio().submit('write',{provider:body.provider||'auto',context,style:ops().preference().body});
    let result=j;while(['queued','running'].includes(result.state)){await new Promise(r=>setTimeout(r,500));result=studio().get(j.id);}
    return result.state==='succeeded'?json(200,result.result):json(503,{error:result.error||'Writing job did not finish.'});
  }
  if (url.pathname === '/api/new') {
    if (busy) return json(409,{error:busy});
    const project=clean(body.project||'New post').replace(/·/g,' '),kind=clean(body.kind||'project showcase').replace(/·/g,' ');
    if(!validSlot(body.date,body.time)||+slotDate(body.date,body.time)<Date.now()+MIN_LEAD_MS)return json(400,{error:'Choose a valid future date and time at least 15 minutes away.'});
    const src=readWeek(),posts=parseWeek(src).posts;
    if(posts.some(p=>p.date===body.date&&p.time===body.time&&p.status!=='skipped'))return json(409,{error:'That slot is occupied.'});
    const text=String(body.text??'').trim();if(!text||text.length>3000||/^## /m.test(text))return json(400,{error:'Enter valid post text (1–3000 characters).'});
    const n=Math.max(0,...posts.map(p=>p.n))+1, day=DAYS[new Date(body.date+'T00:00:00Z').getUTCDay()];
    writeWeek(src.trimEnd()+'\n\n## Post '+n+' · '+day+' '+body.date+' '+body.time+' IST · '+kind+' · '+project+'   [status: drafted]\nWhy: Manual draft\nMedia: none\n\n'+text+'\n');
    core().event('draft-created',project);return json(200,state());
  }
  if (url.pathname === '/api/plan') {
    if (busy) return json(409, { error: busy });
    startPlan();
    return json(200, state());
  }
  if (url.pathname === '/api/draft') {
    if(core().authoritative())return json(409,{error:'Use Compose or AI Studio. Markdown terminal editing is disabled in SQLite mode.'});
    const row = Number(body.row), proj = brain().projects[row - 1];
    if (!Number.isInteger(row) || !proj) return json(404, { error: 'That project is not in projects.md.' });
    if (editing) return json(409, { error: busy });
    startTerminal('draft', row, { key: 'new', n: null });
    return json(200, state());
  }
  const p = find(String(body.key));
  if (sending === p.n || p.status === 'sending') return json(409, { error: 'This post is being scheduled right now.' });
  if (editing?.n === p.n) return json(409, { error: `Post ${editing.key} is open in Claude. Close that window first.` });
  const e = edit(p, body);
  if((e.date!==p.date||e.time!==p.time)&&url.pathname!=='/api/send'&&url.pathname!=='/api/prepare-send'){
    if(+slotDate(e.date,e.time)<Date.now()+MIN_LEAD_MS)return json(400,{error:'Choose a future time at least 15 minutes away.'});
    const conflicts=parseWeek(readWeek()).posts.some(x=>x.n!==p.n&&!['option','skipped'].includes(x.status)&&x.date===e.date&&x.time===e.time);
    if(conflicts)return json(409,{error:'That slot is occupied.'});
  }
  switch (url.pathname) {
    case '/api/lock':
      writeWeek(lockPost(readWeek(), p.key));
      break;
    case '/api/claude':
      if(core().authoritative())return json(409,{error:'Use the dashboard editor or AI Studio. Markdown terminal editing is disabled in SQLite mode.'});
      if (editing) return json(409, { error: busy });
      if (!actionable(p.status)&&p.status!=='option') return json(409, { error: 'Post is not editable; reconcile its status in Uplika.' });
      if (Object.keys(e.patch).length) writeWeek(updatePost(readWeek(), p.key, e.patch)); // keep what was typed on the page
      startTerminal('edit', p.key, { key: p.key, n: p.n });
      break;
    case '/api/remove-media': {
      if (!actionable(p.status))return json(409,{error:'Post is not editable.'});
      const i=Number(body.index);if(!Number.isInteger(i)||i<0||i>=p.files.length)return json(400,{error:'Invalid attachment.'});
      writeWeek(updatePost(readWeek(),p.key,{files:p.files.filter((_,j)=>i!==j)}));break;
    }
    case '/api/restore-version': {
      if(!actionable(p.status))return json(409,{error:'Post is not editable.'});
      const v=studio().versions(p.key).find(v=>v.id===Number(body.id));
      if(!v||/^## /m.test(v.body)||v.body.length>3000)return json(400,{error:'Revision not available or invalid.'});
      writeWeek(updatePost(readWeek(),p.key,{text:v.body}));break;
    }
    case '/api/save':
      if (!actionable(p.status)&&p.status!=='option')return json(409,{error:'This post is not editable.'});
      {let next=updatePost(readWeek(),p.key,e.patch);
      if(p.status!=='option'&&(e.date!==p.date||e.time!==p.time)){
        for(const alt of parseWeek(next).posts.filter(x=>x.n===p.n&&x.status==='option'))next=updatePost(next,alt.key,{date:e.date,time:e.time});
      }
      writeWeek(next);}
      break;
    case '/api/skip':
      if (!actionable(p.status)) return json(409, { error: `This post is already ${p.status}.` });
      writeWeek(updatePost(readWeek(), p.key, { ...e.patch, status: 'skipped' }));
      break;
    case '/api/undo':
      if (p.status !== 'skipped') return json(409, { error: 'Only a skipped post can be brought back.' });
      writeWeek(updatePost(readWeek(), p.key, { status: 'drafted' }));
      break;
    case '/api/prepare-send': {
      if(!actionable(p.status)||sending!=null)return json(409,{error:'Post is not ready to schedule.'});
      if(publisherMode()==='rest'&&!publisherConfigured())return json(409,{error:'Direct publisher is not configured; no post was sent.'});
      const bad=checks(e).filter(c=>!c.ok);if(bad.length)return json(400,{error:bad.map(c=>c.msg).join('; ')});
      const policy=validatePolicy(e,parseWeek(readWeek()).posts,scheduler().settings());
      if(policy.errors.length)return json(409,{error:policy.errors.join(' ')});
      const quality=checkDraft(e.text,parseWeek(readWeek()).posts.filter(x=>x.key!==p.key));
      quality.push(...policy.warnings.map(message=>({level:'warning',message})));
      if(quality.some(w=>w.level==='error'))return json(400,{error:quality.filter(w=>w.level==='error').map(w=>w.message).join('; ')});
      for(const [k,v] of confirms)if(v.until<Date.now()||v.key===p.key)confirms.delete(k);
      const nonce=crypto.randomBytes(24).toString('hex');confirms.set(nonce,{key:p.key,digest:approvalDigest(e),until:Date.now()+120000});
      return json(200,{confirmation:nonce,warnings:quality});
    }
    case '/api/send': {
      if (p.status === 'option') return json(409, { error: 'Lock this post first.' });
      if (!actionable(p.status)) return json(409, { error: `This post is already ${p.status}.` });
      if (sending) return json(409, { error: 'Another post is being scheduled. Wait for it to finish.' });
      const bad = checks(e).filter(c => !c.ok);
      if (bad.length) return json(400, { error: bad.map(c => c.msg).join(' · ') });
      if (/interrupted|left no result|was created/i.test(p.status)) return json(409,{error:'Prior publishing result is uncertain. Check Uplika before proceeding.'});
      const approval=confirms.get(body.confirmation);confirms.delete(body.confirmation);
      if(!approval||approval.until<Date.now()||approval.key!==p.key||approval.digest!==approvalDigest(e))return json(409,{error:'Approval expired or the draft changed. Review and confirm again.'});
      const quality=checkDraft(e.text);
      if(quality.some(w=>w.level==='error'))return json(400,{error:quality.filter(w=>w.level==='error').map(w=>w.message).join('; ')});
      if(publisherMode()==='rest'&&!publisherConfigured())return json(409,{error:'Direct publisher is not configured; no post was sent.'});
      core().monitor(); // import previous outbox attempts before transactional reservation
      const manifest=mediaManifest(e.files),job=scheduler().enqueue(e,parseWeek(readWeek()).posts,publisherMode(),manifest);
      try{writeWeek(updatePost(readWeek(),p.key,{...e.patch,status:'sending'}));scheduler().arm(job.id);}
      catch(err){core().event('schedule-arm-error',err.message);throw err;}
      startScheduleWorker();
      break;
    }
    default: return json(404, { error: 'not found' });
  }
  return json(200, state());
}

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Content OS · Workspace</title>
<script>
(function(){const m=matchMedia('(prefers-color-scheme: dark)');
function set(){const s=localStorage.getItem('theme')||'system';document.documentElement.dataset.theme=s==='system'?(m.matches?'dark':'light'):s;
document.querySelectorAll('[data-set]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.set===s?'true':'false'))}
m.addEventListener('change',set);document.addEventListener('DOMContentLoaded',set);
document.addEventListener('click',e=>{const b=e.target.closest('[data-set]');if(b){localStorage.setItem('theme',b.dataset.set);set()}});set()})();
</script>
<style>
:root{color-scheme:light;
--bg:#eef1f5;--surface:#fff;--raise:#f5f7fa;--line:#d8dee6;--ink:#16202c;--muted:#5a6778;
--amber:#9a5f06;--amber-soft:#fcf0dc;--blue:#1d5fd1;--blue-hover:#1a54ba;--ok:#16794b;--bad:#b8382a;
--display:"Bahnschrift","Segoe UI Variable Display","Segoe UI",sans-serif;--text:"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;
--ease:cubic-bezier(.2,.7,.2,1)}
:root[data-theme=dark]{color-scheme:dark;--bg:#121922;--surface:#1a2330;--raise:#222d3c;--line:#2d3a4c;--ink:#e6ebf2;--muted:#8f9cae;
--amber:#f0b64a;--amber-soft:#2d2514;--blue:#4c8dff;--blue-hover:#6aa0ff;--ok:#5cc996;--bad:#ff8a7c}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 var(--text);-webkit-font-smoothing:antialiased;transition:background-color .25s var(--ease),color .25s var(--ease)}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px 20px;flex-wrap:wrap}
.theme{flex:none}@media (max-width:640px){.theme{margin-bottom:14px}}.theme .tab{min-height:32px;padding:4px 12px;font-size:13px}
.tab[aria-pressed=true]{background:var(--ink);color:var(--bg)}
main{max-width:1140px;margin:0 auto;padding:40px 20px 80px}
h1{font:600 32px/1.1 var(--display);letter-spacing:-.01em;margin:0 0 8px}
.sub{color:var(--muted);margin:0 0 28px;max-width:62ch}
.title{font-weight:600}.muted{color:var(--muted);font-weight:400}
.why{color:var(--muted);font-size:14px;margin:6px 0 14px}

/* controls: every interactive thing answers hover, press and focus */
button,select,input,textarea{font:inherit;color:inherit}
button{border-radius:8px;padding:8px 16px;min-height:40px;border:1px solid var(--line);background:var(--raise);cursor:pointer;
  transition:background-color .16s var(--ease),border-color .16s var(--ease),color .16s var(--ease),transform .08s var(--ease),box-shadow .16s var(--ease)}
button:hover:not(:disabled){border-color:var(--muted)}
button:active:not(:disabled){transform:translateY(1px)}
button.send{background:var(--blue);border-color:var(--blue);color:#fff;font-weight:600}
button.send:hover:not(:disabled){background:var(--blue-hover);border-color:var(--blue-hover);box-shadow:0 4px 14px -6px var(--blue)}
button:disabled{opacity:.45;cursor:not-allowed}
:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
input,select,textarea{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:7px 10px;min-height:38px;transition:border-color .16s var(--ease),box-shadow .16s var(--ease)}
input:hover,select:hover,textarea:hover{border-color:var(--muted)}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--blue);box-shadow:0 0 0 3px color-mix(in srgb,var(--blue) 22%,transparent)}
textarea{width:100%;min-height:230px;padding:14px;line-height:1.6;resize:vertical}
label{font-size:14px;color:var(--muted)}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:14px}

/* top bar, tabs, filters */
.top{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:16px}
.tabs{display:flex;gap:2px;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:3px}
.tab{border:0;background:transparent;min-height:36px;padding:6px 18px;border-radius:7px;color:var(--muted);font-weight:500}
.tab:hover:not(:disabled){color:var(--ink);background:var(--raise)}
.tab[aria-selected=true]{background:var(--ink);color:var(--bg)}
.toolbar{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin-bottom:32px}
.chips{display:flex;gap:6px;flex-wrap:wrap}
.fchip{min-height:32px;padding:3px 13px;font-size:14px;border-radius:99px;background:transparent}
.fchip[aria-pressed=true]{background:var(--ink);border-color:var(--ink);color:var(--bg);font-weight:600}
input[type=search]{flex:1;min-width:170px}
.count{margin:10px 0 0;font-size:13px;color:var(--muted)}

/* the board: a time column and the posts for that time */
.slot{display:grid;grid-template-columns:150px 1fr;gap:0 26px;margin-bottom:36px}
.stime{position:sticky;top:16px;align-self:start;text-align:right;padding-top:4px}
.sh{margin:0;font-weight:400}.sh:focus{outline:none}
.sday{display:block;font-size:14px;color:var(--muted)}
.sclock{display:inline-block;font:600 46px/1 var(--display);font-variation-settings:"wdth" 78;font-variant-numeric:tabular-nums;letter-spacing:-.01em;margin-top:2px}
.tz{font-size:12px;color:var(--muted);margin-left:4px}
.when{display:block;margin-top:6px;font:600 14px/1.2 var(--display);color:var(--amber);font-variant-numeric:tabular-nums}
.sbody{position:relative;border-left:2px solid var(--line);padding-left:24px;min-width:0}
.sbody::before{content:"";position:absolute;left:-7px;top:12px;width:12px;height:12px;border-radius:50%;background:var(--bg);border:2px solid var(--line)}
.slot.missed .sbody::before,.slot.recovery .sbody::before{border-color:var(--amber);background:var(--amber)}
.slot.waiting .sbody::before{border-color:var(--amber);background:var(--amber)}
.slot.open .sbody::before{border-color:var(--amber)}
.slot.out .stime,.slot.skipped .stime{opacity:.6}.slot.out .when,.slot.skipped .when{color:var(--muted)}
.tw{margin:8px 0 12px;font-size:13px;color:var(--muted)}
.earlier{font:600 20px/1.2 var(--display);color:var(--muted);margin:56px 0 20px}

/* cards */
.card{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:20px;margin-bottom:14px}
.card.locked{border-color:color-mix(in srgb,var(--amber) 45%,var(--line))}
.card.empty{border-style:dashed;background:transparent}
.head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap;margin-bottom:4px}
.ptitle{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.ptitle .title{font-size:17px}
.tag{font-size:12.5px;padding:1px 8px;border-radius:6px;background:var(--raise);color:var(--muted);white-space:nowrap}
.tag.top{background:var(--amber-soft);color:var(--amber);font-weight:600}
.chips-r{display:flex;gap:6px}
.chip{font-size:12.5px;padding:2px 10px;border-radius:99px;border:1px solid var(--line);color:var(--muted);white-space:nowrap}
.chip.lock{border-color:var(--amber);color:var(--amber);font-weight:600}
.chip.scheduled{color:var(--ok);border-color:color-mix(in srgb,var(--ok) 60%,transparent)}
.chip.failed{color:var(--bad);border-color:var(--bad)}
.media{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;margin-top:12px}
.media img,.media video{width:100%;border-radius:8px;border:1px solid var(--line);display:block}
ul.checks{list-style:none;padding:0;margin:16px 0 0;font-size:14px}ul.checks li{padding:2px 0}.ok{color:var(--ok)}.bad{color:var(--bad)}
.confirm{background:var(--amber-soft);border:1px solid color-mix(in srgb,var(--amber) 40%,transparent);border-radius:10px;padding:14px 16px;margin-top:16px;animation:rise .22s var(--ease)}
.confirm p{margin:0 0 10px}
.err{color:var(--bad);font-size:14px;margin-top:10px}
.preview{white-space:pre-wrap;border-left:3px solid var(--line);padding-left:14px;margin-top:12px;font-size:14px;line-height:1.6;max-width:68ch}

/* other suggestions: open in place */
.oh{font:600 14px/1.3 var(--text);color:var(--muted);margin:20px 0 10px}
details.opt{background:var(--surface);border:1px dashed var(--line);border-radius:12px;margin-bottom:10px;transition:border-color .16s var(--ease),background-color .16s var(--ease)}
details.opt:hover{border-color:var(--muted)}
details.opt[open]{border-style:solid;border-color:var(--muted)}
details.opt > :not(summary){margin-left:16px;margin-right:16px}
details.opt > .row{margin-bottom:16px}
summary{cursor:pointer;list-style:none;border-radius:12px;transition:background-color .16s var(--ease)}
summary::-webkit-details-marker{display:none}
details.opt summary{padding:12px 16px 12px 40px;position:relative}
details.opt summary:hover{background:var(--raise)}
details.opt summary::before{content:"";position:absolute;left:18px;top:21px;width:7px;height:7px;border-right:2px solid var(--muted);border-bottom:2px solid var(--muted);transform:rotate(-45deg);transition:transform .2s var(--ease)}
details[open] summary::before{transform:rotate(45deg);top:18px}
details.opt summary .why{margin:4px 0 0}
details[open] > :not(summary){animation:rise .22s var(--ease)}
.card details summary{font-size:14px;margin-top:8px;display:inline-block}.card details summary:hover{color:var(--ink)}

/* status banners */
.banner{background:var(--amber-soft);border-left:3px solid var(--amber);border-radius:8px;padding:12px 16px;margin:0 0 18px;animation:rise .25s var(--ease)}
.banner.bad{background:color-mix(in srgb,var(--bad) 12%,var(--surface));border-left-color:var(--bad);color:var(--bad)}
.spin{display:inline-block;width:14px;height:14px;border:2px solid var(--line);border-top-color:var(--amber);border-radius:50%;animation:s 1s linear infinite;vertical-align:-2px;margin-right:8px}

/* after a Claude edit: one pulse on the post the page moved to */
.flash .card.locked{animation:pulse 1.6s var(--ease) 1}
@keyframes pulse{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--amber) 70%,transparent)}100%{box-shadow:0 0 0 14px transparent}}
@keyframes rise{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
@keyframes s{to{transform:rotate(360deg)}}

/* ideas and posted */
.rankb{display:inline-grid;place-items:center;min-width:28px;height:28px;padding:0 6px;border-radius:8px;background:var(--raise);font:600 14px/1 var(--display);font-variant-numeric:tabular-nums}
.facts{display:grid;grid-template-columns:max-content 1fr;gap:3px 14px;font-size:14px;margin:10px 0 0}.facts dt{color:var(--muted)}.facts dd{margin:0}
.prow{display:grid;grid-template-columns:170px 1fr 160px;gap:16px;align-items:center;padding:14px 18px;margin-bottom:8px}
.pwhen b{font-weight:600}.pwhen .when{margin-top:2px}
.pimpr b{font:600 20px/1 var(--display);font-variant-numeric:tabular-nums}
.bar{height:6px;background:var(--raise);border-radius:3px;margin-top:6px;overflow:hidden}.bar span{display:block;height:100%;background:var(--blue);border-radius:3px}

@media (max-width:640px){
  main{padding:24px 14px 64px}h1{font-size:26px}
  .slot{grid-template-columns:1fr}
  .stime{position:static;text-align:left;display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:10px}
  .sday{display:inline}.sclock{font-size:30px}.when{display:inline;margin:0}
  .sbody{border-left:0;padding-left:0}.sbody::before{display:none}
  .prow{grid-template-columns:1fr;gap:8px}
  .top{flex-direction:column;align-items:stretch}.tab{flex:1}
}
@media (prefers-reduced-motion:reduce){*,*::before{animation:none!important;transition:none!important}}
[hidden]{display:none!important}
.calendar{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px}.calday{margin:0;min-height:120px;padding:12px}.calday button{display:block;width:100%;text-align:left;font-size:12px;margin-top:6px}.tabs{flex-wrap:wrap}
.command-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:12px 0 22px}.metric{border:1px solid var(--line);border-radius:12px;background:var(--surface);padding:12px;display:flex;flex-direction:column;gap:3px}.metric strong{font-size:23px;line-height:1.2}.metric span{font-size:12px;color:var(--muted)}.tabs{max-width:100%}.tab{padding-inline:12px}@media(max-width:640px){.command-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.metric{min-width:0}}

/* Workspace shell: desktop side navigation and compact mobile tabs. */
main{max-width:1440px}
@media(min-width:1050px){
#app{display:grid;grid-template-columns:196px minmax(0,1fr);column-gap:24px;align-items:start;grid-auto-rows:min-content}
#app>.top{grid-column:1;grid-row:1/span 99;position:sticky;top:20px;display:flex;flex-direction:column;align-items:stretch;margin:0}
#app>.top .tabs{display:flex;flex-direction:column;flex-wrap:nowrap;background:var(--surface);padding:7px;gap:4px}
#app>.top .tab{text-align:left;padding:9px 12px;width:100%}
#app>:not(.top){grid-column:2;min-width:0}
#app>.top .send{width:100%}
}
@media(max-width:1049px){.top .tabs{max-width:100%;gap:3px}.top .tab{flex:0 1 auto}}
.metric,.card{transition:border-color .2s,box-shadow .2s}.metric:hover,.card:hover{border-color:color-mix(in srgb,var(--ink) 20%,var(--line))}
@media(prefers-reduced-motion:no-preference){#app>.command-metrics{animation:appear .24s ease-out}@keyframes appear{from{opacity:.65;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}}

.gallery-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));gap:14px}.gallery-tile{padding:0;overflow:hidden;min-width:0;display:flex;flex-direction:column}.gallery-tile .gallery-info{padding:14px;flex:1}.gallery-cover{height:160px;display:grid;place-items:center;background:var(--raise);overflow:hidden;color:var(--muted)}.gallery-cover img,.gallery-cover video{width:100%;height:100%;object-fit:contain}.gallery-cover img{object-fit:cover}.gallery-preview{white-space:pre-wrap;overflow-wrap:anywhere}.gallery-toolbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:16px}.gallery-upload{border:2px dashed var(--line);border-radius:12px;padding:20px;text-align:center}.gallery-upload.drag{border-color:var(--amber);background:var(--raise)}.gallery-layout{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}.gallery-media-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;overflow-wrap:anywhere}.gallery-media-row img,.gallery-media-row video{width:90px;height:60px;object-fit:cover;background:var(--raise)}.gallery-preview-card{border:1px solid var(--line);border-radius:12px;padding:16px;overflow-wrap:anywhere}.gallery-preview-card img,.gallery-preview-card video{max-width:100%;max-height:320px;display:block;margin:8px auto}.gallery-tray{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}.gallery-tray button[draggable=true]{cursor:grab}.gallery-editor input,.gallery-editor textarea{max-width:100%;box-sizing:border-box}.gallery-editor textarea{min-height:150px}.gallery-editor input[type=text]{width:100%}@media(max-width:850px){.gallery-layout{grid-template-columns:1fr}.gallery-cover{height:140px}}
.row>span{min-width:0;overflow-wrap:anywhere;word-break:break-word}.row>*{max-width:100%}
__PRODUCT_STYLE__
</style></head><body><main>
<div class="head"><h1>Content OS<span class="brand-dot">.</span></h1><div class="tabs theme" role="group" aria-label="Theme"><button class="tab" data-set="system">System</button><button class="tab" data-set="light">Light</button><button class="tab" data-set="dark">Dark</button></div></div><p class="sub">Create, organize and review content across your platforms. Manage connections and track your publishing readiness.</p>
<div id="app" aria-live="polite">Loading…</div></main>
<script>
const T='__TOKEN__';
const app=document.getElementById('app');
function h(tag,attrs,...kids){const e=document.createElement(tag);for(const[k,v]of Object.entries(attrs||{})){if(k.startsWith('on'))e.addEventListener(k.slice(2),v);else if(v!==false&&v!=null)e.setAttribute(k,v===true?'':v)}for(const c of kids.flat())if(c!=null)e.append(c.nodeType?c:document.createTextNode(c));return e}
async function api(p,body){try{const r=await fetch(p,body?{method:'POST',headers:{'content-type':'application/json','x-token':T},body:JSON.stringify(body)}:{headers:{'x-token':T}});const d=await r.json();if(!r.ok)throw new Error(d.error||r.statusText);return d}catch(e){if(e instanceof TypeError)throw new Error('The approval page has stopped. Reopen it from the notification, or run: powershell -File scripts\\\\agent.ps1 -Action approve');throw e}}
let timer=null,sig='',jumpAfter=null,D=null;
const ui={tab:'overview',status:'all',kind:'',q:'',sort:'new'};
let galleryFlush=null;
const DAYS=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const at=(date,time)=>Date.parse(date+'T'+time+':00+05:30');
function rel(ms){const d=ms-Date.now(),a=Math.abs(d),days=Math.floor(a/864e5),hrs=Math.floor(a%864e5/36e5),mins=Math.round(a%36e5/6e4);const t=days?days+' d '+hrs+' h':hrs?hrs+' h '+mins+' min':mins+' min';return d>=0?'in '+t:t+' ago'}
function fmt(ms){return new Date(ms).toLocaleString('en-GB',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Kolkata'})+' IST'}
const when=ms=>h('span',{class:'when','data-at':ms},rel(ms));
setInterval(()=>{
 document.querySelectorAll('[data-at]').forEach(e=>{e.textContent=rel(+e.dataset.at)});
 if(ui.tab==='next'&&D&&document.querySelector('.slot.waiting [data-at]')){
  const expired=[...document.querySelectorAll('.slot.waiting [data-at]')].some(e=>+e.dataset.at<=Date.now());
  if(expired&&!document.getElementById('rollover-note'))app.prepend(h('p',{id:'rollover-note',class:'banner bad'},'A draft time has passed. Save any edits, then refresh the page to update the upcoming and missed sections.'));
 }
},60000);
async function load(d){
  d=d||await api('/api/posts').catch(e=>{app.textContent=e.message});if(!d)return;D=d;
  const s=JSON.stringify(d);if(s!==sig){sig=s;if(!galleryFlush)render()} // re-render only on change, so typing survives polling
  if(jumpAfter&&!d.editing){const k=jumpAfter;jumpAfter=null;if(ui.tab!=='next'){ui.tab='next';render()}jump(k)}
  clearTimeout(timer);if(d.editing||d.planning||d.sending!=null||d.posts.some(p=>p.status==='sending'&&(!p.scheduleJob||['queued','running'].includes(p.scheduleJob.state))))timer=setTimeout(load,3000)}
const rank=p=>p.key.charCodeAt(p.key.length-1)-96;
const timeWhy=(date,time)=>(D.brain.timing.find(t=>t.day===DAYS[new Date(date+'T00:00:00Z').getUTCDay()]&&t.time===time)||{}).why||'';
// Planned slots from week.md, plus the default times (insights.md) in the next two weeks that have nothing planned.
function allSlots(){
  const ps=D.posts,slots=[...new Set(ps.map(p=>p.n))].map(n=>{const all=ps.filter(p=>p.n===n),lead=all.find(p=>p.locked)||all[0];return{n,lead,others:all.filter(p=>p!==lead),at:at(lead.date,lead.time),why:timeWhy(lead.date,lead.time)}});
  const taken=new Set(ps.filter(p=>p.locked&&p.status!=='skipped').map(p=>p.date+' '+p.time));
  for(let i=0;i<15;i++){const ist=new Date(Date.now()+i*864e5+5.5*36e5),date=ist.toISOString().slice(0,10),day=DAYS[ist.getUTCDay()];
    for(const t of D.brain.timing)if(t.day===day&&!taken.has(date+' '+t.time)&&at(date,t.time)>Date.now()+15*6e4)slots.push({open:true,date,time:t.time,why:t.why,at:at(date,t.time)})}
  return slots}
function group(s){if(s.open)return'open';const st=s.lead.locked?s.lead.status:'drafted';if(st.startsWith('scheduled'))return s.at<=Date.now()?'out':'scheduled';if(st==='skipped')return'skipped';if(st==='sending'||st.startsWith('failed')&&!s.lead.actionable)return'recovery';return s.at<=Date.now()?'missed':'waiting'}
function render(){
  if(galleryFlush&&ui.tab==='gallery')return;
  const d=D,groups=[
   ['Workspace',[['overview','Overview'],['gallery','Content library'],['compose','Compose'],['calendar','Calendar'],['next','Review queue'],['ideas','Ideas'],['posted','History']]],
   ['Channels',[['accounts','Connections'],['platforms','Platform analysis'],['postiz','Social publishing'],['whatsapp','WhatsApp']]],
   ['Intelligence',[['studio','AI Studio'],['sources','Sources'],['memory','Writing memory'],['analytics','LinkedIn analytics'],['intelligence','Content review']]],
   ['System',[['operations','Operations'],['admin','Services'],['monitor','Monitor'],['providerlab','Provider lab'],['providercontrol','Provider control']]]];
  const current=groups.flatMap(g=>g[1]).find(x=>x[0]===ui.tab)||['overview','Overview'];
  const go=async id=>{if(galleryFlush&&!await galleryFlush())return;galleryFlush=null;ui.tab=id;ui.status='all';ui.kind='';ui.q='';render();window.scrollTo({top:0,behavior:'instant'})};
  const nav=h('nav',{class:'os-nav','aria-label':'Main navigation'},...groups.map(([label,items])=>h('div',{class:'nav-group'},h('span',{class:'nav-label'},label),...items.map(([id,name])=>h('button',{class:'nav-item','aria-current':ui.tab===id?'page':null,onclick:()=>go(id)},name)))));
  const shell=h('div',{class:'os-shell'}),pane=h('section',{class:'os-pane','aria-label':current[1]});
  app.replaceChildren(shell);shell.append(nav,pane);
  pane.append(h('div',{class:'os-page-head'},h('div',{},h('span',{class:'eyebrow'},'YOUR WORKSPACE'),h('h2',{},current[1])),h('button',{class:'send',onclick:()=>go('compose')},'＋ Create content')),
    ui.tab==='overview'?h('div',{class:'command-metrics'},...[[d.posts.filter(p=>p.locked&&p.status==='drafted').length,'Drafts awaiting review'],[d.schedule?.jobs?.filter(j=>['queued','running','unarmed'].includes(j.state)).length||0,'Active scheduling jobs'],[d.operations?.alerts?.filter(a=>!a.seen&&!a.resolved).length||0,'Unread alerts'],[d.monitor?.dbIntegrity==='ok'?'OK':'Check','Database']].map(([v,label])=>h('div',{class:'metric'},h('strong',{},v),h('span',{},label)))):'',
    d.editing?h('div',{class:'banner',role:'status'},h('span',{class:'spin'}),h('b',{},(d.editing==='new'?'A new suggestion':'Post '+d.editing)+' is open in Claude. '),'Tell Claude what you want there. When you are done, type /exit or close that window: this page then moves to your next post.'):'',
    d.planning?h('div',{class:'banner',role:'status'},h('span',{class:'spin'}),h('b',{},'Local planner is preparing drafts. '),'Drafts are selected from ready projects and available slots. Review the fact-based text before approving.'):'',
    d.planError?h('div',{class:'banner bad',role:'alert'},d.planError):'',
    d.operations?.alerts?.some(a=>!a.seen&&!a.resolved)?h('div',{class:'banner'},h('span',{},d.operations.alerts.filter(a=>!a.seen&&!a.resolved).length+' operational alerts'),h('button',{onclick:async()=>{if(galleryFlush&&!await galleryFlush())return;galleryFlush=null;ui.tab='operations';render()}},'Review alerts')):'',
    ['next','ideas','posted'].includes(ui.tab)?toolbar():'',
    ui.tab==='overview'?platformDashboardView(true):ui.tab==='platforms'?platformDashboardView(false):ui.tab==='gallery'?galleryView():ui.tab==='admin'?serviceAdminView():ui.tab==='whatsapp'?whatsappView():ui.tab==='accounts'?accountsView():ui.tab==='postiz'?postizWorkspaceView():ui.tab==='providerlab'?providerLabView():ui.tab==='providercontrol'?providerControlView():ui.tab==='next'?nextTab():ui.tab==='ideas'?ideasTab():ui.tab==='posted'?postedTab():ui.tab==='calendar'?calendarView():ui.tab==='compose'?composeView():ui.tab==='studio'?studioView():ui.tab==='sources'?sourceView():ui.tab==='memory'?memoryView():ui.tab==='operations'?operationsView():ui.tab==='analytics'?analyticsView():ui.tab==='intelligence'?intelligenceView():monitorView());
  applyFilters()}
function toolbar(){
  const chips={next:[['all','All'],['waiting','Waiting for you'],['missed','Missed drafts'],['recovery','Scheduling / recovery'],['open','Open slots'],['scheduled','Scheduled'],['out','Scheduled time passed'],['skipped','Skipped']],
    ideas:[['all','All'],['ready','Ready'],['needs','Needs media'],['notyet','Not yet'],['used','Posted or scheduled'],['blocked','Blocked']],
    posted:[['all','All'],['posted','Posted'],['scheduled','Scheduled']]}[ui.tab];
  const kinds=[...new Set(D.posts.map(p=>p.kind).concat(D.brain.history.map(r=>r.Kind),D.brain.scheduledLog.map(r=>r.Kind)).filter(Boolean))].sort();
  const bar=h('div',{class:'toolbar'},
    h('div',{class:'chips',role:'group','aria-label':'Show'},...chips.map(([id,label])=>h('button',{class:'fchip','aria-pressed':ui.status===id?'true':'false',onclick:e=>{ui.status=id;bar.querySelectorAll('.fchip').forEach(b=>b.setAttribute('aria-pressed',b===e.currentTarget?'true':'false'));applyFilters()}},label))),
    h('div',{class:'row',style:'margin-top:8px'},
      ui.tab!=='ideas'?h('select',{'aria-label':'Kind',onchange:e=>{ui.kind=e.target.value;applyFilters()}},h('option',{value:''},'All kinds'),...kinds.map(k=>h('option',{value:k,selected:ui.kind===k},k))):'',
      ui.tab==='posted'?h('select',{'aria-label':'Sort',onchange:e=>{ui.sort=e.target.value;render()}},h('option',{value:'new',selected:ui.sort==='new'},'Newest first'),h('option',{value:'impr',selected:ui.sort==='impr'},'Most impressions')):'',
      h('input',{type:'search',placeholder:'Search project or text',value:ui.q,'aria-label':'Search',oninput:e=>{ui.q=e.target.value;applyFilters()}})),
    h('p',{class:'count',id:'count'}));
  return bar}
function applyFilters(){
  const q=ui.q.trim().toLowerCase();let shown=0,total=0;
  document.querySelectorAll('[data-g]').forEach(el=>{total++;const ok=(ui.status==='all'||el.dataset.g===ui.status)&&(!ui.kind||el.dataset.k.split('|').includes(ui.kind))&&(!q||el.dataset.t.includes(q));el.hidden=!ok;if(ok)shown++});
  const c=document.getElementById('count');if(c)c.textContent='Showing '+shown+' of '+total}
// ---- Next posts ----
function batchPanel(){
 const eligible=D.posts.filter(p=>p.locked&&p.actionable&&at(p.date,p.time)>Date.now()+15*60000),err=h('p',{class:'why',role:'status'}),preview=h('div'),choices=eligible.map(p=>{const input=h('input',{type:'checkbox','aria-label':'Select '+p.project});return {p,input};});
 const button=h('button',{onclick:async()=>{try{const keys=choices.filter(x=>x.input.checked).map(x=>x.p.key);const r=await api('/api/batch/prepare',{keys});preview.replaceChildren(h('h3',{},'Review each approved post'),...r.posts.map(p=>h('div',{class:'card'},h('b',{},p.project+' · '+p.date+' '+p.time+' IST'),h('p',{class:'preview'},p.text),h('p',{class:'why'},p.files.length?p.files.join(', '):'Text only'))),...r.warnings.map(w=>h('p',{class:'why'},w)),h('button',{class:'send',onclick:async e=>{const b=e.currentTarget;b.disabled=true;try{await act('/api/batch/confirm',{keys,confirmation:r.confirmation},err)}finally{b.disabled=false}}},'Confirm all '+r.posts.length+' exact schedules'),h('button',{onclick:()=>preview.replaceChildren()},'Cancel review'))}catch(e){err.textContent=e.message}}},'Review selected drafts');
 return eligible.length?h('details',{class:'card'},h('summary',{},'Multi-post approval'),h('p',{class:'why'},'Select drafts to review their exact text, files and times together. Each will still be individually verified.'),...choices.map(x=>h('label',{class:'row'},x.input,x.p.project+' · '+x.p.date+' '+x.p.time+' IST')),button,err,preview):'';
}
function nextTab(){
  const slots=allSlots(),future=slots.filter(s=>['open','waiting','scheduled'].includes(group(s))).sort((x,y)=>x.at-y.at),missed=slots.filter(s=>group(s)==='missed').sort((x,y)=>y.at-x.at),recovery=slots.filter(s=>group(s)==='recovery').sort((x,y)=>x.at-y.at),past=slots.filter(s=>['out','skipped'].includes(group(s))).sort((x,y)=>y.at-x.at);
  const section=(label,items,note)=>items.length?h('div',{class:'schedule-section'},h('h2',{class:'earlier'},label),note?h('p',{class:'why'},note):'',...items.map(s=>s.open?openSlot(s):slotView(s))):'';
  return h('div',{},
    h('p',{class:'why'},'Upcoming dates only · '+new Date().toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Kolkata'})+' IST'),
    batchPanel(),future.length?section('Upcoming',future):h('p',{},'No upcoming slots.'),
    section('Missed drafts — reschedule',missed,'These dates have passed. Nothing was automatically published. Choose a new time and save.'),
    section('Scheduling / recovery',recovery,'Check the queue or reconcile remote results before trying again.'),
    section('Earlier',past))}
const dayLabel=ms=>new Date(ms).toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:'Asia/Kolkata'});
const clock=ms=>new Date(ms).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Kolkata'});
function slotHead(s){return h('div',{class:'stime'},h('h2',{class:'sh',tabindex:'-1'},h('span',{class:'sday'},dayLabel(s.at)),h('span',{class:'sclock'},clock(s.at)),h('span',{class:'tz'},'IST')),group(s)==='missed'?h('span',{class:'chip lock'},'Missed — not sent'):when(s.at))}
const whyTime=s=>s.why?h('p',{class:'tw'},'Why this time: '+s.why):'';
function ptitle(p){return h('div',{class:'ptitle'},h('span',{class:'title'},p.project),h('span',{class:'tag'},p.kind),p.key&&rank(p)===1?h('span',{class:'tag top'},'Top pick'):'')}
function openSlot(s){
  return h('section',{class:'slot open','data-g':'open','data-k':'','data-t':''},slotHead(s),h('div',{class:'sbody'},whyTime(s),
    h('div',{class:'card empty'},h('p',{style:'margin:0 0 10px'},'Nothing planned for this slot yet.'),
      h('div',{class:'row',style:'margin:0'},h('button',{class:'send',disabled:!!(D.planning||D.editing),onclick:()=>act('/api/plan',{})},'Suggest posts'),h('button',{onclick:()=>{ui.tab='ideas';ui.status='ready';render();window.scrollTo(0,0)}},'Pick from my projects')))))}
function slotView(s){
  const busy=!!D.editing&&parseInt(D.editing,10)===s.n,g=group(s),all=[s.lead].concat(s.others);
  const lockable=!s.lead.locked||s.lead.actionable||s.lead.status==='skipped';
  return h('section',{class:'slot '+g,id:'slot-'+s.n,'data-g':g,'data-k':all.map(p=>p.kind).join('|'),'data-t':all.map(p=>p.project+' '+p.text).join(' ').toLowerCase()},
    slotHead(s),h('div',{class:'sbody'},whyTime(s),
    !s.lead.locked?h('p',{class:'why'},'No suggestion is locked for this slot: open one below and lock it.'):['waiting','missed','recovery'].includes(g)?card(s.lead,busy):doneCard(s.lead,g),
    s.others.length&&lockable?h('div',{},h('h3',{class:'oh'},(s.lead.locked?'Other suggestions':'Suggestions')+' for this slot ('+s.others.length+')'),...s.others.map(p=>option(p,busy,lockable))):''))}
function option(p,busy,lockable){
  const err=h('div',{class:'err',role:'alert'});
  return h('details',{class:'opt'},
    h('summary',{},ptitle(p),p.why?h('div',{class:'why'},p.why):''),
    h('div',{class:'preview'},p.text),
    h('p',{class:'why'},'Media: '+(p.media||'none').replace(/[.]+$/,'')+'. '+p.text.length+' characters.'),
    h('div',{class:'row'},
      h('button',{class:'send',disabled:busy||!lockable,onclick:()=>act('/api/lock',{key:p.key},err)},'Lock this one instead'),
      D.storageMode==='sqlite'?'':h('button',{disabled:busy,onclick:()=>claude(p.key,{key:p.key},err)},'Edit in Claude')),
    err)}
function chip(s){return h('span',{class:'chip '+(s.startsWith('scheduled')?'scheduled':s.startsWith('failed')?'failed':'')},s.startsWith('failed')?'failed':s.startsWith('scheduled')?'scheduled':s)}
function mediaOf(p){return p.files.length?h('div',{class:'media'},...p.files.map((f,i)=>f.type==='video'?h('video',{src:'/media?k='+p.key+'&i='+i+'&t='+T,controls:true,preload:'metadata'}):h('img',{src:'/media?k='+p.key+'&i='+i+'&t='+T,alt:f.name}))):''}
function remoteControls(p){
 if(!p.status.startsWith('scheduled ')||at(p.date,p.time)<Date.now()+30*60000)return '';
 const date=h('input',{type:'date',value:p.date,'aria-label':'New remote date'}),time=h('input',{type:'time',value:p.time,'aria-label':'New remote time IST'}),err=h('p',{class:'why',role:'status'}),preview=h('div');
 const action=async operation=>{try{const payload={key:p.key,operation,date:date.value,time:time.value},r=await api('/api/remote/prepare',payload);preview.replaceChildren(h('p',{},r.project+' · '+r.oldSlot+' → '+r.newSlot),h('p',{class:'preview'},r.text),h('button',{class:'send',onclick:async e=>{const b=e.currentTarget;b.disabled=true;try{await act('/api/remote/confirm',{...payload,confirmation:r.confirmation},err)}finally{b.disabled=false}}},'Confirm exact remote change'),h('button',{onclick:()=>preview.replaceChildren()},'Back'))}catch(e){err.textContent=e.message}};
 return h('details',{},h('summary',{},'Remote schedule controls'),D.remoteControl?h('div',{},h('p',{class:'why'},'Cancel returns the scheduled post to an unsent remote draft, never deletes a published post.'),h('div',{class:'row'},date,time,h('button',{onclick:()=>action('move')},'Review new time'),h('button',{onclick:()=>action('cancel')},'Review cancellation')),err,preview):h('p',{class:'why'},'Direct credentials and explicit remote-control enablement required.'));
}
function doneCard(p,g){return h('div',{class:'card'},h('div',{class:'head'},ptitle(p),g==='out'?h('span',{class:'chip scheduled'},'scheduled time passed'):chip(p.status)),
  h('details',{open:g==='scheduled'},h('summary',{class:'muted'},p.files.length?'Text and media':'Show the text'),h('div',{class:'preview'},p.text),mediaOf(p)),remoteControls(p),
  p.status==='skipped'?h('div',{class:'row'},h('button',{onclick:()=>act('/api/undo',{key:p.key})},'Bring back')):'')}
function card(p,busy){
  if(p.status==='sending')return h('div',{class:'card'},h('div',{class:'head'},ptitle(p),chip('sending')),
    h('p',{},p.scheduleJob?'Scheduling queue: '+p.scheduleJob.state:'Scheduling in Uplika and checking the result.'),p.scheduleJob?.error?h('p',{class:'err'},p.scheduleJob.error):'',p.scheduleJob&&['queued','unarmed','blocked'].includes(p.scheduleJob.state)?h('button',{onclick:()=>{if(window.confirm('Cancel this unsent approval?'))act('/api/schedule/cancel',{id:p.scheduleJob.id})}},'Cancel unsent approval'):'');
  if(!p.actionable)return h('div',{class:'card'},h('div',{class:'head'},ptitle(p),chip(p.status)),h('p',{class:'err'},'Publishing result needs reconciliation. Check Uplika before making a new draft. '+p.status),h('div',{class:'preview'},p.text));
  const ta=h('textarea',{'aria-label':'Post text for post '+p.key});ta.value=p.text;
  const [hh,mm]=p.time.split(':');const date=h('input',{type:'date',value:p.date,'aria-label':'Date'}),time=h('input',{type:'time',value:hh+':'+mm,'aria-label':'Time (IST)'});
  const count=h('span',{class:'chip'},p.text.length+' / 3000');const fit=()=>{ta.style.height='auto';ta.style.height=(ta.scrollHeight+2)+'px'};ta.addEventListener('input',()=>{count.textContent=ta.value.length+' / 3000';fit()});requestAnimationFrame(fit);
  const err=h('div',{class:'err',role:'alert'});const box=h('div');
  const vals=()=>({key:p.key,text:ta.value,date:date.value,time:time.value});
  const ready=p.checks.every(c=>c.ok);
  const media=mediaOf(p);
  const attachments=mediaControls(p,err,vals);
  const gen=generator(ta,()=>p.project+'\\n'+ta.value,err,p.key);
  const forecast=D.forecasts?.[p.kind];
  const alternatives=h('div'),suggest=h('button',{onclick:async()=>{try{const r=await api('/api/schedule/suggestions?k='+encodeURIComponent(p.key));alternatives.replaceChildren(...r.slots.map(s=>h('button',{onclick:()=>{date.value=s.date;time.value=s.time;err.textContent='Suggested slot selected. Save or approve after review.'}},s.date+' '+s.time+' IST')));if(!r.slots.length)alternatives.textContent='No suitable slot under the current rules.'}catch(e){err.textContent=e.message}}},'Suggest new time');
  const confirm=async()=>{const v=vals();let approval;try{approval=await api('/api/prepare-send',v)}catch(e){err.textContent=e.message;return;}box.replaceChildren(h('div',{class:'confirm'},
    h('p',{},h('b',{},'Final check. '),'This goes public on LinkedIn on '+fmt(at(date.value,time.value))+(p.files.length?' with '+p.files.length+' file'+(p.files.length>1?'s':''):' as text only')+'. You can still cancel it in Uplika before then.'),
    ...((approval.warnings||[]).map(w=>h('p',{class:'why'},w.message))),h('div',{class:'row',style:'margin:0'},h('button',{class:'send',onclick:async e=>{const b=e.currentTarget;b.disabled=true;try{if(JSON.stringify(v)!==JSON.stringify(vals()))throw new Error('Draft changed. Open confirmation again.');await act('/api/send',{...v,confirmation:approval.confirmation},err)}catch(ex){err.textContent=ex.message}finally{b.disabled=false}}},'Yes, schedule it'),h('button',{onclick:()=>box.replaceChildren()},'Back'))));};
  return h('div',{class:'card locked'},
    h('div',{class:'head'},ptitle(p),h('span',{class:'chips-r'},h('span',{class:'chip lock'},'Locked'),p.status==='drafted'?'':chip(p.status))),
    p.why?h('div',{class:'why'},p.why):'',
    p.status.startsWith('failed')?h('div',{class:'err'},p.status):'',
    ta,h('div',{class:'row',style:'margin-top:6px'},count),suggest,alternatives,gen,revisionControls(p,ta,err),h('button',{onclick:async()=>{try{await api('/api/memory/save',{key:p.key});err.textContent='Saved current stored draft as a writing example.'}catch(e){err.textContent=e.message}}},'Remember saved draft'),media,attachments,forecast?.estimate!=null?h('p',{class:'why'},'Estimated impressions: ~'+forecast.estimate+' (historical baseline; '+forecast.sample+' matching posts, not a guarantee)'):'',
    h('div',{class:'row'},h('label',{},'Goes out (IST) '),date,time),
    h('ul',{class:'checks'},...p.checks.map(c=>h('li',{class:c.ok?'ok':'bad'},(c.ok?'✓ ':'✗ ')+c.msg))),
    ready?'':h('p',{class:'why'},'Fix the ✗ items (Edit in Claude can prepare media), then press Save to re-check.'),
    h('div',{class:'row'},
      h('button',{class:'send',disabled:busy||!ready,onclick:confirm},'Send…'),
      D.storageMode==='sqlite'?'':h('button',{disabled:busy,onclick:()=>claude(p.key,vals(),err)},'Edit in Claude'),
      h('button',{disabled:busy,onclick:()=>act('/api/skip',vals(),err)},"Don't send"),
      h('button',{disabled:busy,onclick:()=>act('/api/save',vals(),err)},'Save')),
    box,err)}
// After a Claude edit: the next slot still waiting for a decision.
function jump(key){
  const waiting=allSlots().filter(s=>!s.open&&group(s)==='waiting').sort((x,y)=>x.at-y.at),i=waiting.findIndex(s=>s.n===parseInt(key,10)),next=key==='new'?waiting[0]:waiting[i+1];
  const el=next&&document.getElementById('slot-'+next.n);
  if(!el){app.querySelector('.os-page-head').after(h('p',{class:'banner',role:'status'},key==='new'?'Saved. Nothing is waiting for a decision.':'Post '+key+' is saved. That was the last post waiting for a decision.'));window.scrollTo(0,0);return}
  el.hidden=false;el.scrollIntoView({block:'start'});el.querySelector('h2').focus();el.classList.add('flash')}
function providerSelect(){return h('select',{'aria-label':'Writing provider'},...['auto','agy','ollama','claude'].map((v,i)=>h('option',{value:v},['Auto: AGY → Ollama','AGY','Local Ollama','Claude'][i])))}
async function waitJob(job,err){
  while(['queued','running'].includes(job.state)){
    err.textContent='AI job '+job.state+' · saved in job history';await new Promise(r=>setTimeout(r,1000));job=await api('/api/job?id='+encodeURIComponent(job.id));
  }
  if(job.state!=='succeeded')throw new Error(job.error||'Job '+job.state);
  return job.result;
}
function generator(ta,context,err,key){
  const select=providerSelect(),learn=h('input',{type:'checkbox','aria-label':'Use learned writing style'}),button=h('button',{onclick:async()=>{button.disabled=true;button.textContent='Generating…';err.textContent='';try{const job=await api('/api/jobs/write',{provider:select.value,context:context(),learnStyle:learn.checked});const r=await waitJob(job,err);ta.value=r.text;ta.dispatchEvent(new Event('input'));err.textContent='Draft generated with '+r.provider+'. Review factual accuracy and save.'}catch(e){err.textContent=e.message}finally{button.disabled=false;button.textContent='Generate draft'}}},'Generate draft');
  const quality=h('button',{onclick:async()=>{try{const r=await api('/api/quality',{text:ta.value,key});err.textContent=r.warnings.length?r.warnings.map(w=>w.message).join(' · '):'No rule-based warnings. Review facts manually.'}catch(e){err.textContent=e.message}}},'Check quality');
  return h('div',{class:'row'},select,button,quality,h('label',{class:'row'},learn,'Use learned style'));
}
function revisionControls(p,ta,err){
 const box=h('div');
 return h('div',{},h('button',{onclick:async()=>{try{const r=await api('/api/versions?k='+encodeURIComponent(p.key));box.replaceChildren(...r.versions.map(v=>h('details',{},h('summary',{},v.created+' · '+v.kind),h('p',{class:'preview'},v.body),h('button',{onclick:()=>{ta.value=v.body;ta.dispatchEvent(new Event('input'));err.textContent='Revision loaded into editor; save to keep it.'}},'Use this text'))));if(!r.versions.length)box.textContent='No saved revisions yet.'}catch(e){err.textContent=e.message}}},'Version history'),box);
}
function studioView(){
 const body=h('div'),err=h('p',{class:'err',role:'status'});
 async function refresh(){
  try{
   const m=await api('/api/studio');
   body.replaceChildren(h('div',{class:'card'},h('h2',{},'Provider health'),h('p',{},'Available RAM: '+m.freeRamMB+' MB · schema '+m.schema),h('p',{},'Publisher: '+(m.publisher?.mode==='rest'?'Direct REST · '+(m.publisher.configured?'configured; live validation required':'not configured'):'Existing approved Uplika adapter')),...['agy','ollama','claude'].map(name=>{const p=m.providers.find(x=>x.provider===name);return h('p',{},name+' · '+(p?p.state+' · '+p.detail:'Not tested yet')+(p&&p.cooldown_until>Date.now()?' · cooldown active':''))})),
    h('div',{class:'card'},h('h2',{},'AI jobs'),...m.jobs.map(j=>h('details',{},h('summary',{},j.kind+' · '+j.state+' · '+j.created),j.error?h('p',{class:'err'},j.error):'',j.result?h('p',{class:'preview'},j.result.text||'Completed'):'',j.state==='queued'?h('button',{onclick:async()=>{try{await api('/api/jobs/cancel',{id:j.id});await refresh()}catch(e){err.textContent=e.message}}},'Cancel queued job'):''))),
    h('div',{class:'card'},h('h2',{},'Project intelligence'),h('p',{},'Read-only scan of curated project Git metadata. No automatic publishing.'),...m.projectObservations.map(p=>h('p',{},p.project+' · '+p.date+' · '+p.commit+(p.changed?' · newer commit':''))),h('button',{onclick:async()=>{try{await api('/api/studio/scan',{});await refresh()}catch(e){err.textContent=e.message}}},'Scan projects')),
    h('div',{class:'card'},h('h2',{},'Database snapshots'),h('p',{},m.versions+' saved draft revisions. Snapshots cover SQLite, not uploaded files.'),...m.backups.map(b=>h('p',{},b.name+' · '+b.integrity+' · '+b.bytes+' bytes')),h('button',{onclick:async e=>{const b=e.currentTarget;b.disabled=true;try{const r=await api('/api/studio/backup',{});err.textContent='Verified snapshot '+r.name;await refresh()}catch(e){err.textContent=e.message}finally{b.disabled=false}}},'Create verified backup')));
  }catch(e){err.textContent=e.message}
 }
 void refresh();return h('div',{},h('div',{class:'row'},h('button',{onclick:refresh},'Refresh studio')),err,body);
}
function mediaControls(p,err,vals){
  const input=h('input',{type:'file',accept:'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm',multiple:true,'aria-label':'Attach media'});
  const upload=h('button',{onclick:async()=>{upload.disabled=true;try{const saved=await api('/api/save',vals());for(const f of input.files){const r=await fetch('/api/upload?k='+encodeURIComponent(p.key),{method:'POST',headers:{'x-token':T,'x-filename':encodeURIComponent(f.name),'content-type':'application/octet-stream'},body:f});const d=await r.json();if(!r.ok)throw new Error(d.error)}await load()}catch(e){err.textContent=e.message}finally{upload.disabled=false}}},'Upload selected files');
  return h('div',{},h('div',{class:'row'},input,upload),...p.files.map((f,i)=>h('div',{class:'row'},h('span',{},f.name),f.type==='image'?h('button',{onclick:async e=>{const b=e.currentTarget;b.disabled=true;try{const j=await api('/api/jobs/vision',{key:p.key,index:i});const r=await waitJob(j,err);err.textContent='Local image description (verify): '+r.text}catch(ex){err.textContent=ex.message}finally{b.disabled=false}}},'Describe image'):'',h('button',{onclick:async()=>{try{await api('/api/save',vals());await act('/api/remove-media',{key:p.key,index:i},err)}catch(e){err.textContent=e.message}}},'Remove'))));
}
let calendarOffset=0,calendarMode='fortnight',calendarFilter='all';
function calendarView(){
 const slots=allSlots(),today=new Date(Date.now()+5.5*36e5).toISOString().slice(0,10),base=new Date(Date.parse(today)+calendarOffset*864e5);
 const month=calendarMode==='month',start=month?new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth(),1)):base;
 const pad=month?(start.getUTCDay()+6)%7:0,count=month?Math.ceil((pad+new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,0)).getUTCDate())/7)*7:calendarMode==='week'?7:14;
 const err=h('p',{class:'err',role:'status'}),settings=D.schedule?.settings||{},jobBox=h('div');
 const step=dir=>{if(month){const d=new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth()+dir,1));calendarOffset=Math.round((d-Date.parse(today))/864e5)}else calendarOffset+=dir*(calendarMode==='week'?7:14);render()};
 const nav=h('div',{class:'row'},h('button',{onclick:()=>step(-1)},'Previous'),h('button',{onclick:()=>{calendarOffset=0;render()}},'Today'),h('button',{onclick:()=>step(1)},'Next'),...['week','fortnight','month'].map(mode=>h('button',{'aria-pressed':calendarMode===mode?'true':'false',onclick:()=>{calendarMode=mode;render()}},mode==='fortnight'?'14 days':mode)),...['all','waiting','missed','recovery','scheduled','out','skipped','open'].map(v=>h('button',{'aria-pressed':calendarFilter===v?'true':'false',onclick:()=>{calendarFilter=v;render()}},v)));
 const cells=Array.from({length:count},(_,i)=>{
  const date=new Date(+start+(i-pad)*864e5).toISOString().slice(0,10),ss=slots.filter(s=>(s.open?s.date:s.lead.date)===date&&(calendarFilter==='all'||group(s)===calendarFilter));
  const cell=h('div',{class:'card calday','data-date':date,ondragover:e=>{e.preventDefault()},ondrop:async e=>{e.preventDefault();const key=e.dataTransfer.getData('text/plain');if(key.startsWith('bank:')){const item=D.gallery.find(x=>x.id===key.slice(5));if(item){const time=window.prompt('Choose the publishing time (HH:MM IST)','11:00');if(time)try{await load(await api('/api/gallery/assign',{id:item.id,revision:item.revision,date,time}))}catch(ex){err.textContent=ex.message}}return}const p=D.posts.find(x=>x.key===key);if(!p?.actionable)return;try{const result=await api('/api/save',{key,date,time:p.time});load(result)}catch(ex){err.textContent=ex.message}}},h('b',{},date),...(settings.blackouts||[]).includes(date)?[h('p',{class:'err'},'Blackout')]:[],...ss.map(s=>{
    const text=s.open?s.time+' · Open':s.lead.time+' · '+s.lead.project+' · '+group(s);
    return h('button',{draggable:!s.open&&s.lead.actionable?'true':'false',ondragstart:e=>{if(!s.open)e.dataTransfer.setData('text/plain',s.lead.key)},onclick:()=>{if(s.open){composeSeed={Date:s.date,Time:s.time};ui.tab='compose';render();return}ui.tab='next';ui.status='all';ui.q='';render();document.getElementById('slot-'+s.n)?.scrollIntoView()}},text);
  }),ss.length?'':h('p',{class:'muted'},'No posts'));
  return cell;
 });
 const gap=h('input',{type:'number',min:'0',max:'168',value:settings.minGapHours??12,'aria-label':'Minimum gap hours'}),weekly=h('input',{type:'number',min:'1',max:'14',value:settings.weeklyTarget??3,'aria-label':'Weekly target'}),vacation=h('input',{type:'checkbox','aria-label':'Vacation mode'});vacation.checked=!!settings.vacation;
 const blackout=h('textarea',{'aria-label':'Blackout dates',placeholder:'YYYY-MM-DD, one date per line'});blackout.value=(settings.blackouts||[]).join('\\n');
 const rules=h('details',{class:'card'},h('summary',{},'Scheduling rules'),h('div',{class:'row'},h('label',{},'Minimum gap (hours)',gap),h('label',{},'Weekly target',weekly),h('label',{},vacation,' Pause new schedules')),h('label',{},'Blackout dates',blackout),h('button',{onclick:async()=>{try{await api('/api/schedule/settings',{minGapHours:Number(gap.value),weeklyTarget:Number(weekly.value),vacation:vacation.checked,blackouts:blackout.value.split(/[,\\n]+/).map(x=>x.trim()).filter(Boolean)});await load()}catch(e){err.textContent=e.message}}},'Save scheduling rules'));
 const jobs=D.schedule?.jobs||[],remote=D.posts.filter(p=>p.status.startsWith('scheduled '));
 const auditBox=h('div',{class:'card'},h('h2',{},'Schedule conflict audit'),h('button',{onclick:async()=>{try{const r=await api('/api/intelligence');renderAudit(r.schedule,auditBox)}catch(e){err.textContent=e.message}}},'Check calendar conflicts'));
 const remoteBox=h('div',{class:'card'},h('h2',{},'Remote publication checks'),h('p',{class:'muted'},'A scheduled time passing is not proof of publication. Live verification requires direct Uplika authorization.'),...remote.map(p=>{const v=D.schedule?.observations?.find(x=>x.key===p.key);return h('div',{class:'row'},h('span',{},p.project+' · '+(v?.state||'not verified')+(v?.checked?' · '+v.checked:'')),h('button',{onclick:async()=>{try{const r=await api('/api/schedule/verify',{key:p.key});err.textContent=r.observation.detail;await load()}catch(e){err.textContent=e.message}}},'Verify remote status'))}));
 return h('div',{},h('h2',{},calendarMode==='fortnight'?'Next 14 days':calendarMode==='week'?'Week calendar':start.toISOString().slice(0,7)+' · Month calendar'),h('p',{class:'muted'},'India Standard Time (IST) · Drag editable drafts to move their date. Remote schedules must be changed in Uplika.'),nav,err,calendarBankTray(),h('div',{class:'calendar'},...cells),rules,auditBox,h('div',{class:'card'},h('h2',{},'Scheduling queue'),h('p',{},'Worker heartbeat: '+(D.schedule?.heartbeat?.at||'Not yet started')),h('button',{onclick:async()=>{try{await api('/api/schedule/wake',{});await load()}catch(e){err.textContent=e.message}}},'Check queue now'),...jobs.map(j=>h('div',{class:'row'},h('span',{},j.slot+' IST · '+j.project+' · '+j.state),j.error?h('span',{class:'err'},j.error):'', ['queued','unarmed','blocked'].includes(j.state)?h('button',{onclick:()=>{if(window.confirm('Cancel this unsent approval?'))act('/api/schedule/cancel',{id:j.id},err)}},'Cancel unsent approval'):'')),jobs.length?'':h('p',{class:'muted'},'No approved jobs in the new queue yet.')),remoteBox);
}
let composeSeed=null;
function composeView(){
  const project=h('input',{placeholder:'Project or topic'}),kind=h('input',{value:'project showcase','aria-label':'Post type'}),date=h('input',{type:'date','aria-label':'Date'}),time=h('input',{type:'time','aria-label':'Time IST'}),context=h('textarea',{placeholder:'Facts, what you built, and optional media description'}),ta=h('textarea',{placeholder:'Review your draft here'}),err=h('p',{class:'why',role:'status'});
  if(composeSeed){project.value=composeSeed.Project||'';context.value=composeSeed['What it is']||'';date.value=composeSeed.Date||'';time.value=composeSeed.Time||'';composeSeed=null;}
  const media=h('input',{type:'file',multiple:true,accept:'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm','aria-label':'Stage media for draft'});
  const save=h('button',{class:'send',onclick:async()=>{
    save.disabled=true;err.textContent='';
    try{
      const selected=Array.from(media.files);const videos=selected.filter(f=>f.type.startsWith('video/'));
      if(selected.length>20||(videos.length&&selected.length>1)||selected.some(f=>f.size>100*1024*1024))throw Error('Use one video or up to 20 images; each file must be at most 100 MB.');
      const d=await api('/api/new',{project:project.value,kind:kind.value,date:date.value,time:time.value,text:ta.value}),key=d.posts.at(-1).key;
      let failed='';
      for(const f of selected){try{const r=await fetch('/api/upload?k='+encodeURIComponent(key),{method:'POST',headers:{'x-token':T,'x-filename':encodeURIComponent(f.name),'content-type':'application/octet-stream'},body:f});if(!r.ok)throw Error((await r.json()).error);}catch(e){failed=e.message;break;}}
      ui.tab='next';ui.status='waiting';ui.q='';await load();
      if(failed)app.querySelector('.os-page-head').after(h('p',{class:'err'},'Draft saved; some attachments were not uploaded: '+failed+'. Attach the remaining files from the draft.'));
    }catch(e){err.textContent=e.message;}finally{save.disabled=false;}
  }},'Save draft - attach media on Next posts');
  return h('div',{class:'card'},h('h2',{},'Create a post'),h('div',{class:'row'},project,kind,date,time),context,h('div',{class:'row'},h('label',{},'Attach media now (optional)'),media),h('p',{class:'why'},'Describe the uploaded media in the context box. The writing models use your text, not visual recognition.'),generator(ta,()=>project.value+'\\n'+context.value,err),ta,save,err);
}
function sourceView(){
 const content=h('div'),status=h('p',{class:'why',role:'status'}),input=h('input',{type:'file',accept:'.pdf,.txt,.md,.mp4,.mov,.webm,.png,.jpg,.jpeg,.webp','aria-label':'Upload source for local inspection'});
 const refresh=async()=>{try{const r=await api('/api/source/list');content.replaceChildren(...r.files.map(f=>h('div',{class:'card'},h('b',{},f.name),h('p',{class:'why'},Math.round(f.bytes/1024)+' KB · '+f.ext),f.result?h('details',{},h('summary',{},'Reviewed source excerpt'),h('p',{class:'why'},f.result.scope),h('p',{class:'preview'},f.result.text),!f.result.restricted?h('button',{onclick:()=>{composeSeed={'What it is':f.result.text.slice(0,4500)};ui.tab='compose';render()}},'Use excerpt in Compose'):''):h('button',{disabled:r.busy,onclick:async e=>{const b=e.currentTarget;b.disabled=true;status.textContent='Local inspection running…';try{await api('/api/source/inspect',{id:f.id});status.textContent='Extracted. Review the result before using it.';await refresh()}catch(ex){status.textContent=ex.message}finally{b.disabled=false}}},'Inspect locally'),f.error?h('p',{class:'err'},f.error):'')));if(!r.files.length)content.textContent='No sources uploaded.'}catch(e){status.textContent=e.message}};
 const upload=h('button',{onclick:async()=>{const f=input.files[0];if(!f)return;upload.disabled=true;try{const r=await fetch('/api/source/upload',{method:'POST',headers:{'x-token':T,'x-filename':encodeURIComponent(f.name),'content-type':'application/octet-stream'},body:f});const j=await r.json();if(!r.ok)throw Error(j.error);input.value='';status.textContent='Source saved locally. Select Inspect locally.';await refresh()}catch(e){status.textContent=e.message}finally{upload.disabled=false}}},'Upload source');
 void refresh();return h('div',{},h('h2',{},'Source library'),h('p',{class:'why'},'Local PDF and text extraction, image descriptions and three-frame video sampling. Files are not attached to published posts. Review excerpts before sending them to any AI provider.'),h('div',{class:'card'},h('div',{class:'row'},input,upload),status),content);
}
function memoryView(){
 const content=h('div'),result=h('div'),err=h('p',{class:'why',role:'status'}),query=h('input',{placeholder:'Search remembered writing examples','aria-label':'Search memory'});
 const refresh=async()=>{const r=await api('/api/memory/list');content.replaceChildren(...r.examples.map(x=>h('div',{class:'card'},h('b',{},x.project),h('p',{class:'preview'},x.body),h('button',{onclick:async()=>{if(window.confirm('Remove this writing example?')){await api('/api/memory/remove',{id:x.id});await refresh()}}},'Remove example'))));if(!r.examples.length)content.textContent='Save an example from a draft card first.'};
 void refresh().catch(e=>err.textContent=e.message);
 return h('div',{},h('h2',{},'Writing memory'),h('p',{class:'why'},'Only examples you explicitly remember are indexed. Semantic embeddings run on your local Ollama model; keyword matching is the fallback.'),h('div',{class:'card'},h('div',{class:'row'},query,h('button',{onclick:async e=>{const b=e.currentTarget;b.disabled=true;try{const r=await api('/api/memory/search',{query:query.value});result.replaceChildren(h('p',{class:'why'},r.method),...r.matches.map(x=>h('div',{class:'card'},h('b',{},x.project),h('p',{class:'preview'},x.body))))}catch(ex){err.textContent=ex.message}finally{b.disabled=false}}},'Search')),err,result),content);
}
function operationsView(){
 const data=D.operations||{},settings=data.settings||{},err=h('p',{class:'why',role:'status'}),connection=h('p',{class:'why'},'Connection not checked.');
 const autoMove=h('input',{type:'checkbox','aria-label':'Automatically move missed drafts'}),autoScan=h('input',{type:'checkbox','aria-label':'Daily project metadata scan'});autoMove.checked=!!settings.autoMove;autoScan.checked=!!settings.autoScan;
 const pref=h('textarea',{'aria-label':'Writing preferences',placeholder:'Tone, paragraph length, preferred formatting. No project facts or secrets.'});pref.value=data.preference?.body||'';
 const call=async(route,body)=>{try{const r=await api(route,body);err.textContent=route.endsWith('backup')?'Verified snapshot '+r.name+' · '+r.files+' files · '+r.missing+' missing references':route.endsWith('run')?'Maintenance moved '+r.result.moves.length+' unapproved drafts.':'Saved.';await load()}catch(e){err.textContent=e.message}};
 const pending=(data.alerts||[]).filter(a=>!a.resolved&&!a.seen);
 return h('div',{},h('h2',{},'Operations center'),err,h('div',{class:'card'},h('h3',{},'Direct Uplika connection'),h('p',{class:'why'},'Credentials are read from the local environment, never from this dashboard. Remote mutations are disabled until explicitly enabled.'),connection,h('button',{onclick:async()=>{try{const r=await api('/api/remote/connection');connection.textContent=r.state+(r.detail?' · '+r.detail:'')}catch(e){connection.textContent=e.message}}},'Check connection'),...D.remoteChanges.map(x=>h('p',{class:'why'},x.created+' · '+x.post_key+' · '+x.state))),h('div',{class:'card'},h('h3',{},'Maintenance rules'),h('p',{class:'why'},'Never-approved drafts may move to a future slot. Remote schedules and uncertain jobs never move automatically.'),h('div',{class:'row'},h('label',{},autoMove,' Automatically move missed drafts'),h('label',{},autoScan,' Daily curated project scan')),h('button',{onclick:()=>call('/api/operations/settings',{autoMove:autoMove.checked,autoScan:autoScan.checked})},'Save maintenance rules'),h('button',{onclick:()=>{if(window.confirm('Run maintenance? Missed unapproved drafts may move. No posts are published.'))call('/api/operations/run',{})}},'Run maintenance now')),
 h('div',{class:'card'},h('h3',{},'Attention required ('+pending.length+')'),...pending.map(a=>h('div',{class:'row'},h('span',{},a.detail),h('button',{onclick:()=>call('/api/operations/ack',{id:a.id})},'Acknowledge'))),pending.length?'':h('p',{class:'why'},'No unread alerts.')),
 h('div',{class:'card'},h('h3',{},'Writing memory'),h('p',{class:'why'},'Your explicit style preferences are reused for drafting. Facts must still come from the supplied project context.'),pref,h('button',{onclick:()=>call('/api/operations/preference',{text:pref.value})},'Save preferences')),
 h('div',{class:'card'},h('h3',{},'Complete project snapshots'),h('p',{class:'why'},'Includes SQLite, source scripts, project brain, outbox, exports and referenced media. Missing references are listed in the manifest. Credentials and provider-work are excluded.'),h('button',{onclick:()=>call('/api/operations/backup',{})},'Create full backup'),...(data.snapshots||[]).map(b=>h('div',{class:'row'},h('span',{},b.name+' · '+b.files+' files · '+Math.round(b.bytes/1048576)+' MB · '+b.missing+' missing'),h('button',{onclick:async()=>{try{const r=await api('/api/operations/verify-backup',{name:b.name});err.textContent='Snapshot verified: '+r.files+' files. '+(r.restoreReady?'All referenced media present.':'Missing references listed in manifest.')}catch(e){err.textContent=e.message}}},'Verify snapshot')))),
 h('div',{class:'card'},h('h3',{},'Maintenance history'),...(data.runs||[]).map(r=>h('p',{},r.at+' · '+r.kind+' · '+r.detail))));
}
function analyticsView(){
 const body=h('div',{},'Loading historical data…');
 api('/api/analytics-summary').then(a=>{const max=Math.max(1,...a.categories.map(x=>x.mean||0));body.replaceChildren(h('div',{class:'card'},h('h2',{},'Historical impressions'),h('p',{class:'why'},a.note),h('p',{},a.overall.n+' measured posts · median '+(a.overall.median??'unavailable')+' · mean '+(a.overall.mean??'unavailable')),...a.categories.map(x=>h('div',{style:'margin:16px 0'},h('b',{},x.kind),h('p',{class:'why'},x.n+' posts · mean '+x.mean+' · observed range '+x.min+'–'+x.max),h('div',{style:'background:var(--raise);border-radius:6px;height:8px;overflow:hidden'},h('div',{style:'background:var(--amber);height:8px;width:'+Math.round(100*x.mean/max)+'%'}))))),h('p',{class:'why'},a.backtest?.note||''),a.backtest?.available?h('div',{class:'card'},h('b',{},'Exploratory historical prediction errors'),h('p',{},'Category model MAE: '+a.backtest.categoryMAE+' · Global baseline MAE: '+a.backtest.baselineMAE+' impressions ('+a.backtest.n+' posts)')):'',h('p',{class:'why'},'Use comparable fresh analytics exports before drawing conclusions.'));}).catch(e=>body.textContent=e.message);return body;
}
function monitorView(){
  const m=D.monitor||{},a=m.analytics;
  return h('div',{},a?h('div',{class:'card'},h('h2',{},'Latest analytics export'),h('p',{},a.start+' to '+a.end+' · '+a.ageDays+' days old'),a.ageDays>7?h('p',{class:'err'},'Analytics are stale — export recent data from LinkedIn.'):null,h('div',{class:'row'},...['impressions','membersReached','engagements','followers','newFollowers'].map(k=>h('div',{class:'card',style:'margin:0;min-width:100px'},h('b',{},a[k]??'—'),h('div',{class:'why'},k))))):null,h('div',{class:'card'},h('h2',{},'System activity'),h('p',{},'SQLite storage · local dashboard · approval required · DB: '+(m.dbIntegrity||'unknown')),...((m.posts||[]).map(x=>h('p',{},x.status+': '+x.count)))),h('div',{class:'card'},h('h2',{},'Publishing attempts'),...((m.attempts||[]).map(x=>h('p',{},x.slot+' · '+x.state)))),h('div',{class:'card'},h('h2',{},'Recent events'),...((m.events||[]).map(x=>h('p',{},x.ts+' · '+x.kind+' · '+x.detail))),h('button',{onclick:()=>load()},'Refresh'),h('button',{onclick:async()=>{try{const r=await api('/api/report');const pre=h('pre',{style:'white-space:pre-wrap'},r.report||'No report yet');app.append(pre)}catch(e){app.append(h('p',{class:'err'},e.message))}}},'View latest report')));
}
// ---- Ideas ----
function igroup(st){st=st.toLowerCase();return st.startsWith('ready')?'ready':st.startsWith('needs')?'needs':st.startsWith('not yet')?'notyet':st.startsWith('posted')||st.startsWith('scheduled')?'used':st.startsWith('blocked')||st.startsWith('not his')?'blocked':'other'}
function ideasTab(){
  const rows=D.brain.projects;
  if(!rows.length)return h('p',{},'brain/projects.md has no projects yet.');
  return h('div',{},h('p',{class:'why'},'Everything you could post about, ranked by the agent (brain/projects.md). Write a suggestion opens the composer with project facts; choose an AI provider and a slot.'),
    ...rows.map((r,i)=>{const g=igroup(r.Status||''),err=h('div',{class:'err',role:'alert'}),last=Date.parse(r['Last commit']);
      return h('div',{class:'card idea','data-g':g,'data-k':'','data-t':Object.values(r).join(' ').toLowerCase()},
        h('div',{class:'head'},h('div',{class:'ptitle'},r.Rank&&r.Rank!=='-'?h('span',{class:'rankb','aria-label':'Rank '+r.Rank},r.Rank):'',h('span',{class:'title'},r.Project)),h('span',{class:'chip '+(g==='ready'?'scheduled':g==='blocked'?'failed':'')},r.Status||'?')),
        r['What it is']?h('p',{style:'margin:6px 0'},r['What it is']):'',
        h('dl',{class:'facts'},
          h('dt',{},'Media'),h('dd',{},r.Media||'none yet'),
          h('dt',{},'Last commit'),h('dd',{},r['Last commit']?r['Last commit']+(isNaN(last)?'':' ('+rel(last)+')'):'unknown'),
          r.Notes?h('dt',{},'Your notes'):'',r.Notes?h('dd',{},r.Notes):''),
        h('div',{class:'row'},h('button',{class:g==='ready'?'send':'',disabled:g==='blocked'||!!D.editing,onclick:()=>{composeSeed=r;ui.tab='compose';render();window.scrollTo(0,0)}},'Write a suggestion'),
          g==='blocked'?h('span',{class:'why',style:'margin:0'},'Blocked: see your notes'):''),
        err)}))}
// ---- Posted ----
function postedTab(){
  const ist=s=>Date.parse((s||'').replace(' ','T')+':00+05:30');
  let rows=D.brain.history.map(r=>({g:'posted',at:ist(r['Posted (IST)']),kind:r.Kind,project:r['Project / topic'],hook:r['Hook (first line)'],impr:+r['Impr.']||0}))
    .concat(D.brain.scheduledLog.map(r=>({g:'scheduled',at:ist(r['Scheduled (IST)']),kind:r.Kind,project:r.Project,hook:'Uplika '+(r['Uplika post id']||''),impr:null})));
  rows.sort(ui.sort==='impr'?(x,y)=>(y.impr??-1)-(x.impr??-1):(x,y)=>y.at-x.at);
  const max=Math.max(1,...rows.map(r=>r.impr||0)),known=rows.filter(r=>r.impr!=null),avg=known.length?Math.round(known.reduce((t,r)=>t+r.impr,0)/known.length):0;
  return h('div',{},h('p',{class:'why'},rows.length+' posts from your LinkedIn exports (brain/posts.md). Average '+avg+' impressions. Posts under a week old are still growing.'),
    ...rows.map(r=>h('div',{class:'card prow','data-g':r.g,'data-k':r.kind||'','data-t':(r.project+' '+r.hook).toLowerCase()},
      h('div',{class:'pwhen'},h('b',{},isNaN(r.at)?'?':fmt(r.at)),isNaN(r.at)?'':h('div',{},when(r.at))),
      h('div',{class:'pwhat'},h('div',{class:'title'},r.project),h('div',{class:'why',style:'margin:4px 0 0'},h('span',{class:'tag'},r.kind||'post'),' ',r.hook||'')),
      h('div',{class:'pimpr'},r.impr==null?chip('scheduled'):h('div',{},h('b',{},r.impr),' impressions',h('div',{class:'bar'},h('span',{style:'width:'+Math.round(100*r.impr/max)+'%'})))))))}
async function act(path,body,err){try{const d=await api(path,body);if(d.posts)load(d);return true}catch(e){if(err)err.textContent=e.message;else app.querySelector('.os-page-head').after(h('p',{class:'err',role:'alert'},e.message));return false}}
async function claude(key,body,err){jumpAfter=key;if(!await act('/api/claude',body,err))jumpAfter=null}
__GALLERY_UI__
load();
</script></body></html>`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = http.createServer((req, res) => handle(req, res).catch(e => {
    if (!res.headersSent) res.writeHead(typeof e.code === 'number' ? e.code : 500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  }));
  const open = () => spawn('cmd.exe', ['/c', 'start', '', `http://127.0.0.1:${PORT}/`], { stdio: 'ignore', detached: true }).unref();
  server.on('error', e => { if (e.code === 'EADDRINUSE') { if(CONTAINER_PREVIEW){console.error('Port 4517 is occupied; stop the other workspace first.');process.exit(1);}open(); process.exit(0); } throw e; }); // already running: just show it
  server.listen(PORT, CONTAINER_PREVIEW&&!NATIVE_PREVIEW?'0.0.0.0':'127.0.0.1', () => { if(!CONTAINER_PREVIEW){void studio().pump().catch(e=>console.error('Studio worker:',e.message)); if(scheduler().overview().jobs.some(j=>j.state==='queued'||j.state==='running'))startScheduleWorker();} console.log(`Approval page: http://127.0.0.1:${PORT}/`); if ((!CONTAINER_PREVIEW||NATIVE_PREVIEW)&&!process.argv.includes('--no-open')) open(); });
  if(!CONTAINER_PREVIEW)setInterval(()=>{void studio().pump().catch(e=>console.error('Studio worker:',e.message));},5000).unref();
  if(!CONTAINER_PREVIEW)setInterval(() => { if (sending == null && !editing && !planning && !studio().busy() && !sourceBusy && Date.now() - lastHit > 45 * 60e3) process.exit(0); }, 60e3); // close after 45 idle minutes
}
