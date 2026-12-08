'use strict';

// Extra structural features and a one-draw look-ahead. All tiles drawn below
// are hypothetical and weighted by the tiles unseen from this perspective.
const F=require('./rank-features.cjs');
const STATE=F.STATE;
const CANDIDATE=88;
const ROW=6+STATE+F.MAX_CANDIDATES*CANDIDATE;
const enc=x=>Math.round(Math.min(127,Math.max(-127,x)));
const suitCache=new Map();

function suitQuality(values,start) {
    const key=values.slice(start,start+9).join('');
    const saved=suitCache.get(key);
    if(saved!==undefined)return saved;
    let i=start;
    while(i<start+9&&values[i]===0)i++;
    if(i===start+9)return 0;
    values[i]--;
    let best=suitQuality(values,start);
    if(values[i]){
        values[i]--;
        best=Math.max(best,15+suitQuality(values,start));
        if(values[i]){
            values[i]--;
            best=Math.max(best,33+suitQuality(values,start));
            values[i]++;
        }
        values[i]++;
    }
    if(i<start+8&&values[i+1]){
        values[i+1]--;
        best=Math.max(best,(i===start||i===start+7?14:19)+suitQuality(values,start));
        if(i<start+7&&values[i+2]){
            values[i+2]--;
            best=Math.max(best,36+suitQuality(values,start));
            values[i+2]++;
        }
        values[i+1]++;
    }
    if(i<start+7&&values[i+2]){
        values[i+2]--;
        best=Math.max(best,14+suitQuality(values,start));
        values[i+2]++;
    }
    values[i]++;
    suitCache.set(key,best);
    return best;
}

function futureWaits(count,open,good,unseen) {
    let available=0, weighted=0, widest=0, poor=0;
    for(const t of good){
        const copies=unseen[t];
        if(!copies)continue;
        count[t]++;
        let best=0;
        for(let d=0;d<34;d++){
            if(!count[d]||d===t)continue;
            count[d]--;
            if(F.shanten(count,open)===0){
                const live=F.waits(count,open,0).reduce(
                    (n,i)=>n+Math.max(0,unseen[i]-Number(t===i)),0);
                best=Math.max(best,live);
            }
            count[d]++;
        }
        count[t]--;
        widest=Math.max(widest,best);
        weighted+=copies*best;
        available+=copies;
        if(best<=3)poor+=copies;
    }
    return [weighted/Math.max(1,available),widest,poor/Math.max(1,available)];
}

function decision(board,seat,source,actions){
    const {x,a}=F.decision(board,seat,source,actions);
    const hand=board.shoupai[seat];
    const info=F.publicFeatures(board,seat,hand);
    const cache=new Map();
    return {x,a:a.map((old,ix)=>{
        const row=new Int8Array(CANDIDATE);
        row.set(old);
        const action=actions[ix];
        if(action.kind==='discard'||action.kind==='riichi'){
            const t=F.base(action.value);
            let extended=cache.get(t);
            if(!extended){
                const values=info.values.slice();
                values[t]--;
                const shapes=[0,9,18].map(start=>suitQuality(values,start));
                let usefulHonors=0, honorPairs=0, pairOuts=0, terminal=0, singletonOuts=0, pairs=0;
                for(let i=0;i<34;i++){
                    const n=values[i], yaochu=i>=27||i%9===0||i%9===8;
                    if(yaochu)terminal+=n;
                    if(n===1)singletonOuts+=info.unseen[i];
                    if(n>=2){pairs++;pairOuts+=info.unseen[i];}
                    if(n===2&&i>=27){
                        honorPairs+=info.unseen[i];
                        if(i>=31||i===seat+27||i===board.zhuangfeng+27)usefulHonors+=info.unseen[i];
                    }
                }
                const distance=action.distance;
                let future=[0,0,0];
                if(distance===1 && old[24]===0 && old[25]<=44){
                    const good=F.waits(values,hand._fulou.length,1);
                    future=futureWaits(values,hand._fulou.length,good,info.unseen);
                }
                const suit=t<27?Math.floor(t/9):-1;
                const ownShape=suit<0?0:shapes[suit];
                extended=[
                  shapes.reduce((x,y)=>x+y,0),Math.min(...shapes),Math.max(...shapes),ownShape,
                  terminal*8,honorPairs*20,usefulHonors*24,pairOuts*8,singletonOuts*2,pairs*18,
                  future[0]*12,future[1]*10,future[2]*100,
                  ...Array.from({length:4},(_,r)=>{
                     const q=(seat+r)%4;
                     if(q===seat)return info.rivers[q][t]*25;
                     return F.tileRisk(info,t,q)[0]*127;
                  }),
                  info.unseen[t]*24,
                  t>=27?info.values[t]*25:0,
                  board.shoupai[seat]._lizhi?100:0,
                ].map(enc);
                cache.set(t,extended);
            }
            row.set(extended,68);
        }
        return row;
    })};
}

module.exports={...F,STATE,CANDIDATE,ROW,decision};
