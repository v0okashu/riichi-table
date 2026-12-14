const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {networkInterfaces} = require('node:os');
const M = require('./engine');
const { LeagueGame, matchRules, choices } = require('./league');
const { drillRequest } = require('./drills');
const { buildReplay } = require('./replay-data');
const { chooseBotReply, readStyle, neutralStyle, trackPublicSafety } = require('./ai');
const { aiStyleName } = require('./ai/catalog');
const { replayAdvice, replayOverview } = require('./replay-analysis');
const ComputerPlayer = require('@kobalab/majiang-ai');
const { openAccounts, sessionLifetime, rankRules, rankRulesByRuleset, verifyLanProof } = require('./accounts');
const { openRoomStore } = require('./room-store');
const japaneseStudy = require('./japanese/catalog.cjs');
const japaneseCatalog = JSON.stringify(japaneseStudy);
const japaneseTopics = new Set(japaneseStudy.lessons.map(topic=>topic.id));
const japaneseEntries = new Map(japaneseStudy.lessons.flatMap(topic=>topic.entries.map(entry=>[entry.id,entry])));
const dataDir=process.env.RIICHI_DATA_DIR||path.join(__dirname,'data');
const accounts=openAccounts(path.join(dataDir,'accounts.sqlite'));
const rooms = new Map();
const lanChallenges=new Map();
const desktopLan=process.argv.includes('--desktop-lan');
const desktopMode=desktopLan||process.argv.includes('--desktop');
const roomStore=desktopMode?openRoomStore(path.join(dataDir,'rooms.sqlite')):null;
let noticeRequest,noticeCheckedAt=0;
async function latestNotice(){
 const response=await fetch('https://api.github.com/repos/v0okashu/riichi-table/releases/latest',{
  headers:{Accept:'application/vnd.github+json','User-Agent':'WangWangRiichi'},
  signal:AbortSignal.timeout(6000),redirect:'error'
 });
 if(!response.ok)return null;
 const release=await response.json();
 if(release.draft||release.prerelease||typeof release.body!=='string')return null;
 const message=release.body.match(/【公告】([\s\S]*?)【\/公告】/)?.[1].trim();
 if(!message)return null;
 const tag=String(release.tag_name).slice(0,60);
 const id=crypto.createHash('sha256').update(tag+'\n'+message).digest('hex');
 return {id,tag,message:message.slice(0,4000)};
}
function releaseNotice(){
 if(!noticeRequest||Date.now()-noticeCheckedAt>=30*60*1000){
  noticeCheckedAt=Date.now();
  noticeRequest=latestNotice().catch(()=>null);
 }
 return noticeRequest;
}
const listenHost=process.env.RIICHI_HOST||'0.0.0.0';
const localInvites=!desktopMode&&listenHost==='0.0.0.0'&&process.env.NODE_ENV!=='production';
const roomAlphabet='0123456789ABCDEFGHJKMNPQRSTVWXYZ';
// The order and sizes also define the decoder in desktop/NetworkMenu.cs.
const groupRanges=[
 [0x0a000000,0x01000000], // 10.0.0.0/8
 [0xac100000,0x00100000], // 172.16.0.0/12
 [0xc0a80000,0x00010000], // 192.168.0.0/16
 [0x64400000,0x00400000], // 100.64.0.0/10
];

function groupAddressIndex(ip){
 const address=ip.split('.').reduce((value,octet)=>value*256+Number(octet),0);
 let offset=0;
 for(const [start,size] of groupRanges){
  if(address>=start&&address<start+size)return offset+address-start;
  offset+=size;
 }
}

const desktopControl=desktopMode&&!desktopLan&&process.env.RIICHI_DESKTOP_CONTROL;
let groupAddress=desktopLan?listenHost:null;
let groupHostIndex=groupAddress?groupAddressIndex(groupAddress):undefined;
let groupListener,openingGroup=false;

function availableGroupHost(address){
 return typeof address==='string'&&Object.values(networkInterfaces()).flat()
  .some(item=>item?.family==='IPv4'&&!item.internal&&item.address===address)&&groupAddressIndex(address)!==undefined;
}

async function openGroup(address){
 if(!availableGroupHost(address))throw Error('组网地址已不可用，请刷新网卡列表。');
 if(address===groupAddress)return;
 if([...rooms.values()].some(r=>r.address&&r.address!==address))
  throw Error('当前牌桌仍在使用原组网网卡，请先解散牌桌。');
 if(openingGroup)throw Error('正在开启组网，请稍候。');
 const listener=http.createServer(handleRequest);
 openingGroup=true;
 try{
  await new Promise((resolve,reject)=>{
   listener.once('error',reject);
   listener.listen(8787,address,resolve);
  });
  groupListener?.close();
  groupListener=listener;
  groupAddress=address;
  groupHostIndex=groupAddressIndex(address);
 }catch(error){
  if(error.code==='EADDRINUSE')throw Error('组网端口 8787 已被占用。请关闭其他牌桌后重试。');
  throw error;
 }finally{openingGroup=false;}
}

function groupRoomCode(code){
 if(groupHostIndex===undefined)return undefined;
 let value=groupHostIndex*900000+Number(code)-100000;
 let encoded='';
 for(let i=0;i<9;i++){
  encoded=roomAlphabet[value%32]+encoded;
  value=Math.floor(value/32);
 }
 return encoded.slice(0,3)+'-'+encoded.slice(3,6)+'-'+encoded.slice(6);
}

function requestToken(req) {
 return req.headers.cookie?.match(/(?:^|;\s*)riichi_session=([0-9a-f]{64})(?=;|$)/)?.[1];
}
function sessionCookie(req, res, token, maxAge) {
 const secure = req.socket.encrypted || req.headers['x-forwarded-proto']==='https';
 res.setHeader('Set-Cookie','riichi_session='+token+'; Path=/; Max-Age='+maxAge+'; HttpOnly; SameSite=Strict'+(secure?'; Secure':''));
}
function apiError(res,status,error){
 res.statusCode=status;
 return res.end(JSON.stringify({error}));
}

function issueLanChallenge(res,code,resume){
 const room=rooms.get(code);
 if(!room?.address||room.address!==groupAddress)return apiError(res,404,'原房间已结束或房间号无效。');
 const now=Date.now();
 for(const [nonce,challenge] of lanChallenges){
  if(challenge.expires>now)break;
  lanChallenges.delete(nonce);
 }
 if(lanChallenges.size>=2048)return apiError(res,429,'入座请求过多，请稍后重试。');
 const challenge=crypto.randomBytes(32).toString('hex');
 lanChallenges.set(challenge,{room,resume:resume===true,expires:now+60000});
 return res.end(JSON.stringify({challenge}));
}

function exchangeLanProof(res,proof,legacyId){
 const issued=lanChallenges.get(proof?.challenge);
 if(!issued||issued.expires<=Date.now()||issued.room.code!==proof.code||
    proof.audience!=='http://'+issued.room.address+':8787'||!verifyLanProof(proof))
  return apiError(res,403,'组网登录凭证无效，请重新加入。');
 lanChallenges.delete(proof.challenge);
 const {room,resume}=issued;
 if(rooms.get(room.code)!==room||room.address!==groupAddress)return apiError(res,404,'原房间已结束。');
 if(room.completed)applyRankResults(room);
 try{
  const {token}=accounts.acceptLanProof(proof,legacyId,id=>{
   if(!room.seats.some(seat=>seat.accountId===id)){
    if(resume)throw Error('原房间没有当前账号的座位。');
    if((room.game&&!room.final)||room.seats.length+(room.botStyles?.length??0)>=4)throw Error('房间已开局或已满。');
   }
  });
  return res.end(JSON.stringify({token}));
 }catch(error){return apiError(res,409,error.message);}
}
function applyRankResults(room) {
 if(room.ranks)return;
 const accountIds=room.seats.map(seat=>seat.accountId??null);
 const participants=accountIds.flatMap((id,index)=>id?[{id,points:room.final[index]}]:[]);
 const ranks=accounts.applyMatch(room.completed.id,participants,{
  ...room.completed,accountIds,final:room.final,walls:room.game.walls,ruleset:room.ruleset,
  lan:Boolean(room.address),hosted:Boolean(room.address)
 });
 const seats=room.seats.filter(seat=>seat.accountId);
 if(room.address)roomStore.finish({...room,seats});
 if(room.practice)roomStore.clearPractice(seats[0].accountId,room.completed.id);
 room.finalNames=room.seats.map(seat=>seat.name);
 room.seats=seats;
 room.matchId=null;
 room.dealer=null;
 room.ranks=ranks;
}
function sendSavedReplay(res,accountId,matchId,ruleset){
 const match=typeof matchId==='string' && accounts.savedMatch(accountId,matchId);
 if(!match||match.ruleset!==ruleset){
  res.statusCode=404;
  return res.end(JSON.stringify({error:'找不到这份牌谱'}));
 }
 const {record,walls,...summary}=match;
 return res.end(JSON.stringify({...summary,rounds:buildReplay(record,walls)}));
}

const winds='东南西北';
function lanProfiles(room){
 return room?.address?room.seats.flatMap((seat,index)=>{
  if(!seat.accountId)return [];
  const profile=accounts.lanProfileBundle(seat.accountId,index===0);
  return profile?[profile]:[];
 }):[];
}

function rememberRoomProfiles(room,snapshots){
 for(const seat of room.seats)if(seat.accountId)accounts.rememberLanPeers(seat.accountId,snapshots);
}

async function readBody(req,limit){
 const chunks=[];
 let bytes=0;
 for await(const chunk of req){
  bytes+=chunk.length;
  if(bytes>limit)throw Error('请求过长');
  chunks.push(chunk);
 }
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function desktopSync(req,res){
 res.setHeader('Content-Type','application/json');
 const id=accounts.accountId(requestToken(req));
 if(!id)return apiError(res,401,'请先在本机登录');
 const request=await readBody(req,8*1024*1024);
 if(!/^[a-f0-9-]{36}$/.test(request.source??''))return apiError(res,400,'组网同步来源无效');
 if(request.op==='info')return res.end(JSON.stringify({after:accounts.lanCursor(id,request.source),stats:accounts.lanProfileBundle(id)}));
 if(request.op==='import')return res.end(JSON.stringify(accounts.importLanMatch(id,request.source,request.entry)));
 if(request.op==='peers'&&Array.isArray(request.peers)&&request.peers.length<=4){
  accounts.rememberLanPeers(id,request.peers);
  const profiles=accounts.profiles(id);
  return res.end(JSON.stringify({profile:profiles.mleague,profiles}));
 }
 return apiError(res,400,'组网同步请求无效');
}

function declaration(g){
 return g.get_dapai().map(tile=>{
  const reply=g.allow_lizhi(tile)?{dapai:tile+'*'}:g.saikouisen?{dapai:tile,invalidRiichi:true}:{chombo:true};
  return {label:'宣言 '+tile,reply};
 });
}
function start(r,events){
 const restoring=events!==undefined;
 const steps=[],walls=[],inputs=new Map();
 for(const [kind,data] of events??[]){
  if(kind==='wall')walls.push(data);
  else if(kind==='input')inputs.set(...data);
  else if(kind==='step'){steps.push(data);inputs.clear();}
 }
 if(!restoring){
  const dealer=crypto.randomInt(4),matchId=crypto.randomUUID();
  const seats=r.seats.slice();
  while(seats.length<4){
   seats.push({name:aiStyleName(r.botStyles?.[seats.length-r.seats.length])});
  }
  if(r.address)roomStore.save({...r,dealer,matchId,seats});
  Object.assign(r,{dealer,matchId,seats});
  r.completed=r.final=r.finalNames=r.ranks=r.result=null;
  for(const seat of seats)seat.pending=null;
 }
 const firstBot=r.seats.findIndex(seat=>!seat.accountId);
 const bots=r.seats.map(s=>s.token?null:new ComputerPlayer());
 const players=r.seats.map((s,id)=>({action(msg,cb){
  if(r.closed||r.game!==g)return;
  const l=g.model.player_id.indexOf(id), type=Object.keys(msg)[0];
  if(id===0 && ['dapai','fulou','gang','hule'].includes(type)){
   const move=msg[type], digits=move.m?.replace(/[^0-9]/g,'').replace(/0/g,'5');
   const kind=type==='fulou'?(digits.length===4?'杠':digits[0]===digits[1]?'碰':'吃'):type==='gang'?'杠':type==='hule'?(move.baojia==null?'自摸':'荣和'):type;
   g.record(kind,move.l);
  }
  if(id===0){
   if(type==='qipai')g.model.safeAfterReach=undefined;
   if(type==='dapai')trackPublicSafety(g.model,msg.dapai,g.model.shoupai.map(hand=>hand.lizhi));
  }
  if(type==='qipai')r.result=null;
  if(type==='hule'||type==='pingju')r.result={...msg[type],chomboSeats:g.chomboSeats??undefined};
  if(type==='jieju'&&!r.final){
   r.completed={id:r.matchId,at:new Date().toISOString(),record:msg.jieju};
   r.final=g.leagueResult.points;
   r.remainingSticks=g.saikouisen?g.model.lizhibang:0;
   try{applyRankResults(r)}catch(error){console.error('保存段位结果失败',error.message);}
  }
  if(g.replaying){
   if(bots[id]&&type!=='drawReveal')bots[id].action(msg);
   return;
  }
  if(type==='drawReveal' && bots[id]){
   const show=M.Game.allow_no_daopai(g.rule,g.model.shoupai[l],g.model.shan.paishu);
   return cb(show?{daopai:'-'}:{});
  }
  if(bots[id]){
   const options=cb?choices(g,l,type):[];
   if(!options.length){bots[id].action(msg);return cb?.({})}
   const readyAt=Date.now()+crypto.randomInt(1000,3001);
   const finish=reply=>setTimeout(()=>{if(!r.closed&&r.game===g)cb(reply||{})},Math.max(0,readyAt-Date.now()));
   if(type==='hule'||type==='pingju'){bots[id].action(msg);return finish({})}
   const style=r.botStyles?.[id-firstBot]??neutralStyle;
   return chooseBotReply(g,l,type,msg[type],options,style).then(reply=>{
    bots[id].action(msg);
    finish(reply);
   },error=>{
    if(!r.reportedAiError){console.error('新版 AI 推理失败，切换到原电脑策略',error.message);r.reportedAiError=true;}
    if(!r.closed&&r.game===g)bots[id].action(msg,finish);
   });
  }
  if(!cb)return;
  const input=inputs.get(id);
  inputs.delete(id);
  if(input&&!input.beginRiichi)return cb(input);
  const options=input?.beginRiichi?declaration(g):choices(g,l,type);
  if(!options.length)return cb({});
  if(options.length===1 && options[0].label==='继续摸切')return setTimeout(()=>{if(!r.closed)cb(options[0].reply)},450);
  s.pending={nonce:crypto.randomUUID(),options,cb};
 }}));
 const g=r.game=new LeagueGame(players,()=>{},matchRules[r.ruleset],r.ruleset==='saikouisen'?'汪汪队 · 最高位战':'汪汪队');
 g.model.player=r.seats.map(s=>s.name);
 g.speed=0;
 if(r.practice){
  r.practiceDirty=false;
  r.events=events??[];
  g.saveWall=wall=>r.events.push(['wall',wall]);
  g.saveStep=(status,replies,delayMs)=>r.events.push(['step',[status,structuredClone(replies),delayMs]]);
 }
 if(r.address){
  g.saveWall=wall=>{if(!r.closed)roomStore.append(r.code,'wall',wall);};
  g.saveStep=(status,replies,delayMs)=>{if(!r.closed)roomStore.append(r.code,'step',[status,replies,delayMs]);};
 }
 if(restoring)g.restore(r.dealer,steps,walls);
 else g.kaiju(r.dealer);
}
function closeRoom(r){
 if(r.address)roomStore.remove(r.code);
 r.closed=true;
 r.game?.stop();
 rooms.delete(r.code);
}
function activeLanRoom(accountId){
 return [...rooms.values()].findLast(room=>room.address
  &&room.seats.some(seat=>seat.accountId===accountId));
}
function state(r,s){
 if(r.completed)applyRankResults(r);
 const id=r.seats.indexOf(s),g=r.final?null:r.game,m=g?.model,l=m?.player_id.indexOf(id);
 const rankResult=r.ranks?.[s.accountId],replayId=rankResult?r.completed.id:undefined;
 const final=rankResult&&s.returnedFrom!==replayId?r.final:undefined;
 const lan=localInvites?Object.values(networkInterfaces()).flat().find(a=>a?.family==='IPv4'&&!a.internal&&/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address))?.address:undefined;
 const snapshots=lanProfiles(r);
 if(snapshots.length)rememberRoomProfiles(r,snapshots);
 const lanRoster=r.address?r.seats.filter(seat=>seat.accountId).map(seat=>{
  const current=accounts.profile(seat.accountId,r.ruleset);
  return {name:current.nickname,rank:current.rank,points:current.topPoints??current.recentPoints};
 }):undefined;
 return {lan,code:r.code,groupCode:r.groupCode,lanRoster,ruleset:r.ruleset,practice:Boolean(r.practice),practiceDirty:r.practiceDirty,id,names:final?r.finalNames:r.seats.map(x=>x.name),botStyles:r.botStyles??[],started:!!g,matchId:r.matchId??undefined,final,rankResult,replayId,result:g?r.result:undefined,
 remainingSticks:final&&r.remainingSticks?r.remainingSticks:undefined,
 table:m?.shan && {l,handNumber:g.walls.length,drawReveal:g._status==='drawReveal',effects:g.effects,round:winds[Math.min(1,m.zhuangfeng)]+(m.zhuangfeng>1?4:m.jushu+1)+'局',honba:m.changbang,sticks:m.lizhibang,left:m.shan.paishu,dora:m.shan.baopai,rinshan:m.shan.rinshanRemaining,turn:m.lunban,hand:m.shoupai[l].toString().split(',')[0],
  players:m.player_id.map((i,j)=>({name:r.seats[i].name,count:(m.shoupai[j].toString().split(',')[0].match(/[0-9]/g)||[]).length,score:m.defen[i],river:m.he[j]._pai,melds:m.shoupai[j]._fulou,revealedHand:g.revealedAtDraw(j)}))},
 nonce:g?s.pending?.nonce:undefined,options:g?s.pending?.options.map(o=>o.label)||[]:[]};
}
const page=fs.readFileSync(path.join(__dirname,'index.html')); const tilesScript=fs.readFileSync(path.join(__dirname,'tiles.js'));
const aiModelsScript=fs.readFileSync(path.join(__dirname,'ai','catalog.js'));
async function handleRequest(req,res){
 try{
 const desktopHome=Boolean(desktopControl)&&req.socket.localAddress==='127.0.0.1';
 const groupGuest=Boolean(groupAddress)&&req.socket.localAddress===groupAddress;
 if(req.method==='GET'&&req.url==='/fonts/MaShanZheng-Regular.ttf'){
  const file=path.join(__dirname,'fonts','MaShanZheng-Regular.ttf');
  if(!fs.existsSync(file)){res.writeHead(404);return res.end();}
  res.writeHead(200,{'Content-Type':'font/ttf','Cache-Control':'public, max-age=86400'});
  return fs.createReadStream(file).pipe(res);
 }
 if(req.method==='GET'&&req.url==='/health'){
  res.writeHead(204,{'X-WangWang-Server':'riichi-table','Cache-Control':'no-store'});
  return res.end();
 }
 if(req.method==='GET'&&req.url==='/tiles.glb'){
  const zipped=/\bgzip\b/.test(req.headers['accept-encoding']||'');
  res.setHeader('Content-Type','model/gltf-binary');res.setHeader('Vary','Accept-Encoding');
  if(zipped)res.setHeader('Content-Encoding','gzip');
  return fs.createReadStream(path.join(__dirname,zipped?'tiles.glb.gz':'tiles.glb')).pipe(res);
 }
 if(req.method==='GET'&&req.url==='/tiles-blue.glb'){
  const zipped=(req.headers['accept-encoding']||'').split(',').some(value=>{
   const [type,quality='q=1']=value.split(';').map(part=>part.trim().toLowerCase());
   return type==='gzip'&&Number(quality.split('=')[1])>0;
  });
  res.setHeader('Content-Type','model/gltf-binary');res.setHeader('Vary','Accept-Encoding');
  const model=fs.createReadStream(path.join(__dirname,'tiles-blue.glb.gz'));
  if(zipped){res.setHeader('Content-Encoding','gzip');return model.pipe(res);}
  return model.pipe(require('node:zlib').createGunzip()).pipe(res);
 }
 if(req.method==='GET'&&['/meshes.js','/replay.js','/account-ui.js','/drill-ui.js','/statistics-ui.js'].includes(req.url)){res.setHeader('Content-Type','text/javascript');return res.end(fs.readFileSync(path.join(__dirname,req.url.slice(1))))}
 if(req.method==='GET'&&req.url==='/japanese/study.js'){
  res.setHeader('Content-Type','text/javascript;charset=utf-8');
  return res.end(fs.readFileSync(path.join(__dirname,'japanese','study.js')));
 }
 if(req.method==='GET'&&req.url==='/japanese/catalog.json'){
  res.setHeader('Content-Type','application/json;charset=utf-8');
  return res.end(japaneseCatalog);
 }
 const pronunciation=req.method==='GET'&&req.url.match(/^\/japanese\/audio\/([a-z0-9-]+\.mp3)$/);
 if(pronunciation){
  const file=path.join(__dirname,'japanese','audio',pronunciation[1]);
  const info=fs.statSync(file,{throwIfNoEntry:false});
  if(!info?.isFile()){res.writeHead(404);return res.end()}
  res.writeHead(200,{'Content-Type':'audio/mpeg','Content-Length':info.size,'Cache-Control':'public, max-age=3600'});
  return fs.createReadStream(file).pipe(res);
 }
 if(req.method==='GET'&&req.url==='/author-payment.jpg'){
  res.setHeader('Content-Type','image/jpeg');
  return res.end(fs.readFileSync(path.join(__dirname,'author-payment.jpg')));
 }
 if(req.method==='GET'&&['/faces.png','/faces-blue.png','/table.css'].includes(req.url)){
  res.setHeader('Content-Type',req.url.endsWith('.png')?'image/png':'text/css;charset=utf-8');
  return res.end(fs.readFileSync(path.join(__dirname,req.url.slice(1))));
 }
 if(req.method==='GET'&&req.url==='/tiles.js'){res.setHeader('Content-Type','text/javascript;charset=utf-8');return res.end(tilesScript)}
 if(req.method==='GET'&&req.url==='/ai-models.js'){res.setHeader('Content-Type','text/javascript;charset=utf-8');return res.end(aiModelsScript)}
 if(req.method==='GET'&&req.url.split('?')[0]==='/'){res.setHeader('Content-Type','text/html;charset=utf-8');return res.end(page)}
 if(req.method==='POST'&&req.url==='/desktop-sync'){
  if(!desktopHome||req.headers.authorization!=='Bearer '+desktopControl){res.writeHead(404);return res.end();}
  return await desktopSync(req,res);
 }
 if(req.method!=='POST'||req.url!=='/api'){res.writeHead(404);return res.end()}
 const b=await readBody(req,4000);
 if(b.op==='desktopNetwork'){
  if(!desktopHome||req.headers.authorization!=='Bearer '+desktopControl){
   res.writeHead(404);return res.end();
  }
  await openGroup(b.address);
  res.writeHead(204);
  return res.end();
 }
 const loginToken=requestToken(req);
 res.setHeader('Content-Type','application/json');
 res.setHeader('Cache-Control','no-store');
 if(b.op==='lanChallenge'&&groupGuest)return issueLanChallenge(res,b.code,b.resume);
 if(b.op==='lanHandoff'&&groupGuest)return exchangeLanProof(res,b.proof,accounts.accountId(loginToken));
 if(['register','login'].includes(b.op)){
  if(groupGuest)return apiError(res,403,'请在电脑上的汪汪队大厅登录，输入组网房间号后即可入座。');
  const login=await accounts.authenticate(b.op,b);
  sessionCookie(req,res,login.token,sessionLifetime);
  return res.end(JSON.stringify({profile:login.profile,profiles:accounts.profiles(login.profile.id),rankRules,rankRulesByRuleset}));
 }
 if(b.op==='logout'){
  accounts.logout(loginToken);
  sessionCookie(req,res,'',0);
  return res.end('{}');
 }
 const accountId=accounts.accountId(loginToken);
 if(b.op==='me')return res.end(JSON.stringify(accountId?{profile:accounts.profile(accountId),profiles:accounts.profiles(accountId),rankRules,rankRulesByRuleset,
  hasLanRoom:desktopHome&&Boolean(activeLanRoom(accountId))}:{profile:null,groupSignIn:groupGuest}));
 if(!accountId){res.statusCode=401;return res.end(JSON.stringify({error:'请先登录'}));}
 if(b.op==='lanProof'){
  if(!desktopHome)return apiError(res,403,'请先在本机登录。');
  if(typeof b.code!=='string'||!/^[0-9]{6}$/.test(b.code)||typeof b.challenge!=='string'||!/^[a-f0-9]{64}$/.test(b.challenge)||
    typeof b.audience!=='string'||!/^http:\/\/\d{1,3}(?:\.\d{1,3}){3}:8787$/.test(b.audience))
   return apiError(res,400,'组网登录请求无效。');
  return res.end(JSON.stringify(accounts.signLanProof(accountId,b.code,b.challenge,b.audience)));
 }
 if(b.op==='lanSync'&&groupGuest){
  if(b.stats)accounts.publishLanProfile(accountId,b.stats);
  const room=rooms.get(b.code);
  const peers=room?.seats.some(seat=>seat.accountId===accountId)?lanProfiles(room):[];
  if(peers.length)rememberRoomProfiles(room,peers);
  return res.end(JSON.stringify({source:accounts.lanSource,peers}));
 }
 if(b.op==='lanArchive'&&groupGuest){
  if(!Number.isSafeInteger(b.after)||b.after<0)return apiError(res,400,'牌谱同步位置无效');
  return res.end(JSON.stringify({entry:accounts.lanFeed(accountId,b.after)}));
 }

 if(['drillProgress','drillQuestion','drillAnswer','drillFavorites','drillFavorite'].includes(b.op))return res.end(JSON.stringify(drillRequest(accounts,accountId,b)));
 if(b.op==='japaneseProgress')return res.end(JSON.stringify(accounts.japaneseProgress(accountId)));
 if(b.op==='japaneseQuizScore'){
  if(!japaneseTopics.has(b.topic)||!Number.isInteger(b.score)||b.score<0||b.score>japaneseStudy.quizSize)
   return apiError(res,400,'测试成绩无效');
  accounts.recordJapaneseScore(accountId,b.topic,b.score);
  return res.end('{}');
 }
 if(b.op==='japaneseAnswer'){
  const entry=japaneseEntries.get(b.entry);
  const kind=b.kind==='scene'&&entry?.scene?'scene':Number.isInteger(entry?.number)?'number':'listen';
  if(!entry||kind!==b.kind||typeof b.correct!=='boolean')return apiError(res,400,'答题记录无效');
  accounts.recordJapaneseAnswer(accountId,b.entry,b.kind,b.correct);
  return res.end('{}');
 }

 const ruleset=b.ruleset??'mleague';
 if(['leaderboard','history','statistics','savedReplay','replayAdvice','replayOverview','deleteReplay','create'].includes(b.op)
  &&(typeof ruleset!=='string'||!Object.hasOwn(matchRules,ruleset)))return apiError(res,400,'请选择有效的对局规则。');
 if(b.op==='leaderboard')return res.end(JSON.stringify({players:accounts.leaderboard(accountId,ruleset)}));
 if(b.op==='history')return res.end(JSON.stringify({matches:accounts.matches(accountId,ruleset),
  deletedReplayIds:accounts.deletedReplayIds(accountId,ruleset)}));
 if(b.op==='statistics'){
  if(!['all',50,10].includes(b.range)||!['all','practice','lan'].includes(b.mode))
   return apiError(res,400,'统计范围无效。');
  return res.end(JSON.stringify(accounts.statistics(accountId,b.mode,b.range,ruleset)));
 }
 if(b.op==='savedReplay')return sendSavedReplay(res,accountId,b.matchId,ruleset);
 if(b.op==='replayAdvice'||b.op==='replayOverview'){
  if(b.op==='replayAdvice'&&(!Number.isInteger(b.round)||b.round<0||!Number.isInteger(b.step)||b.step<0))
   return apiError(res,400,'牌谱步骤无效');
  const style=readStyle(b.style);
  const match=typeof b.matchId==='string'&&accounts.savedMatch(accountId,b.matchId);
  if(!match||match.ruleset!==ruleset)return apiError(res,404,'找不到这份牌谱');
  const result=b.op==='replayAdvice'?await replayAdvice(match,matchRules[ruleset],b.round,b.step,style,b.reveal===true)
   :await replayOverview(match,matchRules[ruleset],style,()=>res.destroyed);
  if(!res.destroyed)return res.end(JSON.stringify(result));
  return;
 }
 if(b.op==='deleteReplay'){
  if(typeof b.matchId!=='string'||!b.matchId||b.matchId.length>128)
   return apiError(res,400,'牌谱编号无效');
  if(!accounts.deleteReplay(accountId,b.matchId,ruleset))
   return apiError(res,404,'找不到这份牌谱');
  return res.end(JSON.stringify({deleted:true}));
 }

 if(desktopHome&&b.op==='releaseNotice'){
  const notice=await releaseNotice();
  const unread=notice&&!roomStore.noticeRead(accountId,notice.id);
  return res.end(JSON.stringify({notice:unread?notice:null}));
 }
 if(desktopHome&&b.op==='readNotice'){
  if(typeof b.id!=='string'||!/^[a-f0-9]{64}$/.test(b.id))throw Error('公告编号无效');
  roomStore.markNotice(accountId,b.id);
  return res.end('{}');
 }
 if(desktopHome&&b.op==='practiceStatus'){
  const saved=roomStore.practice(accountId);
  return res.end(JSON.stringify({saved:saved?{ruleset:saved.ruleset,matchId:saved.matchId}:null}));
 }
 if(desktopHome&&b.op==='continuePractice'){
  const saved=roomStore.practice(accountId);
  if(!saved||saved.matchId!==b.matchId)return apiError(res,409,'存档已更新，请返回大厅重试。');
  const existing=[...rooms.values()].find(room=>room.practice&&room.matchId===saved.matchId);
  const room=existing??{...saved,practice:true};
  if(!existing){
   do{room.code=crypto.randomInt(100000,1000000).toString()}while(rooms.has(room.code));
   room.seats[0].token=crypto.randomUUID();
   try{start(room,saved.events);}
   catch(error){room.closed=true;room.game?.stop();throw error;}
   rooms.set(room.code,room);
  }
  const seat=room.seats[0];
  return res.end(JSON.stringify({...state(room,seat),token:seat.token}));
 }
 const groupCode=b.op==='join'&&typeof b.code==='string'
  ?b.code.toUpperCase().replace(/[\s-]/g,'').replace(/O/g,'0').replace(/[IL]/g,'1'):'';
 let r=rooms.get(b.code),s;
 if(!r&&groupCode.length===9)r=[...rooms.values()].find(room=>room.groupCode?.replaceAll('-','')===groupCode);
 if(b.op==='resume'&&!b.code){
  const active=desktopHome&&activeLanRoom(accountId);
  if(!active)return res.end('{}');
  r=active;
 }
 if(b.op==='create'){
  let code;
  do{code=crypto.randomInt(100000,1000000).toString()}while(rooms.has(code));
  const practice=desktopHome&&b.practice===true;
  const address=practice?null:groupAddress;
  r={code,address,groupCode:address?groupRoomCode(code):undefined,practice,ruleset,seats:[]};
 }
 function roomClosed(message){
  res.statusCode=404;
  return res.end(JSON.stringify({error:message}));
 }
 if(!r||(r.practice&&b.op!=='create'&&(!desktopHome||r.seats[0]?.accountId!==accountId)))return roomClosed('牌桌已解散或房间已失效');
 if(r.completed)applyRankResults(r);
 if(['create','join','resume'].includes(b.op)){
  s=r.seats.find(seat=>seat.accountId===accountId);
  if(!s){
   if(b.op==='resume')return roomClosed('找不到你的座位，请返回大厅');
   if((r.game&&!r.final)||r.seats.length+(r.botStyles?.length??0)>=4)throw Error('房间已开局或已满');
   s={name:accounts.profile(accountId).nickname,accountId,token:crypto.randomUUID()};
   const seats=[...r.seats,s];
   if(r.address)roomStore.save({...r,seats});
   r.seats=seats;
   if(b.op==='create')rooms.set(r.code,r);
  }
 }else{
  s=r.seats.find(seat=>seat.accountId===accountId&&seat.token===b.token);
  if(!s){
   if(b.op==='state'){
    res.statusCode=400;
    return res.end(JSON.stringify({error:'座位凭证失效，请重新进入房间',seatLost:true}));
   }
   throw Error('座位凭证失效');
  }
 if(b.op==='savePractice'){
  if(!r.practice||!r.game||r.final||!r.game.walls.length)throw Error('当前没有可保存的本机对局。');
  const prior=roomStore.practice(accountId);
  if(prior&&prior.matchId!==r.matchId&&prior.matchId!==b.replaceId)
   return apiError(res,409,'已有其他存档，请重新确认后保存。');
  roomStore.savePractice(accountId,r);
  closeRoom(r);
  return res.end(JSON.stringify({closed:true}));
 }
 if(b.op==='leavePractice'||b.op==='dissolve'){
  if(s!==r.seats[0])throw Error('只有房主能解散牌桌');
  if(b.op==='leavePractice'?!r.practice:!r.address)throw Error('当前房间不支持此操作');
  if(r.practice&&r.matchId&&b.discard===true)roomStore.clearPractice(accountId,r.matchId);
  closeRoom(r);
  return res.end(JSON.stringify({closed:true}));
 }
 if(b.op==='leaveRoom'){
  if(r.game&&!r.final)throw Error('请在半庄结束后离开房间');
  if(r.address&&s===r.seats[0])throw Error('房主可选择解散牌桌');
  const seats=r.seats.filter(seat=>seat!==s);
  if(!seats.length)closeRoom(r);
  else{
   if(r.address)roomStore.save({...r,seats});
   r.seats=seats;
  }
  return res.end(JSON.stringify({closed:true}));
 }
 if(b.op==='returnRoom'&&r.completed?.id===b.matchId)s.returnedFrom=b.matchId;
 if(b.op==='configureBots'){
  if(s!==r.seats[0]||(r.game&&!r.final))throw Error('只有房主能在开局前设置电脑');
  if(!Array.isArray(b.styles)||b.styles.length>4-r.seats.length)throw Error('电脑玩家数量超过空座');
  const botStyles=b.styles.map(readStyle);
  if(r.address)roomStore.save({...r,botStyles});
  r.botStyles=botStyles;
 }
 if(b.op==='start'){
  if(s!==r.seats[0]||(r.game&&!r.final))throw Error('只有房主能开局');
  start(r);
 }
 if(b.op==='replay'){
  if(!r.completed)throw Error('半庄结束后才能查看牌谱');
  applyRankResults(r);
  return sendSavedReplay(res,accountId,r.completed.id,r.ruleset);
 }
 if(b.op==='act'){
  const p=s.pending;
  if(!p||p.nonce!==b.nonce||!Number.isInteger(b.i)||!p.options[b.i])throw Error('操作已过期');
  const action=p.options[b.i].reply;
  if(r.address)roomStore.append(r.code,'input',[r.seats.indexOf(s),action]);
  if(r.practice){
   r.practiceDirty=true;
   r.events.push(['input',[0,action]]);
  }
  if(action.beginRiichi){
   s.pending={...p,nonce:crypto.randomUUID(),options:declaration(r.game)};
  }else{
   s.pending=null;
   p.cb(action);
  }
 }
 }
 res.setHeader('Content-Type','application/json');res.end(JSON.stringify({...state(r,s),token:s.token}));
 }catch(e){res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:e.message}))}
}

const gameServer=http.createServer(handleRequest);

if(desktopMode){
 const host=desktopLan?process.env.RIICHI_HOST:'127.0.0.1';
 if(desktopLan&&!availableGroupHost(host)){
  console.log('ERROR:EADDRNOTAVAIL');
  process.exit(1);
 }
 for(const {events,...room} of roomStore.load()){
  if(desktopLan&&room.address!==host)continue;
  try{
   if(room.matchId)start(room,events);
   rooms.set(room.code,room);
  }catch(error){
   room.closed=true;
   console.error('恢复组网牌桌失败',room.code,error.message);
  }
 }
 gameServer.once('error',error=>{
  console.log('ERROR:'+error.code);
  process.exitCode=1;
  process.stdin.pause();
 });
 gameServer.listen(desktopLan?8787:0,host,()=>{
  console.log('http://'+host+':'+gameServer.address().port+'/');
 });
 if(!desktopLan){
  const restoreListener=()=>{
   if(groupAddress||openingGroup)return;
   const address=[...rooms.values()].find(room=>room.address)?.address;
   if(address&&availableGroupHost(address))openGroup(address).catch(()=>{});
  };
  restoreListener();
  setInterval(restoreListener,3000).unref();
 }
 // The desktop host keeps the pipe open while its window is running.
 process.stdin.resume();
 process.stdin.once('end',()=>{
  groupListener?.close();
  gameServer.close(()=>process.exit(0));
 });
}else{
 gameServer.listen(Number(process.env.PORT)||8787,listenHost);
}
