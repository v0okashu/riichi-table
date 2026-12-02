const bonusTiles=new Set(['ドラ','赤ドラ','裏ドラ']);

function playerRank(match){
 const ranks=match.record.rank??[];
 const order=[0,1,2,3].sort((a,b)=>match.final[b]-match.final[a]||
  (ranks[a]??(a-match.record.qijia+4)%4+1)-(ranks[b]??(b-match.record.qijia+4)%4+1));
 return order.indexOf(match.viewer)+1;
}

function summarizeStatistics(matches){
 const ranks=[0,0,0,0], yaku=new Map(), trend=[];
 const rounds={played:0,wins:0,dealin:0,tsumo:0,riichi:0,riichiWins:0,riichiDealin:0,
  open:0,openWins:0,draws:0,drawTenpai:0,mangan:0,winPoints:0,dealinPoints:0,winTurns:0};
 let points=0;
 for(const match of matches){
  ranks[playerRank(match)-1]++;
  trend.push({at:match.at,point:match.point});
  for(const events of match.record.log){
   const result=events.at(-1);
   if(result?.pingju?.name==='诈立')continue;
   const seat=(match.viewer-match.record.qijia-events[0].qipai.jushu+8)%4;
   let riichi=false,open=false,turns=0;
   for(const [index,event] of events.entries()){
    if(event.zimo?.l===seat)turns++;
    if(event.fulou?.l===seat){
     turns++;
     open=true;
    }
    if(event.dapai?.l===seat&&event.dapai.p.endsWith('*')&&events[index+1]?.hule?.baojia!==seat)riichi=true;
   }
   rounds.played++;
   if(riichi)rounds.riichi++;
   if(open)rounds.open++;
   const win=result?.hule;
   if(win?.l===seat){
    rounds.wins++;
    rounds.winPoints+=win.defen;
    rounds.winTurns+=Math.max(1,turns);
    if(win.baojia==null)rounds.tsumo++;
    if(riichi)rounds.riichiWins++;
    if(open)rounds.openWins++;
    if(win.defen>=(seat===0?12000:8000))rounds.mangan++;
    for(const {name} of win.hupai??[]){
     if(!bonusTiles.has(name))yaku.set(name,(yaku.get(name)??0)+1);
    }
   }
   if(win?.baojia===seat){
    rounds.dealin++;
    rounds.dealinPoints+=win.defen;
    if(riichi)rounds.riichiDealin++;
   }
   if(result?.pingju?.name==='荒牌平局'){
    rounds.draws++;
    if(result.pingju.shoupai[seat])rounds.drawTenpai++;
   }
  }
 }
 for(const entry of trend.reverse()){
  points+=entry.point;
  entry.point/=10;
  entry.total=points/10;
 }
 return {count:trend.length,points:points/10,ranks,rounds,trend,
  yaku:[...yaku].sort(([a,ac],[b,bc])=>bc-ac||a.localeCompare(b,'ja'))};
}

module.exports={summarizeStatistics};
