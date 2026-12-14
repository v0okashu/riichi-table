let profile;
let accountRanks={}, ladders={}, lobbyRuleset='mleague';
let accountMode='login';
const desktop=window.riichiDesktop;
const desktopPending=new Map();
let desktopRequestId=0;

if(desktop&&!window.riichiNativeRequest)window.chrome.webview.addEventListener('message',event=>{
 const {id,value,error}=event.data;
 const pending=desktopPending.get(id);
 if(!pending)return;
 desktopPending.delete(id);
 if(error)pending.reject(Error(error));
 else pending.resolve(value);
});

function desktopRequest(action,fields={}){
 if(window.riichiNativeRequest)return window.riichiNativeRequest(action,fields);
 return new Promise((resolve,reject)=>{
  const id=++desktopRequestId;
  desktopPending.set(id,{resolve,reject});
  window.chrome.webview.postMessage({Id:id,Action:action,...fields});
 });
}

async function requestAccountData(op, fields={}){
 const response=await fetch('/api',{method:'POST',body:JSON.stringify({op,...fields})});
 const data=await response.json();
 if(!response.ok)throw Error(data.error);
 return data;
}

function signedPoints(points){
 return (points>0?'+':'')+points.toFixed(1)+' pt';
}

function rulesetPicker(ruleset){
 return '<label class="ruleset-picker">规则 <select aria-label="对局规则">'
  +['mleague','saikouisen'].map(key=>'<option value="'+key+'"'+(ruleset===key?' selected':'')+'>'+rulesetName(key)+'</option>').join('')
  +'</select></label>';
}

function rankSummary(current,result,ruleset='mleague'){
 const changed=result && result.previousRank!==current.rank;
 const heading=changed?result.previousRank+' → '+current.rank:current.rank;
 const progress=changed?'<span>触发升降的 10 场合计 '+signedPoints(result.windowPoints)+'</span>':'';
 const recent='最近 '+current.recentCount+' / 10 个半庄 · '+signedPoints(current.recentPoints);
 const points=current.topPoints==null?recent:esc(current.rank)+'累计 '+signedPoints(current.topPoints)
  +(ruleset==='saikouisen'?' · '+recent:'');
 const next=Number.isFinite(current.nextPromotionPoints)
  ?'<span class="rank-promotion" title="下一场会替换本段最近十场中最早的一场">下一场至少 '+signedPoints(current.nextPromotionPoints)+' 即可晋级</span>'
  :'';
 return '<div class="rank-summary"><strong>'+esc(heading)+'</strong>'+progress+'<span>'+points+next+'</span></div>';
}

function updateAccountRanks(ranks){
 Object.assign(accountRanks,ranks);
 renderLobbyRank();
}

function renderLobbyRank(){
 const pane=el('lobby-rank'),current=accountRanks[lobbyRuleset];
 if(pane)pane.innerHTML=current?rankSummary(current,null,lobbyRuleset)+rankRulesMarkup(ladders[lobbyRuleset]):'';
}

function showAccountGate(){
 profile=null;
 accountRanks={};ladders={};lobbyRuleset='mleague';
 resetTable();
 el('saikouisen-rules').close();
 if(desktop?.group){
  desktopRequest('goHome').catch(error=>{el('error').textContent=error.message});
  return;
 }
 el('replay').hidden=true;
 el('replay').replaceChildren();
 el('leaderboard').hidden=true;
 el('leaderboard-content').replaceChildren();
 el('drill').hidden=true;
 el('drill').replaceChildren();
 window.closeJapaneseStudy?.();
 el('statistics').hidden=true;
 el('statistics').replaceChildren();
 el('dressing').hidden=true;
 el('lobby').hidden=true;
 el('account-gate').hidden=false;
 el('remember-login').hidden=!desktop?.remember;
 setPasswordVisible(false);
 if(desktop?.remember)readSavedLogin();
}

let groupRecoveryTimer;
function finishGroupRecovery(){
 resumeGroupAtStartup=false;
 clearTimeout(groupRecoveryTimer);
 el('group-recovery').hidden=true;
}

async function cancelGroupRecovery(){
 if(!resumeGroupAtStartup)return;
 finishGroupRecovery();
 await desktopRequest('forgetGroupResume');
}

async function recoverGroupRoom(){
 if(!resumeGroupAtStartup||!profile||st)return;
 el('group-recovery').hidden=false;
 try{
  const result=await desktopRequest('resumeGroup');
  if(!resumeGroupAtStartup)return;
  if(result==='retry')groupRecoveryTimer=setTimeout(recoverGroupRoom,3000);
  else finishGroupRecovery();
 }catch(error){
  if(!resumeGroupAtStartup)return;
  finishGroupRecovery();
  el('error').textContent=error.message;
 }
}

el('cancel-group-recovery').onclick=()=>cancelGroupRecovery().catch(error=>{el('error').textContent=error.message});

function rankRulesMarkup(rules){
 if(!rules?.length)return '';
 const rows=rules.map(({name,promoteAt,demoteBelow})=>'<tr><th scope="row">'+esc(name)+'</th><td>'
  +(promoteAt??'—')+'</td><td>'+(demoteBelow??'—')+'</td></tr>').join('');
 return '<details class="rank-rules"><summary>段位规则</summary><div class="rank-rules-content">'
  +'<p>本段打满 10 个完整半庄后，最近 10 场合计达到晋级线则晋级，低于降级线则降级。升降后从第 1 场重新累计。</p>'
  +'<table><thead><tr><th scope="col">段位</th><th scope="col">晋级线（pt）</th><th scope="col">降级线（pt）</th></tr></thead><tbody>'
  +rows+'</tbody></table></div></details>';
}

let checkingNotice=false;
async function checkReleaseNotice(){
 const owner=profile,dialog=el('release-notice');
 const inLobby=()=>owner===profile&&!document.hidden&&!el('lobby').hidden&&!st&&!invited&&!resumeGroupAtStartup&&!document.querySelector('dialog[open]');
 if(!desktop?.network||!owner||checkingNotice||!inLobby())return;
 checkingNotice=true;
 try{
  const {notice}=await requestAccountData('releaseNotice');
  if(!notice||!inLobby())return;
  el('notice-title').textContent='版本公告 · '+notice.tag;
  el('notice-body').textContent=notice.message;
  dialog.addEventListener('close',()=>{
   if(profile===owner)requestAccountData('readNotice',{id:notice.id}).catch(()=>{});
  },{once:true});
  dialog.showModal();
 }catch{
  // Release availability is independent of offline play.
 }finally{checkingNotice=false;}
}
if(desktop?.network){
 new MutationObserver(checkReleaseNotice).observe(el('lobby'),{attributes:true,attributeFilter:['hidden']});
 document.addEventListener('visibilitychange',checkReleaseNotice);
 setInterval(checkReleaseNotice,30*60*1000);
}

function acceptProfile(current,{profiles,rankRulesByRuleset,rankRules}){
 profile=current;
 accountRanks=profiles??{mleague:current};
 ladders=rankRulesByRuleset??{mleague:rankRules};
 el('account-gate').hidden=true;
 el('lobby').hidden=!el('dressing').hidden;
 el('account-profile').innerHTML='<div class="account-identity"><button type="button" id="open-statistics" title="查看个人战绩">'+esc(current.nickname)+'</button><button type="button" id="logout" class="secondary">'+(desktop?.group?'返回本机大厅':'退出登录')+'</button></div>'
  +rulesetPicker(lobbyRuleset)+'<div id="lobby-rank"></div>';
 el('account-profile').querySelector('select').onchange=event=>{
  lobbyRuleset=event.target.value;
  renderLobbyRank();
 };
 renderLobbyRank();
 el('open-statistics').onclick=showStatistics;
 refreshPracticeSave();
 el('logout').onclick=async()=>{
  try{await cancelGroupRecovery();await requestAccountData('logout');showAccountGate();}
  catch(error){el('error').textContent=error.message;}
 };
 if(parameters.get('view')==='statistics'&&!desktop?.group){
  parameters.delete('view');
  history.replaceState(null,'',location.pathname+(parameters.size?'?'+parameters:''));
  showStatistics();
 }
 if(auth.token)call('state');
 else if(invited)call(parameters.has('resume')?'resume':'join',{code:invited});
 else if(desktop?.network){
  if(resumeGroupAtStartup)recoverGroupRoom();
  else call('resume');
 }
}

async function restoreAccount(){
 try{
  const data=await requestAccountData('me');
  const {profile:current,hasLanRoom,groupSignIn}=data;
  if(current&&(!desktopStartup||hasLanRoom||resumeGroupAtStartup))acceptProfile(current,data);
  else if(groupSignIn&&!desktop?.group)el('error').textContent='请在汪汪队桌面程序登录，输入组网房间号后即可入座。';
  else showAccountGate();
 }catch(error){
  showAccountGate();
  el('error').textContent=error.message;
 }
}

function changeAccountMode(mode){
 const registering=mode==='register';
 const form=el('account-form');
 accountMode=mode;
 el('login-tab').setAttribute('aria-pressed',String(!registering));
 el('register-tab').setAttribute('aria-pressed',String(registering));
 el('register-nickname').hidden=!registering;
 form.elements.nickname.required=registering;
 form.elements.password.autocomplete=registering?'new-password':'current-password';
 setPasswordVisible(false);
 el('account-submit').textContent=registering?'注册并登录':'登录';
 el('error').textContent='';
}

function setPasswordVisible(visible){
 const button=el('show-password'),label=visible?'隐藏密码':'显示密码';
 el('account-password').type=visible?'text':'password';
 button.setAttribute('aria-pressed',String(visible));
 button.setAttribute('aria-label',label);
 button.title=label;
}

async function readSavedLogin(){
 try{
  const saved=await desktopRequest('readLogin');
  if(!saved||el('account-gate').hidden)return;
  const form=el('account-form');
  if(form.elements.username.value||form.elements.password.value)return;
  form.elements.username.value=saved.Username||'';
  form.elements.password.value=saved.Password||'';
  el('remember-account').checked=Boolean(saved.Username);
  el('remember-password').checked=Boolean(saved.Password);
 }catch(error){el('error').textContent=error.message}
}

function showLeaderboard(){
 const controls=el('leaderboard-rules');
 controls.innerHTML=rulesetPicker(lobbyRuleset);
 const select=controls.querySelector('select');
 select.onchange=()=>loadLeaderboard(select.value);
 el('lobby').hidden=true;
 el('leaderboard').hidden=false;
 el('leaderboard-back').focus();
 loadLeaderboard(select.value);
}

async function loadLeaderboard(ruleset){
 const content=el('leaderboard-content');
 const loading=document.createElement('p');
 loading.setAttribute('role','status');
 loading.textContent='正在读取排行榜…';
 content.replaceChildren(loading);
 try{
  const {players}=await (desktop?.group?desktopRequest('localLeaderboard',{Text:ruleset}):requestAccountData('leaderboard',{ruleset}));
  if(!loading.isConnected)return;
  const rows=players.map(({nickname,rank,points,isSelf},index)=>
   '<tr'+(isSelf?' class="leaderboard-self"':'')+'><td>'+(index+1)+'</td><th scope="row">'+esc(nickname)
   +(isSelf?' <small>（你）</small>':'')+'</th><td>'+esc(rank)+'</td><td>'+signedPoints(points)+'</td></tr>'
  ).join('');
  const top=ladders[ruleset]?.at(-1)?.name??'最高段位';
  content.innerHTML='<table class="leaderboard-table"><caption>同段位按积分排序。'+esc(top)+'显示累计积分，其余段位显示本段最近 10 个半庄的积分。组网成员的数据在同桌时刷新。</caption>'
   +'<thead><tr><th scope="col">排名</th><th scope="col">昵称</th><th scope="col">段位</th><th scope="col">积分</th></tr></thead><tbody>'+rows+'</tbody></table>';
 }catch{
  if(loading.isConnected)loading.textContent='未能读取排行榜，请返回大厅后重试。';
 }
}

el('open-leaderboard').onclick=showLeaderboard;
el('leaderboard-back').onclick=()=>{
 el('leaderboard').hidden=true;
 el('leaderboard-content').replaceChildren();
 if(st)render();
 else{
  el('lobby').hidden=false;
  el('open-leaderboard').focus();
 }
};
el('login-tab').onclick=()=>changeAccountMode('login');
el('register-tab').onclick=()=>changeAccountMode('register');
el('show-password').onclick=()=>setPasswordVisible(el('account-password').type==='password');
el('remember-account').onchange=()=>{
 if(!el('remember-account').checked)el('remember-password').checked=false;
};
el('remember-password').onchange=()=>{
 if(el('remember-password').checked)el('remember-account').checked=true;
};
el('account-form').onsubmit=async event=>{
 event.preventDefault();
 const form=event.currentTarget,submit=el('account-submit');
 if(submit.disabled)return;
 submit.disabled=true;
 try{
  const fields=Object.fromEntries(new FormData(form));
  const data=await requestAccountData(accountMode,fields);
  let preferenceError='';
  if(desktop?.remember){
   const login=el('remember-account').checked?{
    Username:fields.username.trim(),
    Password:el('remember-password').checked?fields.password:null
   }:null;
   try{await desktopRequest('saveLogin',{Login:login})}
   catch{preferenceError='已登录，暂时无法保存登录设置。'}
  }
  form.reset();
  setPasswordVisible(false);
  el('error').textContent=preferenceError;
  acceptProfile(data.profile,data);
 }catch(error){el('error').textContent=error.message;}
 finally{submit.disabled=false;}
};
