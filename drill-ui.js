const drill=el('drill');
const drillModes={
 flush:{name:'清一色听牌',prompt:'找出这手清一色牌形的所有待牌。',format:'填写所有待牌的数字 1–9，例如 147。顺序任意。'},
 efficiency:{name:'一向听进张',prompt:'能让这手牌进入听牌的进张共有几种、几枚？',format:'两格都只填数字。例如 6 种 20 枚，依次填 6 和 20。'},
 score:{name:'番符与打点',prompt:'按 M.LEAGUE 规则算出番数、符数和支付点数。',format:'每格只填数字。番数按实际役和宝牌加总，符数填写计分所用的符数。'},
 discard:{name:'进向何切题',prompt:'判断摸牌后的一向听或两向听牌形，选择剩余进张枚数最多的切牌。',format:'只填一个牌编码，例如 1m。并列最优时，填任一张即可。'}
};
const tileCode=tile=>tile[1]+tile[0];
const codeKey='m 万、p 筒、s 索、z 字牌。1z–7z 依次是东、南、西、北、白、发、中。赤五也填 5。';
let drillStatus;

function drillPage(title,backLabel,back){
 drill.innerHTML='<div class="top"><h2 tabindex="-1">'+title+'</h2><button type="button" class="secondary">'+backLabel+'</button></div><div class="panel drill-content"></div>';
 const heading=drill.querySelector('h2');
 drill.querySelector('.top button').onclick=back;
 heading.focus();
 return drill.querySelector('.drill-content');
}

async function showDrills(){
 if(!profile)return;
 el('lobby').hidden=true;
 drill.hidden=false;
 const panel=drillPage('闯关练习','返回大厅',()=>{
  drill.hidden=true;
  drill.replaceChildren();
  if(st)render();
  else{el('lobby').hidden=false;el('open-drill').focus();}
 });
 panel.textContent='正在读取练习进度…';
 try{
  const status=await requestAccountData('drillProgress');
  if(!panel.isConnected)return;
  drillStatus=status;
  panel.innerHTML='<div class="drill-overview"><p>每类 '+status.total/status.levelSize+' 关，每关 '+status.levelSize+' 题，可任选关卡练习。</p><button type="button" class="secondary" id="drill-favorites">收藏题目</button></div><div class="drill-modes">'
   +Object.entries(drillModes).map(([mode,{name,prompt}])=>'<button type="button" class="secondary" data-drill-mode="'+mode+'"><strong>'+name+'</strong><span>'+prompt+'</span><small>'+(status.progress[mode]??0)+' / '+status.total+' 题</small></button>').join('')+'</div>';
  panel.querySelectorAll('[data-drill-mode]').forEach(button=>button.onclick=()=>showDrillLevels(button.dataset.drillMode));
  el('drill-favorites').onclick=showDrillFavorites;
 }catch(error){if(panel.isConnected)panel.textContent=error.message;}
}

function drillPosition(index){
 const {levelSize}=drillStatus;
 return '第 '+(Math.floor(index/levelSize)+1)+' 关 · 第 '+(index%levelSize+1)+' / '+levelSize+' 题';
}

async function showDrillFavorites(){
 const panel=drillPage('收藏题目','返回题型',showDrills);
 panel.textContent='正在读取收藏…';
 try{
  const {favorites}=await requestAccountData('drillFavorites');
  if(!panel.isConnected)return;
  if(!favorites.length){panel.textContent='点击题目右上角的星星，即可在这里重做。';return;}
  favorites.sort((a,b)=>a.mode.localeCompare(b.mode)||a.index-b.index);
  panel.innerHTML='<div class="drill-modes">'+favorites.map(({mode,index},i)=>
   '<button type="button" class="secondary" data-favorite="'+i+'"><strong>'+drillModes[mode].name+'</strong><small>'
   +drillPosition(index)+'</small></button>').join('')+'</div>';
  panel.querySelectorAll('[data-favorite]').forEach(button=>button.onclick=()=>{
   const {mode,index}=favorites[Number(button.dataset.favorite)];
   showDrillQuestion(mode,index,true);
  });
 }catch(error){if(panel.isConnected)panel.textContent=error.message;}
}

function firstDrillQuestion(mode,start){
 const {levelSize,completed}=drillStatus;
 for(let i=start;i<start+levelSize;i++)if(!completed[mode].includes(i))return i;
 return start;
}

function showDrillLevels(mode){
 const panel=drillPage(drillModes[mode].name,'返回题型',showDrills);
 const {levelSize,total,progress,completed,challengeStart}=drillStatus;
 const solved=progress[mode]??0;
 const levels=(start,end)=>Array.from({length:(end-start)/levelSize},(_,index)=>{
  const first=start+index*levelSize,level=first/levelSize;
  const done=completed[mode].filter(index=>index>=first&&index<first+levelSize).length;
  const status=done===levelSize?'已通关':done?done+' / '+levelSize+' 题':'待开始';
  return '<button type="button" class="secondary" data-level="'+level+'">第 '+(level+1)+' 关<small>'+status+'</small></button>';
 }).join('');
 panel.innerHTML='<p>已完成 '+solved+' / '+total+' 题</p><div class="drill-levels">'+levels(0,challengeStart)+'</div>'
  +'<section class="drill-challenges" aria-labelledby="drill-challenges-title"><h3 id="drill-challenges-title">高难挑战</h3>'
  +'<div class="drill-levels">'+levels(challengeStart,total)+'</div></section>';
 panel.querySelectorAll('[data-level]').forEach(button=>button.onclick=()=>{
  const start=Number(button.dataset.level)*levelSize;
  showDrillQuestion(mode,firstDrillQuestion(mode,start));
 });
}

const drillTiles=tiles=>'<div class="drill-tiles">'+tiles.map(tile).join('')+'</div>';
const numberBox=(label,name='numbers')=>'<label><input type="text" inputmode="numeric" maxlength="6" name="'+name+'" autocomplete="off" aria-label="'+label+'" required><span>'+label+'</span></label>';
function drillMeldGroup(meld){
 // In a five kan the red face must be visible to count every han from the question.
 const concealedRedFive=/^[mps][05]{4}$/.test(meld)&&meld.includes('0');
 return meldGroup(concealedRedFive?meld[0]+'5055':meld);
}
function scoreLabels(q){
 return ['番','符',...(q.tsumo?q.seat?['闲家各付点','亲家付点']:['三家各付点']:['点'])];
}
function questionMarkup(mode,q,canSkip,shanten){
 const info=drillModes[mode];
 const hand='<div class="drill-row"><b>手牌</b>'+drillTiles(q.hand)+'</div>';
 const melds=q.melds?.length?'<div class="drill-row"><b>鸣牌与暗杠</b><div class="drill-tiles">'+q.melds.map(drillMeldGroup).join('')+'</div></div>':'';
 const score=mode==='score'?'<p>'+winds[q.round]+'场 · 自风 '+winds[q.seat]+' · '+(q.tsumo?'自摸':'荣和')+' · '+(q.riichi?'已立直':'未立直')+' · 0 本场</p>'
  +'<div class="drill-score-tiles"><div class="drill-row"><b>和牌</b>'+drillTiles([q.win])+'</div><div class="drill-row"><b>表宝指示牌</b>'+drillTiles(q.dora)+'</div>'
  +(q.ura.length?'<div class="drill-row"><b>里宝指示牌</b>'+drillTiles(q.ura)+'</div>':'')+'</div>':'';
 const prompt=mode==='discard'
  ?'摸牌后'+(shanten===1?'一向听':'两向听')+'。切掉哪一张，能让下一摸进入'+(shanten===1?'听牌':'一向听')+'的剩余进张枚数最多？'
  :info.prompt;
 const accounting=mode==='discard'?'计算枚数时扣除这 14 张手牌，包括本次切掉的牌。':mode==='efficiency'?'计算枚数时只扣除手牌。':mode==='flush'?'手里已用尽四枚的牌不计入待牌。':q.tsumo?'自摸填写每家实际支付点数。满贯及以上也填符数。':'例如 1 番 40 符 1300 点，依次填 1、40、1300。满贯及以上也填符数。';
 const fields=mode==='score'?scoreLabels(q).map(label=>numberBox(label)).join('')
  :mode==='efficiency'?numberBox('种','kinds')+numberBox('枚','total')
  :'<label><input name="tiles" type="text" inputmode="'+(mode==='flush'?'numeric':'text')+'" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="'+(mode==='discard'?'切牌':'有效牌')+'" maxlength="100" required><span>'+(mode==='discard'?'切牌':'有效牌')+'</span></label>';
 return '<p class="drill-prompt">'+prompt+'</p>'+score+hand+melds+'<p>'+accounting+'</p><p id="drill-format">'+info.format+(mode==='discard'?' '+codeKey:'')+'</p>'
  +'<form class="drill-form" aria-describedby="drill-format"><div class="drill-fields">'+fields+'</div><div class="drill-form-actions"><button type="submit">提交答案</button>'
  +(canSkip?'<button type="button" class="secondary" data-skip-drill>跳过本题</button>':'')+'</div></form><div class="drill-feedback" aria-live="polite"></div>';
}

function drillSolution(mode,q,a){
 const entries=items=>items.map(([tile,n])=>tileCode(tile)+' × '+n).join('，');
 if(mode==='score'){
  const chinese={'ドラ':'表宝牌','裏ドラ':'里宝牌','赤ドラ':'赤宝牌','門前清自摸和':'门前清自摸和','断幺九':'断幺九','七対子':'七对子','対々和':'对对和','一気通貫':'一气通贯','三色同順':'三色同顺','三槓子':'三杠子','一盃口':'一杯口','二盃口':'二杯口','混全帯幺九':'混全带幺九','純全帯幺九':'纯全带幺九'};
  const yaku=a.yaku.map(({name,fanshu})=>(chinese[name]??name.replace('場風','场风').replace('自風','自风').replace('發','发'))+' '+fanshu+' 番').join(' · ');
  return '<p>'+a.numbers.map((value,i)=>value+' '+scoreLabels(q)[i]).join(' · ')+'</p><p>'+esc(yaku)+'</p>';
 }
 if(mode==='flush')return '<p>待牌 '+a.tiles.map(tile=>tile[1]).join(' ')+'</p>'+drillTiles(a.tiles);
 if(mode==='efficiency')return '<p>'+a.tiles.length+' 种，共 '+a.total+' 枚</p><p>'+entries(a.entries)+'</p>';
 const best=a.best.map(option=>'<p>切 '+tileCode(option.tile)+'，'+option.entries.length+' 种 '+option.total+' 枚 · '+entries(option.entries)+'</p>').join('');
 const all=a.options.map(option=>'切 '+tileCode(option.tile)+' '+option.total+' 枚').join(' · ');
 return best+'<details><summary>比较各切牌的进张枚数</summary><p>'+all+'</p></details>';
}

async function showDrillQuestion(mode,index,fromFavorites=false){
 const {levelSize,total}=drillStatus;
 const start=index-index%levelSize,end=start+levelSize;
 const last=index+1===end;
 const panel=drillPage(drillModes[mode].name,fromFavorites?'返回收藏':'返回关卡',fromFavorites?showDrillFavorites:()=>showDrillLevels(mode));
 panel.textContent='正在读取题目…';
 try{
  const {question,shanten,favorite,levelComplete}=await requestAccountData('drillQuestion',{mode,index});
  if(!panel.isConnected)return;
  panel.innerHTML='<div class="drill-question-head"><p class="drill-position">'+drillPosition(index)+'</p>'
   +'<button type="button" class="drill-star"></button></div><p class="drill-favorite-message" role="status" hidden></p>'+questionMarkup(mode,question,!fromFavorites&&levelComplete,shanten);
  const star=panel.querySelector('.drill-star'), favoriteMessage=panel.querySelector('.drill-favorite-message');
  function paintStar(saved){
   star.textContent=saved?'★':'☆';
   star.title='收藏题目';
   star.setAttribute('aria-label','收藏题目');
   star.setAttribute('aria-pressed',String(saved));
  }
  paintStar(favorite);
  star.onclick=async()=>{
   star.disabled=true;
   favoriteMessage.hidden=true;
   try{
    const saved=await requestAccountData('drillFavorite',{mode,index,favorite:star.getAttribute('aria-pressed')!=='true'});
    paintStar(saved.favorite);
   }catch(error){
    favoriteMessage.textContent=error.message;
    favoriteMessage.hidden=false;
   }finally{star.disabled=false;}
  };
  const form=panel.querySelector('form'),submit=form.querySelector('button[type="submit"]'),feedback=panel.querySelector('.drill-feedback');
  const skip=form.querySelector('[data-skip-drill]');
  if(skip)skip.onclick=()=>last?showDrillLevels(mode):showDrillQuestion(mode,index+1);
  form.onsubmit=async event=>{
   event.preventDefault();
   if(submit.disabled)return;
   submit.disabled=true;
   if(skip)skip.disabled=true;
   const fields=new FormData(form);
   const answer=mode==='score'?{numbers:fields.getAll('numbers')}
    :mode==='efficiency'?{kinds:fields.get('kinds'),total:fields.get('total')}
    :{tiles:fields.get('tiles')};
   let correct=false;
   try{
    const result=await requestAccountData('drillAnswer',{mode,index,answer});
    if(!panel.isConnected)return;
    correct=result.correct;
    const finished=correct&&result.levelComplete&&(!levelComplete||last);
    const message=correct?(finished?'本关完成':'回答正确')
     :result.solution?'已答错 3 次，查看解析后可重答。':'答案有误，再答错 '+result.remaining+' 次会显示解析。';
    feedback.innerHTML='<strong>'+message+'</strong>'+(result.solution?drillSolution(mode,question,result.solution):'');
    feedback.classList.toggle('is-correct',correct);
    if(!correct)return;
    drillStatus.progress[mode]=result.solved;
    drillStatus.completed[mode]=result.completed;
    if(skip)skip.hidden=true;
    form.querySelectorAll('input').forEach(input=>input.disabled=true);
    const next=document.createElement('button');
    next.type='button';
    next.textContent=fromFavorites?'返回收藏':finished?(end<total?'进入下一关':'返回关卡'):'下一题';
    next.onclick=()=>{
     if(fromFavorites)return showDrillFavorites();
     if(finished&&end===total)return showDrillLevels(mode);
     const nextIndex=finished?firstDrillQuestion(mode,end):levelComplete?index+1:firstDrillQuestion(mode,start);
     showDrillQuestion(mode,nextIndex);
    };
    feedback.append(next);
    next.focus({preventScroll:true});
   }catch(error){if(panel.isConnected)feedback.textContent=error.message;}
   finally{
    submit.disabled=correct;
    if(skip)skip.disabled=false;
   }
  };
 }catch(error){if(panel.isConnected)panel.textContent=error.message;}
}

el('open-drill').onclick=showDrills;
