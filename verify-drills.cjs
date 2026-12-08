const assert=require('node:assert/strict');
const M=require('./engine');
const {analyze,grade,tileCounts,tileTypes,modes,drillRequest,drillOrder,levelSize,challengeStart}=require('./drills');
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
const scoreExamples=new Set();
const mixedFu=new Map([[8,new Set()],[9,new Set()],[10,new Set()]]);
const mixedRoles=new Map([[8,new Set()],[9,new Set()],[10,new Set()]]);
const advancedYaku=new Set(),advancedContexts=new Set();
const advancedCounts={8:0,9:0,10:0};
let doraAndTsumo=false;
let allFourTypes=0,valuablePairWaits=0;
const challengeSize=100;
const total=challengeStart+challengeSize;
const byBank=Object.fromEntries(drillOrder.map((entry,index)=>[entry.bankIndex,{...entry,index}]));
const hasFloat=hand=>{
 const counts=tileCounts(hand);
 return [...counts].some(([tile,n])=>n===1&&(tile[0]==='z'||![-2,-1,1,2]
  .some(offset=>counts.has(tile[0]+(+tile[1]+offset)))));
};
const difficulty=drillOrder.map(entry=>entry.difficulty);
assert.equal(drillOrder.length,total);
assert.equal(challengeStart/levelSize,40);
assert.deepEqual(difficulty.slice(0,5),[1,2,3,3,5]);
assert.deepEqual(difficulty.slice(45,50),[3,3,4,5,6]);
assert.deepEqual([8,9,10].map(n=>difficulty.slice(challengeStart).filter(d=>d===n).length),[33,34,33]);
for(let start=0;start<total;start+=levelSize){
 const level=difficulty.slice(start,start+levelSize);
 assert.deepEqual(level,level.slice().sort((a,b)=>a-b));
 if(start>=challengeStart)assert.deepEqual([...new Set(level)],[8,9,10]);
}
for(const mode of modes){
 const fresh={drillProgress:()=>({prefixes:{},solved:[]}),isDrillFavorite:()=>false};
 const ordered=bank[mode].map((_,index)=>drillRequest(fresh,1,{op:'drillQuestion',mode,index}));
 assert(ordered.every(entry=>!entry.levelComplete&&!('difficulty' in entry)
  &&!('previousId' in entry.question)&&!('previousIds' in entry.question)));
 assert.equal(new Set(drillOrder.map(({bankIndex})=>bank[mode][bankIndex].id??bankIndex)).size,total);
 const keys=new Set();
 assert.equal(bank[mode].length,total);
 for(const [bankIndex,question] of bank[mode].entries()){
  const {difficulty,index}=byBank[bankIndex];
  assert(!('visible' in question));
  const {hand,melds=[],win,tsumo,seat,dora=[],ura=[]}=question;
  const key=mode==='flush'?hand.map(tile=>normal(tile)[1]).join('')
   :JSON.stringify([hand.map(normal),melds.map(meld=>meld.replace(/0/g,'5')),win&&normal(win)]);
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
   const kans=melds.filter(meld=>meld.replace(/\D/g,'').length===4).length;
   assert.equal(hand.length+3*melds.length,13);
   assert.equal(dora.length,1+kans);
   assert.equal(ura.length,question.riichi?1+kans:0);
   if(question.riichi)assert(melds.every(meld=>!/[+=-]/.test(meld)));
   for(const meld of melds)assert(M.Shoupai.valid_mianzi(meld));
   const [han,fu]=solution.numbers;
   const advanced=question.id>=4000;
   if(difficulty>=5){
    assert(han>=1&&han<=(advanced?6:3));
    if(difficulty<8)assert(fu>=[40,60,60][difficulty-5]);
    scoreExamples.add([difficulty,han,fu].join(':'));
   }
   if(difficulty>=8)mixedFu.get(difficulty).add(fu);
   if(advanced){
    advancedCounts[difficulty]++;
    const yaku=solution.yaku.map(y=>y.name);
    for(const name of yaku)advancedYaku.add(name);
    if(yaku.length===2&&yaku.includes('ドラ')&&yaku.includes('門前清自摸和'))doraAndTsumo=true;
    const {round}=question;
    const winHand=M.Shoupai.fromString([new M.Shoupai(hand).toString(),...melds].join(','));
    if(tsumo)winHand.zimo(win);
    const shapes=M.Util.hule_mianzi(winHand,tsumo?null:win+'+');
    const closed=melds.every(meld=>!/[+=-]/.test(meld));
    for(const [pair,...blocks] of shapes){
     const valuePair=['z5','z6','z7','z'+(round+1),'z'+(seat+1)].includes(pair.slice(0,2));
     const inside=blocks.some(block=>/^[mps]\d\d[+_]!\d$/.test(block));
     if(valuePair&&closed&&!tsumo&&inside)advancedContexts.add('门前荣和、役牌雀头、坎张');
     if(valuePair&&tsumo&&pair.endsWith('!'))advancedContexts.add('自摸、役牌雀头、单骑');
    }
   }
   if(difficulty>=8&&!advanced){
    const {round,win}=question;
    const winHand=M.Shoupai.fromString([new M.Shoupai(hand).toString(),...melds].join(','));
    if(tsumo)winHand.zimo(win);
    const shapes=M.Util.hule_mianzi(winHand,tsumo?null:win+'+');
    assert(shapes.length);
    for(const [pair,...blocks] of shapes){
     const types=new Set(),roles=new Set(),classes=new Set();
     for(const block of blocks){
      const set=block.match(/^([mpsz])(\d)\2\2(?:[+=-]?\2)?(?:[_+=-]!?)?$/);
      if(!set)continue;
      const simple=set[1]!=='z'&&set[2]!=='1'&&set[2]!=='9';
      const kind=block.replace(/\D/g,'').length===4?'杠':'刻';
      const visibility=/[+=-]/.test(block)?'明':'暗';
      types.add(simple?'中张':'幺九');
      roles.add(visibility+kind);
      classes.add(visibility+kind+simple);
     }
     assert.equal(types.size,2);
     assert(roles.size>=(difficulty===8?2:3));
     for(const role of roles)mixedRoles.get(difficulty).add(role);
     if(difficulty<10)assert.equal(classes.size,difficulty-6);
     else if(classes.size===3){
      assert(pair.endsWith('!'));
      assert(['z5','z6','z7','z'+(round+1),'z'+(seat+1)].includes(pair.slice(0,2)));
      valuablePairWaits++;
     }else{
      assert.equal(classes.size,4);
      if(roles.size===4)allFourTypes++;
     }
    }
   }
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
   if(difficulty>=6){
    assert.equal(solution.shanten,1);
    assert(!hasFloat(hand));
    const [best]=solution.best;
    const bestDraws=new Set(best.entries.map(([tile])=>tile));
    assert(solution.options.some(option=>option.tile!==best.tile
     &&best.total-option.total<=(difficulty===10?3:difficulty>=8?5:7)
     &&option.entries.some(([tile])=>!bestDraws.has(tile))));
   }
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
   if(mode==='flush'){
    if(index>=challengeStart)assert(solution.tiles.length>=difficulty-5);
    assert(grade(mode,solution,{tiles:solution.tiles.map(tile=>tile[1]).reverse().join('')}));
   }
   else{
    if(difficulty>=5){
     assert(!hasFloat(hand));
     assert(solution.tiles.length>=(difficulty>=8?difficulty-3:4));
    }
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
const homework={drillFavorites:()=>savedIds.map(bank_index=>({mode:'discard',bank_index}))};
assert.deepEqual(drillRequest(homework,1,{op:'drillFavorites'}).favorites.map(({index})=>index),
 [retainedIndex,retiredIndex].map(bankIndex=>drillOrder.findIndex(entry=>entry.bankIndex===bankIndex)));
const legacy={
 drillProgress:()=>({prefixes:{flush:6},solved:[{mode:'flush',bank_index:drillOrder[2].bankIndex},{mode:'flush',bank_index:drillOrder[199].bankIndex}]}),
 isDrillFavorite:()=>false
};
assert.deepEqual(drillRequest(legacy,1,{op:'drillProgress'}).completed.flush,[0,1,2,3,4,5,199]);
assert.equal(drillRequest(legacy,1,{op:'drillQuestion',mode:'flush',index:0}).levelComplete,true);
assert.equal(drillRequest(legacy,1,{op:'drillQuestion',mode:'flush',index:199}).levelComplete,false);
const updated=bank.score.findIndex(question=>question.previousId!=null);
const solvedOriginal={
 drillProgress:()=>({prefixes:{},solved:[{mode:'score',bank_index:bank.score[updated].previousId}]}),
 drillFavorites:()=>[{mode:'score',bank_index:bank.score[updated].previousId}]
};
assert.deepEqual(drillRequest(solvedOriginal,1,{op:'drillProgress'}).completed.score,[byBank[updated].index]);
assert.deepEqual(drillRequest(solvedOriginal,1,{op:'drillFavorites'}).favorites,[]);
const renewed=bank.score.findIndex(question=>question.previousIds?.length===2);
const solvedBeforeBothUpdates={
 drillProgress:()=>({prefixes:{},solved:bank.score[renewed].previousIds.map(bank_index=>({mode:'score',bank_index}))})
};
assert.deepEqual(drillRequest(solvedBeforeBothUpdates,1,{op:'drillProgress'}).completed.score,[byBank[renewed].index]);
const revised=bank.score.findIndex(question=>question.previousIds?.length===3);
const solvedBeforeAdvancedUpdate={
 drillProgress:()=>({prefixes:{},solved:bank.score[revised].previousIds.map(bank_index=>({mode:'score',bank_index}))})
};
assert.deepEqual(drillRequest(solvedBeforeAdvancedUpdate,1,{op:'drillProgress'}).completed.score,[byBank[revised].index]);
assert.equal(paymentCases.size,4);
assert([...paymentCases.values()].every(count=>count>=20));
assert(scoreExamples.has('6:2:60'));
for(const sample of ['8:2:80','9:3:90','10:1:90','10:1:100','10:2:110','10:3:110'])assert(scoreExamples.has(sample));
assert.deepEqual(advancedCounts,{8:25,9:21,10:17});
for(const yaku of ['立直','三色同順','三槓子','混全帯幺九','純全帯幺九','三暗刻','対々和','断幺九','ドラ'])
 assert(advancedYaku.has(yaku));
assert(doraAndTsumo);
assert.deepEqual([...advancedContexts].sort(),['自摸、役牌雀头、单骑','门前荣和、役牌雀头、坎张']);
for(const n of [8,9,10]){
 assert.equal(mixedRoles.get(n).size,4);
 assert(mixedFu.get(n).has(50)&&mixedFu.get(n).has(60));
}
assert(allFourTypes>0&&valuablePairWaits>0);
assert(bank.score.filter(question=>question.melds.length).length>20);
assert.throws(()=>grade('flush',{tiles:['m1']},{tiles:'一'}));
assert.throws(()=>grade('discard',{tiles:['z7']},{tiles:'8z'}));
assert.throws(()=>grade('score',{numbers:[1,40,1300]},{numbers:['1','40符','1300']}));

async function verifyAnswerFeedback(){
 const accounts=openAccounts(':memory:');
 const {profile:{id}}=await accounts.authenticate('register',{username:'drill_test',nickname:'测试',password:'a-test-password'});
 const request=(op,index,answer)=>drillRequest(accounts,id,{op,mode:'flush',index,answer});
 const correctFor=question=>analyze('flush',question).tiles.map(tile=>tile[1]).join('');
 const last=total-1;
 const lastQuestion=request('drillQuestion',last);
 assert.equal(lastQuestion.levelComplete,false);
 assert.throws(()=>request('drillQuestion',total),/找不到/);
 assert.equal(drillRequest(accounts,id,{op:'drillFavorite',mode:'flush',index:last,favorite:true}).favorite,true);
 assert.deepEqual(request('drillFavorites').favorites,[{mode:'flush',index:last}]);
 const first=request('drillQuestion',0);
 const correct=correctFor(first.question);
 const wrong={tiles:correct==='1'?'2':'1'};

 assert.equal(first.levelComplete,false);
 assert.deepEqual(request('drillAnswer',0,wrong),{correct:false,solved:0,remaining:2});
 assert.throws(()=>request('drillAnswer',0,{tiles:'一'}));
 assert.deepEqual(request('drillAnswer',0,wrong),{correct:false,solved:0,remaining:1});
 assert.equal(request('drillQuestion',1).levelComplete,false);
 const third=request('drillAnswer',0,wrong);
 assert.equal(third.remaining,0);
 assert.deepEqual(third.solution,analyze('flush',first.question));
 assert.equal(third.solved,0);
 const late=request('drillAnswer',last,{tiles:correctFor(lastQuestion.question)});
 assert.equal(late.solved,1);
 assert.deepEqual(late.completed,[last]);
 assert.equal(late.levelComplete,false);

 for(const [prior,index] of [2,0,4,1,3].entries()){
  const {question,levelComplete}=request('drillQuestion',index);
  assert.equal(levelComplete,false);
  const answer=request('drillAnswer',index,{tiles:correctFor(question)});
  assert.equal(answer.correct,true);
  assert.equal(answer.solved,prior+2);
  assert.equal(answer.levelComplete,prior===4);
 }
 assert.equal(request('drillQuestion',0).levelComplete,true);
 assert.equal(request('drillQuestion',4).levelComplete,true);
 assert.equal(request('drillQuestion',5).levelComplete,false);
 assert.equal(request('drillAnswer',last,{tiles:correctFor(lastQuestion.question)}).solved,6);
 assert.deepEqual(request('drillAnswer',0,wrong),{correct:false,solved:6,remaining:2});
}

verifyAnswerFeedback().then(()=>{
 console.log('Verified 1,200 questions, challenge difficulty, compound shapes, fu and payments, favorites, level completion and delayed feedback.');
}).catch(error=>{console.error(error);process.exitCode=1});
