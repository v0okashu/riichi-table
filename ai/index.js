const path = require('node:path');
const ort = require('onnxruntime-web');
const { M, STATE, CANDIDATE, MAX_CANDIDATES, candidateActions, decision, trackPublicSafety } = require('./rank-features.cjs');

const neutralStyle = Object.freeze({call:0,attack:0});
ort.env.wasm.numThreads=1;
ort.env.logLevel='error';
let session;

function readStyle(style=neutralStyle){
 if(!style||Array.isArray(style)||typeof style!=='object'||
    Object.entries(style).some(([axis,value])=>!Object.hasOwn(neutralStyle,axis)||![-1,0,1].includes(value)))
  throw Error('AI 风格档位无效');
 return {...neutralStyle,...style};
}

async function logits(data,style){
 const actions=new Int8Array(MAX_CANDIDATES*CANDIDATE);
 if(data.a.length>MAX_CANDIDATES)throw Error('AI 候选动作超出模型容量');
 data.a.forEach((row,index)=>actions.set(row,index*CANDIDATE));
 session??=ort.InferenceSession.create(path.join(__dirname,'policy.onnx'),{executionProviders:['wasm']})
  .catch(error=>{session=undefined;throw error});
 const input={
  state:new ort.Tensor('float32',Float32Array.from(data.x,value=>value/100),[1,STATE]),
  actions:new ort.Tensor('int8',actions,[1,MAX_CANDIDATES,CANDIDATE]),
  style:new ort.Tensor('float32',Float32Array.of(style.call,style.attack),[1,2])
 };
 const result=await (await session).run(input);
 return result.logits.data.slice(0,data.a.length);
}

function actionReply({kind,value}){
 if(kind==='discard'||kind==='riichi')return {dapai:kind==='riichi'?value+'*':value};
 if(kind==='kan')return {gang:value};
 if(kind==='pass')return {};
 return {fulou:value};
}

async function chooseBotReply(game,seat,type,move,options,style){
 const win=options.find(({reply})=>reply.hule);
 if(win)return win.reply;
 if(!options.length)return {};
 const source=type==='dapai'?move:null;
 const legal=new Set(options.map(({reply})=>JSON.stringify(reply)));
 const totalKans=game._n_gang.reduce((total,count)=>total+count,0);
 const actions=candidateActions(game.model,seat,source,game.rule,totalKans).filter(action=>{
  if(action.kind==='riichi')return legal.has('{"beginRiichi":true}')&&game.allow_lizhi(action.value);
  return legal.has(JSON.stringify(actionReply(action)));
 });
 if(!actions.length)throw Error('AI 找不到可用的合法动作');
 if(actions.length===1)return actionReply(actions[0]);
 const scores=await logits(decision(game.model,seat,source,actions),style);
 const best=scores.reduce((top,score,i)=>score>scores[top]?i:top,0);
 return actionReply(actions[best]);
}

async function replayAdvice(record,rule,roundIndex,step,style){
 const events=record.log[roundIndex];
 if(!events?.[step])throw Error('牌谱步骤无效');
 const [type,move]=Object.entries(events[step])[0];
 if(!['zimo','gangzimo','fulou'].includes(type))return {choices:[]};
 const seat=move.l;
 const board=new M.Board(record);
 let totalKans=0;
 for(let i=0;i<=step;i++){
  const [kind,event]=Object.entries(events[i])[0];
  if(kind==='gangzimo')board.zimo(event);
  else board[kind](event);
  if(kind==='gang'||kind==='fulou'&&event.m.replace(/\D/g,'').length===4)totalKans++;
  if(kind==='dapai')trackPublicSafety(board,event,board.shoupai.map(hand=>hand.lizhi));
 }
 if(!board.shoupai[seat]._zimo)return {seat,choices:[]};
 const actions=candidateActions(board,seat,null,rule,totalKans);
 const discards=actions.flatMap((action,index)=>action.kind==='discard'||action.kind==='riichi'?[index]:[]);
 if(!discards.length)return {seat,choices:[]};
 const scores=await logits(decision(board,seat,null,actions),style);
 const peak=Math.max(...discards.map(index=>scores[index]));
 const weights=new Map();
 let total=0;
 for(const index of discards){
  const tile=actions[index].value.slice(0,2),weight=Math.exp(scores[index]-peak);
  weights.set(tile,(weights.get(tile)??0)+weight);
  total+=weight;
 }
 return {seat,choices:[...weights].sort((a,b)=>b[1]-a[1]).slice(0,3)
  .map(([tile,weight])=>({tile,weight:weight/total}))};
}

module.exports={neutralStyle,readStyle,logits,chooseBotReply,replayAdvice,trackPublicSafety};
