const suits=['m','p','s','z'];
const tileStyleNames={classic:'原版黄背',blue:'白面蓝背'};
function tileStyle(tile){
 return tile?.closest('[data-tile-sample]')?.dataset.tileSample||document.documentElement.dataset.tileStyle||'classic';
}
function tileName(p){
 if(p==='back')return '暗手牌背';
 return p[0]==='z'?'东南西北白发中'[+p[1]-1]:(p[1]==='0'?'赤':'')+'一二三四五六七八九'[(+p[1]||5)-1]+({m:'万',s:'索',p:'筒'}[p[0]]);
}
function modelTile(p){
 const back=p==='back',row=back?0:p[1]==='0'?4:suits.indexOf(p[0]);
 const col=back?0:p[1]==='0'?suits.indexOf(p[0]):+p[1]-1;
 const pins=Array.from({length:8},(_,i)=>'<b class="pin" style="left:'+(i%2*100)+'%;top:'+(Math.floor(i/2)%2*100)+'%;transform:translateZ('+(i>=4?'var(--depth)':'0px')+')"></b>').join('');
 return '<span data-model="'+(back?'back':p.slice(0,2))+'" role="img" aria-label="'+tileName(p)+'" class="model block '+(back?'concealed':'')+'" style="--u:'+col*12.5+'%;--v:'+row*25+'%"><i class="porcelain"></i><i class="reverse"></i><i class="edge north"></i><i class="edge south"></i><i class="edge east"></i><i class="edge west"></i>'+pins+'</span>';
}

function initializeTileStyles(){
 const root=document.documentElement;
 const dressing=document.getElementById('dressing');
 const lobby=document.getElementById('lobby');
 const status=document.getElementById('dressing-status');
 const open=document.getElementById('open-dressing');
 const options=Array.from(dressing.querySelectorAll('[data-tile-sample]'));
 let changed=false;
 function select(style){
  root.dataset.tileStyle=style==='blue'?'blue':'classic';
  options.forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.tileSample===tileStyle())));
  status.textContent='当前样式 '+tileStyleNames[tileStyle()];
  document.dispatchEvent(new Event('riichi-tile-style'));
 }
 select(localStorage.getItem('riichiTileStyle'));
 if(desktop?.tileStyles)desktopRequest('readTileStyle').then(style=>{
  if(style&&!changed)select(style);
 }).catch(console.error);
 open.onclick=()=>{
  lobby.hidden=true;
  dressing.hidden=false;
  document.getElementById('dressing-title').focus();
  document.dispatchEvent(new Event('riichi-tile-style'));
 };
 document.getElementById('dressing-back').onclick=()=>{
  dressing.hidden=true;
  lobby.hidden=false;
  open.focus();
 };
 for(const button of options){
  button.querySelector('.dressing-sample').innerHTML=['m5','s8','p6','back'].map(modelTile).join('');
  button.onclick=async()=>{
   const style=button.dataset.tileSample;
   if(style===tileStyle())return;
   changed=true;
   select(style);
   localStorage.setItem('riichiTileStyle',style);
   if(!desktop?.tileStyles)return;
   options.forEach(option=>option.disabled=true);
   try{await desktopRequest('saveTileStyle',{Text:style});}
   catch{status.textContent='已应用 '+tileStyleNames[style]+'，暂时无法保存到本机。';}
   finally{options.forEach(option=>option.disabled=false);}
  };
 }
}

document.addEventListener('DOMContentLoaded',initializeTileStyles);

