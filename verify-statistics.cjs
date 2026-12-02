const assert=require('node:assert/strict');
const {openAccounts}=require('./accounts');
const {summarizeStatistics}=require('./statistics');

const seat=2;
const round=(...moves)=>[{qipai:{jushu:1}},...moves];
const draw={zimo:{l:seat}};
const declaration={dapai:{l:seat,p:'m5*'}};
const win=(l,baojia,defen,...names)=>({hule:{l,baojia,defen,hupai:names.map(name=>({name}))}});
const log=[
 round(draw,declaration,draw,win(seat,null,8000,'立直','ドラ')),
 round(draw,declaration,win(1,seat,3900,'断幺九')),
 round({fulou:{l:seat}},win(seat,3,2000,'断幺九')),
 round({pingju:{name:'荒牌平局',shoupai:['','','m123','']}}),
 round(draw,declaration,draw,{dapai:{l:seat,p:'m6_'}},win(3,seat,8000,'清一色')),
 round(draw,{gang:{l:seat,m:'m1111'}},{pingju:{name:'荒牌平局',shoupai:['','','','']}}),
 round({pingju:{name:'诈立'}})
];
const record={player:['对手 A','自己','对手 B','对手 C'],qijia:2,rank:[3,1,2,4],log};
const match={record,viewer:1,point:120,at:'2026-12-01T12:00:00.000Z',final:[-15,12,12,-9]};
const stats=summarizeStatistics([match]);
assert.deepEqual(stats.ranks,[1,0,0,0]);
assert.deepEqual(stats.rounds,{played:6,wins:2,dealin:2,tsumo:1,riichi:2,riichiWins:1,riichiDealin:1,
 open:1,openWins:1,draws:2,drawTenpai:1,mangan:1,winPoints:10000,dealinPoints:11900,winTurns:3});
assert.deepEqual(new Map(stats.yaku),new Map([['立直',1],['断幺九',1]]));
assert.deepEqual(stats.trend,[{at:match.at,point:12,total:12}]);

async function verifyArchiveFilters(){
 const accounts=openAccounts(':memory:');
 const {profile:{id}}=await accounts.authenticate('register',{username:'statistics_test',nickname:'统计测试',password:'test-statistics-123'});
 for(let i=61;i>=0;i--){
  const matchId='stats-'+i;
  const at=new Date(Date.UTC(2026,8,1+i)).toISOString();
  const points=i/10;
  accounts.applyMatch(matchId,[{id,points}],{record,walls:[],at,accountIds:[null,id,null,null],
   final:[-10,points,-10,-10],lan:i%2===0,hosted:i%4===0});
 }
 const all=accounts.statistics(id,'all','all');
 const recent=accounts.statistics(id,'all',50);
 const practice=accounts.statistics(id,'practice',10);
 const lan=accounts.statistics(id,'lan',10);
 assert.equal(all.count,62);
 assert.equal(recent.count,50);
 assert.equal(all.points,189.1);
 assert.equal(recent.points,182.5);
 assert.deepEqual(practice.trend.map(entry=>entry.point),[4.3,4.5,4.7,4.9,5.1,5.3,5.5,5.7,5.9,6.1]);
 assert.deepEqual(lan.trend.map(entry=>entry.point),[4.2,4.4,4.6,4.8,5,5.2,5.4,5.6,5.8,6]);
 assert.equal(accounts.statistics(id+1,'all','all').count,0);
 console.log('Verified round statistics, rank ties, account isolation, archived matches and filters in chronological order.');
}
verifyArchiveFilters().catch(error=>{console.error(error);process.exitCode=1});
