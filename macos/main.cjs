const {app,BrowserWindow,Menu,clipboard,dialog,ipcMain,safeStorage,shell}=require('electron');
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {createInterface}=require('node:readline');
const {port,invitation,adapters,post,NetworkError}=require('./network.cjs');

const appName='汪汪队 · 立直对局室';
const dataDir=process.env.RIICHI_DATA_DIR||path.join(app.getPath('appData'),'WangWangRiichi');
const control=randomUUID();
app.setName(appName);
fs.mkdirSync(dataDir,{recursive:true,mode:0o700});
app.setPath('userData',dataDir);
const locked=app.requestSingleInstanceLock();
const externalHosts=new Set(['m-league.jp','saikouisen.com','www.coelang.tufs.ac.jp','www.irodori.jpf.go.jp']);
const sixDigits=/^\d{6}$/;
let window, server, home, current, hosting, syncing;
let quitting=false;

function read(name){
 try{return fs.readFileSync(path.join(dataDir,name),'utf8');}
 catch(error){if(error.code==='ENOENT')return null;throw error;}
}

function save(name,value){
 const file=path.join(dataDir,name);
 if(value==null){fs.rmSync(file,{force:true});return;}
 const temp=file+'.'+randomUUID();
 try{
  fs.writeFileSync(temp,value,{mode:0o600,flag:'wx'});
  fs.renameSync(temp,file);
 }finally{fs.rmSync(temp,{force:true});}
}

function readLogin(){
 const stored=read('mac-login.json');
 if(!stored)return null;
 const {username,password}=JSON.parse(stored);
 if(!password||!safeStorage.isEncryptionAvailable())return {Username:username};
 try{return {Username:username,Password:safeStorage.decryptString(Buffer.from(password,'base64'))};}
 catch{return {Username:username};}
}

function saveLogin(login){
 if(!login)return save('mac-login.json',null);
 const {Username:username,Password:password}=login;
 if(typeof username!=='string'||!username||username.length>24||
  (password!=null&&(typeof password!=='string'||password.length>128)))throw Error('无法保存登录设置。');
 const encrypted=password&&safeStorage.isEncryptionAvailable()?safeStorage.encryptString(password).toString('base64'):null;
 save('mac-login.json',JSON.stringify({username,password:encrypted}));
 if(password&&!encrypted)throw Error('当前无法使用 macOS 钥匙串，已保存账号。');
}

function stopServer(){
 const child=server;
 if(!child)return;
 child.stdin.end();
 const stop=setTimeout(()=>child.kill(),2500);
 stop.unref();
 child.once('exit',()=>clearTimeout(stop));
}

function startServer(){
 return new Promise((resolve,reject)=>{
  const root=path.resolve(__dirname,'..');
  server=spawn(process.execPath,[path.join(root,'server.js'),'--desktop'],{
   cwd:root,env:{...process.env,ELECTRON_RUN_AS_NODE:'1',RIICHI_DATA_DIR:dataDir,RIICHI_DESKTOP_CONTROL:control},
   stdio:['pipe','pipe','inherit']
  });
  server.stdin.on('error',()=>{});
  const timeout=setTimeout(()=>reject(Error('启动本机牌桌超时。')),15000);
  createInterface({input:server.stdout}).on('line',line=>{
   if(!/^http:\/\/127\.0\.0\.1:\d+\/$/.test(line))return;
   clearTimeout(timeout);
   resolve(new URL(line));
  });
  server.once('error',error=>{clearTimeout(timeout);reject(error);});
  server.once('exit',code=>{
   clearTimeout(timeout);
   if(!home)reject(Error(`本机牌桌启动失败（${code}）。`));
   else if(!quitting){dialog.showErrorBox(appName,'本机牌桌已关闭，请重新打开游戏。');app.quit();}
  });
 });
}

async function sessionToken(origin){
 const [cookie]=await window.webContents.session.cookies.get({url:origin.href,name:'riichi_session'});
 return cookie?.value;
}

function roomFile(){return invitation(read('last-lan-room.txt'));}

function navigate(target){
 current=target;
 window.loadURL(target.href).catch(error=>{
  if(!quitting&&error.code!=='ERR_ABORTED')dialog.showErrorBox(appName,'无法打开牌桌页面。');
 });
}

async function connect(target,resume){
 const token=await sessionToken(home);
 if(!token)throw Error('请先在本机大厅登录。');
 const code=target.searchParams.get('room');
 const {challenge}=await post(target,{op:'lanChallenge',code,resume});
 if(!/^[a-f0-9]{64}$/.test(challenge))throw Error('房主的组网登录版本不兼容。');
 const proof=await post(home,{op:'lanProof',code,challenge,audience:target.origin},{token});
 const {token:remote}=await post(target,{op:'lanHandoff',proof},{token:await sessionToken(target)});
 if(!/^[a-f0-9]{64}$/.test(remote))throw Error('房主服务器未返回有效的登录凭证。');
 if(await sessionToken(home)!==token)throw Error('本机账号已退出，请重新登录。');
 await window.webContents.session.cookies.set({url:target.origin,name:'riichi_session',value:remote,
  httpOnly:true,sameSite:'strict',expirationDate:Date.now()/1000+30*86400});
}

async function syncGroup(source,code){
 const [token,remote]=await Promise.all([sessionToken(home),sessionToken(source)]);
 if(!token||!remote)return null;
 const {source:origin}=await post(source,{op:'lanSync',code},{token:remote});
 const options={token,control,sync:true};
 const info=await post(home,{op:'info',source:origin},options);
 let after=info.after,latest=null,caughtUp=false;
 for(let index=0;index<8;index++){
  const {entry}=await post(source,{op:'lanArchive',after},{token:remote});
  if(!entry){caughtUp=true;break;}
  latest=await post(home,{op:'import',source:origin,entry},options);
  after=entry.seq;
 }
 const {peers}=await post(source,{op:'lanSync',code,stats:latest?.stats??info.stats},{token:remote});
 const {profile,profiles}=await post(home,{op:'peers',source:origin,peers},options);
 return {profile,profiles,latest,caughtUp};
}

async function selectNetwork(){
 const available=adapters();
 const {response}=await dialog.showMessageBox(window,{
  type:'question',message:'选择开房方式',
  detail:'离线和电脑打牌请选择「本机练习」。和好友对战时，请所有人先连入同一网络，再选择该网络对应的 IP 地址。',
  buttons:['本机练习',...available.map(({name,address})=>`${address}（${name}）`),'取消'],
  defaultId:0,cancelId:available.length+1
 });
 if(response===0)return 'practice';
 const adapter=available[response-1];
 if(!adapter)return null;
 await post(home,{op:'desktopNetwork',address:adapter.address},{control});
 hosting=adapter.address;
 return 'group';
}

async function request(event,action,{Text:text,Login:login}={}){
 const source=URL.parse(event.senderFrame?.url??'');
 if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||source?.origin!==current.origin)
  throw Error('无法从此页面调用桌面功能。');
 const local=source.origin===home.origin;
 switch(action){
  case 'copy':
   if(typeof text!=='string'||text.length>240||!invitation(text)&&URL.parse(text)?.origin!==source.origin)
    throw Error('房间号不可用。');
   clipboard.writeText(text);return null;
  case 'readTileStyle':return read('tile-style.txt');
  case 'saveTileStyle':
   if(!['classic','blue'].includes(text))throw Error('牌样式不可用。');
   return save('tile-style.txt',text);
 }
 if(local){
  switch(action){
   case 'readLogin':return readLogin();
   case 'saveLogin':return saveLogin(login);
   case 'host':return selectNetwork();
   case 'forgetGroupResume':return save('last-lan-room.txt',null);
   case 'join':{
    const target=invitation(text);
    if(!target)throw Error('请输入好友发来的组网房间号。');
    if(target.hostname===hosting)return target.searchParams.get('room');
    await connect(target,false);
    if(current.origin===source.origin)navigate(target);
    return null;
   }
   case 'resumeGroup':{
    const target=roomFile();
    if(!target)return null;
    try{await connect(target,true);}
    catch(error){
     if(error instanceof NetworkError&&error.status===0)return 'retry';
     if([404,409].includes(error.status))save('last-lan-room.txt',null);
     throw error;
    }
    if(roomFile()?.href===target.href&&current.origin===source.origin){
     target.searchParams.set('resume','1');navigate(target);
    }
    return null;
   }
  }
 }else{
  switch(action){
   case 'goHome':return navigate(text==='statistics'?new URL('/?view=statistics',home):home);
   case 'rememberRoom':
    if(typeof text==='string'&&sixDigits.test(text))save('last-lan-room.txt',new URL('/?room='+text,source).href);
    return null;
   case 'forgetRoom':
    if(roomFile()?.origin===source.origin)save('last-lan-room.txt',null);
    return null;
   case 'localLeaderboard':return post(home,{op:'leaderboard',ruleset:text==='saikouisen'?'saikouisen':'mleague'},{token:await sessionToken(home)});
   case 'syncGroup':
    if(typeof text!=='string'||!sixDigits.test(text)||new URL(current).searchParams.get('room')!==text)return null;
    if(!syncing)syncing=syncGroup(source,text).finally(()=>{syncing=null;});
    return syncing;
  }
 }
 throw Error('当前页面无法使用该功能。');
}

async function launch(){
 home=await startServer();
 window=new BrowserWindow({title:appName,width:1280,height:900,minWidth:760,minHeight:580,backgroundColor:'#102826',
  webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,
   additionalArguments:['--riichi-home='+home.origin],devTools:process.env.RIICHI_MACOS_TEST==='1'}});
 const contents=window.webContents;
 contents.session.setPermissionRequestHandler((_contents,_permission,reply)=>reply(false));
 contents.session.setPermissionCheckHandler(()=>false);
 contents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(details,reply)=>{
  reply({cancel:URL.parse(details.url)?.origin!==current?.origin});
 });
 contents.setWindowOpenHandler(({url})=>{
  const target=URL.parse(url);
  if(target?.protocol==='https:'&&(externalHosts.has(target.hostname)||target.href==='https://github.com/v0okashu/riichi-table/releases/latest'))
   shell.openExternal(target.href).catch(()=>{});
  return {action:'deny'};
 });
 contents.on('will-navigate',event=>{
  if(URL.parse(event.url)?.origin!==current.origin)event.preventDefault();
 });
 contents.on('will-redirect',event=>event.preventDefault());
 contents.on('will-attach-webview',event=>event.preventDefault());
 ipcMain.handle('riichi-desktop',request);
 navigate(new URL(roomFile()?'/?startup=1&resumeGroup=1':'/?startup=1',home));
}

if(!locked)app.quit();
else{
 app.on('second-instance',()=>{if(window){window.restore();window.focus();}});
 app.on('window-all-closed',()=>app.quit());
 app.on('before-quit',()=>{quitting=true;stopServer();});
 app.whenReady().then(()=>{
  Menu.setApplicationMenu(Menu.buildFromTemplate([{role:'appMenu'},{role:'editMenu'},{role:'windowMenu'}]));
  return launch();
 }).catch(error=>{console.error(error);dialog.showErrorBox(appName,error.message);app.quit();});
}
