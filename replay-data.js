const { Board, Util } = require('./engine');

const winds = '东南西北';
function remainingWallCounts(wall,liveCount,rinshan,indicators) {
 if(wall?.length!==136)return null;
 // Ordinary draws remove tiles from the end; rinshan draws remove them from the start.
 const first=4-rinshan;
 const counts=new Map();
 for(const tile of wall.slice(first,first+liveCount+14)){
  const kind=tile.replace('0','5');
  counts.set(kind,(counts.get(kind)??0)+1);
 }
 for(const tile of indicators){
  const kind=tile.replace('0','5');
  const left=counts.get(kind)??0;
  if(left>0)counts.set(kind,left-1);
 }
 return counts;
}

function handWaits(hand,cache,remaining) {
 if(hand._zimo&&hand._zimo.length!==2)return [];
 // During a draw, keep the previously established waits until a discard changes them.
 const waiting=hand._zimo?hand.clone().dapai(hand._zimo+'_'):hand;
 const key=waiting.toString();
 if(!cache.has(key))cache.set(key,Util.xiangting(waiting)===0?Util.tingpai(waiting):[]);
 return cache.get(key).map(tile=>({tile,left:remaining?remaining.get(tile)??0:null}));
}

function frameTable(board, rinshan, wall, cache, settled) {
 const remaining=settled?null:remainingWallCounts(wall,board.shan.paishu,rinshan,board.shan.baopai);
 const players = board.player_id.map((id, seat) => {
  const shoupai=board.shoupai[seat];
  const hand=shoupai.toString().split(',')[0];
  return {id, name:board.player[id], score:board.defen[id], hand,
   count:(hand.match(/\d/g)||[]).length,
   river:[...board.he[seat]._pai], melds:[...shoupai._fulou],
   waits:settled?[]:handWaits(shoupai,cache,remaining)};
 });
 return {
  round:winds[Math.min(1,board.zhuangfeng)]+(board.zhuangfeng>1?4:board.jushu+1)+'局',
  honba:board.changbang, sticks:board.lizhibang, left:board.shan.paishu,
  dora:[...board.shan.baopai], revealedUraCount:board.shan.fubaopai?.length??0,
  rinshan, turn:board.lunban, players
 };
}

function buildReplay(record, walls) {
 const board = new Board(record);
 return record.log.map((events, roundIndex) => {
  const start = events[0].qipai;
  const wall=walls[roundIndex],waitCache=new Map();
  let rinshan = 4;
  const frames = events.map((entry,index) => {
   const [type, move] = Object.entries(entry)[0];
   const timing=record.replayDelays?.[roundIndex]?.[index];
   const delayMs=Number.isSafeInteger(timing)&&timing>=0?timing:undefined;
   if (type === 'gangzimo') { rinshan--; board.zimo(move); }
   else board[type](move);
   const settled=type==='hule'||type==='pingju';
   if(settled){
    if (move.name === '诈立') {
     board.player_id.forEach((id, seat) => { board.defen[id] = start.defen[seat]; });
     board.lizhibang = start.lizhibang;
    } else {
     move.fenpei.forEach((delta, seat) => { board.defen[board.player_id[seat]] += delta; });
     if (type === 'hule') board.lizhibang = 0;
    }
   }
   return {type, seat:move.l, delayMs, table:frameTable(board,rinshan,wall,waitCache,settled),
    ...(settled?{result:move}:{})};
  });
  return {wall,frames};
 });
}

module.exports = { buildReplay };
