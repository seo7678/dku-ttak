// One upload, a confirmed selection, one workbook. No chat, prompt setup, or persistent course copies.
import {$,h,store,toast} from './ui/dom.js';
import {extractPdfPages,renderJpegPages,openDoc} from './ui/vendor.js';
import {slidesFromPages} from './lib/parse.js';
import {inferLesson,proposeEnd,buildScope,pageList} from './lib/scope.js';
import {createLesson,lessonPlan,completedLesson,rememberPart} from './lib/lesson.js';
import {checkpoint} from './lib/checkpoint.js';
import {sendWithRetry,MAX_RETRIES} from './lib/retry.js';
import {mountAI,aiConfig,requireKey,askAI,openAISettings} from './extras/ai.js';
import {exportLesson} from './lib/print-lesson.js';
import {makeZip,uniqueNames} from './lib/zip.js';
import {mount as offline} from './extras/sw-register.js';
import {idbAdapter} from './extras/idb.js';

let lesson, job, resultUrl, previewTask, previewTimer, rendering=0, batch=null;
const status = (message,value) => {
  $('#work-status').textContent=message;
  if (value==null) $('#meter').removeAttribute('value'); else $('#meter').value=value;
};
function error(message='') {
  const target=lesson ? '#error' : '#open-error';
  for (const id of ['#error','#open-error']) {
    $(id).textContent=id===target ? message : '';$(id).hidden=id!==target || !message;
  }
}
function view(id) {
  $('#start').hidden=id!=='start' || !!batch;$('#lesson').hidden=id==='start';
  for(const name of ['range-panel','busy','result']) $('#'+name).hidden=id!==name;
  $('#replace').hidden=id==='busy' || !!batch;
  $('#connect').disabled=id==='busy';
  $('#work-deferred').hidden=true;
  for(const name of ['work-step','work-count','work-time','work-note']) $('#'+name).textContent='';
}
const numbers = pages=>pageList(pages.map(p=>p.index).sort((a,b)=>a-b));
let partialTask,partialUrl,partialLength=0,partialBlob=null,lastPartial=null;
function recoveryOffer(config) {
  const owner=checkpoint.profile(config);
  if(lesson.profile!==owner) {
    clearPlan();lesson.profile=owner;lesson.cache=new Map();lesson.deferred=new Set();
    lesson.recovery=checkpoint.load(lesson.digest,owner,lesson.pages.length);
  }
  const saved=lesson.recovery;
  $('#recover').hidden=!saved;
  if(saved)$('#recover-info').textContent=`이 탭에서 ${config.label}로 만든 기록이 있어요.\n이전 선택: ${pageList(saved.indices)}쪽 · 불러올 때는 AI를 호출하지 않아요.`;
}
$('#recover-use').onclick=()=>{
  const saved=checkpoint.load(lesson.digest,lesson.profile,lesson.pages.length);
  lesson.recovery=null;$('#recover').hidden=true;
  if(!saved)return error('이전 기록이 만료됐어요.');
  lesson.cache=saved.cache;lesson.deferred=saved.deferred || new Set();clearPlan();
  const selected=new Set(saved.indices),first=saved.indices[0],last=saved.indices.at(-1);
  lesson.overrides.clear();
  for(let i=first;i<=last;i++)if(!selected.has(i))lesson.overrides.set(i,false);
  select({first,last});
  const plan=lesson.plan;
  if(planSize(plan) && plan.completed.length<plan.batches.length)void preparePartial();
  if(!planSize(plan))error('현재 범위에서 다시 사용할 수 있는 해설이 없어요.');
  else $('#resume-info').scrollIntoView({block:'center'});
};
$('#recover-drop').onclick=()=>{checkpoint.clear();lesson.recovery=null;$('#recover').hidden=true;};
function clearPartial() {
  partialTask?.abort();partialTask=null;
  if (partialUrl) URL.revokeObjectURL(partialUrl);
  partialUrl=null;partialLength=0;partialBlob=null;
  $('#partial-download').removeAttribute('href');
  $('#partial-download').hidden=$('#partial-rebuild').hidden=$('#partial').hidden=true;
  $('#partial-status').textContent='';
}
function clearPlan() {
  clearPartial();
  if (lesson) lesson.plan=null;
  $('#original-only').checked=false;
  $('#resume-info').hidden=true;
}
function currentPlan(config) {
  return lesson.plan ||= lessonPlan(lesson.scope,config,$('#original-only').checked,lesson.cache,lesson.deferred);
}
function verifiedCount(plan) {
  return plan.completed.reduce((sum,part)=>sum+part.slides.length,0);
}
function planSize(plan) {
  return plan ? verifiedCount(plan)+plan.deferred.size : 0;
}
const pendingNumbers=plan=>pageList([...plan.deferred].sort((a,b)=>a-b));
function releaseResult() {
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultUrl=null;$('#download').removeAttribute('href');
}
function reset() {
  job?.abort(); job=null;rendering++;clearTimeout(previewTimer);previewTask?.cancel();
  clearPlan();lesson?.pdf.destroy().catch(()=>{});lesson=null;releaseResult();error();
  $('#save-progress').hidden=$('#progress-hint').hidden=$('#recover').hidden=true;
  $('#pdf-file').value='';$('#pick-pages').replaceChildren();$('#adjust').open=false;
  $('#preview-canvas').width=1; $('#preview-label').textContent='';view('start');
}
function preview(n) {
  const token=++rendering;
  clearTimeout(previewTimer);previewTask?.cancel();
  const canvas=$('#preview-canvas');
  canvas.hidden=true;$('#preview-label').textContent=`${n}쪽 읽는 중`;
  previewTimer=setTimeout(async()=>{
    try {
      const page=await lesson.pdf.getPage(n);
      if (token!==rendering) return;
      const base=page.getViewport({scale:1});
      const vp=page.getViewport({scale:Math.min(1280/base.width,1400/base.height)});
      canvas.width=Math.ceil(vp.width);canvas.height=Math.ceil(vp.height);
      const task=previewTask=page.render({canvasContext:canvas.getContext('2d'),viewport:vp,background:'#fff'});
      await task.promise;
      if (token!==rendering) return;
      previewTask=null;canvas.hidden=false;canvas.setAttribute('aria-label',`교안 ${n}쪽 원본`);
      $('#preview-label').textContent=`원본 ${n}쪽`;
      page.cleanup();
    } catch {if(token===rendering) $('#preview-label').textContent='미리보기를 불러오지 못했어요.';}
  },85);
}

function connection() {
  const config=aiConfig(), ready=requireKey(config);
  $('#connect').textContent=ready?`${config.name} · 연결 설정`:'AI 연결';
  if(!lesson) return;
  recoveryOffer(config);
  const {scope}=lesson;
  const fullPrefix=scope.indices.length===scope.progress && scope.progress>0;
  const button=$('#api-run');
  const plan=currentPlan(config);
  const {batches,blank,originals,completed,deferred}=plan;
  const allBlank=blank.length>0 && blank.length===scope.pages.length;
  $('#text-limit').hidden=!blank.length;
  $('#original-only').parentElement.hidden=allBlank;
  if (blank.length) {
    const vision=config.label==='DeepSeek V4 Pro'?'DeepSeek V4.1 Flash 또는 Gemini':'Gemini';
    $('#text-warning').textContent=`${numbers(blank)}쪽은 추출할 글자가 없어 이 모델이 읽을 수 없어요. 그림과 필기까지 해설하려면 AI 연결에서 ${vision}를 선택하세요.`;
    $('#original-label').textContent=`${numbers(blank)}쪽은 해설 없이 교안만 넣기`;
  }
  const blocked=blank.length && !originals.length;
  button.disabled=!scope.indices.length || !!blocked;
  const range=fullPrefix?`${scope.progress}쪽까지`:`선택한 ${scope.indices.length}쪽`;
  const next=batches[completed.length], remaining=batches.length-completed.length;
  button.textContent=!scope.indices.length?'마지막으로 배운 쪽을 골라 주세요':blocked?(allBlank?'이미지를 읽는 AI가 필요해요':'해설 없이 넣을지 선택해 주세요'):
    completed.length?(next?`${next.slides[0].index}쪽부터 이어 만들기`:'PDF 다시 묶기'):`${range} 해설지 만들기`;
  const media=batches.some(b=>b.picturePages.length)?'선택한 쪽의 글과 전체 이미지(손필기 포함)':'추출된 글만';
  $('#api-scope').textContent=button.disabled?'':!remaining?'AI에 다시 보내지 않고 PDF만 만들어요.':ready ? `${config.label}에 ${media} 전송 · ${remaining}회 요청 · 사용 한도나 요금이 적용될 수 있어요.` : `처음 한 번 AI 연결이 필요해요. 연결 전에는 교안을 보내지 않아요.`;
  $('#resume-info').hidden=!planSize(plan);
  if (planSize(plan)) {
    const done=numbers(completed.flatMap(c=>c.batch.slides));
    const remainingIds=numbers(batches.slice(completed.length).flatMap(b=>b.slides));
    const saved=[done && `${done}쪽을 보관 중이에요.`, deferred.size?`${pendingNumbers(plan)}쪽은 해설을 보류했어요.`:''];
    $('#resume-info').textContent=[...saved,remainingIds?remainingIds+'쪽만 요청해요.':'추가 요청 없이 PDF로 만들 수 있어요.'].filter(Boolean).join(' ');
    if(!button.disabled && deferred.size)button.textContent=planSize(plan)===scope.pages.length-originals.length?'보류한 쪽만 다시 만들기':'남은 쪽과 보류한 쪽 이어 만들기';
    if(remainingIds && !ready) $('#api-scope').textContent='이어 만들려면 AI 연결에 키를 다시 입력하세요. 완료한 쪽은 그대로 남아요.';
    if(remainingIds && $('#partial').hidden && !job) {
      // 범위를 다시 고른 뒤에는 예전 링크 대신 새 선택에 맞는 완료분만 묶는다.
      $('#partial').hidden=$('#partial-rebuild').hidden=false;
      $('#partial-rebuild').textContent=deferred.size?'보류한 원본 포함 PDF 준비':`${done}쪽 PDF 준비`;
    }
  }
}

function select({first=lesson.first,last=lesson.last,clear=false,focus}={}) {
  error();releaseResult();
  const l=lesson,count=l.pages.length;
  if (clear) l.overrides.clear();
  l.first=Math.max(1,Math.min(count,Math.trunc(first)||1));
  l.last=Math.max(0,Math.min(count,Math.trunc(last)||0));
  const excluded=[],included=[];
  for(const {index:n} of l.pages) {
    if (l.overrides.has(n)) (l.overrides.get(n)?included:excluded).push(n);
    else if(n<l.first) excluded.push(n);
  }
  const scope=buildScope({pages:l.pages,progress:l.last,excluded,included});
  if (l.scope?.indices.join(',')!==scope.indices.join(',')) clearPlan();
  l.scope=scope;
  const chosen=new Set(scope.indices);
  const picked=scope.indices, lastPick=picked.length?Math.max(...picked):0;
  for(const button of $('#pick-pages').children) {
    button.setAttribute('aria-pressed',String(chosen.has(+button.value)));
    button.toggleAttribute('data-last',+button.value===lastPick);
  }
  // 진도선: the slider's stop mark carries the last taught page and what is actually selected.
  const ratio=count?l.last/count:0, stop=$('#stop');
  stop.style.setProperty('--p',String(ratio));
  const prefix=picked.length===l.last && scope.progress===l.last;
  stop.dataset.state=!picked.length?'empty':prefix?'prefix':'custom';
  $('#stop-last').textContent=l.last?`${l.last}쪽까지`:picked.length?'개별 선택':'끝 쪽을 고르세요';
  $('#stop-count').textContent=!picked.length?`전체 ${count}쪽`:prefix?`${l.last} / ${count}`:`선택 ${picked.length}쪽`;
  $('#first-page').value=l.first;$('#last-page').value=l.last || '';
  $('#progress-range').value=l.last;$('#back').disabled=l.last<1;$('#forward').disabled=l.last===count;
  $('#progress-range').setAttribute('aria-valuetext',l.last?`${l.last}쪽까지`:'끝 쪽을 선택하세요');
  $('#scope-text').textContent=scope.indices.length?`해설 범위  ${pageList(scope.indices)}쪽  ·  본문 ${scope.indices.length}장`:'아직 선택한 쪽이 없어요.';
  const advice=l.suggestion;
  $('#suggestion').textContent=!advice.boundary ? '이 PDF만으로는 수업이 끝난 쪽을 알기 어려워요. 끝 쪽을 고르거나 전체를 누르세요.' :
    l.last!==advice.boundary || l.first!==1 || l.overrides.size ? '파란색으로 선택한 범위는 필기가 없어도 설명해요.' :
    `필기·도형을 보고 ${advice.boundary}쪽까지 제안했어요. ${advice.separate.length ? `${pageList(advice.separate)}쪽의 표시는 따로 확인하세요.` : l.last<count ? `뒤에 ${count-l.last}쪽이 더 있어요. 모두 배웠다면 ‘전체’를 누르세요.` : '필기 없는 쪽도 포함해요.'}`;
  preview(focus || l.last || scope.progress || 1);connection();
}

async function read(file) {
  if(!file) return;
  reset();
  const task=job=new AbortController();
  view('busy');$('#lesson-title').textContent='교안 읽는 중';status('이 기기에서 PDF를 열고 있어요.');
  let pdf;
  try {
    const marks=[];
    // 원본은 한 번 읽고, 해시를 구한 다음에만 PDF.js 작업자에게 버퍼를 넘긴다.
    const bytes=new Uint8Array(await file.arrayBuffer());
    task.signal.throwIfAborted();
    const digest=await checkpoint.identify(bytes);
    task.signal.throwIfAborted();
    pdf=await openDoc(bytes);
    const pages=await extractPdfPages(file,(i,n)=>{
      if(job===task) status(`교안과 필기 단서 확인 중  ${i} / ${n}쪽`,i/n);
    },{marks,signal:task.signal,pdfDoc:pdf});
    task.signal.throwIfAborted();
    const slides=slidesFromPages(pages);
    if(!slides.length) throw Error('교안에 페이지가 없어요.');
    const meta=inferLesson({filename:file.name,pages:slides});
    for (const s of slides) {
      s.mark=marks[s.index-1];
      if (!s.text.trim()) s.title=`${s.index}쪽 그림`;
      else if (/^\d+$/.test(s.title)) s.title=s.text.split('\n').find(t=>t.trim().length>2 && !/^week\s*\d/i.test(t))?.slice(0,65) || `교안 ${s.index}쪽`;
    }
    task.signal.throwIfAborted();
    const suggestion=proposeEnd(slides);
    lesson={file,pdf,digest,pages:slides,meta,suggestion,first:1,last:suggestion.boundary,overrides:new Map()};
    $('#lesson-title').textContent=[meta.course,meta.week && meta.week+'주차'].filter(Boolean).join('  ·  ') || file.name;
    for (const id of ['first-page','last-page','progress-range']) $('#'+id).max=slides.length;
    $('#total').textContent=`/ ${slides.length}쪽`;
    $('#pick-pages').replaceChildren(...slides.map(s=>h('button',{type:'button',value:String(s.index),title:s.title,'aria-label':`${s.index}쪽 포함`},String(s.index))));
    view('range-panel');select();
  } catch(e) {
    if(pdf && lesson?.pdf!==pdf)await pdf.destroy().catch(()=>{});
    if (task.signal.aborted || job!==task) return;
    reset();error(e.name==='PasswordException'?'암호를 해제한 PDF를 넣어 주세요.':'교안을 읽지 못했어요. 열 수 있는 PDF 한 파일을 다시 선택해 주세요.');
  } finally {if (job===task) job=null;}
}

function pdfName(meta, suffix='') {
  const name=[meta.course || '수업',meta.week && `${meta.week}주차`,'해설지',suffix].filter(Boolean).join('_');
  return name.replace(/[\\/:*?"<>|]/g,'_')+'.pdf';
}

function qualityNote(doc,result) {
  const lines=[];
  if(!result.questions && doc.slides.some(s=>!s.nonContent && s.summary?.length))lines.push('근거와 풀이가 확인된 연습문제가 없어 이번 PDF에는 싣지 않았어요.');
  const review=doc.slides.filter(s=>s.review && !s.nonContent).map(s=>s.slide);
  const unreadable=doc.slides.filter(s=>s.nonContent==='unreadable').map(s=>s.slide);
  if(review.length)lines.push(`${pageList(review)}쪽은 불확실한 부분을 뺐어요. 원본과 대조하세요.`);
  if(unreadable.length)lines.push(`${pageList(unreadable)}쪽은 판독이 어려워 해설 없이 교안과 필기 칸만 넣었어요.`);
  if(result.substitutions?.length)lines.push(`글꼴에 없는 기호 ${result.substitutions.length}종을 뜻이나 유니코드 번호로 표기했어요.`);
  return lines.length?'\n'+lines.join('\n'):'';
}
function offerSnapshot() {
  const plan=lesson?.plan;
  const n=planSize(plan);
  const show=n>0 && plan.completed.length<plan.batches.length && !$('#busy').hidden;
  $('#save-progress').hidden=!show || !!partialTask || partialLength===`${n}:${verifiedCount(plan)}`;
  $('#save-progress').textContent=`지금까지 만든 ${n}장 PDF 준비`;
  $('#work-deferred').hidden=!plan?.deferred.size;
  if(plan?.deferred.size)$('#work-deferred').textContent=`${pendingNumbers(plan)}쪽은 핵심 해설만 보류하고 교안과 필기 칸은 해설지 양식 그대로 넣어요. 나중에 해당 쪽만 다시 만들 수 있어요.`;
  $('#progress-hint').hidden=!show;
  $('#progress-hint').textContent=lesson?.saved===false ? '이 탭에서만 보관 중이에요. 새로고침 전에 PDF를 받으세요.' : 'PDF를 준비해도 나머지 해설은 계속 만들어요. 중단하면 완료한 쪽을 받을 수 있어요.';
}
// 생성 중에는 클릭 시점의 사본을 묶는다. 중단 시에는 최신 상태로 자동 준비한다.
async function preparePartial() {
  const plan=lesson?.plan;
  if (!planSize(plan) || plan.completed.length===plan.batches.length) return;
  clearPartial();
  const task=partialTask=new AbortController();offerSnapshot();
  const link=$('#partial-download'), note=$('#partial-status');
  $('#partial').hidden=false;
  note.textContent='완료한 쪽을 PDF로 묶고 있어요.';
  try {
    const doc=completedLesson({...plan,scope:lesson.scope,meta:lesson.meta});
    const ids=doc.scopeIndices, range=pageList(ids), verified=verifiedCount(plan);
    const result=await exportLesson(lesson.file,doc,{signal:task.signal,pdfDoc:lesson.pdf,onProgress:(i,n)=>{
      if (task===partialTask) note.textContent=`완료한 쪽 PDF 준비 중  ${i} / ${n}쪽`;
    }});
    if (task!==partialTask || lesson?.plan!==plan) return;
    const label=range.includes(',')?`선택${ids.length}장`:`${range}쪽`;
    link.download=pdfName(doc,`부분본_${label}`);
    partialBlob=result.blob;link.href=partialUrl=URL.createObjectURL(result.blob);
    link.textContent=range.length>22?`완료한 ${ids.length}장 PDF 받기`:`${range}쪽 PDF 받기`;
    link.hidden=false;partialLength=`${ids.length}:${verified}`;
    const held=doc.pending.length?`\n${pageList(doc.pending)}쪽은 핵심 해설 없이 교안과 필기 칸만 넣었어요.`:'';
    note.textContent=`부분본 · 본문 ${result.body}장${result.pages>result.body?` + 부록 ${result.pages-result.body}장`:''} · AI에 다시 보내지 않아요.`+held+qualityNote(doc,result);
    if (document.activeElement===$('#error'))link.focus({preventScroll:true});
  } catch {
    if (task!==partialTask) return;
    note.textContent='PDF를 묶지 못했어요. 완료한 해설은 이 탭에 남아 있어요.';
    $('#partial-rebuild').textContent='완료한 쪽 PDF 다시 묶기';
    $('#partial-rebuild').hidden=false;
  } finally { if (task===partialTask) {partialTask=null;offerSnapshot();} }
}
$('#save-progress').onclick=$('#partial-rebuild').onclick=preparePartial;

async function generate() {
  if(job || !lesson?.scope.indices.length) return {ok:false,message:'만들 쪽이 없어요.'};
  const config=aiConfig();
  const plan=currentPlan(config);
  const {batches,completed,originals,deferred}=plan;
  const previous=completed.length;
  if(previous<batches.length && !requireKey(config)) {openAISettings(true);return {ok:false,stop:true,message:'AI 연결이 필요해요.'};}
  const owner=lesson,{scope,meta,file,pdf}=owner;
  // 전송 없는 다시 묶기라도 마지막으로 확정한 선택을 복구한다. 숨긴 쪽의 해설은 재확장에 쓴다.
  if(previous) owner.saved=checkpoint.save(owner);
  clearPartial();
  $('#save-progress').before($('#partial'));
  const task=job=new AbortController(), {signal}=task;
  let timer,received=false,current='',requestAt=0,lastAt=0,attemptCtl=null,stalled=false,waitUntil=0,waitWhy='';
  view('busy');error();offerSnapshot();status('선택한 쪽을 준비하고 있어요.',0);
  $('#busy').scrollIntoView({block:'center'});
  let wake;
  async function stayAwake() {
    if(!navigator.wakeLock || document.hidden || signal.aborted || job!==task || (wake && !wake.released))return;
    try {
      const lock=await navigator.wakeLock.request('screen');
      if(signal.aborted || job!==task || document.hidden || (wake && !wake.released)) await lock.release();
      else wake=lock;
    } catch { /* 화면 유지 권한이 없어도 해설은 계속 만든다. */ }
  }
  document.addEventListener('visibilitychange',stayAwake);void stayAwake();
  function saveProgress(part) {
    if(job!==task || signal.aborted || lesson!==owner)return;
    if(part)rememberPart(owner.cache,part);
    owner.deferred=deferred;owner.recovery=null;
    owner.saved=checkpoint.save(owner);offerSnapshot();
  }
  const tick=()=>{
    if (waitUntil && !signal.aborted) {
      const left=Math.max(0,Math.ceil((waitUntil-Date.now())/1000));
      $('#work-time').textContent=`${left}초 뒤 다시 보내요`;
      return;
    }
    if (!requestAt || signal.aborted) return;
    const seconds=Math.floor((Date.now()-requestAt)/1000);
    const idle=Math.floor((Date.now()-lastAt)/1000);
    $('#work-time').textContent=`이번 요청 ${Math.floor(seconds/60)}분 ${seconds%60}초`;
    if (idle>=20) $('#work-note').textContent=received ? `마지막 응답 후 ${idle}초가 지났어요. 새 내용이 오면 계속 진행해요.` : `첫 응답을 ${seconds}초째 기다리고 있어요. 3분이 지나면 이 쪽만 다시 보내요.`;
  };
  const clock=setInterval(tick,1000);
  // 경과 시간 표시와 실제 수신 신호를 분리한다. 타이머는 응답이 끊겼을 때만 만료되며, 그 요청 하나만 끊는다.
  function watch() {
    lastAt=Date.now();clearTimeout(timer);
    timer=setTimeout(()=>{stalled=true;attemptCtl?.abort();},180000);
  }
  // 끊김·서버 오류·분당 한도는 같은 묶음만 최대 2번 자동으로 다시 보낸다. 완료한 쪽은 다시 보내지 않는다.
  function onWait({attempt,max,waitMs,error:e}) {
    clearTimeout(timer);requestAt=0;received=false;
    waitUntil=Date.now()+waitMs;
    waitWhy=e.status===429?'사용 한도에 걸려':e.stalled?'응답이 멈춰':e.network?'연결이 끊겨':e.status>=500||e.status===408?'서버가 응답하지 못해':'응답이 끊겨';
    status(`${current} ${waitWhy} 같은 쪽을 다시 보낼게요 (자동 재요청 ${attempt}/${max})`);
    $('#work-note').textContent=`${/[가-힣]/.test(e.message)?e.message+' ':''}받은 쪽은 그대로 있어요. 기다리지 않으려면 중단 후 완료한 쪽 PDF를 받으세요.`;
    tick();
  }
  function sendAttempt(cfg,args) {
    return sendWithRetry(async attempt=>{
      const ctl=attemptCtl=new AbortController();stalled=false;
      const relay=()=>ctl.abort();signal.addEventListener('abort',relay,{once:true});
      if(attempt){
        waitUntil=0;requestAt=Date.now();received=false;watch();tick();
        status(`${current} 다시 보낸 요청의 첫 응답을 기다리고 있어요 (자동 재요청 ${attempt}/${MAX_RETRIES})`);
      }
      try { return await askAI(cfg,{...args,signal:ctl.signal}); }
      catch(e){
        if(stalled && !signal.aborted) throw Object.assign(new Error(received?'응답 도중 3분 동안 새 내용이 오지 않았어요.':'3분 동안 첫 응답이 오지 않았어요.'),{uncertain:true,stalled:true});
        throw e;
      } finally { signal.removeEventListener('abort',relay); }
    },{signal,onWait});
  }
  function onProgress(i,n,title,stage,batch) {
    clearTimeout(timer);requestAt=0;received=false;
    current=numbers(batch.slides)+'쪽';
    $('#work-step').textContent=`${config.name} · 요청 ${i+1-previous} / ${n-previous}`;
    const receivedPages=planSize(plan), total=scope.indices.length-originals.length;
    $('#work-count').textContent=`받은 쪽 ${receivedPages} / ${total}`+(deferred.size?` · 해설 보류 ${deferred.size}장`:'');
    $('#work-time').textContent='';$('#work-note').textContent='';
    const progress=receivedPages/total;
    if(stage!=='request') return status(title,progress);
    requestAt=Date.now();watch();tick();
    $('#work-note').textContent='이 탭을 열어 두세요. 답을 확인한 뒤 다음 단계로 넘어가요.';
    status(`${current} 첫 응답을 기다리고 있어요`,progress);
  }
  function onActivity(state,chars) {
    if (signal.aborted || !requestAt) return;
    watch();received=true;
    const writing=state==='writing';
    const message=writing?`${current} 답을 받고 있어요`:`${current} 해설을 준비하고 있어요`;
    if ($('#work-status').textContent!==message) $('#work-status').textContent=message;
    $('#work-note').textContent=writing ? `응답 ${chars.toLocaleString('ko-KR')}자 수신 · 다 받으면 쪽 번호와 근거를 확인해요.` : `${config.name}가 요청을 처리 중이에요. 아직 해설 본문은 도착하지 않았어요.`;
  }
  try {
    const doc=await createLesson({meta,scope,batches,completed,originals,deferred,config,signal,send:sendAttempt,onProgress,onActivity,
      onVerified:saveProgress,onDeferred:()=>saveProgress(),
      readImages:ids=>renderJpegPages(file,ids,{pdfDoc:pdf,enhance:config.pageImages,width:1280,quality:.87,
        maxEncoded:config.pageImages?2*1024*1024:Infinity,signal,onProgress:(i,n)=>{
        signal.throwIfAborted();status(`교안 그림 준비 중  ${i} / ${n}쪽`);
      }})});
    clearTimeout(timer);requestAt=0;signal.throwIfAborted();
    current='PDF 만들기';
    if(partialTask)clearPartial();
    offerSnapshot();
    $('#work-step').textContent='선택한 쪽 수신 완료';
    $('#work-count').textContent='';$('#work-time').textContent='';
    $('#work-note').textContent='이 기기에서 원본과 해설을 합쳐요. AI에 더 보내지 않아요.';
    status('해설지 PDF를 만들고 있어요',0);
    const result=await exportLesson(file,doc,{signal,pdfDoc:pdf,onProgress:(i,n)=>{
      $('#work-count').textContent=`본문 ${i} / ${n}쪽`;
      $('#meter').value=(i-1)/n;
    }});
    signal.throwIfAborted();
    if (job!==task || lesson.scope!==scope) return {ok:false,aborted:true,message:'만들기를 중단했어요.'};
    releaseResult(); resultUrl=URL.createObjectURL(result.blob);
    const download=$('#download');download.href=resultUrl;
    const held=doc.pending.length, range=pageList(doc.pending);
    download.download=pdfName(meta,held?'해설보류포함':'');
    $('#result').toggleAttribute('data-pending',!!held);
    $('#result .ready-icon').textContent=held?'!':'✓';
    $('#result h2').textContent=held?(held===1?`${range}쪽은 핵심 해설 없이 넣었어요.`:`${held}장은 핵심 해설 없이 넣었어요.`):'해설지가 준비됐어요.';
    download.textContent=held?`전체 ${result.pages}쪽 PDF 받기`:'해설지 PDF 받기';
    $('#retry-panel').hidden=!held;
    if(held){
      $('#retry-info').textContent=`${range}쪽은 핵심 해설을 확인하지 못해 교안과 필기 칸만 해설지 양식으로 넣었어요.`;
      $('#retry-cost').textContent=`완료한 쪽은 다시 보내지 않아요. ${config.label}에 ${batches.length-completed.length}회 요청하며 사용 한도나 요금이 적용될 수 있어요.`;
      $('#retry-pages').textContent=range.length<=18?`${range}쪽 해설만 다시 만들기`:`보류한 ${held}장만 다시 만들기`;
    }
    $('#result-line').style.setProperty('--p',String(lesson.pages.length?Math.max(...scope.indices)/lesson.pages.length:0));
    const extras=[];
    if(result.details) extras.push('보충 설명');
    if(result.questions) extras.push(`연습문제 ${result.questions}개와 풀이`);
    $('#result-scope').textContent=`교안 ${pageList(scope.indices)}쪽 · 본문 ${result.body}장` +
      (extras.length ? `\n부록 ${result.pages-result.body}장 · ${extras.join(' · ')}` : '');
    if (originals.length) $('#result-scope').textContent+=`\n${numbers(originals)}쪽은 해설 없이 교안과 필기 칸만 넣었어요.`;
    $('#download-info').textContent=`PDF ${(result.blob.size/1048576).toFixed(1)} MB  ·  ${result.pages}쪽  ·  저장 후 평소 쓰던 필기앱에서 여세요.`+qualityNote(doc,result);
    clearPartial();view('result');download.focus();
    return {ok:true,blob:result.blob,name:download.download,held,pages:result.pages};
  } catch(e) {
    if(job!==task || lesson!==owner) return {ok:false,aborted:true,message:'만들기를 중단했어요.'};
    $('#api-run').before($('#partial'));
    view('range-panel');connection();
    const why=signal.aborted ? '만들기를 중단했어요.' : /[가-힣]/.test(e.message) ? e.message : '해설지를 만들지 못했어요. 선택한 범위는 그대로예요.';
    const sent=requestAt || waitUntil;
    const tries=e?.retries>0 ? ` 자동으로 ${e.retries}번 더 보냈지만 받지 못했어요.` : '';
    const uncertain=sent && (signal.aborted || e.uncertain || e.status>=500);
    const usage=/사용량에 포함/.test(why)?'':' 보낸 요청은 사용량에 포함될 수 있어요.';
    const note=tries ? tries+usage : uncertain ? ' 자동으로 다시 보내지 않았어요.'+usage : '';
    const other=config.provider==='gemini' && !signal.aborted && (e?.status===503 || e?.quota==='day') ? ' AI 연결에서 다른 Gemini 모델을 고를 수 있어요. 모델을 바꾸면 처음부터 다시 만드니 받은 쪽은 부분본으로 받아 두세요.' : '';
    const shown=`${current && !e.failedPage ? current+' · ' : ''}${why}${note}${other}`;
    error(shown);
    waitUntil=0;lastPartial=null;
    if (planSize(plan) && completed.length<batches.length && lesson.plan===plan) {
      if (partialLength!==`${planSize(plan)}:${verifiedCount(plan)}`) lastPartial=preparePartial();
    }
    $('#error').focus({preventScroll:true});$('#error').scrollIntoView({block:'center'});
    return {ok:false,aborted:signal.aborted,message:shown,status:e?.status,quota:e?.quota};
  } finally {
    clearTimeout(timer);clearInterval(clock);
    document.removeEventListener('visibilitychange',stayAwake);wake?.release().catch(()=>{});
    if(job===task)job=null;
    $('#api-run').before($('#partial'));
  }
}

// 여러 PDF는 한 파일씩 차례로 같은 흐름(읽기 → 범위 → 만들기)을 거친다. 한 파일이 실패해도 받은 쪽은 남기고 다음 파일로 간다.
const isPdf=f=>/\.pdf$/i.test(f?.name||'') || f?.type==='application/pdf';
function choose(files) {
  const list=[...files||[]].filter(isPdf);
  if(job || batch?.running) return;
  if(!list.length) return error('PDF 파일을 선택해 주세요.');
  if(list.length===1) {closeBatch(false);return read(list[0]);}
  closeBatch(false);
  batch={files:list.map(file=>({file,state:'wait',note:'대기'})),running:false};
  view('start');$('#batch').hidden=false;$('#batch-done').hidden=true;$('#batch-setup').hidden=false;$('#batch-close').hidden=false;
  paintBatch();batchNote();$('#batch-run').focus();
}
function paintBatch() {
  if(!batch) return;
  $('#batch-list').replaceChildren(...batch.files.map(it=>h('li',{'data-state':it.state},
    h('span',{class:'b-name'},it.file.name),
    ...(it.url?[h('a',{class:'b-get',href:it.url,download:it.name},it.state==='part'?'부분본 받기':'PDF 받기')]:[]),
    h('span',{class:'b-state'},it.note))));
}
function batchNote() {
  if(!batch || batch.running) return;
  const c=aiConfig(), left=batch.files.filter(x=>!['done','part'].includes(x.state)).length;
  $('#batch-run').textContent=left===batch.files.length?`${left}개 해설지 만들기`:`남은 ${left}개 다시 만들기`;
  $('#batch-setup').hidden=!left;
  $('#batch-note').textContent=requireKey(c)?`파일마다 고른 범위를 ${c.label}에 차례로 보내요. 사용 한도나 요금이 적용될 수 있어요.\n한 파일이 실패하면 받은 쪽까지 PDF로 남기고 다음 파일로 넘어가요. 키 오류나 하루 한도에서는 멈춰요.`:'처음 한 번 AI 연결이 필요해요. 연결 전에는 교안을 보내지 않아요.';
}
function keep(run,it,blob,name) {
  const taken=run.files.filter(x=>x!==it && x.name).map(x=>x.name);
  it.blob=blob;it.name=uniqueNames([...taken,name]).at(-1);
  if(it.url) URL.revokeObjectURL(it.url);
  it.url=URL.createObjectURL(blob);
}
async function runBatch() {
  if(!batch || batch.running || job) return;
  if(!requireKey(aiConfig())) return openAISettings(true);
  const run=batch;run.running=true;run.cancelled=false;run.halt='';
  const all=document.querySelector('input[name="batch-mode"]:checked')?.value==='all';
  for(const it of run.files) if(!['done','part'].includes(it.state)) {it.state='wait';it.note='대기';}
  $('#batch-setup').hidden=$('#batch-done').hidden=$('#batch-close').hidden=true;$('#batch').toggleAttribute('data-running',true);
  const total=run.files.length;
  for(const [i,it] of run.files.entries()) {
    if(batch!==run) return;
    if(it.state!=='wait') continue;
    if(run.cancelled || run.halt) {it.state='skip';it.note=run.halt || '중단해서 보내지 않았어요.';continue;}
    it.state='run';it.note='교안 읽는 중';paintBatch();
    $('#batch-title').textContent=`교안 일괄 만들기 · ${i+1} / ${total}`;
    await read(it.file);
    if(batch!==run) return;
    if(run.cancelled) {it.state='skip';it.note='중단했어요.';continue;}
    if(lesson?.file!==it.file) {it.state='fail';it.note=$('#open-error').textContent || '교안을 읽지 못했어요.';paintBatch();continue;}
    const count=lesson.pages.length;
    select({first:1,last:all || !lesson.suggestion.boundary?count:lesson.suggestion.boundary,clear:true});
    if($('#api-run').disabled && !$('#text-limit').hidden && !$('#original-only').parentElement.hidden) {
      $('#original-only').checked=true;clearPartial();lesson.plan=null;connection();
    }
    if($('#api-run').disabled) {it.state='fail';it.note=$('#text-warning').textContent || '이 연결로는 만들 수 없는 파일이에요.';paintBatch();continue;}
    it.note=`${pageList(lesson.scope.indices)}쪽 해설지를 만들고 있어요`;paintBatch();
    const out=await generate();
    if(batch!==run) return;
    if(out?.ok) {
      keep(run,it,out.blob,out.name);it.state=out.held?'part':'done';
      it.note=out.held?`${out.held}장은 핵심 해설 없이 교안만 넣었어요 · ${out.pages}쪽`:`완료 · PDF ${out.pages}쪽`;
    } else {
      if(lastPartial) await lastPartial.catch(()=>{});
      const part=partialBlob;
      if(part) keep(run,it,part,$('#partial-download').download || pdfName(lesson.meta,'부분본'));
      it.state=part?'part':'fail';
      it.note=(out?.message || '해설지를 만들지 못했어요.')+(part?' 받은 쪽까지 PDF로 남겼어요.':'');
      if(out?.aborted) run.cancelled=true;
      else if(out?.stop || out?.status===401 || out?.status===403 || out?.quota==='day') run.halt='앞 파일에서 키나 사용 한도 문제가 생겨 보내지 않았어요.';
    }
    paintBatch();
  }
  finishBatch(run);
}
function finishBatch(run) {
  run.running=false;$('#batch').removeAttribute('data-running');
  $('#batch-title').textContent='교안 일괄 만들기';
  reset();
  const ready=run.files.filter(x=>x.blob), count=s=>run.files.filter(x=>x.state===s).length;
  const fail=run.files.length-count('done')-count('part');
  $('#batch-done').hidden=false;$('#batch-close').hidden=false;
  $('#batch-summary').textContent=[`완료 ${count('done')}개`,count('part') && `일부만 ${count('part')}개`,fail && `못 만듦 ${fail}개`].filter(Boolean).join(' · ')+
    (ready.length?'\nPDF는 이 탭에만 있어요. 닫기 전에 받아 두세요.':'');
  const zip=$('#batch-zip');
  zip.hidden=true;zip.removeAttribute('href');
  if(run.zipUrl) {URL.revokeObjectURL(run.zipUrl);run.zipUrl=null;}
  if(ready.length>1) Promise.all(ready.map(async x=>({name:x.name,bytes:new Uint8Array(await x.blob.arrayBuffer())}))).then(files=>{
    if(batch!==run || run.running) return;
    run.zipUrl=URL.createObjectURL(makeZip(files));
    zip.href=run.zipUrl;zip.download=`해설지_${files.length}개.zip`;zip.textContent=`${files.length}개 모두 받기 (ZIP)`;zip.hidden=false;
  }).catch(()=>{$('#batch-summary').textContent+='\nZIP을 만들지 못했어요. 파일별로 받아 주세요.';});
  paintBatch();batchNote();
  (zip.hidden?$('#batch-list a') || $('#batch-close'):zip)?.focus();
}
function closeBatch(back=true) {
  if(batch?.running) return;
  for(const it of batch?.files || []) if(it.url) URL.revokeObjectURL(it.url);
  if(batch?.zipUrl) URL.revokeObjectURL(batch.zipUrl);
  batch=null;$('#batch').hidden=true;$('#batch').removeAttribute('data-running');$('#batch-list').replaceChildren();
  if(back) reset();
}
$('#batch-run').onclick=runBatch;
$('#batch-close').onclick=()=>closeBatch();

const input=$('#pdf-file'), drop=$('#drop');
input.onchange=()=>choose(input.files);
for(const name of ['dragover','dragenter']) drop.addEventListener(name,e=>{e.preventDefault();drop.classList.add('is-over');});
drop.ondragleave=()=>drop.classList.remove('is-over');
drop.ondrop=e=>{e.preventDefault();drop.classList.remove('is-over');choose(e.dataTransfer.files);};
$('#replace').onclick=()=>input.click();
$('.brand').onclick=e=>{e.preventDefault();if(batch?.running) return;if(batch) closeBatch();else if(!job) reset();};
$('#cancel').onclick=()=>{if(batch?.running) batch.cancelled=true;if(lesson) job?.abort();else reset();};
$('#edit-range').onclick=()=>{view('range-panel');select();};
$('#back').onclick=()=>select({last:lesson.last-1});
$('#forward').onclick=()=>select({last:lesson.last+1});
$('#all-pages').onclick=()=>select({first:1,last:lesson.pages.length,clear:true});
$('#reset-range').onclick=()=>select({first:1,last:lesson.suggestion.boundary,clear:true});
$('#progress-range').oninput=e=>select({last:+e.target.value});
$('#last-page').oninput=e=>select({last:+e.target.value});
$('#first-page').onchange=e=>select({first:+e.target.value});
$('#pick-pages').onclick=e=>{
  if (!e.target.matches('button')) return;
  const n=+e.target.value, include=!lesson.scope.indices.includes(n);
  if(include===(n>=lesson.first && n<=lesson.last)) lesson.overrides.delete(n);
  else lesson.overrides.set(n,include);
  select({focus:n});
};
$('#original-only').onchange=()=>{clearPartial();lesson.plan=null;error();connection();};
$('#api-run').onclick=generate;
$('#retry-pages').onclick=()=>{
  if(lesson?.plan?.deferred.size && !$('#result').hidden)void generate();
};
document.addEventListener('ttak:ai-change',()=>{
  if(lesson && checkpoint.profile(aiConfig())!==lesson.profile) {
    job?.abort();releaseResult();clearPlan();error();view('range-panel');
  }
  connection();batchNote();
});
checkpoint.current();
$('#wipe-data').onclick=async()=>{
  if(!confirm('이 브라우저의 이전 노트·임시 PDF·연결 설정도 모두 지울까요? 내려받은 파일은 그대로예요.')) return;
  checkpoint.clear();reset();const raw=store.raw();
  if(raw) for(const key of Object.keys(raw)) if(key.startsWith('ttak.')) raw.removeItem(key);
  document.dispatchEvent(new Event('ttak:wipe'));
  try {await idbAdapter.clearPrefix('');toast('이 브라우저의 학습 기록을 지웠어요.');}
  catch {error('이전 기록의 삭제 여부를 확인하지 못했어요.');}
};
mountAI();
if (!new URLSearchParams(location.search).has('safe')) offline();
window.launchQueue?.setConsumer(async({files})=>{
  if (!files?.length || job || lesson || batch) return;
  try {choose(await Promise.all(files.map(f=>f.getFile())));} catch {error('교안 파일을 직접 선택해 주세요.');}
});
