const replayView=el('replay');
const recentReplayLimit=10;
const fallbackReplayDelayMs=1_000;
const maxReplayDelayMs=10_000;
let cancelReplayPlayback;
let replayDatabase;

function openReplayDatabase(){
 if(replayDatabase)return replayDatabase;
 replayDatabase=new Promise((resolve,reject)=>{
  const request=indexedDB.open('雀庭牌谱',1);
  request.onupgradeneeded=()=>request.result.createObjectStore('matches',{keyPath:'id'});
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
 });
 replayDatabase.catch(()=>{replayDatabase=null});
 return replayDatabase;
}

async function accessReplays(mode,operation){
 const db=await openReplayDatabase();
 return new Promise((resolve,reject)=>{
  const transaction=db.transaction('matches',mode);
  const request=operation(transaction.objectStore('matches'));
  transaction.oncomplete=()=>resolve(request.result);
  transaction.onabort=()=>reject(transaction.error);
 });
}

async function requestReplayData(op, fields={},signal){
 const response=await fetch('/api',{method:'POST',body:JSON.stringify({op,...fields}),signal});
 const data=await response.json();
 if(!response.ok)throw Error(data.error);
 return data;
}

document.addEventListener('click',event=>{
 if(event.target.closest('[data-open-replays]'))showReplayLibrary();
});

function replayHeading(title, back){
 cancelReplayPlayback?.();
 cancelReplayPlayback=undefined;
 replayView.innerHTML='<div class="top"><h2>'+title+'</h2><button id="replay-back" class="secondary">'+back+'</button></div><div id="replay-content"></div>';
}

async function showReplayLibrary(ruleset=st?.ruleset??lobbyRuleset){
 el('lobby').hidden=true;
 el('room').hidden=true;
 replayView.hidden=false;
 replayHeading('牌谱','返回');
 const back=el('replay-back');
 back.insertAdjacentHTML('beforebegin',rulesetPicker(ruleset));
 const select=replayView.querySelector('select');
 select.onchange=()=>showReplayLibrary(select.value);
 el('replay-back').onclick=()=>{
  replayView.hidden=true;
  replayView.replaceChildren();
  if(st)render();
  else el('lobby').hidden=false;
 };
 const content=el('replay-content');
 content.textContent='正在读取牌谱…';
 try{
  const owner=profile?.id;
  const {matches:serverMatches,deletedReplayIds=[]}=await requestReplayData('history',{ruleset});
  const localMatches=await accessReplays('readonly',store=>store.getAll()).catch(()=>[]);
  if(!content.isConnected)return;
  const savedIds=new Set([...serverMatches.map(match=>match.id),...deletedReplayIds]);
  const legacy=localMatches.filter(match=>(match.ruleset??'mleague')===ruleset&&(match.owner==null||match.owner===owner)
   && !savedIds.has(match.owner==null?match.id:match.id.slice(String(owner).length+1)));
  const matches=serverMatches.concat(legacy);
  matches.sort((a,b)=>b.at.localeCompare(a.at));
  if(!matches.length){
   content.textContent=rulesetName(ruleset)+'暂无完整半庄的牌谱。';
   return;
  }
  const recentCount=Math.min(recentReplayLimit,matches.length);
  content.innerHTML='<p id="replay-delete-status" role="status"></p><p class="replay-recent-key">最近 '+recentCount+' 场</p>'+matches.map((match,index)=>{
   const date=new Date(match.at).toLocaleString('zh-CN');
   const points=match.final[match.viewer];
   const recent=index<recentCount?' replay-match-recent':'';
   return '<div class="replay-match'+recent+'"><div><b>'+esc(date)+' · '+rulesetName(match.ruleset)
    +(match.exhibition?' · AI 表演赛':'')+'</b><p>'+match.names.map(esc).join(' · ')+'</p></div><span>'
    +(match.roundCount??match.rounds.length)+' 局 · '+(points>0?'+':'')+points+' pt</span>'
    +'<button type="button" data-match="'+index+'">回放</button>'
    +'<button type="button" class="secondary replay-delete" data-delete-match="'+index+'" aria-label="删除这份牌谱">删除</button></div>';
  }).join('');
  content.querySelectorAll('[data-match]').forEach(button=>{
   button.onclick=async()=>{
    const match=matches[Number(button.dataset.match)];
    button.disabled=true;
    try{
     const replay=match.rounds?match:await requestReplayData('savedReplay',{matchId:match.id,ruleset});
     if(button.isConnected)openMatchReplay(replay,Boolean(match.rounds));
    }catch(error){
     if(button.isConnected)el('error').textContent=error.message;
    }finally{button.disabled=false;}
   };
  });
  content.querySelectorAll('[data-delete-match]').forEach(button=>{
   button.onclick=async()=>{
    if(!window.confirm('从你的牌谱中删除这场半庄？'))return;
    const match=matches[Number(button.dataset.deleteMatch)];
    const row=button.closest('.replay-match');
    const buttons=row.querySelectorAll('button');
    buttons.forEach(action=>action.disabled=true);
    try{
     if(match.rounds)await accessReplays('readwrite',store=>store.delete(match.id));
     else await requestReplayData('deleteReplay',{matchId:match.id,ruleset});
     if(content.isConnected)await showReplayLibrary(ruleset);
    }catch(error){
     if(content.isConnected)el('replay-delete-status').textContent=error.message||'删除牌谱失败，请重试。';
    }finally{buttons.forEach(action=>action.disabled=false);}
   };
  });
 }catch{
  content.innerHTML='<p role="status">未能读取牌谱，请重试。</p><button id="replay-retry">重试</button>';
  content.querySelector('#replay-retry').onclick=()=>showReplayLibrary(ruleset);
 }
}

function replayTurnStarts(frames,viewerSeat){
 const starts=[0];
 let seenFirstTurn=false;
 frames.forEach((frame,index)=>{
  if(frame.seat!==viewerSeat || !['zimo','fulou'].includes(frame.type))return;
  if(seenFirstTurn)starts.push(index);
  seenFirstTurn=true;
 });
 return starts;
}

function wallMarkup(wall){
 const group=(list,label)=>'<h3>'+label+'</h3><div class="replay-wall-tiles">'+list.map((p,index)=>
  '<span class="replay-wall-tile"><small>'+(index+1)+'</small>'+tile(p)+'</span>'
 ).join('')+'</div>';
 return group(wall.slice(0,14),'原始王牌 · 14 张')
  + group(wall.slice(14).reverse(),'活牌取牌顺序 · 122 张（前 52 张用于配牌）');
}

function replayWaitsMarkup(table,reveal){
 const own=table.players[table.l];
 const players=reveal?[own,...table.players.filter(player=>player!==own)]:[own];
 const waiting=players.filter(player=>player.waits?.length);
 if(!waiting.length)return '';
 return '<dl class="replay-waits" aria-label="待牌山存，含未翻开王牌">'+waiting.map(player=>
  '<div><dt>'+(player===own?'自家待牌':esc(player.name)+'待牌')+'<small>山存（含未翻开王牌）</small></dt><dd>'
   +player.waits.map(({tile:code,left})=>'<span class="replay-wait-tile"'+(left===0?' data-exhausted':'')
    +' aria-label="'+tileName(code)+'，'+(left==null?'余张未知':'剩余 '+left+' 张')+'">'+tile(code)+'<b>'
    +(left==null?'—':'×'+left)+'</b></span>').join('')+'</dd></div>'
 ).join('')+'</dl>';
}

function openMatchReplay(match,legacy=false){
 replayHeading(rulesetName(match.ruleset)+(match.exhibition?' · AI 表演赛':' · 半庄回放'),'返回牌谱');
 el('replay-back').onclick=()=>showReplayLibrary(match.ruleset??'mleague');
 el('replay-content').innerHTML=`
  <div class="replay-toolbar">
   <label>局 <select id="replay-round"></select></label>
   <label>巡 <select id="replay-turn" title="以自家摸牌或鸣牌为一巡"></select></label>
   <span id="replay-turn-legend" hidden><span data-ai-miss="1">第 2／3 选</span><span data-ai-miss="2">未进前三</span></span>
   <label><input type="checkbox" id="replay-reveal"> 显示其他家手牌</label>
   <span id="replay-table-size"></span>
  </div>
  <div class="replay-analysis">
   <label><input type="checkbox" id="replay-ai-enabled" ${legacy?'disabled':''}> AI 分析</label>
   <div class="ai-style-fields" id="replay-ai-style">${aiStyleFields({},legacy)}</div>
   <p id="replay-ai-status" role="status" ${legacy?'':'hidden'}>${legacy?'这份本机旧牌谱缺少 AI 分析所需的原始记录。':''}</p>
  </div>
  <nav class="replay-navigation" aria-label="回放进度">
   <button type="button" id="turn-back" aria-label="退一巡" title="退一巡">⇐</button>
   <button type="button" id="step-back" aria-label="退一步" title="退一步">←</button>
   <button type="button" id="replay-play" aria-label="播放" title="播放">▶</button>
   <button type="button" id="step-next" aria-label="进一步" title="进一步">→</button>
   <button type="button" id="turn-next" aria-label="进一巡" title="进一巡">⇒</button>
   <output id="replay-progress" aria-live="polite"></output>
   <button type="button" id="replay-show-settlement" class="secondary" hidden>本局结算</button>
  </nav>
  <p id="replay-timing-note" hidden>这份牌谱缺少部分操作时间，缺失的步骤按 1 秒播放。</p>
  <div class="replay-layout">
   <div id="replay-table"></div>
   <aside id="replay-inspector" class="replay-inspector" hidden aria-label="牌谱分析">
    <section class="panel"><h3>可选操作</h3><div id="replay-options"></div></section>
    <section class="panel"><h3>AI 匹配度</h3><div id="replay-overview"></div></section>
   </aside>
  </div>
  <dialog id="replay-settlement" class="replay-settlement" aria-label="本局结算"></dialog>
  <details class="replay-wall" id="replay-wall"><summary>查看原始牌山（136 张）</summary><div id="replay-wall-content"></div></details>
 `;
 mountTableSize(el('replay-table-size'));
 const roundSelect=el('replay-round'),turnSelect=el('replay-turn'),reveal=el('replay-reveal');
 const turnLegend=el('replay-turn-legend');
 const wall=el('replay-wall'),wallContent=el('replay-wall-content');
 const play=el('replay-play'),settlement=el('replay-settlement'),showSettlementButton=el('replay-show-settlement');
 const analysis=el('replay-ai-enabled'),analysisStyle=el('replay-ai-style'),analysisStatus=el('replay-ai-status');
 const tableArea=el('replay-table'),adviceCache=new Map(),overviewCache=new Map();
 const inspector=el('replay-inspector'),optionPanel=el('replay-options'),overviewPanel=el('replay-overview');
 let pendingAdvice,pendingOverview,overviewKey,overview;
 let displayedOverview,displayedRound;
 const adviceBadges=[];
 const adviceEvents=new AbortController();
 const adviceResize=new ResizeObserver(placeAdviceBadges);
 adviceResize.observe(tableArea);
 tableArea.addEventListener('scroll',placeAdviceBadges,{capture:true,signal:adviceEvents.signal});
 const hasReplayDelay=frame=>Number.isSafeInteger(frame.delayMs)&&frame.delayMs>=0;
 el('replay-timing-note').hidden=match.rounds.every((entry,index)=>
  entry.frames.slice(index===0?1:0).every(hasReplayDelay));
 roundSelect.innerHTML=match.rounds.map((round,index)=>{
  const {round:label,honba}=round.frames[0].table;
  return '<option value="'+index+'">第 '+(index+1)+' 局 · '+label+' '+honba+' 本场</option>';
 }).join('');
 let step,round,starts,viewerSeat;
 let timer,deadline,remaining,playing=false;
 function nextFrame(){
  return round.frames[step+1]??match.rounds[Number(roundSelect.value)+1]?.frames[0];
 }
 function updatePlayButton(){
  const label=playing?'暂停':nextFrame()?'播放':'从头播放';
  play.textContent=playing?'⏸':'▶';
  play.title=label;
  play.setAttribute('aria-label',label);
 }
 function stopPlayback(reset){
  if(timer!==undefined){
   clearTimeout(timer);
   remaining=Math.max(0,deadline-performance.now());
   timer=undefined;
  }
  if(reset)remaining=undefined;
  playing=false;
  updatePlayButton();
 }
 cancelReplayPlayback=()=>{
  stopPlayback(true);
  pendingAdvice?.abort();
  pendingOverview?.abort();
  adviceEvents.abort();
  adviceResize.disconnect();
 };
 function placeAdviceBadges(){
  if(!adviceBadges.length)return;
  const bounds=tableArea.getBoundingClientRect();
  const viewport=tableArea.querySelector('.viewport3d').getBoundingClientRect();
  for(const {face,badge,offset} of adviceBadges){
   const pins=Array.from(face.querySelectorAll('.pin'),pin=>pin.getBoundingClientRect());
   const left=Math.min(...pins.map(pin=>pin.left)),right=Math.max(...pins.map(pin=>pin.left));
   const top=Math.min(...pins.map(pin=>pin.top)),bottom=Math.max(...pins.map(pin=>pin.top));
   const side=offset===1||offset===3;
   const x=side?(offset===1?left:right):(left+right)/2, y=side?(top+bottom)/2:top;
   const clip=face.closest('.camera')?viewport:bounds;
   badge.hidden=face.offsetWidth===0||x<clip.left||x>clip.right||y<clip.top||y>clip.bottom;
   badge.style.left=(x-bounds.left)+'px';
   badge.style.top=(y-bounds.top)+'px';
  }
 }
 function markAdvice({seat,choices,positions}){
  const labels={pass:'过',chi:'吃',pon:'碰',openKan:'明杠',kan:'杠'};
  optionPanel.innerHTML=positions.map(position=>{
   const name=round.frames[step].table.players[position.seat].name;
   const special=position.options.map((action,index)=>({action,rank:index+1})).filter(({action})=>action.kind!=='discard');
   if(!special.length)return '';
   return '<h4>'+esc(name)+'</h4><ul class="replay-option-list">'+special.map(({action,rank})=>{
    const label=action.kind==='win'?action.value:action.kind==='kan'
     ?(/^[mpsz]\d{4}$/.test(action.value)?'暗杠':'加杠'):labels[action.kind];
    const meld=action.kind!=='win'&&action.value?meldGroup(action.value):'';
    return '<li'+(rank===1?' class="replay-option-best"':'')+'><span>'+label+meld+'</span><b>'+formatWeight(action.weight)+'</b></li>';
   }).join('')+'</ul>'+(position.wins?'<small>可和牌时，电脑优先和牌。</small>':'');
  }).join('')||'<p>当前没有和牌、鸣牌或过牌选项。</p>';
  if(!positions.length){
   analysisStatus.textContent=reveal.checked?'当前没有可分析的操作。':'当前视角没有可选操作，可查看其他家的手牌。';
   return;
  }
  analysisStatus.textContent='权重按可选操作计算。同牌的立直宣言和普通切牌合并。';
  if(!choices.length)return;
  const offset=(seat-viewerSeat+4)%4;
  const racks=[tableArea.querySelector('.station[data-seat="'+offset+'"] :is(.hand,.revealed-rack)')];
  if(offset===0)racks.push(tableArea.querySelector('.touchhand'));
  const overlay=tableArea.querySelector('.replay-ai-markers');
  choices.forEach(({tile,weight,rank},index)=>{
   const label=formatWeight(weight);
   for(const rack of racks){
    const face=Array.from(rack?.querySelectorAll('[data-model="'+tile+'"]')??[]).at(-1);
    if(!face)continue;
    const badge=document.createElement('span');
    badge.className='ai-tile-badge';
    badge.dataset.rank=rank??index+1;
    badge.dataset.offset=offset;
    badge.textContent=label;
    face.setAttribute('aria-label',tileName(tile)+'，AI 第 '+(rank??index+1)+' 选，权重 '+label);
    overlay.append(badge);
    adviceBadges.push({face,badge,offset});
   }
  });
  placeAdviceBadges();
 }
 const formatWeight=weight=>(weight*100).toFixed(1)+'%';
 async function updateAdvice(){
  pendingAdvice?.abort();
  pendingAdvice=undefined;
  for(const {face,badge} of adviceBadges){
   face.setAttribute('aria-label',tileName(face.dataset.model));
   badge.remove();
  }
  adviceBadges.length=0;
  analysisStatus.hidden=!analysis.checked&&!legacy;
  inspector.hidden=!analysis.checked;
  if(!analysis.checked)return;
  const frame=round.frames[step];
  if(!['zimo','gangzimo','fulou','dapai','gang','kaigang'].includes(frame.type)){
   analysisStatus.textContent='移动到摸牌、打牌或杠牌的步骤查看推荐。';
   optionPanel.textContent='当前没有可选操作。';
   return;
  }
  const style=selectedAiStyle(analysisStyle),roundIndex=Number(roundSelect.value);
  const key=[roundIndex,step,aiStyleKey(style),reveal.checked].join(':');
  const cached=adviceCache.get(key);
  if(cached){markAdvice(cached);return}
  analysisStatus.textContent='正在分析…';
  optionPanel.textContent='正在计算推荐度…';
  const controller=pendingAdvice=new AbortController();
  try{
   const result=await requestReplayData('replayAdvice',{matchId:match.id,ruleset:match.ruleset,round:roundIndex,step,style,reveal:reveal.checked},controller.signal);
   if(controller.signal.aborted||!tableArea.isConnected||replayView.hidden)return;
   adviceCache.set(key,result);
   markAdvice(result);
  }catch(error){
   if(!controller.signal.aborted&&analysisStatus.isConnected){
    analysisStatus.textContent='暂时无法分析此局面。'+(error.message?' '+error.message:'');
    optionPanel.textContent='当前无法计算推荐度。';
   }
  }
 }
 function styleSelectedTurn(){
  turnSelect.dataset.aiMiss=turnSelect.selectedOptions[0]?.dataset.aiMiss??'';
 }
 function updateTurnMarks(misses=[]){
  const levels=new Map();
  for(const {step:decisionStep,level} of misses){
   const turn=starts.findLastIndex(start=>start<=decisionStep);
   levels.set(turn,Math.max(level,levels.get(turn)??0));
  }
  for(const [index,option] of Array.from(turnSelect.options).entries()){
   const level=levels.get(index);
   option.dataset.aiMiss=level??'';
   option.textContent='第 '+(index+1)+' 巡'+(level===2?' · 未进前三':level===1?' · 第 2／3 选':'');
  }
  styleSelectedTurn();
 }
 function renderOverview(){
  if(!overview)return;
  const index=Number(roundSelect.value);
  if(overview===displayedOverview&&index===displayedRound)return;
  displayedOverview=overview;
  displayedRound=index;
  const {rounds,half,profile}=overview;
  const current=rounds[index];
  updateTurnMarks(current.misses);
  const rate=(value,total)=>total?formatWeight(value/total)+' · '+value+'/'+total:'—';
  const stat=(label,value)=>'<div><dt>'+label+'</dt><dd>'+value+'</dd></div>';
  const summaryRow=(label,score)=>'<tr><th scope="row">'+label+'</th>'
   +(score.unavailable||score.excluded?'<td colspan="3">'+(score.unavailable?'无法还原':'诈立局不计入')+'</td>'
    :[score.top1,score.top2,score.top3].map(hits=>'<td>'+ (score.total?formatWeight(hits/score.total)+'<br><small>'+hits+'/'+score.total+'</small>':'—')+'</td>').join(''))
   +'</tr>';
  const styleNotes=[];
  if(profile.callChoices>=3)styleNotes.push(profile.calls*2>profile.callChoices?'有可辨认的鸣牌机会时，多数选择鸣牌。':'有可辨认的鸣牌机会时，较常选择过牌。');
  if(profile.defenseChoices>=3)styleNotes.push(profile.safeCuts*2>=profile.defenseChoices?'面对立直时，较常切对立直者安全的牌。':'面对立直时，有安全牌可打的局面中较常选择其他切牌。');
  const unavailable=rounds.filter(score=>score.unavailable).length;
  overviewPanel.innerHTML='<p>'+esc(match.names[match.viewer])+' · AI '+esc(aiStyleName(selectedAiStyle(analysisStyle)))+'</p>'
   +'<table class="replay-match-rates"><thead><tr><td></td><th scope="col">前一选</th><th scope="col">前二选</th><th scope="col">前三选</th></tr></thead><tbody>'
   +summaryRow('本局',current)+summaryRow('半庄',half)+'</tbody></table><h3>半庄牌风</h3><dl>'
   +stat('副露局',rate(profile.openHands,profile.played))+stat('立直局',rate(profile.riichiHands,profile.played))
   +stat('有机会时鸣牌',rate(profile.calls,profile.callChoices))+stat('有安全牌时选择安全牌',rate(profile.safeCuts,profile.defenseChoices))
   +'</dl>'+(styleNotes.length?'<p>'+styleNotes.join('')+'</p>':'')
   +(unavailable?'<p>'+unavailable+' 局无法还原，未计入。</p>':'')
   +'<details><summary>统计口径</summary><p>统计本人有多个合法动作的选择。同牌立直与切牌合并，诈立、强制摸切以及被他家操作遮盖的回复不计。安全牌须对当时所有立直者都安全，并且该次有其他切牌可选。</p></details>';
 }
 async function updateOverview(){
  turnLegend.hidden=!analysis.checked;
  if(!analysis.checked){
   pendingOverview?.abort();
   overviewKey=undefined;
   overview=undefined;
   displayedOverview=undefined;
   if(turnSelect.dataset.aiMiss||Array.from(turnSelect.options).some(option=>option.dataset.aiMiss))updateTurnMarks();
   return;
  }
  const style=selectedAiStyle(analysisStyle),key=aiStyleKey(style);
  if(overviewKey===key){renderOverview();return}
  pendingOverview?.abort();
  overviewKey=key;
  displayedOverview=undefined;
  overview=overviewCache.get(key);
  if(overview){renderOverview();return}
  updateTurnMarks();
  overviewPanel.textContent='正在计算半庄分析…';
  const controller=pendingOverview=new AbortController();
  try{
   const result=await requestReplayData('replayOverview',{matchId:match.id,ruleset:match.ruleset,style},controller.signal);
   if(controller.signal.aborted||!overviewPanel.isConnected||replayView.hidden)return;
   overviewCache.set(key,result);
   overview=result;
   renderOverview();
  }catch(error){
   if(controller.signal.aborted||!overviewPanel.isConnected)return;
   overviewPanel.innerHTML='<p>'+esc(error.message||'半庄分析读取失败。')+'</p><button type="button" class="secondary">重试</button>';
   overviewPanel.querySelector('button').onclick=()=>{overviewKey=undefined;updateOverview()};
  }
 }
 analysis.onchange=analysisStyle.onchange=()=>{
  updateAiStyleFields(analysisStyle);
  updateAdvice();
  fitTable();
  updateOverview();
 };
 function showSettlement(){
  const {type,table,result}=round.frames[step];
  stopPlayback(true);
  const actions='<div class="replay-settlement-actions"><button type="button" class="secondary" data-close-settlement>查看牌桌</button>'
   +(nextFrame()?'<button type="button" data-continue-replay autofocus>继续播放</button>':'')+'</div>';
  settlement.innerHTML=(type==='hule'?winScreen:drawScreen)(table,result,actions);
  settlement.querySelector('[data-close-settlement]').onclick=()=>settlement.close();
  const resume=settlement.querySelector('[data-continue-replay]');
  if(resume)resume.onclick=()=>{settlement.close();startPlayback()};
  settlement.showModal();
 }
 showSettlementButton.onclick=showSettlement;
 function schedulePlayback(){
  const frame=nextFrame();
  if(!frame)return stopPlayback(true);
  const delay=remaining??(hasReplayDelay(frame)?Math.min(frame.delayMs,maxReplayDelayMs):fallbackReplayDelayMs);
  deadline=performance.now()+delay;
  timer=setTimeout(()=>{
   timer=undefined;
   remaining=undefined;
   if(!play.isConnected||replayView.hidden)return stopPlayback(true);
   if(step+1<round.frames.length){
    step++;
    paint(true);
   }else{
    roundSelect.selectedIndex++;
    loadRound();
   }
   if(playing)schedulePlayback();
  },delay);
 }
 function startPlayback(){
  playing=true;
  updatePlayButton();
  schedulePlayback();
 }
 play.onclick=()=>{
  if(playing)return stopPlayback(false);
  if(!nextFrame()){
   roundSelect.selectedIndex=0;
   loadRound();
  }
  startPlayback();
 };
 function loadRound(){
  round=match.rounds[Number(roundSelect.value)];
  viewerSeat=round.frames[0].table.players.findIndex(player=>player.id===match.viewer);
  starts=replayTurnStarts(round.frames,viewerSeat);
  turnSelect.innerHTML=starts.map((_,index)=>'<option value="'+index+'">第 '+(index+1)+' 巡</option>').join('');
  step=0;
  wallContent.replaceChildren();
  if(wall.open)wallContent.innerHTML=wallMarkup(round.wall);
  paint();
 }
 const currentTurn=()=>starts.findLastIndex(start=>start<=step);
 function paint(openSettlement=false){
  const frame=round.frames[step],table={...frame.table,l:viewerSeat};
  const hand=tiles(table.players[viewerSeat].hand).map(tile).join('');
  updateTableArea(tableArea,tableMarkup(table,hand,{reveal:reveal.checked,interactive:false,replay:true})
   +'<div class="touchhand hand">'+hand+'</div>'+replayWaitsMarkup(table,reveal.checked)
   +'<div class="replay-ai-markers" aria-hidden="true"></div>');
  const turn=currentTurn();
  turnSelect.value=turn;
  styleSelectedTurn();
  const events={qipai:'配牌',zimo:'摸牌',dapai:'打牌',fulou:'鸣牌',gang:'杠',gangzimo:'岭上摸牌',kaigang:'翻指示牌',hule:'和牌',pingju:frame.result?.name==='诈立'?'诈立':'流局'};
  const event=(frame.seat==null?'':winds[frame.seat]+'家 ')+events[frame.type];
  el('replay-progress').textContent=(step+1)+' / '+round.frames.length+' · '+event;
  el('step-back').disabled=step===0;
  el('step-next').disabled=step===round.frames.length-1;
  el('turn-back').disabled=turn===0;
  el('turn-next').disabled=turn===starts.length-1;
  showSettlementButton.hidden=!frame.result;
  updatePlayButton();
  updateAdvice();
  updateOverview();
  if(openSettlement&&frame.result)showSettlement();
 }
 for(const [id,offset,byTurn] of [['step-back',-1,false],['step-next',1,false],['turn-back',-1,true],['turn-next',1,true]]){
  el(id).onclick=()=>{stopPlayback(true);step=byTurn?starts[currentTurn()+offset]:step+offset;paint(true)};
 }
 roundSelect.onchange=()=>{stopPlayback(true);loadRound()};
 turnSelect.onchange=()=>{stopPlayback(true);step=starts[Number(turnSelect.value)];paint()};
 reveal.onchange=()=>paint();
 wall.ontoggle=()=>{if(wall.open&&!wallContent.firstChild)wallContent.innerHTML=wallMarkup(round.wall)};
 loadRound();
}
