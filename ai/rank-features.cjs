'use strict';

// Keep the original observation as a prefix. The added scores use only the
// decision maker's hand, publicly exposed tiles, and the current rules.
const F = require('./features.cjs');
const STATE = 432;
const CANDIDATE = 68;
const ROW = 6 + STATE + F.MAX_CANDIDATES * CANDIDATE;
const NAMES = Array.from({length:34},(_,i)=>'mpsz'[Math.floor(i/9)]+(i%9+1));
const cache = new Map();
const enc=x=>Math.round(Math.min(127,Math.max(-127,x)));
const discardKinds=new Set(['discard','riichi']);
const honors=[27,28,29,30,31,32,33];

function waits(values, open, distance) {
    const key=open+':'+values.join('');
    let good=cache.get(key);
    if (good) return good;
    good=[];
    for (let i=0;i<34;i++) {
        if(values[i]>=4)continue;
        values[i]++;
        if(F.shanten(values,open)<distance)good.push(i);
        values[i]--;
    }
    if(cache.size>=230000)cache.clear();
    cache.set(key,good);
    return good;
}

function actionHand(board, seat, info, action, row) {
    const hand=board.shoupai[seat];
    if(discardKinds.has(action.kind))return hand.clone().dapai(action.value);
    if(action.kind==='pass')return hand;
    if(action.kind==='kan')return hand.clone().gang(action.value);
    const after=hand.clone().fulou(action.value);
    if(!after._zimo)return after;
    const values=F.counts(after);
    let best, bestDistance=14, risk=0;
    for(const p of F.M.Game.get_dapai(F.leagueRule,after)){
        const index=F.base(p);
        values[index]--;
        const distance=F.shanten(values,after._fulou.length);
        values[index]++;
        const [danger]=F.tileRisk(info,index);
        if(distance<bestDistance||distance===bestDistance&&danger<risk){
            best=p;
            bestDistance=distance;
            risk=danger;
        }
    }
    return after.dapai(best);
}

function potential(board, seat, hand, live, unseen, riichi, furiten) {
    if(!live.length)return [0,0,0];
    const p=F.M.Util.hule_param({rule:F.leagueRule,zhuangfeng:board.zhuangfeng,
        menfeng:seat,lizhi:riichi?1:0,baopai:board.shan.baopai});
    let sum=0,count=0,yaku=0;
    for(const i of live){
        const tile=NAMES[i];
        const rv=furiten?null:F.M.Util.hule(hand,tile+'-',
            p);
        if(!furiten && (rv?.defen||0)>0) yaku+=unseen[i];
        // On furiten hands the waiting tiles may still win by self-draw.
        const tsumo=furiten||!rv?.defen?F.M.Util.hule(hand.clone().zimo(tile),null,p):null;
        sum += unseen[i]*(rv?.defen||tsumo?.defen||0);
        count += unseen[i];
    }
    return [Math.log2(1+sum/Math.max(1,count)/100)*12,yaku*10,
        Math.log2(1+sum/100)*10];
}

function decision(board,seat,source,actions) {
    const {x,a}=F.decision(board,seat,source,actions);
    const state=new Int8Array(STATE);
    state.set(x);
    const hand=board.shoupai[seat], info=F.publicFeatures(board,seat,hand);
    const current=F.shanten(info.values,hand._fulou.length);
    const pairs=info.values.filter(n=>n>=2).length;
    const riverLength=board.he[seat]._pai.length;
    state.set([enc(current*18),enc(pairs*16),enc(riverLength*6),
        enc(info.threats.reduce((a,b)=>a+b,0)*35),...Array.from({length:4},(_,r)=>{
            const i=(seat+r)%4;
            const declaration=board.he[i]._pai.findIndex(p=>p.includes('*'));
            return declaration<0?0:enc((declaration+1)*7);
        })],416);
    const perAction=new Map();
    const rows=actions.map((action,index)=>{
        const row=new Int8Array(CANDIDATE);
        row.set(a[index]);
        const t=discardKinds.has(action.kind)?F.base(action.value):
            source?F.base(source.p):F.base(action.value[0]+action.value.at(-1));
        const key=action.kind==='riichi'?'discard'+action.value:action.kind+action.value;
        let data=perAction.get(key);
        if(!data){
            const after=actionHand(board,seat,info,action,row);
            const count=F.counts(after), d= Math.round(row[2]/19);
            const good=d>=0?waits(count,after._fulou.length,d):[];
            const live=good.filter(i=>info.unseen[i]>0);
            const ukeire=live.reduce((n,i)=>n+info.unseen[i],0);
            const furiten=d===0&&good.some(i=>info.rivers[seat][i]>0||
                (discardKinds.has(action.kind)&&i===t));
            data={after,d,good,live,ukeire,furiten};
            perAction.set(key,data);
        }
        const {after,d,good,live,ukeire,furiten}=data;
        const n=info.values[t]||0;
        const worth=d===0?potential(board,seat,after,live,info.unseen,
            action.kind==='riichi'||hand.lizhi,furiten):[0,0,0];
        const tileRow=[
            ukeire*2,live.length*6,good.length*5,windValue(t,board,seat)*32,
            0,0,worth[0],worth[1],worth[2],furiten?100:0,
            n*28,(info.unseen[t]||0)*28,(info.doras[t]||0)*45,
            t>=27?0:Math.min(t%9,8-t%9)*24,t>=27?100:0,
            Number(t<27&&info.values.slice(Math.floor(t/9)*9,Math.floor(t/9)*9+9)
                .reduce((v,c)=>v+c,0)>=8)*100,
            ...worthPattern(t,info),
            ...Array.from({length:4},(_,r)=>{
                const q=(seat+r)%4;
                return info.rivers[q][t]?90:info.afterReach[q][t]?60:0;
            }),
            Math.min(100,live.filter(i=>i>=27||i%9===0||i%9===8).length*13),
            Math.min(100,live.filter(i=>info.doras[i]>0).length*33),
            honors.filter(i=>info.values[i]>=2).length*24,
            Math.min(100,after._fulou.length*26),
        ];
        row.set(tileRow.map(enc),20);
        return {row,d,ukeire};
    });
    const bestByDistance=new Map();
    for(const {d,ukeire} of rows)bestByDistance.set(d,Math.max(ukeire,bestByDistance.get(d)??0));
    const bestDistance=Math.min(...bestByDistance.keys());
    for(const {row,d,ukeire} of rows){
        row[24]=enc((d-bestDistance)*37);
        row[25]=enc((bestByDistance.get(d)-ukeire)*3);
    }
    return {x:state,a:rows.map(({row})=>row)};
}

function windValue(i,board,seat) {
    if(i>=31)return 1;
    return Number(i===27+board.zhuangfeng)+Number(i===27+seat);
}

function worthPattern(t,info){
    const neighbor=(delta)=>{
        const shifted=t+delta;
        return t>=27||shifted<0||shifted>=27||Math.floor(shifted/9)!==Math.floor(t/9)?-1:shifted;
    };
    const neighbors=Array.from({length:9},(_,i)=>neighbor(i-4));
    return [
        ...neighbors.map(i=>i<0?-20:info.values[i]*28),
        ...neighbors.map(i=>i<0?-20:info.unseen[i]*28),
    ];
}

module.exports={...F,STATE,CANDIDATE,ROW,decision,waits};
