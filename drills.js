const M = require('./engine');
const { leagueRule } = require('./league');
const bank = require('./drill-bank.json');

const modes=['flush','efficiency','score','discard'];
const levelSize=5;
const revealAfter=3;
const regularLevels=40;
const challengeLevels=20;
const challengeStart=regularLevels*levelSize;
const firstLevel=[1,2,3,3,5];
const tenthLevel=[3,3,4,5,6];
const lastLevel=[7,8,8,9,10];
const drillOrder=Array.from({length:challengeStart},(_,index)=>{
 const level=Math.floor(index/levelSize),slot=index%levelSize;
 const [start,end,fraction]=level<=9
  ?[firstLevel[slot],tenthLevel[slot],level/9]
  :[tenthLevel[slot],lastLevel[slot],(level-9)/(regularLevels-10)];
 return {index,weight:start+(end-start)*fraction};
}).sort((a,b)=>a.weight-b.weight).reduce((order,{index,weight},bankIndex)=>{
 order[index]={bankIndex,difficulty:Math.floor(weight)};
 return order;
},[]);
const challengePatterns=[[8,8,9,9,10],[8,9,9,10,10],[8,8,9,10,10]];
for(let level=0;level<challengeLevels;level++){
 for(const difficulty of challengePatterns[level%challengePatterns.length])
  drillOrder.push({difficulty,bankIndex:drillOrder.length});
}
const indexByMode=Object.fromEntries(modes.map(mode=>[mode,new Map(
 drillOrder.flatMap(({bankIndex},index)=>bank[mode][bankIndex]?[[bank[mode][bankIndex].id??bankIndex,index]]:[])
)]));
const priorIndexes=Object.fromEntries(modes.map(mode=>[mode,new Map(drillOrder.flatMap(({bankIndex},index)=>{
 const question=bank[mode][bankIndex];
 return (question?.previousIds??(question?.previousId==null?[]:[question.previousId])).map(id=>[id,index]);
}))]));
const tileTypes=Array.from('mpsz',suit=>Array.from({length:suit==='z'?7:9},(_,i)=>suit+(i+1))).flat();
const normal=tile=>tile.replace('0','5');
const handShanten=hand=>M.Util.xiangting(new M.Shoupai(hand));

function tileCounts(tiles){
 const counts=new Map();
 for(const tile of tiles){
  const type=normal(tile);
  counts.set(type,(counts.get(type)??0)+1);
 }
 return counts;
}

function acceptance(hand,seen){
 return M.Util.tingpai(new M.Shoupai(hand)).map(tile=>[tile,4-(seen.get(tile)??0)]).filter(([,count])=>count>0);
}

const sum=entries=>entries.reduce((total,[,count])=>total+count,0);

function analyze(mode,question){
 const {hand,melds=[]}=question;
 if(mode==='score'){
  const {win,tsumo,round,seat,riichi,dora,ura}=question;
  const base=new M.Shoupai(hand).toString();
  const shoupai=M.Shoupai.fromString([base,...melds].join(','));
  if(tsumo)shoupai.zimo(win);
  const result=M.Util.hule(shoupai,tsumo?null:win+'+',M.Util.hule_param({
   rule:leagueRule,menfeng:seat,zhuangfeng:round,lizhi:riichi?1:0,baopai:dora,fubaopai:ura
  }));
  if(!result?.fanshu||!result.defen||result.damanguan)return null;
  const pays=tsumo?(seat?[-result.fenpei[seat===1?2:1],-result.fenpei[0]]:[-result.fenpei[1]]):[result.defen];
  return {numbers:[result.fanshu,result.fu,...pays],yaku:result.hupai};
 }
 const seen=tileCounts(hand);
 if(mode!=='discard'){
  const entries=acceptance(hand,seen);
  return {tiles:entries.map(([tile])=>tile),entries,total:sum(entries)};
 }
 const shanten=handShanten(hand);
 const options=[...seen.keys()].flatMap(tile=>{
  const rest=hand.slice();
  rest.splice(rest.findIndex(p=>normal(p)===tile),1);
  if(handShanten(rest)!==shanten)return [];
  const entries=acceptance(rest,seen);
  return [{tile,entries,total:sum(entries)}];
 }).sort((a,b)=>b.total-a.total);
 const best=options.filter(option=>option.total===options[0]?.total);
 return {tiles:best.map(option=>option.tile),best,options,shanten};
}

function grade(mode,solution,answer){
 const number=value=>{
  const text=typeof value==='string'?value.trim().normalize('NFKC'):'';
  if(!/^\d{1,6}$/.test(text))throw Error('数字格请只填数字。');
  return Number(text);
 };
 if(mode==='score'){
  if(!Array.isArray(answer?.numbers)||answer.numbers.length!==solution.numbers.length)throw Error('请填写每一个数字格。');
  return answer.numbers.map(number).every((value,i)=>value===solution.numbers[i]);
 }
 if(mode==='efficiency'){
  const kinds=number(answer?.kinds);
  const total=number(answer?.total);
  return kinds===solution.tiles.length&&total===solution.total;
 }
 const compact=typeof answer?.tiles==='string'?answer.tiles.normalize('NFKC').toLowerCase().replace(/\s/g,''):'';
 const parsed=mode==='flush'?[...compact]:compact.match(/[1-9][mpsz]/g)??[];
 const valid=mode==='flush'?/^[1-9]{1,9}$/.test(compact):parsed.join('')===compact&&parsed.every(tile=>tileTypes.includes(tile[1]+tile[0]));
 if(!valid||!parsed.length||new Set(parsed).size!==parsed.length||(mode==='discard'&&parsed.length!==1))
  throw Error(mode==='flush'?'请填不重复的数字 1–9。':'请用 1m、2p、3s、1z 这样的牌编码，每种牌填一次。');
 if(mode==='discard')return solution.tiles.includes(parsed[0][1]+parsed[0][0]);
 const tiles=solution.tiles.map(tile=>tile[1]);
 return parsed.length===tiles.length&&parsed.every(tile=>tiles.includes(tile));
}

function completedDrills(accounts,accountId){
 const {prefixes,solved}=accounts.drillProgress(accountId);
 const completed=Object.fromEntries(modes.map(mode=>[mode,new Set(
  Array.from({length:Math.min(prefixes[mode]??0,bank[mode].length)},(_,i)=>i)
 )]));
 for(const {mode,bank_index} of solved){
  const index=indexByMode[mode]?.get(bank_index)??priorIndexes[mode]?.get(bank_index);
  if(index!=null)completed[mode].add(index);
 }
 return completed;
}

function isLevelComplete(completed,index){
 const start=index-index%levelSize;
 for(let i=start;i<start+levelSize;i++)if(!completed.has(i))return false;
 return true;
}

function drillRequest(accounts,accountId,{op,mode,index,answer,favorite}){
 if(op==='drillProgress'){
  const completed=completedDrills(accounts,accountId);
  const progress=Object.fromEntries(modes.map(mode=>[mode,completed[mode].size]));
  return {progress,levelSize,total:bank.flush.length,challengeStart,
   completed:Object.fromEntries(modes.map(mode=>[mode,[...completed[mode]]]))};
 }
 if(op==='drillFavorites'){
  const favorites=accounts.drillFavorites(accountId).flatMap(({mode,bank_index})=>{
   if(!modes.includes(mode))return [];
   const index=indexByMode[mode].get(bank_index);
   return index==null?[]:[{mode,index}];
  });
  return {favorites};
 }
 if(!modes.includes(mode)||!Number.isInteger(index)||index<0||index>=bank[mode].length)
  throw Error('找不到这道题。');
 const {bankIndex}=drillOrder[index];
 const {id=bankIndex,previousId,previousIds,visible,...question}=bank[mode][bankIndex];
 if(op==='drillQuestion'){
  const levelComplete=isLevelComplete(completedDrills(accounts,accountId)[mode],index);
  const shanten=mode==='discard'?handShanten(question.hand):undefined;
  return {question,levelComplete,shanten,favorite:accounts.isDrillFavorite(accountId,mode,id)};
 }
 if(op==='drillFavorite'){
  if(typeof favorite!=='boolean')throw Error('收藏状态无效。');
  accounts.setDrillFavorite(accountId,mode,id,favorite);
  return {favorite};
 }
 const solution=analyze(mode,question);
 const correct=grade(mode,solution,answer);
 if(correct){
  accounts.solveDrill(accountId,mode,id);
  const completed=completedDrills(accounts,accountId)[mode];
  return {correct,solution,solved:completed.size,completed:[...completed],levelComplete:isLevelComplete(completed,index)};
 }
 const solved=completedDrills(accounts,accountId)[mode].size;
 const remaining=revealAfter-accounts.recordDrillMiss(accountId,mode,id,revealAfter);
 return remaining?{correct,solved,remaining}:{correct,solved,remaining,solution};
}

module.exports={drillRequest,analyze,grade,tileCounts,tileTypes,modes,drillOrder,levelSize,challengeStart};
