const fs=require('node:fs');
const path=require('node:path');
const M=require('./engine');
const {analyze,tileCounts,tileTypes,modes,drillOrder,levelSize,challengeStart:bankSize}=require('./drills');

let seed=0x715e2026;
function random(max){
 seed=(Math.imul(seed,1664525)+1013904223)>>>0;
 return Math.floor(seed/4294967296*max);
}
const pick=items=>items[random(items.length)];
const take=items=>items.splice(random(items.length),1)[0];
const suits=[...'mps'];
const numbers=suit=>tileTypes.filter(tile=>tile[0]===suit);
const deck=tileTypes.flatMap(tile=>[tile,tile,tile,tile]);
const legal=tiles=>[...tileCounts(tiles).values()].every(count=>count<=4);
const sortHand=hand=>hand.sort((a,b)=>tileTypes.indexOf(a.replace('0','5'))-tileTypes.indexOf(b.replace('0','5')));

function complete(pool,suitPool,tripletBias=3){
 const pair=pick(pool);
 const hand=[pair,pair],melds=[];
 for(let trial=0;melds.length<4&&trial<60;trial++){
  const triplet=pick(pool);
  const suit=pick(suitPool),start=1+random(7);
  const meld=random(10)<tripletBias?[triplet,triplet,triplet]:[suit+start,suit+(start+1),suit+(start+2)];
  if(legal([...hand,...meld])){melds.push(meld);hand.push(...meld);}
 }
 return melds.length===4?{hand,melds}:null;
}

function sevenPairs(){
 const choices=tileTypes.slice();
 return Array.from({length:7},()=>{const tile=take(choices);return [tile,tile];}).flat();
}

function unseen(tiles){
 const pool=deck.slice();
 for(const tile of tiles)pool.splice(pool.indexOf(tile.replace('0','5')),1);
 return pool;
}

function fixture(mode,variant,shanten){
 if(mode==='flush'){
  const suit=pick(suits);
  const shape=complete(numbers(suit),[suit],variant%6);
  if(!shape)return null;
  take(shape.hand);
  return {hand:sortHand(shape.hand)};
 }
 const open=mode==='score'&&random(4)===0;
 const suit=pick(suits),style=mode==='score'?random(open?3:9):variant%9;
 const pool=style===0?numbers(suit):style===1?[...numbers(suit),...numbers('z')]:tileTypes;
 const shape=complete(pool,style<=1?[suit]:suits,style===2?8:3);
 if(!shape)return null;
 if(mode==='score'){
  const tsumo=variant>=2,seat=variant%2?1+random(3):0;
  const melds=[];
  if(open){
   const meld=take(shape.melds);
   for(const tile of meld)shape.hand.splice(shape.hand.indexOf(tile),1);
   melds.push(meld[0][0]+meld.map(tile=>tile[1]).join('')+'-');
  }else if(random(7)===0)shape.hand=sevenPairs();
  const all=[...shape.hand,...melds.flatMap(meld=>[...meld.matchAll(/\d/g)].map(([n])=>meld[0]+n))];
  const pool=unseen(all);
  const win=take(shape.hand);
  const riichi=!melds.length&&random(3)!==0;
  return {hand:sortHand(shape.hand),melds,win,tsumo,seat,round:random(2),riichi,
   dora:[take(pool)],ura:riichi?[take(pool)]:[]};
 }
 const hand=style===3?sevenPairs():shape.hand;
 const poolBeforeDiscards=unseen(hand);
 const toReplace=shanten===1?1+random(3):3+random(3);
 for(let i=0;i<toReplace;i++)take(hand);
 const poolAfterDiscards=unseen(hand);
 const replacementPool=mode==='efficiency'?poolAfterDiscards:poolBeforeDiscards;
 while(hand.length<(mode==='efficiency'?13:14))hand.push(take(replacementPool));
 if(!legal(hand)||M.Util.xiangting(new M.Shoupai(hand))!==shanten)return null;
 return {hand:sortHand(hand)};
}

function difficulty(mode,q,a){
 const counts=[...tileCounts(q.hand).values()];
 const repeats=counts.reduce((sum,n)=>sum+(n-1)**2,0);
 if(mode==='flush')return a.tiles.length*4+repeats/10;
 if(mode==='efficiency')return a.tiles.length*2+repeats/20;
 if(mode==='score'){
  const [han,fu]=a.numbers;
  return a.yaku.length*4+(q.melds.length?3:0)+(q.tsumo?2:0)+fu/50+han/20;
 }
 const near=a.options.filter(option=>option.total>=(a.best[0].total-4)).length;
 return near*3+a.best[0].entries.length+a.options.length/20;
}

function addRedFives(q,mode){
 for(const suit of suits){
  const five=suit+'5',red=suit+'0';
  const spots=[];
  for(const list of [q.hand,q.dora,q.ura])list?.forEach((tile,i)=>{
   if(tile===five)spots.push(()=>{list[i]=red;});
  });
  if(q.win===five)spots.push(()=>{q.win=red;});
  q.melds?.forEach((meld,i)=>{
   if(meld[0]!==suit)return;
   for(const digit of meld.slice(1))if(digit==='5')spots.push(()=>{q.melds[i]=meld.replace('5','0');});
  });
  if(spots.length===4||(spots.length&&mode==='score'&&random(5)===0))pick(spots)();
 }
}

const handKey=q=>q.hand.map(tile=>tile.replace('0','5')).join('');
const questionKey=(mode,q)=>mode==='flush'?q.hand.map(tile=>tile[1]).join('')
 :mode==='score'?JSON.stringify([handKey(q),q.melds.map(m=>m.replace(/0/g,'5')),q.win.replace('0','5')]):handKey(q);
const usefulDiscard=answer=>answer.options.length>=2&&answer.best.length<answer.options.length&&answer.best[0]?.total>0;

function collect(mode,count,seen,{shanten=1,scoreVariant}={}){
 const questions=[];
 for(let trial=0;questions.length<count&&trial<20000;trial++){
  const q=fixture(mode,scoreVariant??trial,shanten);
  if(!q)continue;
  const key=questionKey(mode,q);
  if(seen.has(key))continue;
  addRedFives(q,mode);
  const answer=analyze(mode,q);
  if(!answer||mode==='flush'&&!answer.tiles.length||mode==='efficiency'&&!answer.total||
     mode==='discard'&&!usefulDiscard(answer))continue;
  questions.push({q,rank:difficulty(mode,q,answer)});
  seen.add(key);
 }
 if(questions.length!==count)throw Error('Could not fill '+mode+' question bank');
 return questions;
}

const byDifficulty=questions=>questions.sort((a,b)=>a.rank-b.rank).map(({q})=>q);

function addOneShanten(existing){
 const slots=[];
 for(let start=0;start<bankSize;start+=levelSize){
  const indices=drillOrder.slice(start,start+levelSize).map(({bankIndex})=>bankIndex);
  const flat=indices.filter(index=>!usefulDiscard(analyze('discard',existing[index])));
  slots.push(...(flat.length?flat:[indices[1+(start/levelSize)%3]]));
 }
 slots.sort((a,b)=>a-b);
 const replacement=byDifficulty(collect('discard',slots.length,new Set(existing.map(handKey)),{shanten:1}));
 const result=existing.slice();
 slots.forEach((slot,index)=>{result[slot]={...replacement[index],id:bankSize+index};});
 return result;
}

function createBank(){
 const bank={};
 for(const mode of modes){
  const seen=new Set();
  if(mode==='score'){
   const cases=[0,1,2,3].flatMap(scoreVariant=>collect(mode,bankSize/4,seen,{scoreVariant}));
   bank[mode]=byDifficulty(cases);
  }else{
   const shanten=mode==='discard'?2:1;
   const questions=byDifficulty(collect(mode,bankSize,seen,{shanten}));
   bank[mode]=mode==='discard'?addOneShanten(questions):questions;
  }
 }
 return bank;
}

function compoundHand(mode){
 const primary=pick(suits),secondary=pick(suits.filter(suit=>suit!==primary));
 const suitPool=random(6)<2?[primary]:[primary,primary,secondary,...(random(4)===0?suits:[])];
 const tilePool=suitPool.flatMap(numbers).concat(random(3)===0?numbers('z'):[]);
 const shape=complete(tilePool,suitPool,2+random(4));
 if(!shape)return null;
 const hand=shape.hand;
 for(let i=0,n=2+random(3);i<n;i++)take(hand);
 while(hand.length<(mode==='efficiency'?13:14)){
  const connections=hand.flatMap(tile=>{
   if(tile[0]==='z')return [tile];
   const rank=+tile[1],suit=tile[0];
   return [-2,-1,0,1,2].map(offset=>rank+offset).filter(n=>n>=1&&n<=9).map(n=>suit+n);
  }).filter(tile=>hand.filter(value=>value===tile).length<4);
  if(!connections.length)return null;
  hand.push(pick(connections));
 }
 const counts=tileCounts(hand);
 // Singletons must connect to an adjacent or gapped sequence, or have a duplicate.
 if([...counts].some(([tile,n])=>n===1&&(tile[0]==='z'||![-2,-1,1,2]
  .some(offset=>counts.has(tile[0]+(+tile[1]+offset))))))return null;
 const overlaps=suits.some(suit=>Array.from({length:6},(_,start)=>{
  const region=[1,2,3,4].map(offset=>counts.get(suit+(start+offset))??0);
  return region.filter(Boolean).length>=3&&region.reduce((sum,n)=>sum+n,0)>=5;
 }).some(Boolean));
 if(!overlaps||M.Util.xiangting(new M.Shoupai(hand))!==1)return null;
 return {hand:sortHand(hand)};
}

function complexDiscard(solution,target){
 if(!usefulDiscard(solution)||solution.options.length<(target>=9?5:4))return false;
 const [best]=solution.best;
 if(best.entries.length<(target>=9?6:target>=8?5:4))return false;
 const types=new Set(best.entries.map(([tile])=>tile));
 return solution.options.some(option=>option.tile!==best.tile
  &&best.total-option.total<=(target===10?3:target>=8?5:7)
  &&option.entries.some(([tile])=>!types.has(tile)));
}

function highFuHand(){
 const round=random(2),seat=random(4),tsumo=random(2)===0;
 const heavy=tileTypes.filter(tile=>/[19z]/.test(tile));
 const triplets=2+random(2),kanCount=1+random(3);
 const closed=random(3)!==0,tiles=[],melds=[];
 const tripletPool=heavy.slice();
 for(let i=0;i<triplets;i++){
  const tile=take(tripletPool);
  const kan=i<kanCount;
  if(kan||(!closed&&i===0))melds.push(tile[0]+tile[1].repeat(kan?4:3)+(closed||kan&&random(2)===0?'':pick(['-','=','+'])));
  else tiles.push(tile,tile,tile);
 }
 while((tiles.length/3+melds.length)<4){
  const suit=pick(suits),rank=1+random(7);
  tiles.push(suit+rank,suit+(rank+1),suit+(rank+2));
 }
 const pair=pick(random(2)===0?[...'567',String(round+1),String(seat+1)].map(n=>'z'+n):tileTypes);
 tiles.push(pair,pair);
 return finishScoreHand(tiles,melds,round,seat,tsumo);
}

function finishScoreHand(tiles,melds,round,seat,tsumo,{winningTile,forceRiichi=false,withDora=false}={}){
 const held=[...tiles,...melds.flatMap(meld=>[...meld.matchAll(/\d/g)].map(([n])=>meld[0]+n))];
 if(!legal(held))return null;
 const pool=unseen(held);
 const indicatorCount=1+melds.filter(meld=>meld.replace(/\D/g,'').length===4).length;
 const riichi=melds.every(meld=>!/[+=-]/.test(meld))&&(forceRiichi||random(3)===0);
 const selected=winningTile==null?random(tiles.length):tiles.indexOf(winningTile);
 const [win]=tiles.splice(selected,1);
 // Most examples isolate fu. Draw occasional live indicators to vary the han.
 const isDora=tile=>held.includes(M.Shan.zhenbaopai(tile));
 const dora=[];
 if(withDora){
  const useful=pool.filter(isDora);
  if(!useful.length)return null;
  const indicator=pick(useful);
  pool.splice(pool.indexOf(indicator),1);
  dora.push(indicator);
 }
 const safeIndicators=pool.filter(tile=>!isDora(tile)||!withDora&&random(8)===0);
 if(safeIndicators.length<indicatorCount*(riichi?2:1)-dora.length)return null;
 while(dora.length<indicatorCount)dora.push(take(safeIndicators));
 const ura=riichi?Array.from({length:indicatorCount},()=>take(safeIndicators)):[];
 return {hand:sortHand(tiles),melds,win,tsumo,seat,round,riichi,dora,ura};
}

const scoreTargets={
 5:[[1,40],[2,50],[3,50]],
 6:[[2,60],[1,60],[3,60]],
 7:[[1,70],[2,60],[2,70],[3,60]]
};

function challengeSlots(mode){
 const threshold={efficiency:5,score:5,discard:6,flush:Infinity}[mode];
 return drillOrder.map(({bankIndex,difficulty},index)=>({bankIndex,difficulty,index}))
  .filter(({index,difficulty})=>index>=bankSize||difficulty>=threshold)
  .filter(({difficulty})=>mode!=='score'||difficulty<8);
}

function addChallenges(mode,existing){
 const slots=challengeSlots(mode);
 const result=existing.slice(0,bankSize);
 const seen=new Set(existing.map(q=>questionKey(mode,q)));
 const groups=new Map();
 for(const slot of slots){
  if(!groups.has(slot.difficulty))groups.set(slot.difficulty,[]);
  groups.get(slot.difficulty).push(slot);
 }
 // Fill the strictest groups first so the lower groups cannot use up rare shapes.
 for(const [target,positions] of [...groups].sort(([a],[b])=>b-a)){
  const questions=[];
  const wanted=mode==='score'?scoreTargets[target]:undefined;
  for(let i=0;i<positions.length;i++){
   const spec=wanted?.[i%wanted.length];
   let found;
   for(let attempt=0;attempt<80000;attempt++){
    const q=mode==='score'?(random(5)===0?fixture(mode,random(4),1):highFuHand())
     :mode==='flush'?fixture(mode,attempt,0):compoundHand(mode);
    if(!q)continue;
    addRedFives(q,mode);
    const solution=analyze(mode,q);
    if(!solution)continue;
    if(spec&&(solution.numbers[0]!==spec[0]||solution.numbers[1]!==spec[1]))continue;
    if(mode==='flush'&&solution.tiles.length<target-5)continue;
    if(mode==='efficiency'&&solution.tiles.length<(target>=8?target-3:4))continue;
    if(mode==='discard'&&!complexDiscard(solution,target))continue;
    const key=questionKey(mode,q);
    if(seen.has(key))continue;
    seen.add(key);
    found={q,rank:difficulty(mode,q,solution)};
    break;
   }
   if(!found)throw Error('Could not fill '+mode+' difficulty '+target+' '+(spec??'')+' at '+i);
   questions.push(found);
  }
  const ordered=byDifficulty(questions);
  positions.forEach(({index,bankIndex},i)=>{
   const q=ordered[i];
   result[bankIndex]=index>=bankSize?{...q,id:1000+bankIndex}
    :{...q,id:2000+bankIndex,previousId:existing[bankIndex].previousId??existing[bankIndex].id??bankIndex};
  });
  console.log(mode+' difficulty '+target+': '+questions.length);
 }
 return result;
}

const mixedScorePatterns={
 8:['pc','pk','pa','ck','ca'],
 9:['pck','pca','pka','cka'],
 10:['pcka','ppck','ppca','pckk','pck','pca','pka','cka']
};
const yaochu=tile=>tile[0]==='z'||tile[1]==='1'||tile[1]==='9';
const yaochuTiles=tileTypes.filter(yaochu);
const middleTiles=tileTypes.filter(tile=>!yaochu(tile));

function mixedScoreHand(pattern,valueWait){
 const round=random(2),seat=random(4),tsumo=random(2)===0;
 const honors=[...'567',String(round+1),String(seat+1)].map(n=>'z'+n);
 const tiles=[],melds=[],groups=new Set();
 const kinds=[true,false,...Array.from({length:pattern.length-2},()=>random(2)===0)];
 for(const role of pattern){
  const terminal=take(kinds);
  const candidates=(terminal?yaochuTiles:middleTiles).filter(tile=>!groups.has(tile));
  const valueSets=candidates.filter(tile=>honors.includes(tile));
  const tile=pick(valueSets.length&&random(3)!==0?valueSets:candidates);
  groups.add(tile);
  if(role==='c')tiles.push(tile,tile,tile);
  else melds.push(tile[0]+tile[1].repeat(role==='p'?3:4)+(role==='a'?'':pick(['+','=','-'])));
 }
 for(let i=pattern.length;i<4;i++){
  const suit=pick(suits),rank=1+random(7);
  tiles.push(suit+rank,suit+(rank+1),suit+(rank+2));
 }
 const pairPool=(valueWait||random(3)===0?honors:tileTypes).filter(tile=>!groups.has(tile));
 if(!pairPool.length)return null;
 const pair=pick(pairPool);
 tiles.push(pair,pair);
 return finishScoreHand(tiles,melds,round,seat,tsumo,{winningTile:valueWait?pair:undefined});
}

function scoreShapes({hand,melds,win,tsumo}){
 const shoupai=M.Shoupai.fromString([new M.Shoupai(hand).toString(),...melds].join(','));
 if(tsumo)shoupai.zimo(win);
 return M.Util.hule_mianzi(shoupai,tsumo?null:win+'+');
}

function scoreShapesFit(question,count,valuedPairWait){
 const {round,seat}=question;
 const shapes=scoreShapes(question);
 return shapes.length>0&&shapes.every(([pair,...blocks])=>{
  // A triplet completed by ron scores as open, even if it is in the hand.
  const sets=blocks.flatMap(block=>{
   const digits=block.replace(/\D/g,'');
   if(!/^(\d)\1{2,3}$/.test(digits))return [];
   return [{role:digits.length+(/[+=-]/.test(block)?'open':'closed'),terminal:yaochu(block)}];
  });
  const classes=new Set(sets.map(({role,terminal})=>role+terminal));
  const roles=new Set(sets.map(({role})=>role));
  return classes.size===count&&roles.size>=Math.min(count,3)
   &&sets.some(set=>set.terminal)&&sets.some(set=>!set.terminal)
   &&(!valuedPairWait||(pair.endsWith('!')&&['z5','z6','z7','z'+(round+1),'z'+(seat+1)].includes(pair.slice(0,2))));
 });
}

function addMixedScore(existing){
 const result=existing.slice();
 const seen=new Set(existing.map(q=>questionKey('score',q)));
 for(const target of [8,9,10]){
  const slots=drillOrder.filter(({difficulty})=>difficulty===target);
  const patterns=mixedScorePatterns[target];
  for(const [index,{bankIndex}] of slots.entries()){
   const pattern=patterns[index%patterns.length];
   const valueWait=target===10&&pattern.length===3;
   const prior=existing[bankIndex];
   const id=3000+bankIndex;
   if(prior?.id===id)continue;
   for(let attempts=0;attempts<10000;attempts++){
    const q=mixedScoreHand(pattern,valueWait);
    if(!q)continue;
    addRedFives(q,'score');
    const key=questionKey('score',q);
    if(seen.has(key)||!scoreShapesFit(q,valueWait?3:pattern.length,valueWait))continue;
    const solution=analyze('score',q);
    if(!solution||solution.numbers[0]>3)continue;
    const previousIds=Array.from(new Set([...(prior?.previousIds??[]),prior?.previousId,prior?.id??(prior?bankIndex:null)]
     .filter(value=>value!=null)));
    result[bankIndex]={...q,id,...(previousIds.length?{previousIds}:{})};
    seen.add(key);
    break;
   }
   if(result[bankIndex]?.id!==id)throw Error('Could not fill mixed score '+target+' '+pattern+' at '+bankIndex);
  }
  console.log('mixed score difficulty '+target+': '+slots.length);
 }
 return result;
}

const scoreRecipes={
 sanshoku:{roles:'a',sequences:'same',wait:'inside',yaku:'三色同順'},
 chanta:{roles:'pa',sets:'outer',sequences:'edge',pair:'value',wait:'inside',yaku:'混全帯幺九'},
 junchan:{roles:'ck',sets:'terminal',sequences:'edge',pair:'terminal',wait:'inside',yaku:'純全帯幺九'},
 sanankou:{roles:'caa',pair:'value',wait:'inside',tsumo:false,yaku:'三暗刻'},
 sankantsu:{roles:'kaa',pair:'value',wait:'inside',yaku:'三槓子'},
 toitoi:{roles:'pcak',pair:'value',wait:'pair',yaku:'対々和'},
 tanyao:{roles:'pca',sets:'middle',sequences:'middle',pair:'middle',wait:'inside',yaku:'断幺九'},
 riichi:{roles:'ca',pair:'value',wait:'inside',forceRiichi:true,yaku:'立直'},
 dora:{roles:'a',pair:'value',wait:'pair',tsumo:true,withDora:true,yaku:'ドラ'},
 closedRon:{roles:'ca',pair:'value',wait:'inside',tsumo:false,forceRiichi:true,yaku:'立直'},
 selfTanki:{roles:'pca',pair:'value',wait:'pair',tsumo:true}
};
const advancedScorePlan={
 8:[[1,70],'sanshoku','chanta','tanyao','closedRon','dora','selfTanki',[2,80],'riichi'],
 9:[[1,80],'junchan','sanankou','toitoi','closedRon','tanyao','sanshoku','selfTanki','dora',[3,90],'chanta'],
 10:[[1,90],'sankantsu',[1,100],'sanankou','closedRon',[2,110],'sankantsu','toitoi','selfTanki','sanshoku',[3,110],'junchan','dora','riichi']
};
const terminals=yaochuTiles.filter(tile=>tile[0]!=='z');

function recipeScoreHand(recipe){
 const {roles,sets,sequences,pair,wait,forceRiichi,withDora}=recipe;
 const round=random(2),seat=random(4),tsumo=recipe.tsumo??(random(2)===0);
 const valueTiles=[...new Set([...'567',String(round+1),String(seat+1)])].map(n=>'z'+n);
 const tiles=[],melds=[],used=new Set();
 const setPool={outer:yaochuTiles,terminal:terminals,middle:middleTiles}[sets];
 for(const [index,role] of [...roles].entries()){
  const choices=(setPool??(index%2===0?yaochuTiles:middleTiles)).filter(tile=>!used.has(tile));
  const tile=pick(choices);
  used.add(tile);
  if(role==='c')tiles.push(tile,tile,tile);
  else melds.push(tile[0]+tile[1].repeat(role==='p'?3:4)+(role==='a'?'':pick(['+','=','-'])));
 }
 const sameStart=1+random(7);
 let inside;
 for(let i=0;i<4-roles.length;i++){
  const suit=sequences==='same'?suits[i]:pick(suits);
  const rank=sequences==='same'?sameStart:sequences==='edge'?pick([1,7]):sequences==='middle'?2+random(5):1+random(7);
  tiles.push(suit+rank,suit+(rank+1),suit+(rank+2));
  inside=suit+(rank+1);
 }
 const pairPool={value:valueTiles,terminal:terminals,middle:middleTiles}[pair]??tileTypes;
 const eyes=pick(pairPool.filter(tile=>!used.has(tile)));
 tiles.push(eyes,eyes);
 return finishScoreHand(tiles,melds,round,seat,tsumo,{
  winningTile:wait==='pair'?eyes:inside,forceRiichi,withDora
 });
}

function addAdvancedScore(existing){
 const result=existing.slice();
 const seen=new Set(existing.map(q=>questionKey('score',q)));
 for(const target of [8,9,10]){
  // Stagger the substitutions so each tier keeps a mix of its earlier shapes.
  const slots=drillOrder.filter(({difficulty})=>difficulty===target).filter((_,index)=>index%4===1||index%4===2);
  const plan=advancedScorePlan[target];
  for(const [index,{bankIndex}] of slots.entries()){
   const spec=plan[index%plan.length];
   const recipe=scoreRecipes[spec];
   const prior=existing[bankIndex];
   const id=4000+bankIndex;
   if(prior.id===id)continue;
   for(let attempt=0;attempt<120000;attempt++){
    const q=recipe?recipeScoreHand(recipe):highFuHand();
    if(!q)continue;
    addRedFives(q,'score');
    const key=questionKey('score',q);
    if(seen.has(key))continue;
    const solution=analyze('score',q);
    if(!solution)continue;
    const [han,fu]=solution.numbers;
    if(recipe){
     if(fu<40||han>6||recipe.yaku&&!solution.yaku.some(y=>y.name===recipe.yaku))continue;
     if(recipe.withDora&&solution.yaku.some(y=>!['門前清自摸和','ドラ'].includes(y.name)))continue;
     const shapes=scoreShapes(q);
     if(!shapes.every(([pair,...blocks])=>recipe.wait==='pair'?pair.endsWith('!')
      :blocks.some(block=>/^[mps]\d\d[+_]!\d$/.test(block))))continue;
    }else if(han!==spec[0]||fu!==spec[1])continue;
    const previousIds=[...new Set([...(prior.previousIds??[]),prior.previousId,prior.id??bankIndex]
     .filter(value=>value!=null))];
    result[bankIndex]={...q,id,previousIds};
    seen.add(key);
    break;
   }
   if(result[bankIndex].id!==id)throw Error('Could not fill advanced score '+target+' '+spec+' at '+bankIndex);
  }
  console.log('advanced score difficulty '+target+': '+slots.length);
 }
 return result;
}

const output=path.join(__dirname,'drill-bank.json');
const bank=process.argv.includes('--update-existing')
 ?JSON.parse(fs.readFileSync(output,'utf8'))
 :createBank();
if(process.argv.includes('--update-existing')){
 for(const mode of modes)bank[mode]=bank[mode].map(({visible,...question})=>question);
 if(!bank.discard.some(question=>question.id!==undefined))bank.discard=addOneShanten(bank.discard);
}
for(const mode of modes){
 if(bank[mode].length===bankSize){
  bank[mode]=addChallenges(mode,bank[mode]);
  if(mode==='score')bank.score=addAdvancedScore(addMixedScore(bank.score));
 }
 else if(bank[mode].length!==drillOrder.length)throw Error('Unexpected question bank size for '+mode);
}
if(process.argv.includes('--refresh-mixed-score'))bank.score=addMixedScore(bank.score);
if(process.argv.includes('--refresh-advanced-score'))bank.score=addAdvancedScore(bank.score);
const lines=Object.entries(bank).map(([mode,questions])=>'  '+JSON.stringify(mode)+': [\n'+
 questions.map(q=>'    '+JSON.stringify(q)).join(',\n')+'\n  ]');
fs.writeFileSync(output,'{\n'+lines.join(',\n')+'\n}\n');
