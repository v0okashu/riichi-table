const japanese=el('japanese');
const japaneseContent=el('japanese-content');
const japaneseTitle=el('japanese-title');
const japaneseBack=el('japanese-back');
const kanaDialog=el('japanese-kana');
const japaneseAudio=new Audio();
japaneseAudio.preload='none';
japaneseAudio.preservesPitch=true;
let japaneseCatalog;
let japaneseProgress;
let japaneseOwner;
let japaneseWrites=Promise.resolve();
let japaneseAudioRequest=0;
function saveJapaneseProgress(op,fields){
 const owner=japaneseOwner;
 japaneseWrites=japaneseWrites.then(async()=>{
  if(profile?.id!==owner)return;
  try{await requestAccountData(op,fields)}catch{
   if(!japanese.hidden&&japaneseOwner===owner)el('japanese-save-status').textContent='这次练习记录保存失败。';
  }
 });
}

function stopJapaneseAudio(){
 japaneseAudioRequest++;
 japaneseAudio.pause();
 el('japanese-audio-status').textContent='';
}

function closeJapaneseStudy(){
 stopJapaneseAudio();
 if(kanaDialog.open)kanaDialog.close();
 japanese.hidden=true;
 japaneseContent.replaceChildren();
 el('japanese-save-status').textContent='';
}

function japaneseButtons(entry){
 return '<div class="japanese-speakers"><button type="button" data-jp-speak="'+entry.id+'">▶ 听发音</button>'
  +'<button type="button" class="secondary" data-jp-speak="'+entry.id+'" data-jp-slow>慢速</button></div>';
}

async function playJapanese(button){
 const status=el('japanese-audio-status');
 stopJapaneseAudio();
 const request=japaneseAudioRequest;
 japaneseAudio.src='/japanese/audio/'+button.dataset.jpSpeak+'.mp3';
 japaneseAudio.playbackRate=button.hasAttribute('data-jp-slow')?0.74:1;
 try{await japaneseAudio.play()}catch{
  if(request===japaneseAudioRequest)status.textContent='语音暂时无法播放，请重试。';
 }
}

japanese.addEventListener('click',event=>{
 const speaker=event.target.closest('[data-jp-speak]');
 if(speaker)playJapanese(speaker);
});

function japanesePage(title,backLabel,back){
 stopJapaneseAudio();
 japaneseTitle.textContent=title;
 japaneseBack.textContent=backLabel;
 japaneseBack.onclick=back;
 japaneseTitle.focus({preventScroll:true});
 japaneseContent.replaceChildren();
 return japaneseContent;
}

function formatKanaCharts(){
 el('kana-chart').innerHTML=japaneseCatalog.charts.map(({title,columns,rows},index)=>{
  const table='<table aria-label="'+esc(title)+'"><thead><tr>'+columns.map(column=>'<th scope="col">'+column+'</th>').join('')
   +'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(cell=>cell?'<td><div class="kana-cell"><span lang="ja">'
    +cell.hiragana+'</span><small lang="ja">'+cell.katakana+'</small><b>'+cell.romaji+'</b></div></td>'
    :'<td></td>').join('')+'</tr>').join('')+'</tbody></table>';
  return index?'<details><summary>'+esc(title)+'</summary>'+table+'</details>':table;
 }).join('');
}

async function openJapaneseStudy(){
 if(!profile)return;
 japaneseOwner=profile.id;
 japaneseProgress=null;
 el('lobby').hidden=true;
 japanese.hidden=false;
 showJapaneseHome();
}

async function showJapaneseHome(){
 const panel=japanesePage('麻将日语','返回大厅',()=>{
  closeJapaneseStudy();
  if(st)render();
  else{el('lobby').hidden=false;el('open-japanese').focus()}
 });
 const loading=document.createElement('p');
 panel.append(loading);
 loading.textContent='正在读取专题…';
 try{
  japaneseCatalog??=fetch('/japanese/catalog.json').then(response=>{
   if(!response.ok)throw Error('读取失败');
   return response.json();
  }).catch(error=>{japaneseCatalog=null;throw error});
  const [catalog,progress]=await Promise.all([japaneseCatalog,japaneseProgress??
   japaneseWrites.then(()=>requestAccountData('japaneseProgress'))]);
  if(!loading.isConnected)return;
  japaneseCatalog=catalog;
  japaneseProgress=progress;
  const {lessons,quizSize}=catalog;
  formatKanaCharts();
  el('open-kana').disabled=false;
  panel.innerHTML='<label class="japanese-search">查词 <input type="search" autocomplete="off" placeholder="中文、日文或假名"></label>'
   +'<div id="japanese-results"></div><details class="japanese-references"><summary>真人发音与教材下载</summary><ul>'
   +'<li><a href="https://www.coelang.tufs.ac.jp/modules/ja/pmod/practical/" target="_blank" rel="noreferrer">东京外国语大学 · 日语发音</a></li>'
   +'<li><a href="https://www.irodori.jpf.go.jp/starter/audio/lesson16.html" target="_blank" rel="noreferrer">国际交流基金《いろどり》· 数字真人发音</a></li>'
   +'<li><a href="https://www.irodori.jpf.go.jp/starter/pdf.html" target="_blank" rel="noreferrer">国际交流基金《いろどり》· 教材及 MP3 下载</a></li>'
   +'</ul><small>软件内离线语音：VOICEVOX:四国めたん</small></details>';
  const results=el('japanese-results');
  const normalize=input=>input.normalize('NFKC').replace(/[ァ-ヶ]/g,letter=>String.fromCharCode(letter.charCodeAt(0)-0x60)).toLowerCase().trim();
  function search(query){
   if(!query){
    results.innerHTML='<div class="japanese-topics">'+lessons.map(topic=>{
     const best=japaneseProgress.best[topic.id];
     const mistakes=topic.entries.filter(entry=>japaneseProgress.wrong[entry.id]).length;
     return '<button type="button" class="secondary" data-jp-topic="'+topic.id+'"><strong>'+esc(topic.title)+'</strong><span>'
      +esc(topic.summary)+'</span><small>'+topic.entries.length+' 条'+(best==null?'':' · 最高 '+best+' / '+quizSize)
      +(mistakes?' · '+mistakes+' 条错题':'')+'</small></button>';
    }).join('')+'</div>';
    return;
   }
   const hits=lessons.flatMap(topic=>topic.entries.flatMap((entry,index)=>
    normalize([entry.zh,entry.ja,entry.reading,entry.note].join(' ')).includes(query)?[{topic,entry,index}]:[]));
   results.innerHTML=hits.length?'<div class="japanese-topics">'+hits.map(({topic,entry,index})=>
    '<button type="button" class="secondary" data-jp-topic="'+topic.id+'" data-jp-card="'+index+'"><strong>'+esc(entry.zh)
    +'</strong><span lang="ja">'+esc(entry.ja)+'（'+esc(entry.reading)+'）</span><small>'+esc(topic.title)+'</small></button>'
   ).join('')+'</div>':'<p>没有找到相关条目。</p>';
  }
  search('');
  panel.querySelector('input').oninput=event=>search(normalize(event.target.value));
  results.onclick=event=>{
   const button=event.target.closest('[data-jp-topic]');
   if(button)showJapaneseTopic(lessons.find(lesson=>lesson.id===button.dataset.jpTopic),Number(button.dataset.jpCard??0));
  };
 }catch{
  if(!loading.isConnected)return;
  loading.textContent='未能读取学习内容。';
  const retry=document.createElement('button');
  retry.type='button';
  retry.textContent='重试';
  retry.onclick=showJapaneseHome;
  panel.append(retry);
 }
}

function japaneseCard(entry){
 return (entry.tile?'<div class="japanese-tile">'+tile(entry.tile)+'</div>':'')
  +'<h3>'+esc(entry.zh)+'</h3><p class="japanese-reading" lang="ja">'+esc(entry.reading)+'</p>'
  +(entry.ja!==entry.reading?'<p class="japanese-writing">日文写法 <span lang="ja">'+esc(entry.ja)+'</span></p>':'')
  +japaneseButtons(entry)+'<p class="japanese-note">'+esc(entry.note)+'</p>';
}

function showJapaneseTopic(topic,index=0,testing=false){
 const panel=japanesePage(topic.title,'返回专题',showJapaneseHome);
 const tabs=document.createElement('nav');
 tabs.className='japanese-tabs';
 tabs.setAttribute('aria-label','专题内容');
 tabs.innerHTML='<button type="button" class="secondary" aria-pressed="'+!testing+'">学习</button>'
  +'<button type="button" class="secondary" aria-pressed="'+testing+'">测试</button>';
 tabs.children[0].onclick=()=>showJapaneseTopic(topic,index);
 tabs.children[1].onclick=()=>showJapaneseTopic(topic,index,true);
 const body=document.createElement('div');
 body.className='panel japanese-card';
 panel.append(tabs,body);
 if(testing)return setupJapaneseQuiz(topic,index,body);
 body.innerHTML='<label class="japanese-select">学习条目 <select id="japanese-entry">'
  +topic.entries.map((entry,i)=>'<option value="'+i+'">'+(i+1)+' · '+esc(entry.zh)+'</option>').join('')
  +'</select></label><article id="japanese-card-entry"></article><div class="japanese-navigation">'
  +'<button type="button" id="japanese-prev" class="secondary">上一条</button><button type="button" id="japanese-next">下一条</button></div>';
 const select=el('japanese-entry'),previous=el('japanese-prev'),next=el('japanese-next');
 function show(){
  stopJapaneseAudio();
  select.value=index;
  el('japanese-card-entry').innerHTML=japaneseCard(topic.entries[index]);
  previous.disabled=index===0;
  next.disabled=index===topic.entries.length-1;
 }
 select.onchange=()=>{index=Number(select.value);show()};
 previous.onclick=()=>{index--;show()};
 next.onclick=()=>{index++;show()};
 tabs.children[1].onclick=()=>showJapaneseTopic(topic,index,true);
 show();
}

function shuffledJapanese(values){
 const result=[...values];
 for(let i=result.length-1;i>0;i--){
  const at=Math.floor(Math.random()*(i+1));
  [result[i],result[at]]=[result[at],result[i]];
 }
 return result;
}

function setupJapaneseQuiz(topic,index,body){
 const {quizSize,passingScore}=japaneseCatalog;
 const wrong=topic.entries.filter(entry=>japaneseProgress.wrong[entry.id]);
 const numbers=topic.id==='numbers';
 body.innerHTML='<p>听发音后作答。每组 '+quizSize+' 题，答对 '+passingScore+' 题通过。</p>'
  +(numbers?'<label class="japanese-select">听力范围 <select id="japanese-number-pool"><option value="basic">数字 0～10</option>'
   +'<option value="count">数字和量词</option><option value="points">常用报点</option></select></label>':'')
  +'<div class="japanese-navigation"><button type="button" id="japanese-start">开始测试</button>'
  +'<button type="button" class="secondary" id="japanese-review" '+(wrong.length?'':'disabled')+'>重练错题（'+wrong.length+'）</button></div>';
 el('japanese-start').onclick=()=>{
  const range=el('japanese-number-pool')?.value;
  const available=topic.entries.filter(entry=>range==='basic'?/^num-(?:[0-9]|10)$/.test(entry.id):
   range==='points'?entry.unit==='点':range==='count'?Number.isInteger(entry.number)&&entry.unit!=='点':true);
  const scenes=shuffledJapanese(available.filter(entry=>entry.scene)).slice(0,3);
  const listening=shuffledJapanese(available.filter(entry=>!scenes.includes(entry))).slice(0,quizSize-scenes.length);
  const questions=shuffledJapanese([
   ...scenes.map(entry=>({entry,kind:'scene'})),
   ...listening.map(entry=>({entry,kind:Number.isInteger(entry.number)?'number':'listen'}))
  ]);
  runJapaneseQuiz(topic,index,body,questions,false);
 };
 el('japanese-review').onclick=()=>runJapaneseQuiz(topic,index,body,shuffledJapanese(wrong).slice(0,quizSize)
  .map(entry=>({entry,kind:japaneseProgress.wrong[entry.id]})),true);
}

function runJapaneseQuiz(topic,index,body,questions,review){
 let step=0,correct=0;
 function show(){
  stopJapaneseAudio();
  if(step===questions.length){
   if(!review){
    japaneseProgress.best[topic.id]=Math.max(correct,japaneseProgress.best[topic.id]??0);
    saveJapaneseProgress('japaneseQuizScore',{topic:topic.id,score:correct});
   }
   body.innerHTML='<h3 tabindex="-1">'+(review?'复习结束':correct>=japaneseCatalog.passingScore?'测试通过':'测试结束')+'</h3><p>答对 '+correct+' / '+questions.length+' 题</p>'
    +'<div class="japanese-navigation"><button type="button" id="japanese-again">返回测试</button>'
    +'<button type="button" class="secondary" id="japanese-study-again">返回学习</button></div>';
   el('japanese-again').onclick=()=>setupJapaneseQuiz(topic,index,body);
   el('japanese-study-again').onclick=()=>showJapaneseTopic(topic,index);
   body.querySelector('h3').focus();
   return;
  }
  const {entry,kind}=questions[step];
  const numeric=kind==='number',scene=kind==='scene';
  const alternate=shuffledJapanese(topic.entries.filter(candidate=>candidate.id!==entry.id&&
   candidate.zh!==entry.zh&&candidate.reading!==entry.reading&&(!scene||candidate.scene)&&(!entry.tile||candidate.tile))).slice(0,3);
  const options=shuffledJapanese([entry,...alternate]);
  const prompt=scene?entry.scene:numeric?'听完后填写数字'+(entry.unit?'（单位：'+entry.unit+'）':'')+'。':'听到的日语是什么意思？';
  body.innerHTML='<p class="drill-position">'+(review?'错题复习':'专题测试')+' · '+(step+1)+' / '+questions.length+'</p>'
   +'<h3 tabindex="-1">'+esc(prompt)+'</h3>'+(scene?'':japaneseButtons(entry))
   +(numeric?'<form class="japanese-answer"><label>数字 <input name="answer" type="text" inputmode="numeric" maxlength="16" required autocomplete="off"></label>'
    +'<button type="submit">提交答案</button></form>':'<div class="japanese-options">'+options.map(choice=>
     '<button type="button" class="secondary" data-jp-answer="'+choice.id+'">'+(scene?'<span lang="ja">'+esc(choice.reading)+'</span>':
      choice.tile?tile(choice.tile):esc(choice.zh))+'</button>'
    ).join('')+'</div>')+'<div class="japanese-feedback" aria-live="polite"></div>';
  body.querySelector('h3').focus();
  function submit(ok){
   if(ok){correct++;delete japaneseProgress.wrong[entry.id]}
   else japaneseProgress.wrong[entry.id]=kind;
   saveJapaneseProgress('japaneseAnswer',{entry:entry.id,kind,correct:ok});
   body.querySelectorAll('.japanese-answer :is(input,button),[data-jp-answer]').forEach(input=>{input.disabled=true});
   const feedback=body.querySelector('.japanese-feedback');
   feedback.classList.toggle('is-correct',ok);
   feedback.innerHTML='<p><b>'+(ok?'答对了':'正确答案')+'</b>　'+esc(entry.zh)+' <span lang="ja">'+esc(entry.reading)+'</span></p>'
    +'<p>'+esc(entry.note)+'</p>'+japaneseButtons(entry)+'<button type="button" id="japanese-continue">'
    +(step+1===questions.length?'查看成绩':'下一题')+'</button>';
   el('japanese-continue').onclick=()=>{step++;show()};
   el('japanese-continue').focus();
  }
  if(numeric)body.querySelector('form').onsubmit=event=>{
   event.preventDefault();
   const input=event.currentTarget.elements.answer;
   const answer=input.value.normalize('NFKC').trim().replaceAll(',','');
   if(!/^\d+$/.test(answer)){
    input.setCustomValidity('请只填写数字');
    input.reportValidity();
    input.oninput=()=>input.setCustomValidity('');
    return;
   }
   submit(Number(answer)===entry.number);
  };
  else body.querySelectorAll('[data-jp-answer]').forEach(button=>{
   button.onclick=()=>submit(button.dataset.jpAnswer===entry.id);
  });
 }
 show();
}

el('open-japanese').onclick=openJapaneseStudy;
el('open-kana').onclick=()=>kanaDialog.showModal();
