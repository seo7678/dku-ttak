import {buildPrompt} from './prompt.js';
import {parseReply} from './reply.js';
import {verifyGuide} from './verify.js';
import {materials} from './workbook.js';

// Each group contains original PDF indices, never a prefix ending at max(index).
export function lessonBatches(scope, config) {
  const images = config.provider === 'gemini' || config.pageImages || (config.subscription && ['codex','claude'].includes(config.provider));
  const batches = [];
  const deep = config.provider === 'opencode';
  // Lite 계열은 8쪽을 한 번에 받으면 뒤쪽 해설을 비우는 일이 잦다(3.1 Flash-Lite 실측: 8쪽 중 6쪽 보류).
  const lite = config.provider === 'gemini' && /lite/i.test(config.model || '');
  const limit = deep ? 3 : lite ? 4 : 8, chars = deep ? 9000 : lite ? 12000 : 24000;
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
function outside(value, selected) {
  const text=String(value);
  return [...text.matchAll(pageMention)].some(m=>{
    // P1 = VI, P2/P1 등의 전력·압력 기호. p.1, P1의 그림, refs 자체는 계속 검사한다.
    if (/^P\d+$/.test(m[0])) {
      const before=text.slice(0,m.index).trimEnd(), after=text.slice(m.index+m[0].length).trimStart();
      if (/^[=≠≈<>≤≥×÷∝+−·*/]/u.test(after) || /[=≠≈<>≤≥×÷∝+−·*/]$/u.test(before)) return false;
    }
    return !selected.has(Number(m[1] || m[2]));
  });
}

// 출처 번호는 '어떤 이미지를 보냈는가'만 증명한다. 모호한 전사는 인용이나 풀이로 굳히지 않는다.
const unsure = /(?:판독|식별|확인)\s*(?:이\s*)?(?:불가|불명|어렵|어려|불확실|되지\s*않|할 수 없)|잘\s*(?:안\s*보|읽히지)|(?:부호|지수|글자|기호|손글씨|글씨).{0,22}(?:불분명|확실하지|보이지\s*않|안\s*보|로 추정|인 듯)|\[\s*불명\s*\]/u;
const compact=s=>String(s??'').normalize('NFC').replace(/\s+/gu,'');
function doubtful(st, n) {
  if (st.uncertain || unsure.test([st.lead,st.text,st.quote].join(' '))) return true;
  if (st.source!=='note') return false;
  const quote=compact(st.quote);
  return !st.refs.includes(`ink-p${n}`) || !quote || !compact(st.text).includes(quote);
}
const failure=(n,message)=>Object.assign(Error(message),{failedPage:n});

export function verifyBatch(raw, batch, engine) {
  const normalized = parseReply(raw,{engine,allowEmptySlides:true});
  const selected = new Set(batch.slides.map(s=>s.index));
  const photos = new Set(batch.picturePages);
  const validRef = ref => /^P\d+$/.test(ref) ? selected.has(+ref.slice(1)) : /^ink-p\d+$/.test(ref) && photos.has(+ref.slice(5));
  const seen = new Set(), review=new Set(), noQuiz=new Set();
  const rejectedText=new Map();
  const printed=new Map(batch.slides.map(s=>[s.index,compact(s.text)]));
  normalized.slides = normalized.slides.filter(s=>selected.has(s.slide));
  for (const slide of normalized.slides) {
    const n = slide.slide;
    if (seen.has(n)) throw failure(n,`${n}쪽의 해설이 중복됐어요. 다시 만들어 주세요.`);
    seen.add(n);
    for (const k of ['title','stage','flow']) if (outside(slide[k],selected) || unsure.test(slide[k])) slide[k]='';
    slide.emphasis=[];
    if(slide.nonContent) noQuiz.add(n);
    if(slide.nonContent==='unreadable' || slide.review) review.add(n);
    // 메모를 뺀 뒤에도 같은 오독을 본문이나 부록에서 사실로 인용하지 않도록 먼저 모은다.
    const rejected=[];
    const words=s=>[s.lead,s.text,s.quote].join(' ');
    for (const k of sections) slide[k] = slide[k].filter(s=>{
      if (slide.nonContent || !s.refs.every(validRef) || outside(words(s),selected)) return false;
      if (doubtful(s,n)) {
        review.add(n);
        const fragment=compact(s.quote || s.text);
        // 인쇄 원문에서도 확인되는 용어 하나 때문에 독립적인 해설까지 지우지 않는다.
        if(fragment.length>=2 && !printed.get(n).includes(fragment))rejected.push(fragment);
        return false;
      }
      return s.refs.some(ref=>ref===`P${n}` || ref===`ink-p${n}`);
    });
    if (rejected.length) {
      rejectedText.set(n,rejected.map(q=>q.toLowerCase()));
      const repeats=value=>rejected.some(q=>compact(value).includes(q));
      for (const k of ['title','stage','flow']) if (repeats(slide[k])) slide[k]='';
      for (const k of sections) slide[k]=slide[k].filter(s=>!repeats(words(s)));
    }
  }
  // 쪽 단위 경고와 문항 단위 근거는 다르다. 필기 일부를 못 읽어도 인쇄 교안 문제는 남긴다.
  normalized.questions = normalized.questions.filter(q=>{
    if (!selected.has(q.slide) || noQuiz.has(q.slide) || !q.refs.length)return false;
    const words=q.question+' '+q.answer;
    if(outside(words,selected) || unsure.test(words))return false;
    const text=compact(words).toLowerCase();
    return q.refs.every(ref=>{
      if(!validRef(ref))return false;
      const n=Number(ref.replace(/^(?:P|ink-p)/,''));
      if(noQuiz.has(n))return false;
      if(!review.has(n))return true;
      if(rejectedText.get(n)?.some(fragment=>text.includes(fragment)))return false;
      return ref===`P${n}` && /[\p{L}]/u.test(printed.get(n)) && !/(?:필기|손글씨|판서|메모|취소선|낙서|ink-p)/iu.test(words);
    });
  });
  const v = verifyGuide(normalized,{...batch,notes:[],sentNoteIds:[]});
  for (const s of v.slides) {
    const source=batch.slides.find(p=>p.index===s.slide);
    const card=normalized.slides.find(c=>c.slide===s.slide);
    s.originalText=source.text;
    s.stage=card?.stage || '';
    s.flow=card?.flow || '';
    s.nonContent=card?.nonContent;
    if (review.has(s.slide)) s.review=true;
    for (const key of sections) for (const st of s[key]) {
      if (st.source==='note' && st.refs.some(ref=>ref.startsWith('ink-p'))) st.check='unverified';
    }
    if (s.missing) throw failure(s.slide,`선택한 ${s.slide}쪽이 AI 응답에서 빠졌어요.`);
    const {brief}=materials({slide:s.slide,summary:s.summary}, {allowedRefs:refs=>refs.length>0 && refs.every(validRef)});
    if (!s.nonContent && !brief.some(entry=>entry.kind==='ai' && !entry.detail)) {
      throw failure(s.slide,`${s.slide}쪽에 ${s.review?'확실히 읽을 수 있는 ':''}핵심 해설이 없어 멈췄어요. 범위는 그대로 유지했어요.`);
    }
    if (!s.title || /^\d+$/.test(s.title)) s.title=source.title;
    if (!source.text.trim() && !photos.has(s.slide)) {
      s.stage='';s.flow='';s.title=source.title;
      for (const k of sections) s[k]=[];
    }
  }
  return v;
}

// 완전한 응답만 재검사한다. 누락·중복·판독 불가 쪽을 빼고 남은 쪽끼리 근거가 성립하는지 다시 본다.
function independentPart(text, pages, config, restoring=false) {
  while (pages.length) {
    const [batch]=lessonBatches({pages},config);
    try {
      const {slides,questions}=verifyBatch(text,batch,config.provider);
      const unreadable=slides.filter(s=>s.nonContent==='unreadable');
      if(!unreadable.length)return {batch,slides,questions};
      pages=pages.filter(p=>!unreadable.some(s=>s.slide===p.index));
    } catch (e) {
      if(!e.failedPage || !pages.some(p=>p.index===e.failedPage)) {
        if(restoring)return null;
        throw e; // 응답 전체가 끊기거나 형식이 깨졌다면 다음 요청으로 넘어가지 않는다.
      }
      pages=pages.filter(p=>p.index!==e.failedPage);
    }
  }
  return null;
}

// 이미지·원본 텍스트층·인증·프롬프트는 복구 데이터에 넣지 않는다. 원본 번호를 키로 쓴다.
export function rememberPart(cache,{slides,questions}) {
  const group=slides.map(s=>s.slide).join(',');
  for(const s of slides) {
    const card={slide:s.slide,kind:s.nonContent,title:s.title,stage:s.stage,flow:s.flow,review:s.review};
    for(const k of sections)card[k]=s[k].filter(st=>st.check!=='downgraded');
    cache.set(s.slide,{group,card,questions:questions.filter(q=>q.slide===s.slide)});
  }
}

// 범위를 줄이거나 탭을 복구해도 제외 쪽의 근거·문제를 인쇄할 수 없다. 유효한 완성분을 먼저 놓는다.
export function lessonPlan(scope, config, allowOriginals=false, cache=new Map(), previousDeferred=new Set()) {
  const blank=config.provider==='opencode' && !config.pageImages ? scope.pages.filter(s=>!s.text.trim()) : [];
  const originals=allowOriginals ? blank : [];
  const pages=originals.length ? scope.pages.filter(s=>s.text.trim()) : scope.pages;
  const groups=new Map(), completed=[], done=new Set();
  for (const page of pages) {
    const saved=cache.get(page.index);
    if (saved?.card?.slide!==page.index || !Array.isArray(saved.questions)) continue;
    if (!groups.has(saved.group)) groups.set(saved.group,[]);
    groups.get(saved.group).push(page);
  }
  for(const group of groups.values()) {
    for(const batch of lessonBatches({pages:group},config)) {
      const items=batch.slides.map(p=>cache.get(p.index));
      const text=JSON.stringify({slides:items.map(item=>item.card),questions:items.flatMap(item=>item.questions)});
      const part=independentPart(text,batch.slides,config,true);
      if(!part)continue;
      completed.push(part);
      for(const s of part.slides)done.add(s.slide);
    }
  }
  const outstanding=pages.filter(p=>!done.has(p.index));
  const deferred=new Set(outstanding.filter(p=>previousDeferred.has(p.index)).map(p=>p.index));
  const remaining=lessonBatches({pages:outstanding},config);
  return {blank,originals,completed,deferred,batches:[...completed.map(c=>c.batch),...remaining]};
}

// 실제로 응답을 받은 쪽만 부분본에 넣는다. 보류 쪽은 출력할 때만 원본 안내를 붙인다.
export function completedLesson({meta, scope, batches, completed, deferred=new Set()}) {
  if (!completed.length && !deferred.size) return null;
  const slides=[],questions=[],seen=new Set(),admitted=new Set(scope.indices);
  for(const [i,part] of completed.entries()) {
    const batch=batches[i];
    if (!batch || part.batch!==batch || part.slides.length!==batch.slides.length) throw Error('저장할 해설의 범위가 바뀌었어요.');
    for(const [j,s] of part.slides.entries()) {
      if (s.slide!==batch.slides[j].index || !admitted.has(s.slide) || seen.has(s.slide)) throw Error('저장할 해설의 범위가 바뀌었어요.');
      seen.add(s.slide);slides.push(s);
    }
    questions.push(...part.questions);
  }
  const pending=[];
  for (const page of scope.pages) {
    if (!deferred.has(page.index))continue;
    if (seen.has(page.index) || !admitted.has(page.index))throw Error('보류한 쪽의 범위가 바뀌었어요.');
    pending.push(page.index);
    slides.push({slide:page.index,title:page.title,stage:'해설 보류',nonContent:'pending',originalText:page.text,
      summary:[],notes:[],emphasis:[],pitfalls:[]});
  }
  if(!slides.length)return null;
  slides.sort((a,b)=>a.slide-b.slide);questions.sort((a,b)=>a.slide-b.slide);
  return {...meta,progress:slides.at(-1).slide,scopeIndices:slides.map(s=>s.slide),slides,questions,pending,
    complete:!pending.length && slides.length===scope.indices.length};
}

export async function createLesson({meta, scope, batches, config, signal, readImages, send, onProgress, onActivity,
  originals=[], completed=[], deferred=new Set(), onVerified=()=>{}, onDeferred=()=>{}}) {
  signal.throwIfAborted();
  for (const {slides,picturePages} of batches) {
    const page=slides.find(s=>!s.text.trim() && !picturePages.includes(s.index));
    if (page) throw Error(`${page.index}쪽은 읽을 수 있는 텍스트가 없어요. 이미지를 읽을 수 있는 AI를 연결하거나 이 쪽을 범위에서 제외해 주세요.`);
  }
  if (!batches.length) throw Error('DeepSeek가 읽을 수 있는 글이 없어요. 이미지를 읽는 AI를 선택해 주세요.');
  if (completed.some((part,i)=>part.batch!==batches[i]))throw Error('해설 범위가 바뀌었어요. 다시 선택해 주세요.');
  // 누른 시점의 요청만 한 번씩 보낸다. 처리 중 새로 보류한 쪽은 다음 클릭 전에는 보내지 않는다.
  const pass=batches.slice(),start=completed.length;
  for (let i=start;i<pass.length;i++) {
    signal.throwIfAborted();
    const batch=pass[i];
    const prompt=buildPrompt({...meta,...batch,shortBatch:config.provider==='opencode'});
    onProgress(i,pass.length,'교안 준비 중','prepare',batch);
    const images=batch.picturePages.length ? await readImages(batch.picturePages) : [];
    signal.throwIfAborted();
    if (images.length!==batch.picturePages.length || images.some((im,j)=>im.page!==batch.picturePages[j])) throw Error('교안 쪽 번호와 이미지가 맞지 않아 전송을 멈췄어요.');
    const attachments=images.map(({page,data,mimeType})=>({label:`ink-p${page} (P${page} · 원본 PDF, 필기 유무 미확정)`,data,mimeType,...(config.pageImages?{page}:{})}));
    onProgress(i,pass.length,'핵심 해설 작성 중','request',batch);
    const {text}=await send(config,{prompt:prompt.text,images:attachments,signal,onActivity});
    signal.throwIfAborted();
    const part=independentPart(text,batch.slides,config);
    const kept=new Set(part?.slides.map(s=>s.slide));
    const gaps=batch.slides.filter(p=>!kept.has(p.index));
    // 불변식: 검증된 묶음 → 아직 안 보낸 묶음 → 다음 클릭에만 보낼 보류 묶음.
    if (batches[completed.length]!==batch)throw Error('해설 범위가 바뀌었어요. 다시 선택해 주세요.');
    batches.splice(completed.length,1,...(part?[part.batch]:[]));
    for(const n of kept)deferred.delete(n);
    if(gaps.length){
      for(const page of gaps)deferred.add(page.index);
      batches.push(...lessonBatches({pages:gaps},config));
    }
    if(part){completed.push(part);onVerified(part);}
    else onDeferred(gaps);
  }
  const {slides:cards,questions,pending}=completedLesson({meta,scope,batches,completed,deferred});
  for (const page of originals) {
    if (config.provider!=='opencode' || page.text.trim() || !scope.pages.includes(page)) throw Error('원본으로 넣을 쪽을 다시 확인해 주세요.');
    cards.push({slide:page.index,title:page.title,originalText:'',stage:'교안만 수록',flow:'텍스트가 없는 쪽',
      summary:[],notes:[],emphasis:[],pitfalls:[]});
  }
  if (originals.length) cards.sort((a,b)=>a.slide-b.slide);
  if (cards.length!==scope.indices.length || cards.some((s,i)=>s.slide!==scope.indices[i])) throw Error('선택한 원본과 해설 쪽 번호가 다릅니다.');
  if (!pending.length && !cards.some(s=>sections.some(k=>s[k].some(st=>st.source==='ai' && st.check==='ok')))) {
    throw Error('선택한 쪽에서 설명할 수업 내용을 찾지 못했어요. 범위를 다시 확인해 주세요.');
  }
  return {...meta,progress:scope.progress,scopeIndices:[...scope.indices],slides:cards,questions,pending,complete:!pending.length};
}
