const assert=require('node:assert/strict');
const {spawn,execFileSync}=require('node:child_process');
const {mkdtempSync,readFileSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');

if(process.platform!=='darwin')throw Error('Run the Mac app checks on macOS.');
const bundle=path.resolve(process.argv[2]??'dist/WangWangRiichi.app');
const executable=path.join(bundle,'Contents/MacOS/Electron');
const payload=path.join(bundle,'Contents/Resources/app');
const data=mkdtempSync(path.join(tmpdir(),'riichi-mac-test-'));
const credentials={username:'mac_test',password:'test-only-phrase-2026',nickname:'搭台测试'};

async function until(check,label,timeout=20000){
 const deadline=Date.now()+timeout;
 while(Date.now()<deadline){
  const value=await check();
  if(value)return value;
  await delay(120);
 }
 throw Error('Timed out: '+label);
}

function processExit(child){return new Promise(resolve=>child.once('exit',resolve));}

async function open(){
 const child=spawn(executable,['--remote-debugging-port=0','--use-mock-keychain'],{
  env:{...process.env,RIICHI_DATA_DIR:data,RIICHI_MACOS_TEST:'1'},stdio:['ignore','pipe','pipe']
 });
 const exit=processExit(child);
 let stderr='',socket,next=0;
 const pending=new Map();
 child.stdout.pipe(process.stdout);
 child.stderr.on('data',part=>{stderr+=part;process.stderr.write(part);});
 async function close(){
  socket?.close();
  if(child.exitCode==null&&child.signalCode==null){
   child.kill();
   const force=setTimeout(()=>child.kill('SIGKILL'),3000);
   await exit;
   clearTimeout(force);
  }
 }
 try{
  const debugPort=await until(()=>{
   if(child.exitCode!=null)throw Error('Mac app exited: '+stderr);
   return stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1];
  },'remote debugger');
  const tab=await until(async()=>{
   const tabs=await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
   return tabs.find(entry=>entry.type==='page'&&entry.url.startsWith('http://127.0.0.1:'));
  },'Mahjong window');
  socket=new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{
   socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});
  });
  socket.addEventListener('message',({data})=>{
   const reply=JSON.parse(data);
   pending.get(reply.id)?.(reply);
   pending.delete(reply.id);
  });
  async function evaluate(expression){
   const id=++next;
   const response=await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{pending.delete(id);reject(Error('Browser evaluation timed out'));},20000);
    pending.set(id,reply=>{clearTimeout(timeout);resolve(reply);});
    socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true,awaitPromise:true}}));
   });
   if(response.error||response.result.exceptionDetails)throw Error(JSON.stringify(response.error??response.result.exceptionDetails));
   return response.result.result.value;
  }
  await until(()=>evaluate(`!document.getElementById('account-gate')?.hidden&&typeof window.riichiNativeRequest==='function'`),'sign-in screen');
  return {evaluate,close,checkAi:()=>assert.doesNotMatch(stderr,/新版 AI 推理失败/)};
 }catch(error){await close();throw error;}
}

async function main(){
 const models=execFileSync(executable,['-e',`(async()=>{
  const {logits}=require('./ai');
  const {STATE,CANDIDATE}=require('./ai/rank-depth.cjs');
  const {personalAiModels}=require('./ai/catalog');
  for(const model of ['default',...Object.keys(personalAiModels)]){
   const output=await logits({x:Array(STATE).fill(0),a:[Array(CANDIDATE).fill(0)]},{model,call:0,attack:0});
   require('node:assert/strict').ok(Number.isFinite(output[0]),model);
   console.log(model);
  }
 })().catch(error=>{console.error(error);process.exitCode=1});`],{
  cwd:payload,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},encoding:'utf8',timeout:45000
 });
 const expected=['default',...Object.keys(require('../ai/catalog').personalAiModels)];
 assert.deepEqual(models.trim().split(/\s+/),expected);
 console.log('Executed all',expected.length,'bundled AI models');

 const first=await open();
 try{
  const {evaluate}=first;
  await evaluate(`(async()=>{
   const data=await requestAccountData('register',${JSON.stringify(credentials)});
   acceptProfile(data.profile,data);
   await desktopRequest('saveLogin',{Login:{Username:'mac_test'}});
   await desktopRequest('saveTileStyle',{Text:'blue'});
  })()`);
  await until(()=>evaluate(`Boolean(profile&&!busy&&!document.getElementById('lobby').hidden)`),'initialized lobby');
  const result=await evaluate(`(async()=>{
   await call('create',{ruleset:'mleague',practice:true});
   if(!st)throw Error(document.getElementById('error').textContent||'Practice room did not open');
   await call('configureBots',{styles:[{model:'ooi'},{model:'hori'},{model:'sasaki'}]});
   return {practice:st.practice,styles:st.botStyles.map(style=>style.model),
    mesh:(await fetch('/tiles-blue.glb')).ok,audio:(await fetch('/japanese/audio/abortive-draw.mp3')).ok};
  })()`);
  assert.deepEqual(result,{practice:true,styles:['ooi','hori','sasaki'],mesh:true,audio:true});
  await evaluate(`call('start')`);
  try{
   await until(()=>evaluate(`(async()=>{
    if(busy||!st?.nonce)return false;
    const nonce=st.nonce;
    const discard=st.options.findIndex(option=>/^打/.test(option));
    const choice=discard>=0?discard:st.options.findIndex(option=>option==='过'||option==='继续');
    if(choice<0)return false;
    await call('act',{nonce,i:choice});
    return discard>=0&&st?.nonce!==nonce;
   })()`),'first live discard',45000);
  }catch(error){
   console.error(await evaluate(`({started:st?.started,turn:st?.table?.turn,options:st?.options,error:document.getElementById('error').textContent})`));
   throw error;
  }
  await until(()=>evaluate(`Boolean(st?.table?.players.some((player,seat)=>seat!==st.table.l&&player.river.length>0))`),'AI discard');
  first.checkAi();
  await evaluate(`call('leavePractice')`);
  assert.equal(await evaluate(`document.getElementById('lobby').hidden`),false);
 }finally{await first.close();}

 assert.ok(readFileSync(path.join(data,'accounts.sqlite')).length);
 const reopened=await open();
 try{
  await until(()=>reopened.evaluate(`document.getElementById('account-form').elements.username.value==='mac_test'`),'persisted username');
  assert.equal(await reopened.evaluate(`desktopRequest('readTileStyle')`),'blue');
  assert.equal(await reopened.evaluate(`requestAccountData('login',${JSON.stringify(credentials)}).then(data=>data.profile.nickname)`),credentials.nickname);
 }finally{await reopened.close();}
 console.log('Verified Mac UI, offline play, and data persistence');
}

main().finally(()=>rmSync(data,{recursive:true,force:true})).catch(error=>{console.error(error);process.exitCode=1;});
