const assert=require('node:assert/strict');
const M=require('./engine');
const {analyze,grade,tileCounts,tileTypes,modes,drillRequest,drillOrder,levelSize}=require('./drills');
const {openAccounts}=require('./accounts');
const bank=require('./drill-bank.json');

const code=tile=>tile[1]+tile[0];
const normal=tile=>tile.replace('0','5');
const shanten=hand=>M.Util.xiangting(new M.Shoupai(hand));
const draws=(hand,seen,goal)=>tileTypes.flatMap(tile=>{
 const count=4-(seen.get(tile)??0);
 return count>0&&shanten([...hand,tile])===goal?[[tile,count]]:[];
});

const paymentCases=new Map();
for(const mode of modes){
 const unlocked={drillProgress:()=>({[mode]:200}),isDrillFavorite:()=>false};
 const ordered=bank[mode].map((_,index)=>drillRequest(unlocked,1,{op:'drillQuestion',mode,index}));
 const difficulty=ordered.map(entry=>entry.difficulty);
 assert.deepEqual(difficulty.slice(0,5),[1,2,3,3,5]);
 assert.deepEqual(difficulty.slice(45,50),[3,3,4,5,6]);
 assert.equal(difficulty.at(-1),10);
 const ordinals=new Map(bank[mode].map(({id,...question},index)=>[JSON.stringify(question),index]));
 const ranks=ordered.map(entry=>ordinals.get(JSON.stringify(entry.question)));
 assert.equal(new Set(ranks).size,200);
 for(let i=0;i<ranks.length;i++){
  if(i%5)assert(ranks[i]>=ranks[i-1]&&difficulty[i]>=difficulty[i-1]);
  if(i>=5)assert(ranks[i]>=ranks[i-5]&&difficulty[i]>=difficulty[i-5]);
 }
 for(let i=0;i<difficulty.length;i+=5)assert(difficulty[i]<difficulty[i+4]);
 if(mode==='discard'){
  for(let start=0;start<ordered.length;start+=levelSize){
   const byShanten=ordered.slice(start,start+levelSize).map(entry=>entry.shanten).sort();
   assert.deepEqual(byShanten,[1,2,2,2,2]);
  }
 }
 const keys=new Set();
 assert.equal(bank[mode].length,200);
 for(const question of bank[mode]){
  assert(!('visible' in question));
  const {hand,melds=[],win,tsumo,seat,dora=[],ura=[]}=question;
  const key=mode==='flush'?hand.map(tile=>normal(tile)[1]).join(''):JSON.stringify([hand.map(normal),melds,win]);
  assert(!keys.has(key));
  keys.add(key);
  const meldTiles=melds.flatMap(meld=>[...meld.matchAll(/\d/g)].map(([n])=>meld[0]+n));
  const held=[...hand,...meldTiles,...(win?[win]:[]),...dora,...ura];
  const seen=tileCounts(held);
  for(const [tile,count] of seen){
   assert(count<=4);
   if(tile[0]!=='z'&&tile[1]==='5'){
    assert(held.filter(p=>p===tile).length<=3);
    assert(held.filter(p=>p===tile[0]+'0').length<=1);
   }
  }
  const solution=analyze(mode,question);
  assert(solution);
  if(mode==='score'){
   assert.equal(hand.length+meldTiles.length,13);
   for(const meld of melds)assert(M.Shoupai.valid_mianzi(meld));
   const [han,fu]=solution.numbers;
   const raw=fu*2**(2+han);
   const base=han>=11?6000:han>=8?4000:han>=6?3000:raw===1920?2000:Math.min(raw,2000);
   const round100=points=>Math.ceil(points/100)*100;
   const payments=tsumo?(seat?[round100(base),round100(base*2)]:[round100(base*2)]):[round100(base*(seat?4:6))];
   assert.deepEqual(solution.numbers.slice(2),payments);
   assert(grade(mode,solution,{numbers:solution.numbers.map(String)}));
   const type=Number(tsumo)+':'+Number(seat===0);
   paymentCases.set(type,(paymentCases.get(type)??0)+1);
   continue;
  }
  const initial=mode==='discard'?solution.shanten:{flush:0,efficiency:1}[mode];
  assert.equal(shanten(hand),initial);
  assert.equal(hand.length,mode==='discard'?14:13);
  if(mode==='discard'){
   const options=[...new Set(hand.map(normal))].flatMap(tile=>{
    const rest=hand.slice();
    rest.splice(rest.findIndex(p=>normal(p)===tile),1);
    if(shanten(rest)!==initial)return [];
    const entries=draws(rest,seen,initial-1);
    const total=entries.reduce((sum,[,count])=>sum+count,0);
    return [{tile,entries,total}];
   }).sort((a,b)=>b.total-a.total);
   const best=options.filter(option=>option.total===options[0].total);
   assert.deepEqual(solution.options,options);
   assert.deepEqual(solution.tiles,best.map(({tile})=>tile));
   assert(options.length>best.length&&best[0].total>0);
   for(const tile of solution.tiles)assert(grade(mode,solution,{tiles:code(tile)}));
  }else{
   assert.deepEqual(solution.entries,draws(hand,seen,initial-1));
   if(mode==='flush')assert(grade(mode,solution,{tiles:solution.tiles.map(tile=>tile[1]).reverse().join('')}));
   else{
    const answer={kinds:String(solution.tiles.length),total:String(solution.total)};
    assert(grade(mode,solution,answer));
    assert.equal(grade(mode,solution,{...answer,kinds:String(solution.tiles.length+1)}),false);
    assert.equal(grade(mode,solution,{...answer,total:String(solution.total+1)}),false);
    assert.throws(()=>grade(mode,solution,{...answer,kinds:answer.kinds+'种'}));
   }
  }
 }
}
const retiredIndex=bank.discard.findIndex(question=>question.id!==undefined);
const retainedIndex=bank.discard.findIndex(question=>question.id===undefined);
const savedIds=[retiredIndex,retainedIndex,bank.discard[retiredIndex].id];
const homework={drillProgress:()=>({discard:200}),drillFavorites:()=>savedIds.map(bank_index=>({mode:'discard',bank_index}))};
assert.deepEqual(drillRequest(homework,1,{op:'drillFavorites'}).favorites.map(({index})=>index),
 [retainedIndex,retiredIndex].map(bankIndex=>drillOrder.findIndex(entry=>entry.bankIndex===bankIndex)));
assert.deepEqual([...paymentCases.values()],[50,50,50,50]);
assert(bank.score.filter(question=>question.melds.length).length>20);
assert.throws(()=>grade('flush',{tiles:['m1']},{tiles:'一'}));
assert.throws(()=>grade('discard',{tiles:['z7']},{tiles:'8z'}));
assert.throws(()=>grade('score',{numbers:[1,40,1300]},{numbers:['1','40符','1300']}));

async function verifyAnswerFeedback(){
 const accounts=openAccounts(':memory:');
 const {profile:{id}}=await accounts.authenticate('register',{username:'drill_test',nickname:'测试',password:'a-test-password'});
 const request=(op,index,answer)=>drillRequest(accounts,id,{op,mode:'flush',index,answer});
 const correctFor=question=>analyze('flush',question).tiles.map(tile=>tile[1]).join('');
 const first=request('drillQuestion',0);
 const correct=correctFor(first.question);
 const wrong={tiles:correct==='1'?'2':'1'};

 assert.equal(first.levelComplete,false);
 assert.deepEqual(request('drillAnswer',0,wrong),{correct:false,solved:0,remaining:2});
 assert.throws(()=>request('drillAnswer',0,{tiles:'一'}));
 assert.deepEqual(request('drillAnswer',0,wrong),{correct:false,solved:0,remaining:1});
 assert.throws(()=>request('drillQuestion',1),/尚未解锁/);
 const third=request('drillAnswer',0,wrong);
 assert.equal(third.remaining,0);
 assert.deepEqual(third.solution,analyze('flush',first.question));
 assert.equal(third.solved,0);

 for(let index=0;index<5;index++){
  const {question,levelComplete}=request('drillQuestion',index);
  assert.equal(levelComplete,false);
  const answer=request('drillAnswer',index,{tiles:correctFor(question)});
  assert.equal(answer.correct,true);
  assert.equal(answer.solved,index+1);
 }
 assert.equal(request('drillQuestion',0).levelComplete,true);
 assert.equal(request('drillQuestion',4).levelComplete,true);
 assert.equal(request('drillQuestion',5).levelComplete,false);
 assert.deepEqual(request('drillAnswer',0,wrong),{correct:false,solved:5,remaining:2});
}

verifyAnswerFeedback().then(()=>{
 console.log('Verified 800 questions, difficulty, tile availability, scoring, level completion and delayed answer feedback.');
}).catch(error=>{console.error(error);process.exitCode=1});
