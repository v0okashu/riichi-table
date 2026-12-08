const M = require('./engine');
const leagueRule = M.rule({'順位点':['50.0','10.0','-10.0','-30.0'],'連風牌は2符':true,'途中流局あり':false,'流し満貫あり':false,'ノーテン宣言あり':true,'最大同時和了数':1,'トビ終了あり':false,'オーラス止めあり':false,'延長戦方式':0,'カンドラ後乗せ':false,'ツモ番なしリーチあり':true,'リーチ後暗槓許可レベル':1,'ダブル役満あり':false,'数え役満あり':false,'切り上げ満貫あり':true});
// Regular Saikouisen rules (not Classic), including articles 39, 47, 49 and 52.
const saikouisenRule = M.rule({...leagueRule,
 '配給原点':30000,'順位点':['30.0','10.0','-10.0','-30.0'],'赤牌':{m:0,p:0,s:0},
 '役満パオあり':false,'終局時の供託を残す':true
});
const matchRules = {mleague:leagueRule,saikouisen:saikouisenRule};

// Use tenths of a league point so three-way tie rounding is deterministic.
function settle(scores, dealer, sticks, rule=leagueRule) {
 const order=[0,1,2,3].map(i=>(dealer+i)%4).sort((a,b)=>scores[b]-scores[a]);
 const bonuses=rule['順位点'].map(points=>Math.round(Number(points)*10));
 const points=[], adjusted=[...scores];
 if(rule['終局時の供託を残す'])sticks=0;
 for(let start=0;start<4;){
  let end=start+1;
  while(end<4 && scores[order[end]]===scores[order[start]])end++;
  const count=end-start,total=bonuses.slice(start,end).reduce((a,b)=>a+b);
  const base=Math.floor(total/count);
  for(let i=start;i<end;i++){
   const id=order[i],offset=i-start;
   if(start===0)adjusted[id]+=sticks*(Math.floor(10/count)+(offset<10%count?1:0))*100;
   points[id]=((adjusted[id]-30000)/100+base+(offset<total-base*count?1:0))/10;
  }
  start=end;
 }
 return {points,adjusted};
}
class LeagueGame extends M.Game {
 effects=[];
 sequence=0;
 record(kind,seat){
  this.effects.push({seq:++this.sequence,kind,seat});
  if(this.effects.length>24)this.effects.shift();
 }
 penalties=[0,0,0,0];
 walls=[];
 invalidRiichi=new Set();
 lastStepAt=performance.now();
 replayDelayMs=0;
 get rule(){return this._rule;}
 get saikouisen(){return this.rule===saikouisenRule;}
 qipai(shan){
  const savedWall=this.savedWalls?.[this.walls.length];
  if(this.replaying&&!savedWall)throw Error('无法恢复牌山');
  shan??=new M.Shan(this._rule,savedWall);
  const wall=shan.snapshot();
  if(!savedWall)this.saveWall?.(wall);
  this.walls.push(wall);
  this.effects=[];
  this.invalidRiichi.clear();
  this.roundStart={points:[...this.model.defen],sticks:this.model.lizhibang};
  super.qipai(shan);
 }
 add_paipu(move){
  if(move.pingju?.name==='诈立'&&this.chomboSeats)move.pingju.chomboSeats=[...this.chomboSeats];
  super.add_paipu(move);
  const timings=this._paipu.replayDelays??=[];
  const round=this._paipu.log.length-1;
  (timings[round]??=[]).push(this._sync&&!this.restoredDelays?null:this.replayDelayMs);
  this.replayDelayMs=0;
 }
 addReplayDelay(delayMs){
  // One logged frame can cover several engine steps, such as the end of a round.
  if(!Number.isSafeInteger(delayMs)||delayMs<0)this.replayDelayMs=null;
  else if(this.replayDelayMs!==null)this.replayDelayMs+=delayMs;
 }
 next(){
  if(!this._sync&&!this._stop&&this._status!=='jieju'&&this._reply.filter(Boolean).length===4){
   const now=performance.now();
   const delayMs=Math.round(now-this.lastStepAt);
   this.lastStepAt=now;
   this.saveStep?.(this._status,this._reply,delayMs);
   this.addReplayDelay(delayMs);
  }
  super.next();
 }
 delay(callback,timeout){
  if(this.restoredDelays)this.restoredDelays.push(callback);
  else super.delay(callback,timeout);
 }
 call_players(type,messages,timeout){
  if(type!=='drawReveal'||!this.saikouisen||this.replaying)
   return super.call_players(type,messages,timeout);
  this._status=type;
  const replies=this._reply=[];
  const prompt=seat=>{
   if(this._stop||this._reply!==replies||seat===4)return;
   const id=this.model.player_id[seat];
   this._players[id].action(messages[seat],reply=>{
    this.reply(id,reply);
    prompt(seat+1);
   });
  };
  setTimeout(()=>prompt(0),0);
 }
 revealedAtDraw(seat){
  if(!this.saikouisen||this._status!=='drawReveal')return;
  const reply=this.get_reply(seat);
  const hand=this.model.shoupai[seat];
  if(reply&&(hand.lizhi||reply.daopai))return hand.toString().split(',')[0];
 }
 get_gang_mianzi(seat){
  const options=super.get_gang_mianzi(seat);
  const hand=this.model.shoupai[this.model.lunban];
  if(!this.saikouisen||seat!=null||!hand.lizhi||!options?.length)return options;
  const before=hand.clone().dapai(hand._zimo);
  if(M.Util.xiangting(before)!==0)return [];
  const patterns=(shoupai,kan)=>M.Util.tingpai(shoupai).flatMap(tile=>
   M.Util.hule_mianzi(shoupai,tile+'_').map(melds=>
    tile+':'+melds.map(meld=>meld===kan?meld.slice(0,-1):meld).sort().join(',')
   )
  ).sort().join('|');
  const original=patterns(before);
  return options.filter(kan=>patterns(hand.clone().gang(kan),kan)===original);
 }
 restore(dealer,steps,walls){
  this.savedWalls=walls;
  this.restoredDelays=[];
  this._sync=true;
  try{
   this.replaying=steps.length>0;
   this.kaiju(dealer);
   for(const [index,[status,replies,delayMs]] of steps.entries()){
    if(this._status!==status)throw Error(`牌局进度不一致（第 ${index+1} 步，${this._status} / ${status}）`);
    this.replaying=index<steps.length-1;
    this._reply=replies;
    this.addReplayDelay(delayMs);
    this.next();
    while(this.restoredDelays.length)this.restoredDelays.shift()();
   }
  }finally{
   this._sync=false;
   this.replaying=false;
   this.savedWalls=null;
   this.restoredDelays=null;
   this.lastStepAt=performance.now();
  }
  this._timeout_id=setTimeout(()=>this.next(),0);
 }
 reply_zimo(){
  const seat=this.model.lunban,reply=this.get_reply(seat);
  if(this.saikouisen&&reply.invalidRiichi&&this.get_dapai().includes(reply.dapai)){
   this.invalidRiichi.add(seat);
   return this.delay(()=>this.dapai(reply.dapai+'*'));
  }
  if(!reply.chombo)return super.reply_zimo();
  this.penalizeRiichi([seat]);
 }
 pingju(name,hands){
  if(!name&&this.invalidRiichi.size)return this.penalizeRiichi([...this.invalidRiichi]);
  super.pingju(name,hands);
 }
 penalizeRiichi(seats){
  for(const seat of seats)this.penalties[this.model.player_id[seat]]+=20;
  this.model.defen.splice(0,4,...this.roundStart.points);
  this.model.lizhibang=this.roundStart.sticks;
  this.chomboSeats=seats;
  super.pingju('诈立');
 }
 reply_pingju(){
  if(!this.chomboSeats)return super.reply_pingju();
  this.chomboSeats=null;
  this.delay(()=>this.qipai(),0);
 }
 reply_dapai(){
  const before=this.model.lizhibang,seat=this.model.lunban;
  super.reply_dapai();
  if(this.model.lizhibang>before)this.record('stick',seat);
 }
 jieju(){
  this.leagueResult=settle(this.model.defen,this.model.qijia,this.model.lizhibang,this.rule);
  this.leagueResult.points=this.leagueResult.points.map((points,id)=>points-this.penalties[id]);
  super.jieju(this.saikouisen?this.leagueResult.points:undefined);
 }
}
function choices(g,l,type){
 const own=l===g.model.lunban, list=[];
 const add=(label,reply)=>list.push({label,reply});
 if(own && (['zimo','gangzimo'].includes(type)||type==='fulou'&&!g._gang)){
  if(type!=='fulou'){
   if(g.allow_hule()) add('自摸',{hule:'-'});
   for(const m of g.get_gang_mianzi()||[]) add('杠 '+m,{gang:m});
   if(g.model.shan.paishu && g.allow_lizhi())add('立直',{beginRiichi:true});
  }
  for(const p of g.get_dapai()){
   const locked=g.model.shoupai[l].lizhi;
   add(locked?'继续摸切':'打 '+p,{dapai:p});
  }
 }
 if(!own && (type==='dapai'||type==='gang'&&!/^.[0-9]{4}$/.test(g._gang))){
  if(g.allow_hule(l)) add('荣和',{hule:'-'});
  if(type==='dapai'){
   for(const [label,fn] of [['吃','get_chi_mianzi'],['碰','get_peng_mianzi'],['杠','get_gang_mianzi']])
    for(const m of g[fn](l)||[]) add(label+' '+m,{fulou:m});
  }
  if(list.length)add('过',{});
 }
 if(type==='drawReveal' && M.Game.allow_no_daopai(g.rule,g.model.shoupai[l],g.model.shan.paishu)){
  add('公开听牌',{daopai:'-'});
  add('盖牌（按未听牌结算）',{});
 }
 if(['hule','pingju'].includes(type))add('继续', {});
 return list;
}
module.exports={LeagueGame,settle,leagueRule,matchRules,choices};


