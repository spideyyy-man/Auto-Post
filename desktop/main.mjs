// The desktop app: runs the local server and the WhatsApp service inside this one program. No Docker, no Node.
import {app,BrowserWindow,Tray,Menu,shell,dialog,screen,safeStorage} from 'electron';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {randomBytes} from 'node:crypto';

const PORT=4600,WA_PORT=4621,HOME='http://127.0.0.1:'+PORT;
const payload=path.join(import.meta.dirname,'payload'),smoke=process.env.COS_SMOKE,store=!!process.windowsStore;
let window=null,tray=null,quitting=false;

const free=port=>new Promise(done=>{const s=net.createServer().once('error',()=>done(false)).listen(port,'127.0.0.1',()=>s.close(()=>done(true)))});
const load=file=>import(new URL('./payload/'+file,import.meta.url));
const show=()=>{window?.show();window?.focus()};
const outside=url=>{if(/^https?:/.test(url))shell.openExternal(url)};

// Problems are kept in one small file in the data folder, so they can be looked at later.
function keepLog(){
 const file=path.join(app.getPath('userData'),'content-os.log'),say=console.error;
 console.error=(...parts)=>{
  say(...parts);
  try{
   if(fs.existsSync(file)&&fs.statSync(file).size>1048576)fs.renameSync(file,file+'.old');
   fs.appendFileSync(file,new Date().toISOString()+' '+parts.map(x=>x?.stack||String(x)).join(' ')+'\n');
  }catch{}
 };
 // One failed background job must not close the app and stop the posts that are planned.
 process.on('uncaughtException',e=>console.error('Unexpected error:',e));
 process.on('unhandledRejection',e=>console.error('Unexpected error:',e));
}

async function services(){
 if(!await free(PORT))throw Error('Content OS is already running another way (port '+PORT+' is in use). Close it and open this again.');
 const data=app.getPath('userData');
 Object.assign(process.env,{COS_LOCAL_DATA:path.join(data,'local-workspace.json'),COS_LOCAL_PORT:String(PORT),COS_DESKTOP:'1',
  // The Store copy's own folder changes name with every update; this short name does not.
  ...(store&&{COS_STORE:'1',COS_MCP_COMMAND:path.join(process.env.LOCALAPPDATA,'Microsoft','WindowsApps','content-os.exe')})});
 // Present when the build carries a Google sign-in client.
 try{const {google}=JSON.parse(fs.readFileSync(path.join(payload,'sign-in.json'),'utf8'));Object.assign(process.env,{COS_GOOGLE_CLIENT_ID:google.clientId,COS_GOOGLE_CLIENT_SECRET:google.clientSecret})}catch{}
 if(safeStorage.isEncryptionAvailable())globalThis.cosVault={seal:text=>safeStorage.encryptString(text).toString('base64'),open:text=>safeStorage.decryptString(Buffer.from(text,'base64'))};
 // WhatsApp is optional: if it cannot start, the rest of the app still does. It is unofficial, so the Store copy leaves it out.
 if(!store&&await free(WA_PORT))try{
  const token=randomBytes(32).toString('hex');
  Object.assign(process.env,{WA_TOKEN:token,WA_PORT:String(WA_PORT),WA_DATA_DIR:path.join(data,'whatsapp'),COS_WA_TOKEN:token,COS_WA_URL:'http://127.0.0.1:'+WA_PORT});
  await load('workers/whatsapp/server.mjs');
 }catch(e){console.error('WhatsApp did not start: '+e.message);delete process.env.COS_WA_URL}
 await load('scripts/start-local.mjs');
 for(let i=0;i<50;i++){
  if(await fetch(HOME).then(r=>r.ok,()=>false))return;
  await new Promise(r=>setTimeout(r,200));
 }
 throw Error('The app did not start.');
}

// Window size, position and the open brand are kept between starts.
const placeFile=()=>path.join(app.getPath('userData'),'window.json');
function savedPlace(){
 try{
  const p=JSON.parse(fs.readFileSync(placeFile(),'utf8')),b=p.bounds;
  // A position on a screen that is no longer there is ignored.
  const visible=b&&screen.getAllDisplays().some(({workArea:a})=>b.x<a.x+a.width-100&&b.x+b.width>a.x+100&&b.y>=a.y-20&&b.y<a.y+a.height-100);
  return {...p,bounds:visible?b:{}};
 }catch{return {bounds:{}}}
}
function savePlace(){
 const brand=new URL(window.webContents.getURL()||HOME).searchParams.get('brand');
 try{fs.writeFileSync(placeFile(),JSON.stringify({bounds:window.getNormalBounds(),max:window.isMaximized(),brand}))}catch(e){console.error('Window position not saved: '+e.message)}
}

async function open(hidden){
 const place=savedPlace();
 window=new BrowserWindow({width:1280,height:850,minWidth:380,minHeight:500,...place.bounds,show:false,autoHideMenuBar:true,title:'Content OS',icon:path.join(payload,'icon.png'),
  // Reminders run in the page, so it must stay on time while hidden.
  webPreferences:{backgroundThrottling:false}});
 if(!hidden){if(place.max)window.maximize();else window.show()}
 window.webContents.setWindowOpenHandler(({url})=>{outside(url);return {action:'deny'}});
 window.webContents.on('will-navigate',(e,url)=>{if(!url.startsWith(HOME+'/')){e.preventDefault();outside(url)}});
 window.webContents.on('render-process-gone',(e,why)=>{console.error('The window stopped: '+why.reason);if(why.reason!=='clean-exit')window.reload()});
 // Closing only hides, so planned posts and timed workflows keep running.
 window.on('close',e=>{if(!smoke)savePlace();if(!quitting&&!smoke){e.preventDefault();window.hide()}});
 const brand=/^\w+$/.test(place.brand||'')&&await fetch(HOME+'/?brand='+place.brand).then(r=>r.ok,()=>false)?'?brand='+place.brand:'';
 return window.loadURL(HOME+'/'+brand);
}

// Windows keeps a Store app's files in the package's own folder.
function dataFolder(){
 const [name,,,,id]=path.basename(path.join(process.resourcesPath,'..','..')).split('_'),own=store&&path.join(process.env.LOCALAPPDATA,'Packages',name+'_'+id,'LocalCache','Roaming',path.basename(app.getPath('userData')));
 return own&&fs.existsSync(own)?own:app.getPath('userData');
}

function trayMenu(){
 const login={args:['--hidden']};
 tray=new Tray(path.join(payload,'icon.png'));tray.setToolTip('Content OS');tray.on('click',show);
 tray.setContextMenu(Menu.buildFromTemplate([
  {label:'Open Content OS',click:show},
  store?{label:'Start when I sign in…',click:()=>shell.openExternal('ms-settings:startupapps')}:{label:'Start when I sign in',type:'checkbox',checked:app.getLoginItemSettings(login).openAtLogin,click:item=>app.setLoginItemSettings({...login,openAtLogin:item.checked})},
  {label:'Open data folder',click:()=>shell.openPath(dataFolder())},
  {type:'separator'},
  {label:'Quit (stops posting and reminders)',click:()=>app.quit()}
 ]));
}

// Used by CI: proves the installed program serves the app and its WhatsApp service, then quits.
async function check(){
 await new Promise(r=>setTimeout(r,3000));
 const text=await window.webContents.executeJavaScript('document.body.innerText');
 const whatsapp=await (await fetch(HOME+'/api/whatsapp')).json();
 const inbox=await (await fetch(HOME+'/api/inbox',{method:'POST',headers:{'content-type':'application/json',origin:HOME},body:'{"action":"view"}'})).json();
 // A sealed value must open again, or saved sign-ins would be lost.
 const vault=!!globalThis.cosVault&&globalThis.cosVault.open(globalThis.cosVault.seal('synthetic'))==='synthetic';
 const ok=vault&&/Workflows/.test(text)&&(store?whatsapp.available===false:whatsapp.available===true&&whatsapp.status==='unlinked'&&Array.isArray(inbox.flows));
 fs.writeFileSync(smoke,JSON.stringify({ok,store,dataFolder:dataFolder(),vault,whatsapp,inbox,text:text.slice(0,300)}));
 app.exit(ok?0:1);
}

app.on('before-quit',()=>{quitting=true});
if(!app.requestSingleInstanceLock())app.quit();
else{
 app.on('second-instance',show);
 app.whenReady().then(async()=>{
  if(smoke)setTimeout(()=>app.exit(2),60000);
  keepLog();
  try{
   await services();
   await open(process.argv.includes('--hidden'));
   if(smoke)await check();else trayMenu();
  }catch(e){
   if(smoke)fs.writeFileSync(smoke,JSON.stringify({ok:false,error:String(e.stack||e)}));
   else dialog.showErrorBox('Content OS could not start',e.message);
   app.exit(1);
  }
 });
}
