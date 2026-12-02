const statRanges=[['all','生涯全部'],[50,'近 50 场'],[10,'近 10 场']];
const statModes=[['all','全部对局'],['practice','本机练习'],['lan','组网对局']];
const statsPercent=(n,d)=>d?(n/d*100).toFixed(1)+'%':'—';
const statsAverage=(n,d,digits=0)=>d?(n/d).toLocaleString('zh-CN',{minimumFractionDigits:digits,maximumFractionDigits:digits}):'—';
const statsYaku={'門前清自摸和':'门前清自摸和','平和':'平和','立直':'立直','ダブル立直':'双立直','断幺九':'断幺九',
 '七対子':'七对子','対々和':'对对和','混一色':'混一色','清一色':'清一色','一気通貫':'一气通贯','三色同順':'三色同顺',
 '三色同刻':'三色同刻','一盃口':'一杯口','二盃口':'二杯口','嶺上開花':'岭上开花','搶槓':'抢杠',
 '海底摸月':'海底摸月','河底撈魚':'河底捞鱼','小三元':'小三元','国士無双':'国士无双','四暗刻単騎':'四暗刻单骑'};

function statsMetric(label,value,detail){
 return '<div><dt>'+label+'</dt><dd><strong>'+value+'</strong><small>'+detail+'</small></dd></div>';
}

function statsRate(label,n,d,unit='局'){
 return statsMetric(label,statsPercent(n,d),n+' / '+d+' '+unit);
}

function drawStatsTrend(canvas,trend,current){
 const width=canvas.clientWidth,height=canvas.clientHeight;
 if(!width||!height)return;
 const scale=window.devicePixelRatio||1;
 canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);
 const ctx=canvas.getContext('2d');
 if(!ctx)return;
 ctx.scale(scale,scale);
 const left=56,top=13,bottom=height-20,span=width-left-12;
 let min=0,max=0;
 for(const point of trend){
  min=Math.min(min,point.total);
  max=Math.max(max,point.total);
 }
 const step=10**Math.floor(Math.log10(Math.max(4,max-min)/3));
 min=Math.floor(min/step)*step;
 max=Math.max(min+step,Math.ceil(max/step)*step);
 const x=i=>left+i/trend.length*span;
 const y=n=>bottom-(n-min)/(max-min)*(bottom-top);
 ctx.font='12px sans-serif';
 ctx.textAlign='right';
 ctx.textBaseline='middle';
 for(const value of [...new Set([max,0,min])]){
  ctx.strokeStyle=value===0?'#68796b':'#35554b';
  ctx.lineWidth=1;
  ctx.beginPath();ctx.moveTo(left,y(value));ctx.lineTo(width-12,y(value));ctx.stroke();
  ctx.fillStyle='#cbd8cf';ctx.fillText(value.toLocaleString('zh-CN'),left-7,y(value));
 }
 ctx.beginPath();
 ctx.moveTo(x(0),y(0));
 trend.forEach(({total},i)=>ctx.lineTo(x(i+1),y(total)));
 ctx.lineWidth=2;
 ctx.strokeStyle='#e6c676';
 ctx.stroke();
 ctx.beginPath();ctx.arc(x(current+1),y(trend[current].total),4,0,Math.PI*2);
 ctx.fillStyle='#f6dc9b';
 ctx.fill();
}

function renderStatistics(content,data){
 const {count,points,ranks,rounds:r,trend,yaku}=data;
 if(!count){
  content.innerHTML='<div class="panel"><p>这个范围里还没有打完的半庄。对局结束后，战绩会显示在这里。</p></div>';
  return;
 }
 const rankTotal=ranks.reduce((sum,n,i)=>sum+n*(i+1),0);
 const overview=[
  statsMetric('平均顺位',statsAverage(rankTotal,count,2),count+' 场半庄'),
  statsMetric('场均 PT',signedPoints(points/count),'按半庄结算'),
  statsRate('和牌率',r.wins,r.played),statsRate('放铳率',r.dealin,r.played),
  statsRate('立直率',r.riichi,r.played),statsRate('副露率',r.open,r.played)
 ].join('');
 const distribution=ranks.map((n,i)=>'<li><span>第 '+(i+1)+' 位</span><div class="stats-bar" aria-hidden="true"><i style="width:'+n/count*100+'%"></i></div>'
  +'<b>'+n+' 场 · '+statsPercent(n,count)+'</b></li>').join('');
 const standings=statsRate('连对率',ranks[0]+ranks[1],count,'场')+statsRate('避四率',count-ranks[3],count,'场')
  +statsMetric('累计 PT',signedPoints(points),'所选范围内的半庄合计');
 const wins=statsMetric('平均和牌点',statsAverage(r.winPoints,r.wins),r.wins+' 次和牌 · 牌型点数')
  +statsMetric('平均放铳点',statsAverage(r.dealinPoints,r.dealin),r.dealin+' 次放铳 · 牌型点数')
  +statsRate('自摸占比',r.tsumo,r.wins,'次和牌')
  +statsMetric('平均和牌巡目',statsAverage(r.winTurns,r.wins,1),r.wins+' 次和牌 · 本人巡目');
 const actions=statsRate('立直后和牌率',r.riichiWins,r.riichi)+statsRate('立直后放铳率',r.riichiDealin,r.riichi)
  +statsRate('副露后和牌率',r.openWins,r.open);
 const draws=statsRate('荒牌流局听牌率',r.drawTenpai,r.draws)
  +statsMetric('满贯及以上',r.mangan+' 次',r.wins+' 次和牌');
 const yakuList=yaku.length?'<ol class="stats-yaku">'+yaku.map(([name,n])=>{
  const label=statsYaku[name]??name.replace('場風','场风').replace('自風','自风').replace('發','发');
  return '<li><span>'+esc(label)+'</span><b>'+n+' 次</b></li>';
 }).join('')+'</ol>':'<p>这个范围里还没有和牌记录。</p>';
 content.innerHTML='<dl class="stats-overview">'+overview+'</dl>'
  +'<div class="stats-columns"><div class="panel stats-panel"><h3>顺位分布</h3><ol class="stats-distribution">'+distribution+'</ol><dl class="stats-details">'+standings+'</dl></div>'
  +'<div class="panel stats-panel"><h3>累计 PT 走势</h3><canvas class="stats-trend" role="img" aria-label="按时间排列的累计 PT 折线图"></canvas>'
  +'<label class="stats-scrubber">查看半庄 <input type="range" min="1" max="'+count+'" value="'+count+'" '+(count===1?'disabled':'')+'></label>'
  +'<output class="stats-trend-value" aria-live="polite"></output></div></div>'
  +'<div class="stats-columns"><div class="panel stats-panel"><h3>和牌与放铳</h3><dl class="stats-details">'+wins+'</dl></div>'
  +'<div class="panel stats-panel"><h3>立直与副露</h3><dl class="stats-details">'+actions+'</dl></div></div>'
  +'<div class="stats-columns"><div class="panel stats-panel"><h3>流局与打点</h3><dl class="stats-details">'+draws+'</dl></div>'
  +'<div class="panel stats-panel"><h3>和牌役种</h3>'+yakuList+'</div></div>'
  +'<details class="stats-definitions"><summary>统计口径</summary><p>和牌率、放铳率、立直率和副露率都以 '+r.played+' 个正常结算的局为分母。立直按宣言成立计，吃、碰或明杠算副露。诈立扣分反映在半庄结算 PT 中。</p>'
  +'<p>和牌点和放铳点取牌型点数。本人普通摸牌或鸣牌计一巡。荒牌流局采用牌桌结算时的听牌认定。役种按和牌次数计，同一局的多个役分别统计。</p>'
  +'<p>顺位按半庄结算 PT 排列，同分时采用牌谱顺序。折线从当前范围的第一场开始累计。</p></details>';
 const canvas=content.querySelector('canvas'), slide=content.querySelector('input'), label=content.querySelector('output');
 function paint(){
  const current=Number(slide.value)-1;
  const point=trend[current];
  const date=new Date(point.at).toLocaleDateString('zh-CN');
  label.textContent='第 '+(current+1)+' / '+count+' 场 · '+date+' · 本场 '+signedPoints(point.point)+' · 累计 '+signedPoints(point.total);
  drawStatsTrend(canvas,trend,current);
 }
 slide.oninput=paint;
 const resize=new ResizeObserver(()=>{
  if(!canvas.isConnected){resize.disconnect();return;}
  drawStatsTrend(canvas,trend,Number(slide.value)-1);
 });
 resize.observe(canvas);
 paint();
}

async function showStatistics(){
 if(!profile)return;
 if(desktop?.group){
  try{
   if(st?.code)await syncLanRoom(st.code,true);
   await desktopRequest('goHome',{Text:'statistics'});
  }catch(error){el('error').textContent=error.message;}
  return;
 }
 const page=el('statistics');
 let ruleset=st?.ruleset??lobbyRuleset;
 const switches=(name,choices)=>'<div class="stats-switches" role="group" aria-label="'+name+'">'+choices.map(([key,label])=>
  '<button type="button" class="secondary" data-stat-value="'+key+'" aria-pressed="'+(key==='all')+'">'+label+'</button>').join('')+'</div>';
 el('lobby').hidden=true;
 page.hidden=false;
 page.innerHTML='<div class="top stats-heading"><div><h2 tabindex="-1">个人战绩</h2><p id="statistics-player"></p></div>'
  +'<button type="button" class="secondary" id="statistics-back">返回大厅</button></div>'
  +'<div class="stats-filters">'+rulesetPicker(ruleset)+switches('统计场次',statRanges)+switches('对局类型',statModes)+'</div>'
  +'<p class="stats-sample" role="status"></p><div class="stats-content"></div>';
 const content=page.querySelector('.stats-content'), sample=page.querySelector('.stats-sample');
 const groups=[...page.querySelectorAll('.stats-switches')];
 let range='all',mode='all',request=0;
 async function load(){
  const id=++request;
  content.replaceChildren();
  sample.textContent='正在读取完整半庄…';
  try{
   const stats=await requestAccountData('statistics',{range,mode,ruleset});
   if(!content.isConnected||id!==request)return;
   sample.textContent='样本 '+stats.count+' 场半庄 · '+stats.rounds.played+' 局';
   renderStatistics(content,stats);
  }catch(error){
   if(!content.isConnected||id!==request)return;
   sample.textContent=error.message;
   const retry=document.createElement('button');
   retry.textContent='重新加载';
   retry.onclick=load;
   content.replaceChildren(retry);
  }
 }
 groups.forEach((group,index)=>group.onclick=event=>{
  const button=event.target.closest('button');
  if(!button||button.getAttribute('aria-pressed')==='true')return;
  group.querySelector('[aria-pressed="true"]').setAttribute('aria-pressed','false');
  button.setAttribute('aria-pressed','true');
  const value=button.dataset.statValue;
  if(index===0)range=value==='all'?'all':Number(value);
  else mode=value;
  load();
 });
 const select=page.querySelector('.ruleset-picker select');
 function showRank(){
  el('statistics-player').textContent=[profile.nickname,accountRanks[ruleset]?.rank].filter(Boolean).join(' · ');
 }
 select.onchange=()=>{
  ruleset=select.value;
  showRank();
  load();
 };
 showRank();
 el('statistics-back').onclick=()=>{
  page.hidden=true;
  page.replaceChildren();
  if(st)render();
  else{
   el('lobby').hidden=false;
   el('open-statistics').focus();
  }
 };
 page.querySelector('h2').focus();
 await load();
}
