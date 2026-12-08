const path = require('node:path');
const ort = require('onnxruntime-web');
const { STATE, CANDIDATE, MAX_CANDIDATES, candidateActions, decision, trackPublicSafety } = require('./rank-depth.cjs');
const {personalAiModels}=require('./catalog');

const neutralStyle = Object.freeze({call:0,attack:0});
const modelFiles=new Map([
 ['default',path.join(__dirname,'policy.onnx')],
 ...Object.keys(personalAiModels).map(id=>[id,path.join(__dirname,'personal',id+'.onnx')])
]);
ort.env.wasm.numThreads=1;
ort.env.logLevel='error';
const sessions=new Map();

function readStyle(style=neutralStyle){
 if(!style||Array.isArray(style)||typeof style!=='object'||
    Object.entries(style).some(([key,value])=>key==='model'?!modelFiles.has(value)
     :!Object.hasOwn(neutralStyle,key)||![-1,0,1].includes(value)))
  throw Error('AI 风格档位无效');
 const {model,call=0,attack=0}=style;
 return {call,attack,...(model&&model!=='default'?{model}:{})};
}

function modelSession(model){
 const file=modelFiles.get(model);
 if(!file)throw Error('AI 模型无效');
 if(!sessions.has(model)){
  sessions.set(model,ort.InferenceSession.create(file,{executionProviders:['wasm']}).catch(error=>{
   sessions.delete(model);
   throw error;
  }));
 }
 return sessions.get(model);
}

async function logits(data,style=neutralStyle){
 const actions=new Int8Array(MAX_CANDIDATES*CANDIDATE);
 if(data.a.length>MAX_CANDIDATES)throw Error('AI 候选动作超出模型容量');
 data.a.forEach((row,index)=>{
  if(row.length!==CANDIDATE)throw Error('AI 候选动作特征与模型不匹配');
  actions.set(row,index*CANDIDATE);
 });
 const model=style.model??'default';
 const axes=model==='default'?style:neutralStyle;
 const input={
  state:new ort.Tensor('float32',Float32Array.from(data.x,value=>value/100),[1,STATE]),
  actions:new ort.Tensor('int8',actions,[1,MAX_CANDIDATES,CANDIDATE]),
  style:new ort.Tensor('float32',Float32Array.of(axes.call,axes.attack),[1,2])
 };
 const result=await (await modelSession(model)).run(input);
 return result.logits.data.slice(0,data.a.length);
}

function actionReply({kind,value}){
 if(kind==='discard'||kind==='riichi')return {dapai:kind==='riichi'?value+'*':value};
 if(kind==='kan')return {gang:value};
 if(kind==='pass')return {};
 return {fulou:value};
}

function rankedActions(game,seat,type,move,options){
 const source=type==='dapai'?move:null;
 const legal=new Set(options.map(({reply})=>JSON.stringify(reply)));
 const totalKans=game._n_gang.reduce((total,count)=>total+count,0);
 const actions=candidateActions(game.model,seat,source,game.rule,totalKans).filter(action=>{
  if(action.kind==='riichi')return legal.has('{"beginRiichi":true}')&&game.allow_lizhi(action.value);
  return legal.has(JSON.stringify(actionReply(action)));
 });
 return {source,actions};
}

async function chooseBotReply(game,seat,type,move,options,style){
 const win=options.find(({reply})=>reply.hule);
 if(win)return win.reply;
 if(!options.length)return {};
 const {source,actions}=rankedActions(game,seat,type,move,options);
 if(!actions.length)throw Error('AI 找不到可用的合法动作');
 if(actions.length===1)return actionReply(actions[0]);
 const scores=await logits(decision(game.model,seat,source,actions),style);
 const best=scores.reduce((top,score,i)=>score>scores[top]?i:top,0);
 return actionReply(actions[best]);
}

module.exports={neutralStyle,readStyle,decision,logits,chooseBotReply,rankedActions,trackPublicSafety};
