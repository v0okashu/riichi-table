const {isIPv4}=require('node:net');
const {networkInterfaces}=require('node:os');

// Keep the wire format aligned with server.js and desktop/NetworkMenu.cs.
const alphabet='0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ranges=[[0x0a000000,0x01000000],[0xac100000,0x00100000],[0xc0a80000,0x00010000],[0x64400000,0x00400000]];
const roomCount=900000;
const port=8787;

function privateAddress(address){
 if(!isIPv4(address))return false;
 const value=address.split('.').reduce((ip,octet)=>256*ip+Number(octet),0);
 return ranges.some(([start,size])=>value>=start&&value<start+size);
}

function invitation(input){
 if(typeof input!=='string'||input.length>240)return null;
 const code=input.toUpperCase().replace(/[-\s]/g,'').replace(/O/g,'0').replace(/[IL]/g,'1');
 if(code.length===9&&[...code].every(digit=>alphabet.includes(digit))){
  const value=[...code].reduce((number,digit)=>32*number+alphabet.indexOf(digit),0);
  let offset=Math.floor(value/roomCount);
  for(const [start,size] of ranges){
   if(offset<size){
    const ip=start+offset;
    const address=[24,16,8,0].map(shift=>(ip>>>shift)&255).join('.');
    return new URL(`http://${address}:${port}/?room=${value%roomCount+100000}`);
   }
   offset-=size;
  }
 }
 const target=URL.parse(/^https?:\/\//i.test(input.trim())?input.trim():'http://'+input.trim());
 return target?.protocol==='http:'&&privateAddress(target.hostname)&&target.port===String(port)&&
  !target.username&&!target.password&&target.pathname==='/'&&!target.hash&&/^\?room=\d{6}$/.test(target.search)?target:null;
}

function adapters(){
 return Object.entries(networkInterfaces()).flatMap(([name,addresses])=>addresses
  .filter(item=>item.family==='IPv4'&&!item.internal&&privateAddress(item.address))
  .map(({address})=>({name,address})));
}

class NetworkError extends Error{
 constructor(message,status){super(message);this.status=status;}
}

async function post(origin,body,{token,control,sync=false}={}){
 const headers={'Content-Type':'application/json'};
 if(token)headers.Cookie='riichi_session='+token;
 if(control)headers.Authorization='Bearer '+control;
 const endpoint=new URL(sync?'/desktop-sync':'/api',origin);
 let response, data;
 try{
  response=await fetch(endpoint,{headers,method:'POST',body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(6000)});
  if(response.status===204)return null;
  data=await response.json().catch(()=>null);
 }catch(error){
  throw new NetworkError(error.name==='TimeoutError'?'连接房主超时，请检查组网。':'无法连接房主，请确认组网已连接且房主正在运行游戏。',0);
 }
 if(!response.ok||!data)throw new NetworkError(data?.error??'牌桌返回了无效的响应。',response.status);
 return data;
}

module.exports={port,invitation,adapters,post,NetworkError};
