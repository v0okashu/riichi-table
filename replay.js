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

function openMatchReplay(match,legacy=false){
 replayHeading(rulesetName(match.ruleset)+(match.exhibition?' · AI 表演赛':' · 半庄回放'),'返回牌谱');
 el('replay-back').onclick=()=>showReplayLibrary(match.ruleset??'mleague');
 el('replay-content').innerHTML=`
  <div class="replay-toolbar">
   <label>局 <select id="replay-round"></select></label>
   <label>巡 <select id="replay-turn" title="以自家摸牌或鸣牌为一巡"></select></label>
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
  <div id="replay-table"></div>
  <dialog id="replay-settlement" class="replay-settlement" aria-label="本局结算"></dialog>
  <details class="replay-wall" id="replay-wall"><summary>查看原始牌山（136 张）</summary><div id="replay-wall-content"></div></details>
 `;
 mountTableSize(el('replay-table-size'));
 const roundSelect=el('replay-round'),turnSelect=el('replay-turn'),reveal=el('replay-reveal');
 const wall=el('replay-wall'),wallContent=el('replay-wall-content');
 const play=el('replay-play'),settlement=el('replay-settlement'),showSettlementButton=el('replay-show-settlement');
 const analysis=el('replay-ai-enabled'),analysisStyle=el('replay-ai-style'),analysisStatus=el('replay-ai-status');
 const tableArea=el('replay-table'),adviceCache=new Map();
 let pendingAdvice;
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
 cancelReplayPlayback=()=>{stopPlayback(true);pendingAdvice?.abort();adviceEvents.abort();adviceResize.disconnect()};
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
 function markAdvice({seat,choices}){
  if(!choices.length){analysisStatus.textContent='当前步骤没有切牌选择。';return}
  const offset=(seat-viewerSeat+4)%4;
  const racks=[tableArea.querySelector('.station[data-seat="'+offset+'"] :is(.hand,.revealed-rack)')];
  if(offset===0)racks.push(tableArea.querySelector('.touchhand'));
  const overlay=tableArea.querySelector('.replay-ai-markers');
  choices.forEach(({tile,weight},index)=>{
   const label=(weight*100).toFixed(1)+'%';
   for(const rack of racks){
    const face=Array.from(rack?.querySelectorAll('[data-model="'+tile+'"]')??[]).at(-1);
    if(!face)continue;
    const badge=document.createElement('span');
    badge.className='ai-tile-badge';
    badge.dataset.rank=index+1;
    badge.dataset.offset=offset;
    badge.textContent=label;
    face.setAttribute('aria-label',tileName(tile)+'，AI 第 '+(index+1)+' 选，权重 '+label);
    overlay.append(badge);
    adviceBadges.push({face,badge,offset});
   }
  });
  placeAdviceBadges();
  analysisStatus.textContent=round.frames[step].table.players[seat].name+' · 权重按全部可切牌计算，同牌立直与普通切牌合并。';
 }
 async function updateAdvice(){
  pendingAdvice?.abort();
  pendingAdvice=undefined;
  for(const {face,badge} of adviceBadges){
   face.setAttribute('aria-label',tileName(face.dataset.model));
   badge.remove();
  }
  adviceBadges.length=0;
  analysisStatus.hidden=!analysis.checked&&!legacy;
  if(!analysis.checked)return;
  const frame=round.frames[step];
  if(!['zimo','gangzimo','fulou'].includes(frame.type)){
   analysisStatus.textContent='移动到摸牌或吃碰后、切牌前的步骤查看推荐。';
   return;
  }
  if(frame.seat!==viewerSeat&&!reveal.checked){
   analysisStatus.textContent='勾选「显示其他家手牌」可分析当前玩家的切牌。';
   return;
  }
  const style=selectedAiStyle(analysisStyle),roundIndex=Number(roundSelect.value);
  const key=[roundIndex,step,style.call,style.attack].join(':');
  const cached=adviceCache.get(key);
  if(cached){markAdvice(cached);return}
  analysisStatus.textContent='正在分析…';
  const controller=pendingAdvice=new AbortController();
  try{
   const result=await requestReplayData('replayAdvice',{matchId:match.id,ruleset:match.ruleset,round:roundIndex,step,style},controller.signal);
   if(controller.signal.aborted||!tableArea.isConnected||replayView.hidden)return;
   adviceCache.set(key,result);
   markAdvice(result);
  }catch(error){
   if(!controller.signal.aborted&&analysisStatus.isConnected)
    analysisStatus.textContent='暂时无法分析此局面。'+(error.message?' '+error.message:'');
  }
 }
 analysis.onchange=analysisStyle.onchange=updateAdvice;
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
   +'<div class="touchhand hand">'+hand+'</div><div class="replay-ai-markers" aria-hidden="true"></div>');
  const turn=currentTurn();
  turnSelect.value=turn;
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
