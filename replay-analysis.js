const { LeagueGame, choices } = require('./league');
const { M, base } = require('./ai/rank-features.cjs');
const { decision, logits, rankedActions, trackPublicSafety } = require('./ai');

const decisionSteps=new Set(['zimo','gangzimo','fulou','dapai','gang']);
const reactions=new Set(['dapai','gang']);
const claimKinds=new Set(['chi','pon','openKan']);
const moveAt=(events,index)=>Object.entries(events[index]??{})[0]??[];

class ReplayMismatch extends Error {
 constructor(){super('这局牌谱的原始牌山与操作记录无法对应。')}
}

class ReplayRound extends LeagueGame {
 constructor(record,rule,events,wall){
  super([],()=>{},rule,record.title);
  if(wall?.length!==136||!events[0]?.qipai)throw new ReplayMismatch();
  this.events=events;
  this.cursor=0;
  this._sync=true;
  this.kaiju(record.qijia);
  this.model.player=record.player;
  const {zhuangfeng,jushu,changbang,lizhibang,defen}=events[0].qipai;
  Object.assign(this.model,{zhuangfeng,jushu,changbang,lizhibang});
  defen.forEach((score,seat)=>{this.model.defen[(record.qijia+jushu+seat)%4]=score});
  this.qipai(new M.Shan(rule,wall));
 }

 call_players(type){this._status=type}
 notify_players(){}

 add_paipu(event){
  const [type,move]=Object.entries(event)[0];
  const [expected,data]=moveAt(this.events,this.cursor);
  if(type!==expected||['l','p','m','baojia','baopai','name'].some(key=>move[key]!==data[key])
     ||type==='qipai'&&move.shoupai.some((hand,seat)=>hand!==data.shoupai[seat]))throw new ReplayMismatch();
  this.cursor++;
  if(type==='dapai')trackPublicSafety(this.model,move,this.model.shoupai.map(hand=>hand.lizhi));
 }
}

function recordedReply(game,kind,move){
 const turn=game.model.lunban;
 if(kind==='dapai'){
  if(move.p.endsWith('*')&&!game.allow_lizhi(move.p.slice(0,-1))&&game.saikouisen)
   return [turn,{dapai:move.p.slice(0,-1),invalidRiichi:true}];
  return [turn,{dapai:move.p}];
 }
 if(kind==='gang')return [turn,{gang:move.m}];
 if(kind==='hule')return [move.l,{hule:'-'}];
 if(kind==='fulou')return [move.l,{fulou:move.m}];
 if(kind==='pingju'&&move.name==='诈立'&&['zimo','gangzimo'].includes(game._status))return [turn,{chombo:true}];
 return [];
}

function walkRound(record,rule,events,wall,visit){
 const game=new ReplayRound(record,rule,events,wall);
 for(let iteration=0;iteration<=events.length+1;iteration++){
  const type=game._status;
  if(type==='hule'||type==='pingju')return;
  const step=game.cursor-1, [kind,next]=moveAt(events,game.cursor);
  if(!next)throw new ReplayMismatch();
  const [actor,reply]=recordedReply(game,kind,next);
  if(decisionSteps.has(type)&&visit(game,type,step,kind,actor,reply)===false)return;
  game._reply=[{},{},{},{}];
  if(type==='drawReveal'){
   next.shoupai.forEach((hand,seat)=>{if(hand)game._reply[game.model.player_id[seat]]={daopai:'-'}});
  }else if(actor!==undefined)game._reply[game.model.player_id[actor]]=reply;
  game.next();
 }
 throw new ReplayMismatch();
}

function plainAction({label,reply},reaction){
 if(reply.hule)return {kind:'win',value:label};
 if(reply.gang)return {kind:'kan',value:reply.gang};
 if(reply.fulou)return {kind:label.startsWith('吃')?'chi':label.startsWith('碰')?'pon':'openKan',value:reply.fulou};
 if(reply.dapai)return {kind:'discard',value:reply.dapai.slice(0,2)};
 if(reaction)return {kind:'pass',value:''};
}

const actionKey=({kind,value})=>kind+':'+value;
function toReplayAction({kind,value}){
 return kind==='discard'||kind==='riichi'?{kind:'discard',value:value.slice(0,2)}:{kind,value};
}

function makePosition(game,seat,type){
 const options=choices(game,seat,type);
 if(!options.length)return null;
 const reaction=reactions.has(type);
 const visible=options.map(option=>plainAction(option,reaction)).filter(Boolean);
 const wins=visible.some(action=>action.kind==='win');
 const unique=[...new Map(visible.map(action=>[actionKey(action),action])).values()];
 if(wins||unique.length<2)return {seat,actions:unique,wins};
 const move=reaction?{l:game.model.lunban,p:game._dapai}:null;
 const {source,actions}=rankedActions(game,seat,type,move,options);
 if(!actions.length)return null;
 return {seat,actions:actions.map(toReplayAction),data:decision(game.model,seat,source,actions)};
}

async function rankPosition({actions,wins,data},style){
 if(wins)return actions.map(action=>({...action,weight:action.kind==='win'?1:0}))
  .sort((a,b)=>b.weight-a.weight);
 if(!data)return actions.map(action=>({...action,weight:1}));
 const scores=await logits(data,style);
 const peak=Math.max(...scores);
 const groups=new Map();
 let total=0;
 actions.forEach((action,index)=>{
  const key=actionKey(action), mass=Math.exp(scores[index]-peak);
  if(!groups.has(key))groups.set(key,{...action,weight:0});
  groups.get(key).weight+=mass;
  total+=mass;
 });
 return Array.from(groups.values(),action=>({...action,weight:action.weight/total})).sort((a,b)=>b.weight-a.weight);
}

async function replayAdvice(match,rule,roundIndex,step,style,reveal=false){
 const events=match.record.log[roundIndex];
 if(!events?.[step])throw Error('牌谱步骤无效');
 const frameType=moveAt(events,step)[0];
 if(!decisionSteps.has(frameType)&&frameType!=='kaigang')return {positions:[],choices:[]};
 const positions=[];
 walkRound(match.record,rule,events,match.walls[roundIndex],(game,type,current)=>{
  if(current>step)return false;
  if(current!==step)return;
  const viewer=game.model.player_id.indexOf(match.viewer);
  for(const seat of reveal?[viewer,...[0,1,2,3].filter(value=>value!==viewer)]:[viewer]){
   const position=makePosition(game,seat,type);
   if(position)positions.push(position);
  }
  return false;
 });
 const ranked=await Promise.all(positions.map(async position=>({
  seat:position.seat,wins:Boolean(position.wins),options:await rankPosition(position,style)
 })));
 const cuts=ranked.find(position=>position.options.some(action=>action.kind==='discard'));
 return {positions:ranked,seat:cuts?.seat,choices:(cuts?.options??[]).slice(0,3)
  .flatMap(({kind,value,weight},index)=>kind==='discard'&&weight>0?[{tile:value,weight,rank:index+1}]:[])};
}

function actualAction(game,seat,type,kind,actor,reply){
 if(actor===seat){
  if(reply.dapai)return {kind:'discard',value:reply.dapai.slice(0,2)};
  if(reply.gang)return {kind:'kan',value:reply.gang};
  if(reply.hule)return {kind:'win',value:reactions.has(type)?'荣和':'自摸'};
  if(reply.fulou){
   const digits=reply.fulou.replace(/\D/g,'').replace(/0/g,'5');
   return {kind:digits.length===4?'openKan':digits[0]===digits[1]?'pon':'chi',value:reply.fulou};
  }
 }
 // A successful call or win masks other players' replies in the replay.
 if(reactions.has(type)&&actor===undefined&&['zimo','gangzimo','pingju'].includes(kind))return {kind:'pass',value:''};
}

function countStyle(style,game,seat,position,actual){
 if(!position.wins&&position.actions.some(action=>claimKinds.has(action.kind))){
  style.callChoices++;
  if(claimKinds.has(actual.kind))style.calls++;
 }
 if(actual.kind!=='discard')return;
 const {model}=game;
 const threats=model.shoupai.flatMap((_,wind)=>wind!==seat&&game._lizhi[wind]?[wind]:[]);
 if(!threats.length)return;
 const safety=value=>threats.every(wind=>model.he[wind].find(value)||model.safeAfterReach?.[wind]?.[base(value)]);
 const cuts=position.actions.filter(action=>action.kind==='discard').map(action=>action.value);
 if(!cuts.some(safety)||cuts.every(safety))return;
 style.defenseChoices++;
 if(safety(actual.value))style.safeCuts++;
}

const emptyScore=()=>({total:0,top1:0,top2:0,top3:0});
const emptyStyle=()=>({played:0,openHands:0,riichiHands:0,callChoices:0,calls:0,defenseChoices:0,safeCuts:0});

async function replayOverview(match,rule,style,cancelled=()=>false){
 const rounds=[],half=emptyScore(),profile=emptyStyle();
 for(const [index,events] of match.record.log.entries()){
  if(cancelled())return;
  const score=emptyScore(),positions=[],misses=[];
  if(events.at(-1)?.pingju?.name==='诈立'){
   rounds.push({...score,excluded:true});
   continue;
  }
  const roundStyle=emptyStyle();
  try{
   walkRound(match.record,rule,events,match.walls[index],(game,type,step,kind,actor,reply)=>{
    const seat=game.model.player_id.indexOf(match.viewer);
    const actual=actualAction(game,seat,type,kind,actor,reply);
    if(!actual)return;
    const position=makePosition(game,seat,type);
    if(!position||new Set(position.actions.map(actionKey)).size<2)return;
    countStyle(roundStyle,game,seat,position,actual);
    positions.push({step,position,actual});
   });
  }catch(error){
   if(!(error instanceof ReplayMismatch))throw error;
   rounds.push({...score,unavailable:true});
   continue;
  }
  const seat=(match.viewer-match.record.qijia-events[0].qipai.jushu+8)%4;
  roundStyle.played=1;
  roundStyle.openHands=Number(events.some(event=>event.fulou?.l===seat));
  roundStyle.riichiHands=Number(events.some((event,i)=>event.dapai?.l===seat&&event.dapai.p.endsWith('*')
   &&!events.slice(i+1).find(next=>!next.kaigang)?.hule));
  Object.keys(profile).forEach(key=>{profile[key]+=roundStyle[key]});
  for(const {step,position,actual} of positions){
   if(cancelled())return;
   const options=await rankPosition(position,style);
   if(options.length<2)continue;
   const index=options.findIndex(action=>actionKey(action)===actionKey(actual));
   if(index<0)continue;
   score.total++;
   if(index!==0||options[index].weight===0)misses.push({step,level:index<3&&options[index].weight>0?1:2});
   if(options[index].weight>0){
    if(index===0)score.top1++;
    if(index<2)score.top2++;
    if(index<3)score.top3++;
   }
  }
  Object.keys(half).forEach(key=>{half[key]+=score[key]});
  rounds.push({...score,misses});
  await new Promise(resolve=>setImmediate(resolve));
 }
 return {rounds,half,profile};
}

module.exports={replayAdvice,replayOverview};
