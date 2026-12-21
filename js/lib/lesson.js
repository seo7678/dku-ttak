import {buildPrompt} from './prompt.js';
import {parseReply} from './reply.js';
import {verifyGuide} from './verify.js';
import {materials} from './workbook.js';

// Each group contains original PDF indices. It must not reopen the prefix ending at max(index).
export function lessonBatches(scope, config) {
  const images = config.provider === 'gemini' || config.pageImages || (config.subscription && ['codex','claude'].includes(config.provider));
  const batches = [];
  // DeepSeek는 글과 이미지 모두 첫 답을 작게 받고, 재시도할 때도 작은 범위만 다시 보낸다.
  const deep = config.provider === 'opencode';
  const limit = deep ? 3 : 8, chars = deep ? 9000 : 24000;
  let size = 0;
  for (const page of scope.pages) {
    if (!batches.length || batches.at(-1).length >= limit || size + page.text.length > chars) {
      batches.push([]); size = 0;
    }
    batches.at(-1).push(page); size += page.text.length;
  }
  return batches.map(slides => {
    const ids = slides.map(s=>s.index);
    return {slides, progress:ids.at(-1), picturePages:images ? ids : [],
      ink:images ? {pages:ids, kind:'mine', attached:true} : null};
  });
}

const sections = ['summary','notes','emphasis','pitfalls'];
const pageMention = /(?:\b(?:p(?:age)?\.?\s*|ink-p|pan-p)(\d+)(?!\d)|(?<!\d)(\d+)\s*(?:쪽|페이지))/giu;
function outside(text, selected) {
  return [...String(text).matchAll(pageMention)].some(m=>!selected.has(Number(m[1] || m[2])));
}

// Reject a bad cross-reference as a whole. Merely erasing the ID would retain its text.
export function verifyBatch(raw, batch, engine) {
  const normalized = parseReply(raw,{engine});
  const selected = new Set(batch.slides.map(s=>s.index));
  const photos = new Set(batch.picturePages);
  const validRef = ref => /^P\d+$/.test(ref) ? selected.has(+ref.slice(1)) : /^ink-p\d+$/.test(ref) && photos.has(+ref.slice(5));
  const seen = new Set();
  normalized.slides = normalized.slides.filter(s=>selected.has(s.slide));
  for (const slide of normalized.slides) {
    const n = slide.slide;
    if (seen.has(n)) throw Error(`${n}쪽의 해설이 중복됐어요. 다시 만들어 주세요.`);
    seen.add(n);
    for (const k of ['title','stage','flow']) if (outside(slide[k],selected)) slide[k]='';
    slide.emphasis=[];
    for (const k of sections) slide[k] = slide[k].filter(s=>s.refs.every(validRef) &&
      s.refs.some(ref=>ref===`P${n}` || ref===`ink-p${n}`) && !outside([s.lead,s.text,s.quote].join(' '),selected));
  }
  normalized.questions = normalized.questions.filter(q=>selected.has(q.slide) && q.refs.every(validRef) && !outside(q.question+' '+q.answer,selected));
  const v = verifyGuide(normalized,{...batch,notes:[],sentNoteIds:[]});
  for (const s of v.slides) {
    const source=batch.slides.find(p=>p.index===s.slide);
    const card=normalized.slides.find(c=>c.slide===s.slide);
    s.originalText=source.text;
    s.stage=card?.stage || '';
    s.flow=card?.flow || '';
    s.nonContent=card?.nonContent;
    if (s.missing) throw Object.assign(Error(`선택한 ${s.slide}쪽이 AI 응답에서 빠졌어요.`),{failedPage:s.slide});
    // Count only core summary text that will survive the workbook's display filters.
    const {brief}=materials({slide:s.slide, summary:s.summary}, {allowedRefs:refs=>refs.length>0 && refs.every(validRef)});
    if (!s.nonContent && !brief.some(entry=>entry.kind==='ai' && !entry.detail)) {
      throw Object.assign(Error(`${s.slide}쪽에 핵심 해설이 없어 멈췄어요. 범위는 그대로 유지했어요.`),{failedPage:s.slide});
    }
    if (!s.title || /^\d+$/.test(s.title)) s.title=source.title;
    if (!source.text.trim() && !photos.has(s.slide)) {
      s.stage='';s.flow='';s.title=source.title;
      for (const k of sections) s[k]=[];
    }
  }
  return v;
}

// 원본만 싣는 선택은 글 전용 연결에서 직접 확인한 경우에만 적용한다.
export function lessonPlan(scope, config, allowOriginals = false) {
  const blank = config.provider === 'opencode' && !config.pageImages ? scope.pages.filter(s=>!s.text.trim()) : [];
  const originals = allowOriginals ? blank : [];
  const pages = originals.length ? scope.pages.filter(s=>s.text.trim()) : scope.pages;
  return {blank, originals, batches:lessonBatches({pages}, config)};
}

// 완료된 묶음만으로 독립된 문서를 만든다. 원본 번호와 검증된 근거는 그대로 둔다.
export function completedLesson({meta, scope, batches, completed}) {
  if (!completed.length) return null;
  const slides=[], questions=[];
  for (const [i,part] of completed.entries()) {
    const batch=batches[i];
    if (!batch || part.batch!==batch || part.slides.length!==batch.slides.length ||
        part.slides.some((s,j)=>s.slide!==batch.slides[j].index || !scope.indices.includes(s.slide))) {
      throw Error('저장할 해설의 범위가 바뀌었어요.');
    }
    slides.push(...part.slides); questions.push(...part.questions);
  }
  return {...meta,progress:slides.at(-1).slide,scopeIndices:slides.map(s=>s.slide),slides,questions};
}

// 완성된 JSON이지만 뒤쪽 해설이 빠졌다면 앞부분을 그 범위만으로 다시 검증한다.
// 실패한 쪽에 의존하는 문장과 문제는 내보내지 않는다. 중간 스트림은 여기까지 오지 않는다.
function keepVerifiedPrefix(text, batch, config, batches, completed) {
  for (let n=batch.slides.length-1;n>0;n--) {
    const [prefix]=lessonBatches({pages:batch.slides.slice(0,n)},config);
    let result;
    try { result=verifyBatch(text,prefix,config.provider); } catch { continue; }
    const rest=lessonBatches({pages:batch.slides.slice(n)},config);
    batches.splice(completed.length,1,prefix,...rest);
    completed.push({batch:prefix,slides:result.slides,questions:result.questions});
    return;
  }
}

export async function createLesson({meta, scope, batches, config, signal, readImages, send, onProgress, onActivity,
  originals=[], completed=[]}) {
  signal.throwIfAborted();
  for (const {slides,picturePages} of batches) {
    const page=slides.find(s=>!s.text.trim() && !picturePages.includes(s.index));
    if (page) throw Error(`${page.index}쪽은 읽을 수 있는 텍스트가 없어요. 이미지를 읽을 수 있는 AI를 연결하거나 이 쪽을 범위에서 제외해 주세요.`);
  }
  if (!batches.length) throw Error('DeepSeek가 읽을 수 있는 글이 없어요. 이미지를 읽는 AI를 선택해 주세요.');
  const cards=[], questions=[];
  for (const [i,batch] of batches.entries()) {
    signal.throwIfAborted();
    // 이 탭에서 동일한 원본·범위·AI로 검증을 마친 앞 묶음만 재사용한다.
    if (completed[i]) {
      if (completed[i].batch !== batch) throw Error('해설 범위가 바뀌었어요. 다시 선택해 주세요.');
      cards.push(...completed[i].slides); questions.push(...completed[i].questions);
      continue;
    }
    const prompt=buildPrompt({...meta,...batch,shortBatch:config.provider==='opencode'});
    onProgress(i, batches.length, '교안 준비 중');
    const images=batch.picturePages.length ? await readImages(batch.picturePages) : [];
    signal.throwIfAborted();
    if (images.length!==batch.picturePages.length || images.some((im,j)=>im.page!==batch.picturePages[j])) throw Error('교안 쪽 번호와 이미지가 맞지 않아 전송을 멈췄어요.');
    const attachments=images.map(({page,data,mimeType})=>({label:`ink-p${page} (P${page} · 원본 PDF, 필기 유무 미확정)`,data,mimeType,...(config.pageImages?{page}:{})}));
    onProgress(i,batches.length,'핵심 해설 작성 중','request');
    const {text}=await send(config,{prompt:prompt.text,images:attachments,signal,onActivity});
    signal.throwIfAborted();
    let result;
    try { result=verifyBatch(text,batch,config.provider); }
    catch (err) {
      if (err.failedPage) keepVerifiedPrefix(text,batch,config,batches,completed);
      throw err;
    }
    completed.push({batch,slides:result.slides,questions:result.questions});
    cards.push(...result.slides);
    questions.push(...result.questions);
  }
  for (const page of originals) {
    if (config.provider!=='opencode' || page.text.trim() || !scope.pages.includes(page)) throw Error('원본으로 넣을 쪽을 다시 확인해 주세요.');
    cards.push({slide:page.index,title:page.title,originalText:'',stage:'원본만 수록',flow:'텍스트가 없는 쪽',
      summary:[],notes:[],emphasis:[],pitfalls:[]});
  }
  if (originals.length) cards.sort((a,b)=>a.slide-b.slide);
  if (cards.length!==scope.indices.length || cards.some((s,i)=>s.slide!==scope.indices[i])) throw Error('선택한 원본과 해설 쪽 번호가 다릅니다.');
  if (!cards.some(s=>sections.some(k=>s[k].some(st=>st.source==='ai' && st.check==='ok')))) {
    completed.length=0;
    throw Error('AI가 근거가 있는 핵심 해설을 돌려주지 않았어요. 원본과 범위를 유지했으니 다시 시도해 주세요.');
  }
  return {...meta,progress:scope.progress,scopeIndices:[...scope.indices],slides:cards,questions};
}
