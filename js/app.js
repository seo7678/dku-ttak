// One upload, a confirmed selection, one workbook. No chat, prompt setup, or persistent course copies.
import {$,h,store,toast} from './ui/dom.js';
import {extractPdfPages,renderJpegPages,openDoc} from './ui/vendor.js';
import {slidesFromPages} from './lib/parse.js';
import {inferLesson,proposeEnd,buildScope,pageList} from './lib/scope.js';
import {createLesson,lessonBatches} from './lib/lesson.js';
import {mountAI,aiConfig,requireKey,askAI,openAISettings} from './extras/ai.js';
import {exportLesson} from './lib/print-lesson.js';
import {mount as offline} from './extras/sw-register.js';
import {idbAdapter} from './extras/idb.js';

let lesson, job, resultUrl, previewTask, previewTimer, rendering=0;
const status = (message,value) => {
  $('#work-status').textContent=message;
  if (value==null) $('#meter').removeAttribute('value'); else $('#meter').value=value;
};
function error(message='') {
  $('#error').textContent=message; $('#error').hidden=!message;
}
function view(id) {
  $('#start').hidden=id!=='start';$('#lesson').hidden=id==='start';
  for(const name of ['range-panel','busy','result']) $('#'+name).hidden=id!==name;
  $('#replace').hidden=id==='busy';
}
function releaseResult() {
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultUrl=null;$('#download').removeAttribute('href');
}
function reset() {
  job?.abort(); job=null;rendering++;clearTimeout(previewTimer);previewTask?.cancel();
  lesson?.pdf.destroy().catch(()=>{});lesson=null;releaseResult();error();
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
  const {scope}=lesson;
  const fullPrefix=scope.indices.length===scope.progress && scope.progress>0;
  const button=$('#api-run');
  button.disabled=!scope.indices.length;
  const range=fullPrefix?`${scope.progress}쪽까지`:`선택한 ${scope.indices.length}쪽`;
  button.textContent=button.disabled?'마지막으로 배운 쪽을 골라 주세요':`${range} 해설지 만들기`;
  const batches=lessonBatches(scope,config);
  const media=batches.some(b=>b.picturePages.length)?'글과 원본 이미지':'추출된 글만';
  $('#api-scope').textContent=button.disabled?'':ready ? `${config.label}에 ${media} 전송 · ${batches.length}회 요청 · 사용 한도나 요금이 적용될 수 있어요.` : `처음 한 번 AI 연결이 필요해요. 연결 전에는 교안을 보내지 않아요.`;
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
  const scope=l.scope=buildScope({pages:l.pages,progress:l.last,excluded,included});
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
  try {
    const marks=[];
    const pages=await extractPdfPages(file,(i,n)=>{
      if(job===task) status(`교안과 필기 단서 확인 중  ${i} / ${n}쪽`,i/n);
    },{marks,signal:task.signal});
    task.signal.throwIfAborted();
    const slides=slidesFromPages(pages);
    if(!slides.length) throw Error('교안에 페이지가 없어요.');
    const meta=inferLesson({filename:file.name,pages:slides});
    for (const s of slides) {
      s.mark=marks[s.index-1];
      if (!s.text.trim()) s.title=`${s.index}쪽 그림`;
      else if (/^\d+$/.test(s.title)) s.title=s.text.split('\n').find(t=>t.trim().length>2 && !/^week\s*\d/i.test(t))?.slice(0,65) || `교안 ${s.index}쪽`;
    }
    const pdf=await openDoc(file);
    if(job!==task) {await pdf.destroy();return;}
    const suggestion=proposeEnd(slides);
    lesson={file,pdf,pages:slides,meta,suggestion,first:1,last:suggestion.boundary,overrides:new Map()};
    $('#lesson-title').textContent=[meta.course,meta.week && meta.week+'주차'].filter(Boolean).join('  ·  ') || file.name;
    for (const id of ['first-page','last-page','progress-range']) $('#'+id).max=slides.length;
    $('#total').textContent=`/ ${slides.length}쪽`;
    $('#pick-pages').replaceChildren(...slides.map(s=>h('button',{type:'button',value:String(s.index),title:s.title,'aria-label':`${s.index}쪽 포함`},String(s.index))));
    view('range-panel');select();
  } catch(e) {
    if (task.signal.aborted) return;
    reset();error(e.name==='PasswordException'?'암호를 해제한 PDF를 넣어 주세요.':'교안을 읽지 못했어요. 열 수 있는 PDF 한 파일을 다시 선택해 주세요.');
  } finally {if (job===task) job=null;}
}

async function generate() {
  if(job || !lesson?.scope.indices.length) return;
  const config=aiConfig();
  if(!requireKey(config)) return openAISettings(true);
  const {scope,meta,file}=lesson;
  const task=job=new AbortController(), {signal}=task;
  let timer,timeout=false;
  const batches=lessonBatches(scope,config);
  view('busy');error();status('선택한 쪽을 준비하고 있어요.',0);
  try {
    const doc=await createLesson({meta,scope,batches,config,signal,send:askAI,
      readImages:ids=>renderJpegPages(file,ids,{width:1280,quality:.87,signal,onProgress:(i,n)=>{
        signal.throwIfAborted();status(`교안 그림 준비 중  ${i} / ${n}쪽`);
      }}),
      onProgress:(i,n,title)=>{
        clearTimeout(timer);timer=setTimeout(()=>{timeout=true;task.abort();},180000);
        status(`${title}  ·  ${i+1} / ${n}묶음`,.6*i/n);
      }});
    clearTimeout(timer);signal.throwIfAborted();
    const result=await exportLesson(file,doc,{signal,onProgress:(i,n)=>status(`원본과 해설을 PDF로 묶는 중  ${i} / ${n}쪽`,.6+.4*i/n)});
    signal.throwIfAborted();
    if (job!==task || lesson.scope!==scope) return;
    releaseResult(); resultUrl=URL.createObjectURL(result.blob);
    const download=$('#download');download.href=resultUrl;
    const name=[meta.course || '수업',meta.week && `${meta.week}주차`,'해설지'].filter(Boolean).join('_');
    download.download=name.replace(/[\\/:*?"<>|]/g,'_')+'.pdf';
    $('#result-line').style.setProperty('--p',String(lesson.pages.length?Math.max(...scope.indices)/lesson.pages.length:0));
    const extras=[];
    if(result.details) extras.push('보충 설명');
    if(result.questions) extras.push(`연습문제 ${result.questions}개와 풀이`);
    $('#result-scope').textContent=`교안 ${pageList(scope.indices)}쪽 · 본문 ${result.body}장` +
      (extras.length ? `\n부록 ${result.pages-result.body}장 · ${extras.join(' · ')}` : '');
    $('#download-info').textContent=`PDF ${(result.blob.size/1048576).toFixed(1)} MB  ·  ${result.pages}쪽  ·  저장 후 평소 쓰던 필기앱에서 여세요.`;
    view('result');download.focus();
  } catch(e) {
    if(job!==task) return;
    view('range-panel');
    error(signal.aborted ? `${timeout?'응답 시간이 초과됐어요.':'만들기를 중단했어요.'} 이미 보낸 요청은 사용량에 포함될 수 있어요.` : /[가-힣]/.test(e.message) ? e.message : '해설지를 만들지 못했어요. 선택한 범위는 그대로예요.');
    if (!signal.aborted) console.warn('workbook generation stopped:', e.name);
  } finally { clearTimeout(timer);if(job===task) job=null; }
}

const input=$('#pdf-file'), drop=$('#drop');
input.onchange=()=>read(input.files[0]);
for(const name of ['dragover','dragenter']) drop.addEventListener(name,e=>{e.preventDefault();drop.classList.add('is-over');});
drop.ondragleave=()=>drop.classList.remove('is-over');
drop.ondrop=e=>{e.preventDefault();drop.classList.remove('is-over');if(e.dataTransfer.files.length!==1) return error('PDF 하나만 선택해 주세요.');read(e.dataTransfer.files[0]);};
$('#replace').onclick=()=>input.click();
$('.brand').onclick=e=>{e.preventDefault();if(!job) reset();};
$('#cancel').onclick=()=>{if(lesson) job?.abort();else reset();};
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
$('#api-run').onclick=generate;
document.addEventListener('ttak:ai-change',()=>{if(lesson) job?.abort();connection();});
$('#wipe-data').onclick=async()=>{
  if(!confirm('이 브라우저의 이전 노트·임시 PDF·연결 설정도 모두 지울까요? 내려받은 파일은 그대로예요.')) return;
  reset();const raw=store.raw();
  if(raw) for(const key of Object.keys(raw)) if(key.startsWith('ttak.')) raw.removeItem(key);
  document.dispatchEvent(new Event('ttak:wipe'));
  try {await idbAdapter.clearPrefix('');toast('이 브라우저의 학습 기록을 지웠어요.');}
  catch {error('이전 기록의 삭제 여부를 확인하지 못했어요.');}
};
mountAI();
if (!new URLSearchParams(location.search).has('safe')) offline();
window.launchQueue?.setConsumer(async({files})=>{
  if (!files?.length || job || lesson) return;
  try {await read(await files[0].getFile());} catch {error('교안 파일을 직접 선택해 주세요.');}
});
